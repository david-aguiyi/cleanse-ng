// ═══════════════════════════════════════
// CLONE & SECURITY PROTECTION
// ═══════════════════════════════════════
(function () {
  var allowed = ['cleanse.ng', 'vercel.app', 'localhost', '127.0.0.1', '::1'];
  var isLocal = window.location.protocol === 'file:';
  var host = window.location.hostname;
  var isAllowed = allowed.some(function (d) { return host === d || host.endsWith('.' + d); });
  if (isLocal || (host && !isAllowed)) {
    document.documentElement.style.display = 'none';
    window.location.href = 'https://cleanse.ng';
    return;
  }
})();

// Disable Context Menu (Right Click)
document.addEventListener('contextmenu', function (e) {
  e.preventDefault();
});

// Disable common save / view-source keyboard shortcuts
document.addEventListener('keydown', function (e) {
  if (
    e.key === 'F12' ||
    (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'i' || e.key === 'J' || e.key === 'j')) ||
    (e.ctrlKey && (e.key === 'U' || e.key === 'u' || e.key === 'S' || e.key === 's'))
  ) {
    e.preventDefault();
  }
});

// ═══════════════════════════════════════
// SECURITY MODULE
// ═══════════════════════════════════════
const _sc = {
  // WhatsApp number — encoded and split for obfuscation
  // To change your number: update these base64 segments
  // Current: 234 + 911539 + 3736 = 2349115393736
  _p: ['MjM0', 'OTExNTM5', 'MzczNg=='],
  maxSubmissions: 3,      // Max form submissions per window
  windowMs: 300000,       // Rate limit window (5 minutes)
  minFormTimeMs: 3000,    // Minimum time to fill form (3 seconds)
};

function _getWaNum() {
  return _sc._p.map(function (p) { return atob(p); }).join('');
}

var _activeWaDigits = _getWaNum();
var _activeWaDisplay = null;

var _REF_KEY = 'cleanse_ref_data';
var _REF_TTL_DAYS = 30;
var _REF_REGEX = /^[a-z0-9_-]{3,20}$/;

function _normalizeRef(value) {
  return String(value || '').trim().toLowerCase();
}

function _captureReferralFromUrl() {
  try {
    var params = new URLSearchParams(window.location.search);
    var rawRef = _normalizeRef(params.get('ref'));
    if (!rawRef || !_REF_REGEX.test(rawRef)) return null;

    var payload = {
      username: rawRef,
      expiresAt: Date.now() + _REF_TTL_DAYS * 24 * 60 * 60 * 1000,
    };

    try {
      localStorage.setItem(_REF_KEY, JSON.stringify(payload));
    } catch (e) {
      document.cookie = _REF_KEY + '=' + encodeURIComponent(rawRef) + '; max-age=' + (_REF_TTL_DAYS * 86400) + '; path=/; SameSite=Lax';
    }

    try {
      fetch('/api/referrals/click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: rawRef, landing_path: window.location.pathname || '/' }),
        keepalive: true,
      }).catch(function () {});
    } catch (e) {}

    return rawRef;
  } catch (e) {
    return null;
  }
}

function _getStoredReferral() {
  try {
    var raw = localStorage.getItem(_REF_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.expiresAt > Date.now() && _REF_REGEX.test(parsed.username)) {
        return parsed.username;
      }
      localStorage.removeItem(_REF_KEY);
    }
  } catch (e) {}

  try {
    var match = document.cookie.match(new RegExp('(?:^|; )' + _REF_KEY + '=([^;]*)'));
    var cookieRef = match ? _normalizeRef(decodeURIComponent(match[1])) : null;
    return cookieRef && _REF_REGEX.test(cookieRef) ? cookieRef : null;
  } catch (e) {
    return null;
  }
}

function _appendRefToWhatsAppMessage(baseMessage, manualCode) {
  try {
    var inputEl = document.getElementById('booking-referral-code');
    var inputCode = inputEl ? _normalizeRef(inputEl.value) : '';
    var ref = _normalizeRef(manualCode) || (inputCode && _REF_REGEX.test(inputCode) ? inputCode : '') || _getStoredReferral();
    if (!ref || !_REF_REGEX.test(ref)) return baseMessage;
    if (/\[Ref:\s*[a-z0-9_-]+\]/i.test(baseMessage)) return baseMessage;
    return String(baseMessage || '').trim() + ' [Ref: ' + ref + ']';
  } catch (e) {
    return baseMessage;
  }
}

_captureReferralFromUrl();

function _getWaUrl(message) {
  var finalMsg = message ? _appendRefToWhatsAppMessage(message) : '';
  return 'https://wa.me/' + (_activeWaDigits || _getWaNum()) + (finalMsg ? '?text=' + encodeURIComponent(finalMsg) : '');
}

(function _initReferralField() {
  var refInput = document.getElementById('booking-referral-code');
  if (!refInput) return;
  var stored = _getStoredReferral();
  if (stored && !refInput.value) refInput.value = stored;
  refInput.addEventListener('input', function () {
    _applyWaLinks();
  });
})();

function _sanitize(str, maxLen) {
  if (!str) return '';
  return str.replace(/<[^>]*>/g, '').replace(/[<>"'`]/g, '').trim().substring(0, maxLen || 500);
}

function _validatePhone(phone) {
  var digits = phone.replace(/[^\d]/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function _validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function _checkRateLimit() {
  try {
    var now = Date.now();
    var submissions = JSON.parse(sessionStorage.getItem('_cl_subs') || '[]');
    submissions = submissions.filter(function (t) { return now - t < _sc.windowMs; });
    if (submissions.length >= _sc.maxSubmissions) return false;
    submissions.push(now);
    sessionStorage.setItem('_cl_subs', JSON.stringify(submissions));
    return true;
  } catch (e) { return true; }
}

var _modalOpenTime = 0;

function _trackEvent(eventName, params) {
  try {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: eventName }, params || {}));
  } catch (e) {}
}

function _applyWaLinks() {
  document.querySelectorAll('[data-wa-link]').forEach(function (el) {
    var defaultMsg = 'Hi Cleanse.ng, I am interested in your services.';
    var msg = el.getAttribute('data-wa-msg') || el.getAttribute('data-wa-message') || defaultMsg;
    el.href = _getWaUrl(msg);
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    if (!el._waTrackBound) {
      el._waTrackBound = true;
      el.addEventListener('click', function () {
        var label = (el.textContent || '').replace(/\s+/g, ' ').trim();
        _trackEvent('whatsapp_lead', {
          button_text: label,
          link_url: el.href,
        });
        if (el.classList.contains('pc-btn') || el.classList.contains('nav-cta') || label === 'Start a Plan') {
          _trackEvent('booking_intent', {
            plan_name: el.getAttribute('data-wa-msg') || label,
          });
        }
      });
    }
  });
  if (_activeWaDisplay) {
    document.querySelectorAll('#wa-display-num, [data-wa-display]').forEach(function (el) {
      el.textContent = _activeWaDisplay;
    });
  }
}

// 1. Initial run with built-in obfuscated number
_applyWaLinks();

// 2. Instant cache check (0ms delay if previously loaded)
try {
  var _cached = JSON.parse(localStorage.getItem('_cleanse_wa_config') || 'null');
  if (_cached && _cached.digits && _cached.digits !== '2349130663739') {
    _activeWaDigits = _cached.digits;
    _activeWaDisplay = _cached.display;
    _applyWaLinks();
  }
} catch (e) {}

// 3. Background sync with live admin settings
if (typeof fetch === 'function') {
  fetch('/api/v1/public/settings')
    .then(function (res) { return res.json(); })
    .then(function (json) {
      if (json && json.ok && json.data && json.data.whatsapp) {
        var wa = json.data.whatsapp;
        if (wa.digits && wa.digits !== _activeWaDigits) {
          _activeWaDigits = wa.digits;
          _activeWaDisplay = wa.display;
          _applyWaLinks();
        }
        try {
          localStorage.setItem('_cleanse_wa_config', JSON.stringify(wa));
        } catch (e) {}
      }
    })
    .catch(function () {});
}

// Testimonial slider
let testimonialInterval;
let activeSlides = [];
let activeDots = [];
let currentTestimonial = 0;

function showSlide(n) {
  if (activeSlides.length === 0 || activeDots.length === 0) return;
  activeSlides[currentTestimonial].classList.remove('active');
  activeDots[currentTestimonial].classList.remove('active');
  currentTestimonial = (n + activeSlides.length) % activeSlides.length;
  activeSlides[currentTestimonial].classList.add('active');
  activeDots[currentTestimonial].classList.add('active');
}

function initTestimonialSlider() {
  activeSlides = Array.from(document.querySelectorAll('.testimonial-slide'));
  activeDots = Array.from(document.querySelectorAll('.t-dot'));
  currentTestimonial = 0;

  if (testimonialInterval) {
    clearInterval(testimonialInterval);
  }

  const nextBtn = document.getElementById('next-btn');
  const prevBtn = document.getElementById('prev-btn');

  if (nextBtn) {
    const newNext = nextBtn.cloneNode(true);
    nextBtn.replaceWith(newNext);
    newNext.addEventListener('click', () => showSlide(currentTestimonial + 1));
  }
  if (prevBtn) {
    const newPrev = prevBtn.cloneNode(true);
    prevBtn.replaceWith(newPrev);
    newPrev.addEventListener('click', () => showSlide(currentTestimonial - 1));
  }

  activeDots.forEach(dot => {
    const newDot = dot.cloneNode(true);
    dot.replaceWith(newDot);
    newDot.addEventListener('click', () => showSlide(+newDot.dataset.index));
  });

  // Re-query dots to have references to the new elements
  activeDots = Array.from(document.querySelectorAll('.t-dot'));

  if (activeSlides.length > 0) {
    testimonialInterval = setInterval(() => showSlide(currentTestimonial + 1), 6000);
  }
}

// FAQ accordion
document.querySelectorAll('.faq-q').forEach(btn => {
  btn.addEventListener('click', () => {
    const item = btn.closest('.faq-item');
    const isOpen = item.classList.contains('open');

    // Close all other items and set their aria-expanded to false
    document.querySelectorAll('.faq-item.open').forEach(i => {
      i.classList.remove('open');
      const qBtn = i.querySelector('.faq-q');
      if (qBtn) qBtn.setAttribute('aria-expanded', 'false');
    });

    // Toggle current item
    if (!isOpen) {
      item.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
    } else {
      item.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
    }
  });
});

// Pricing section: pick a home size, then compare all three plans side by side.
// Prices come from the canonical CLEANSE_PRICING matrix (defined below), so the
// cards, the booking modal and the server all agree.
const pricingSizeToggle = document.getElementById('pricing-size-toggle');
let selectedPricingBedrooms = 2;

function updatePricing(bedrooms, animateIndicator) {
  if (bedrooms && CLEANSE_PRICING[bedrooms]) selectedPricingBedrooms = bedrooms;
  const row = CLEANSE_PRICING[selectedPricingBedrooms];

  // "Best value" only when one plan is strictly the cheapest per clean.
  const perClean = FREQ_ORDER.map(function (f) { return row[f].total / row[f].visits; });
  const lowest = Math.min.apply(null, perClean);
  const cheapest = FREQ_ORDER.filter(function (f, i) { return perClean[i] === lowest; });
  const bestFreq = cheapest.length === 1 ? cheapest[0] : null;

  document.querySelectorAll('.pricing-card[data-freq]').forEach(function (card) {
    const freq = card.getAttribute('data-freq');
    const cell = row[freq];
    if (!cell) return;
    const priceEl = card.querySelector('.price-val');
    if (priceEl) priceEl.textContent = nairaFmt(cell.total);
    const halfEl = card.querySelector('.pc-start-half');
    if (halfEl && cell.visits > 1) {
      const half = Math.round(cell.total / 2);
      const afterVisit = cell.visits === 4 ? 2 : 4;
      halfEl.innerHTML = 'Start today with ' + nairaFmt(half) + ' <span style="font-weight: 400;">(balance after visit ' + afterVisit + ')</span>';
    }
    const perCleanEl = card.querySelector('.pc-per-clean');
    if (perCleanEl) {
      const perCleanText = nairaFmt(Math.round(cell.total / cell.visits)) + '/clean';
      const saving = row.ONE_TIME.total * cell.visits - cell.total;
      if (saving > 0) {
        perCleanEl.textContent = perCleanText + ' · Save ' + nairaFmt(saving) + '/mo';
      } else {
        perCleanEl.textContent = perCleanText;
      }
    }
    const savingsEl = card.querySelector('.pc-savings');
    if (savingsEl) {
      const saving = row.ONE_TIME.total * cell.visits - cell.total;
      savingsEl.textContent = saving > 0 ? 'You save ' + nairaFmt(saving) + ' a month' : '';
      savingsEl.style.visibility = saving > 0 ? 'visible' : 'hidden';
    }
    const badge = card.querySelector('.badge-most-booked');
    if (badge) badge.style.display = freq === bestFreq ? '' : 'none';
    const cta = card.querySelector('.pc-btn');
    if (cta) {
      let waMsg = `Hi Cleanse.ng, I need regular cleaning (twice a week) for a ${selectedPricingBedrooms} bedroom.`;
      if (freq === 'WEEKLY') {
        waMsg = `Hi Cleanse.ng, I need regular cleaning (once a week) for a ${selectedPricingBedrooms} bedroom.`;
      } else if (freq === 'ONE_TIME') {
        waMsg = `Hi Cleanse.ng, I need a one-off regular cleaning for a ${selectedPricingBedrooms} bedroom.`;
      }
      cta.setAttribute('data-wa-msg', waMsg);
      cta.href = _getWaUrl(waMsg);
      cta.target = '_blank';
      cta.rel = 'noopener noreferrer';
    }
  });

  if (pricingSizeToggle) {
    pricingSizeToggle.querySelectorAll('.pricing-size-option').forEach(function (btn) {
      const on = Number(btn.getAttribute('data-bedrooms')) === selectedPricingBedrooms;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    positionSizeIndicator(animateIndicator !== false);
  }
}

// Glide the single purple pill under the active size button. Without
// `animate` it snaps into place (first paint, resizes, late font loads).
function positionSizeIndicator(animate) {
  if (!pricingSizeToggle) return;
  let pill = pricingSizeToggle.querySelector('.pricing-size-indicator');
  if (!pill) {
    pill = document.createElement('span');
    pill.className = 'pricing-size-indicator';
    pill.setAttribute('aria-hidden', 'true');
    pricingSizeToggle.prepend(pill);
    pricingSizeToggle.classList.add('has-indicator');
    animate = false;
  }
  const active = pricingSizeToggle.querySelector('.pricing-size-option.active');
  if (!active) return;
  pill.classList.toggle('no-anim', !animate);
  pill.style.width = active.offsetWidth + 'px';
  pill.style.transform = 'translateX(' + active.offsetLeft + 'px)';
  if (!animate) {
    void pill.offsetWidth; // commit the snap before re-enabling transitions
    pill.classList.remove('no-anim');
  }
}

// Ease the new prices up into place, staggered across the three cards.
function animatePriceSwap() {
  // Only the price figure moves; labels, per-clean and savings lines stay still.
  // Cascade step comes from the shared --stagger motion token.
  const stagger = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--stagger')) || 70;
  document.querySelectorAll('.plan-grid .pricing-card .price-val').forEach(function (el, i) {
    el.classList.remove('is-updating');
    void el.offsetWidth; // restart the animation
    el.style.animationDelay = (i * stagger) + 'ms';
    el.classList.add('is-updating');
  });
}

if (pricingSizeToggle) {
  pricingSizeToggle.querySelectorAll('.pricing-size-option').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const next = Number(btn.getAttribute('data-bedrooms'));
      if (next === selectedPricingBedrooms) return;
      updatePricing(next);
      animatePriceSwap();
    });
  });
  positionSizeIndicator(false);
  // Button widths shift with breakpoints and web-font loading; keep the pill fitted.
  if (window.ResizeObserver) {
    new ResizeObserver(function () { positionSizeIndicator(false); }).observe(pricingSizeToggle);
  } else {
    window.addEventListener('resize', function () { positionSizeIndicator(false); });
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { positionSizeIndicator(false); });
  }
}

// Multi-step modal temporarily disconnected from pricing buttons — they route directly to WhatsApp via _applyWaLinks / updatePricing.

// Booking Modal Logic
const modal = document.getElementById('booking-modal');
const closeBtn = document.getElementById('modal-close-btn');
const successCloseBtn = document.getElementById('success-close-btn');
const formContainer = document.getElementById('booking-form-container');
const successContainer = document.getElementById('booking-success-container');
const bookingForm = document.getElementById('booking-plan-form');
const planInput = document.getElementById('booking-selected-plan');
const apartmentSizeInput = document.getElementById('booking-apartment-size');
const visitsSelect = document.getElementById('booking-visits');
const planRow = document.getElementById('plan-row');
const propertyRow = document.getElementById('property-row');
const planSummary = document.getElementById('booking-plan-summary');
const planSummaryText = document.getElementById('booking-plan-summary-text');
const frequencySection = document.getElementById('frequency-section');
const frequencyCardsContainer = document.getElementById('frequency-cards-container');

// --- Canonical booking pricing (mirror of platform/src/domain/pricing/plan-pricing.ts) ---
// Values in NAIRA. If you change a number here, change the server matrix too —
// the SERVER total is what Paystack charges, and the two must match or the
// customer sees one price and is charged another.
// For WEEKLY/MONTHLY, `total` is the whole month (charged upfront).
const CLEANSE_PRICING = {
  1: {
    ONE_TIME: { visits: 1, total: 9000 },
    WEEKLY:   { visits: 4, total: 25000 },
    MONTHLY:  { visits: 8, total: 40000 },
  },
  2: {
    ONE_TIME: { visits: 1, total: 12000 },
    WEEKLY:   { visits: 4, total: 30000 },
    MONTHLY:  { visits: 8, total: 50000 },
  },
  3: {
    ONE_TIME: { visits: 1, total: 15000 },
    WEEKLY:   { visits: 4, total: 40000 },
    MONTHLY:  { visits: 8, total: 60000 },
  },
  4: {
    ONE_TIME: { visits: 1, total: 20000 },
    WEEKLY:   { visits: 4, total: 50000 },
    MONTHLY:  { visits: 8, total: 70000 },
  },
  5: {
    ONE_TIME: { visits: 1, total: 25000 },
    WEEKLY:   { visits: 4, total: 60000 },
    MONTHLY:  { visits: 8, total: 80000 },
  },
};

const FREQ_META = {
  ONE_TIME: { code: 'ONE_TIME', title: 'Per visit',    subtitle: 'One-off clean',       short: 'Per visit' },
  WEEKLY:   { code: 'WEEKLY',   title: 'Once a week',  subtitle: '4 visits / month',     short: 'Once a week (4 visits/mo)' },
  MONTHLY:  { code: 'MONTHLY',  title: 'Twice a week', subtitle: '8 visits / month',     short: 'Twice a week (8 visits/mo)' },
};
const FREQ_ORDER = ['ONE_TIME', 'WEEKLY', 'MONTHLY'];

function bedroomsFromText(s) {
  const m = (s || '').match(/(\d+)\s*Bedroom/i);
  return m ? parseInt(m[1], 10) : null;
}
function currentBedrooms() {
  return bedroomsFromText(apartmentSizeInput && apartmentSizeInput.value) ||
         bedroomsFromText(planInput && planInput.value);
}
// Accepts either a frequency code or any legacy human label and returns a code.
// Recurring plan labels: new "Routine Cleaning" wording plus legacy "Monthly Subscription".
function isRoutinePlanLabel(s) {
  return /monthly subscription|routine cleaning/i.test(String(s || ''));
}
function normalizeFreq(v) {
  if (!v) return null;
  if (FREQ_META[v]) return v;
  const t = String(v).toLowerCase();
  if (t.indexOf('twice a week') > -1 || t.indexOf('8 visit') > -1 ||
      t.indexOf('monthly subscription') > -1 ||
      t.indexOf('routine cleaning') > -1) return 'MONTHLY';
  if (t.indexOf('weekly') > -1 || t.indexOf('4 visit') > -1) return 'WEEKLY';
  if (t.indexOf('once') > -1 || t.indexOf('1 visit') > -1 ||
      t.indexOf('per visit') > -1 || t.indexOf('per-visit') > -1 ||
      t.indexOf('single') > -1) return 'ONE_TIME';
  if (t.indexOf('monthly') > -1) return 'MONTHLY';
  return null;
}
function currentFreq() {
  return normalizeFreq(visitsSelect && visitsSelect.value) || 'ONE_TIME';
}
function planPrice(bedrooms, freq) {
  if (!bedrooms || !CLEANSE_PRICING[bedrooms]) return null;
  const cell = CLEANSE_PRICING[bedrooms][freq || 'ONE_TIME'];
  if (!cell) return null;
  return Object.assign({ bedrooms: bedrooms, freq: freq || 'ONE_TIME' }, cell);
}
function currentPlanPrice() {
  return planPrice(currentBedrooms(), currentFreq());
}
function nairaFmt(n) { return '₦' + Number(n).toLocaleString(); }
// Sync initial pricing cards from CLEANSE_PRICING immediately on load so stale
// static HTML can never show an outdated price before another size is clicked.
if (pricingSizeToggle || document.querySelector('.pricing-card[data-freq]')) {
  updatePricing(selectedPricingBedrooms, false);
}
// The plan holder is a <select>; setting a value that is not an existing option
// silently blanks it (breaking `required` validation), so ensure the option
// exists first.
function setPlanValue(value) {
  if (!planInput) return;
  const exists = Array.prototype.some.call(planInput.options, function (o) { return o.value === value; });
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = value;
    opt.dataset.customOption = 'true';
    planInput.appendChild(opt);
  }
  planInput.value = value;
}
// Calendar and dynamic schedule options
const bookingDateInput = document.getElementById('booking-date');
const bookingScheduleSelect = document.getElementById('booking-schedule');

if (bookingDateInput) {
  // Set the minimum selectable date to tomorrow (1-day lead time)
  const localTomorrow = new Date();
  localTomorrow.setDate(localTomorrow.getDate() + 1);
  const yyyyTomorrow = localTomorrow.getFullYear();
  const mmTomorrow = String(localTomorrow.getMonth() + 1).padStart(2, '0');
  const ddTomorrow = String(localTomorrow.getDate()).padStart(2, '0');
  const tomorrowStr = `${yyyyTomorrow}-${mmTomorrow}-${ddTomorrow}`;
  bookingDateInput.min = tomorrowStr;

  // Trigger calendar open when clicking anywhere on the input container
  bookingDateInput.addEventListener('click', () => {
    try {
      bookingDateInput.showPicker();
    } catch (err) {
      console.log("showPicker failed: ", err);
    }
  });
}

const scheduleOptions = {
  weekday: [
    { value: "8am - 12pm", text: "8am - 12pm" },
    { value: "1pm - 5pm", text: "1pm - 5pm" }
  ],
  sunday: [
    { value: "1pm - 5pm", text: "1pm - 5pm" }
  ]
};

const bookingSchedulePillsContainer = document.getElementById('booking-schedule-pills');
const wizardStepSize = document.getElementById('wizard-step-size');
const wizardStepPlan = document.getElementById('wizard-step-plan');
const wizardStepDays = document.getElementById('wizard-step-days');
const wizardStepSchedule = document.getElementById('wizard-step-schedule');
const wizardStepContact = document.getElementById('wizard-step-contact');
const wizardStepVerifyLeft = document.getElementById('wizard-step-verify-left');
const wizardBackBtn = document.getElementById('wizard-back-btn');
const wizardNextBtn = document.getElementById('wizard-next-btn');
const bookingSubmitBtn = document.getElementById('booking-submit-btn');

const pStep1 = document.getElementById('p-step-1');
const pStep2 = document.getElementById('p-step-2');
const pStep3 = document.getElementById('p-step-3');
const pDiv1 = document.getElementById('p-div-1');
const pDiv2 = document.getElementById('p-div-2');

let _isPlanPreSelected = false;
let _currentWizardStep = 1;

function getActiveTeamsCount() {
  if (typeof liveActiveProsCount === 'number' && Number.isFinite(liveActiveProsCount) && liveActiveProsCount >= 0) {
    return liveActiveProsCount;
  }
  const parsed = parseInt(localStorage.getItem('cleanse_active_teams') || '1', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function updateSchedulePills(dayOfWeek) {
  if (!bookingSchedulePillsContainer) return;
  bookingSchedulePillsContainer.innerHTML = '';
  const currentVal = bookingScheduleSelect.value;
  const options = dayOfWeek === 0 ? scheduleOptions.sunday : scheduleOptions.weekday;
  const selectedDate = bookingDateInput.value;
  const booked = bookedSlots[selectedDate] || [];
  const activeTeamsCount = getActiveTeamsCount();

  const countForSlot = (slotVal) => {
    let count = 0;
    booked.forEach((raw) => {
      if (normalizeSlot(raw) === slotVal) count += 1;
    });
    return count;
  };

  // Clear current value if not matching the new list or if it has no team capacity left
  const isValid = options.some(opt => opt.value === currentVal && countForSlot(opt.value) < activeTeamsCount);
  if (!isValid) {
    bookingScheduleSelect.value = '';
  }

  options.forEach(opt => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'schedule-pill';

    const isBooked = countForSlot(opt.value) >= activeTeamsCount;
    if (isBooked) {
      pill.classList.add('disabled');
      pill.disabled = true;
    } else {
      if (opt.value === bookingScheduleSelect.value) {
        pill.classList.add('active');
      }
      pill.addEventListener('click', () => {
        bookingSchedulePillsContainer.querySelectorAll('.schedule-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        bookingScheduleSelect.value = opt.value;
        const step2ValMsg = document.getElementById('step2-validation-msg');
        if (step2ValMsg) step2ValMsg.textContent = '';
        updateBookingSummary();
      });
    }
    pill.textContent = opt.text;
    bookingSchedulePillsContainer.appendChild(pill);
  });
}

const DAY_NAME_TO_NUM = {
  Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6
};

function getAllowedDayNumbers() {
  const freq = normalizeFreq(visitsSelect && visitsSelect.value) || 'MONTHLY';
  if (freq === 'ONE_TIME') return null; // All days allowed
  const days = getSelectedPreferredDays();
  return days.map(d => DAY_NAME_TO_NUM[d]).filter(n => typeof n === 'number');
}

function selectCalendarDate(cellDate, cellDateStr) {
  bookingDateInput.value = cellDateStr;
  const formattedDate = cellDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const disp = document.getElementById('booking-date-display');
  if (disp) disp.value = formattedDate;

  const slotsContainer = document.getElementById('schedule-slots-container');
  if (slotsContainer) slotsContainer.style.display = 'block';
  updateSchedulePills(cellDate.getDay());
  updateBookingSummary();
}

function autoSelectNearestMatchingStartDate() {
  const allowed = getAllowedDayNumbers();
  if (!allowed || !allowed.length) return;

  // If current date already matches an allowed day and is still available, keep it
  if (bookingDateInput.value) {
    const parts = bookingDateInput.value.split('-');
    if (parts.length === 3) {
      const existing = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      const { isFullyBooked } = getDayAvailability(bookingDateInput.value, existing.getDay() === 0, getActiveTeamsCount());
      if (allowed.indexOf(existing.getDay()) > -1 && !isFullyBooked) {
        return;
      }
    }
  }

  // Otherwise clear old mismatched selection and pick the nearest matching future date
  bookingDateInput.value = '';
  const disp = document.getElementById('booking-date-display');
  if (disp) disp.value = '';
  bookingScheduleSelect.value = '';

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const activeTeamsCount = getActiveTeamsCount();

  for (let offset = 1; offset <= 35; offset++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    if (allowed.indexOf(d.getDay()) === -1) continue;
    const str = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const { isFullyBooked } = getDayAvailability(str, d.getDay() === 0, activeTeamsCount);
    if (!isFullyBooked) {
      calendarYear = d.getFullYear();
      calendarMonth = d.getMonth();
      selectCalendarDate(d, str);
      return;
    }
  }
}

function selectedSuppliesMode() {
  const checked = document.querySelector('input[name="booking-supplies"]:checked')
    || document.querySelector('input[name="booking-supplies-single"]:checked');
  return checked ? checked.value : 'cleanse';
}

function getSelectedPreferredDays() {
  const input = document.getElementById('booking-preferred-days');
  if (!input || !input.value) return [];
  return input.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

function syncPreferredDaysUI() {
  const container = document.getElementById('booking-day-pills');
  const label = document.getElementById('preferred-days-label');
  const helper = document.getElementById('preferred-days-helper');
  const hiddenInput = document.getElementById('booking-preferred-days');
  if (!container) return;

  const freq = normalizeFreq(visitsSelect && visitsSelect.value) || 'MONTHLY';
  const maxDays = freq === 'MONTHLY' ? 2 : 1;

  if (label) label.textContent = maxDays === 2 ? 'Pick 2 days *' : 'Pick your day *';
  if (helper) helper.style.display = maxDays === 2 ? 'block' : 'none';

  let days = getSelectedPreferredDays();
  if (days.length > maxDays) {
    days = days.slice(0, maxDays);
    if (hiddenInput) hiddenInput.value = days.join(', ');
  }

  container.querySelectorAll('.day-pill').forEach(function (pill) {
    const day = pill.getAttribute('data-day');
    pill.classList.toggle('active', days.indexOf(day) > -1);
  });
}

(function initDayPills() {
  const container = document.getElementById('booking-day-pills');
  const hiddenInput = document.getElementById('booking-preferred-days');
  if (!container || !hiddenInput) return;

  container.querySelectorAll('.day-pill').forEach(function (pill) {
    pill.addEventListener('click', function () {
      const day = pill.getAttribute('data-day');
      const freq = normalizeFreq(visitsSelect && visitsSelect.value) || 'MONTHLY';
      const maxDays = freq === 'MONTHLY' ? 2 : 1;
      let days = getSelectedPreferredDays();
      const idx = days.indexOf(day);
      if (idx > -1) {
        days.splice(idx, 1);
      } else if (maxDays === 1) {
        days = [day];
      } else {
        if (days.length >= maxDays) days.shift();
        days.push(day);
      }
      hiddenInput.value = days.join(', ');
      const stepDaysVal = document.getElementById('step-days-validation-msg');
      if (stepDaysVal) stepDaysVal.textContent = '';
      syncPreferredDaysUI();
      updateBookingSummary();
    });
  });

  function syncSuppliesRadios(val) {
    document.querySelectorAll('input[name="booking-supplies"], input[name="booking-supplies-single"]').forEach(function (r) {
      r.checked = (r.value === val);
    });
    updateBookingSummary();
  }
  document.querySelectorAll('input[name="booking-supplies"], input[name="booking-supplies-single"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      syncSuppliesRadios(radio.value);
    });
  });
})();

function updateModalTrustStrip() {
  const strip = document.getElementById('modal-trust-strip');
  if (!strip) return;
  const b = currentPlanPrice();
  if (!b) return;
  if (b.freq === 'ONE_TIME') {
    strip.innerHTML = '<strong>All-in flat rate:</strong> Vetted cleaner + cleaning supplies included. Paid in full upon confirmation.';
  } else {
    const half = nairaFmt(Math.round(b.total / 2));
    const afterVisit = b.visits === 4 ? 2 : 4;
    strip.innerHTML = '<strong>Month 1 Trust Split:</strong> Pay <strong>' + half + '</strong> to start. Pay the remaining <strong>' + half + '</strong> only after visit ' + afterVisit + '. Cleaning supplies included on every visit.';
  }
}

function updateFrequencyCards() {
  if (!frequencyCardsContainer) return;
  frequencyCardsContainer.innerHTML = '';

  const bedrooms = currentBedrooms() || 2;
  if (!CLEANSE_PRICING[bedrooms]) return;

  if (frequencySection) frequencySection.style.display = 'block';
  visitsSelect.required = true;

  // Normalise / default the selected frequency to MONTHLY (Twice a Week)
  visitsSelect.value = normalizeFreq(visitsSelect.value) || 'MONTHLY';

  const sizeLabel = bedrooms + ' Bedroom';
  const modalOrder = ['MONTHLY', 'WEEKLY', 'ONE_TIME'];
  const modalLabels = {
    MONTHLY: { title: 'Twice a Week', subtitle: 'Best Value · 8 visits/mo' },
    WEEKLY: { title: 'Once a Week', subtitle: '4 visits/mo' },
    ONE_TIME: { title: 'Single Visit', subtitle: 'One-off · Paid in full' }
  };

  modalOrder.forEach(function (code) {
    const meta = FREQ_META[code];
    const lbl = modalLabels[code];
    const cell = CLEANSE_PRICING[bedrooms][code];
    if (!cell) return;

    const card = document.createElement('div');
    card.className = 'frequency-card';
    if (code !== 'ONE_TIME') card.classList.add('subscription-card');
    if (code === 'MONTHLY') card.classList.add('is-best-value');
    if (visitsSelect.value === code) card.classList.add('active');

    const priceLine = code === 'ONE_TIME'
      ? nairaFmt(cell.total) + '/visit'
      : nairaFmt(cell.total) + '/mo · Start with ' + nairaFmt(Math.round(cell.total / 2));

    card.innerHTML =
      '<div class="frequency-card-left">' +
        '<div class="frequency-radio-circle">✓</div>' +
        '<div class="frequency-card-details">' +
          '<span class="frequency-card-title">' + lbl.title + '</span>' +
          '<span class="frequency-card-subtitle">' + lbl.subtitle + '</span>' +
        '</div>' +
      '</div>' +
      '<span class="frequency-card-price">' + priceLine + '</span>';

    card.addEventListener('click', function () {
      frequencyCardsContainer.querySelectorAll('.frequency-card').forEach(function (c) {
        c.classList.remove('active');
      });
      card.classList.add('active');
      visitsSelect.value = code;
      setPlanValue(sizeLabel + ' · ' + meta.title);
      const step1ValMsg = document.getElementById('step1-validation-msg');
      if (step1ValMsg) step1ValMsg.textContent = '';
      updateModalTrustStrip();
      syncPreferredDaysUI();
      updateBookingSummary();
    });

    frequencyCardsContainer.appendChild(card);
  });

  // Keep planInput in sync with the current selection.
  setPlanValue(sizeLabel + ' · ' + FREQ_META[visitsSelect.value].title);
  updateModalTrustStrip();
  syncPreferredDaysUI();
}

function updateBookingSummary() {
  const preferredDate = document.getElementById('booking-date-display').value;
  const schedule = bookingScheduleSelect.value;
  const preferredDays = document.getElementById('booking-preferred-days') ? document.getElementById('booking-preferred-days').value : '';
  const suppliesMode = selectedSuppliesMode();

  const summaryPlanName = document.getElementById('summary-plan-name');
  const summaryExtrasText = document.getElementById('summary-extras-text');
  const summaryFrequencyText = document.getElementById('summary-frequency-text');
  const summaryMetaSched = document.getElementById('summary-meta-schedule');
  const summarySchedText = document.getElementById('summary-schedule-text');
  const summaryBreakdown = document.getElementById('summary-breakdown-container');
  const summaryTotal = document.getElementById('summary-total-price');
  const summaryTotalLabel = document.getElementById('summary-total-label');
  const summaryTotalNote = document.getElementById('summary-total-note');

  const bedrooms = currentBedrooms();
  const b = currentPlanPrice();

  if (!bedrooms || !b) {
    summaryPlanName.textContent = "No Plan Selected";
    summaryExtrasText.textContent = "Included: -";
    summaryFrequencyText.textContent = "-";
    summaryMetaSched.style.display = 'none';
    summaryBreakdown.style.display = 'none';
    summaryTotal.textContent = "₦0.00";
    return;
  }

  const suppliesText = suppliesMode === 'cleanse' ? 'Cleaning supplies' : 'Using your own products';
  const planTitle = b.freq === 'ONE_TIME'
    ? 'Single Visit Clean'
    : (b.freq === 'WEEKLY' ? 'Once a Week (4 visits/mo)' : 'Twice a Week (8 visits/mo)');

  summaryPlanName.textContent = `${planTitle} · ${bedrooms} Bedroom Home`;
  summaryExtrasText.textContent = b.freq === 'ONE_TIME'
    ? `Included: Vetted cleaner · ${suppliesText}`
    : `Included: Dedicated cleaner + backup · ${suppliesText} · Free re-clean guarantee`;
  summaryFrequencyText.textContent = b.freq === 'ONE_TIME'
    ? 'Paid in full upon confirmation'
    : `Monthly rate: ${nairaFmt(b.total)}/mo`;

  // Schedule text
  const schedParts = [];
  if (preferredDays) schedParts.push(preferredDays);
  if (schedule) schedParts.push(schedule);
  if (preferredDate) schedParts.push((b.freq === 'ONE_TIME' ? '' : 'Starts ') + preferredDate);

  if (schedParts.length) {
    summarySchedText.textContent = schedParts.join(' · ');
    summaryMetaSched.style.display = 'flex';
  } else {
    summaryMetaSched.style.display = 'none';
  }

  // Total section
  summaryBreakdown.style.display = 'flex';
  if (b.freq === 'ONE_TIME') {
    summaryTotal.textContent = nairaFmt(b.total);
    if (summaryTotalLabel) summaryTotalLabel.textContent = 'Total due (paid in full)';
    if (summaryTotalNote) summaryTotalNote.textContent = '';
  } else {
    const half = Math.round(b.total / 2);
    const afterVisit = b.visits === 4 ? 2 : 4;
    summaryTotal.textContent = nairaFmt(half);
    if (summaryTotalLabel) summaryTotalLabel.textContent = 'Due to start Month 1 (50%)';
    if (summaryTotalNote) summaryTotalNote.textContent = `Balance of ${nairaFmt(half)} due after visit ${afterVisit}`;
  }
}

function updateWizardUI() {
  if (wizardStepSize) wizardStepSize.classList.remove('active');
  wizardStepPlan.classList.remove('active');
  if (wizardStepDays) wizardStepDays.classList.remove('active');
  wizardStepSchedule.classList.remove('active');
  wizardStepContact.classList.remove('active');

  pStep1.className = 'progress-step';
  pStep2.className = 'progress-step';
  pStep3.className = 'progress-step';
  pDiv1.style.background = 'var(--border)';
  pDiv2.style.background = 'var(--border)';

  const wizardTitle = document.getElementById('wizard-title');
  const wizardSubtitle = document.getElementById('wizard-subtitle');
  const submitMicro = document.getElementById('wizard-submit-micro');
  const standardSummary = document.getElementById('standard-summary-panel');
  const modalContent = document.querySelector('.booking-modal-content');
  if (modalContent) {
    modalContent.classList.remove('mobile-show-summary', 'verify-step-active', 'size-step-active');
  }
  if (standardSummary) standardSummary.style.display = 'flex';

  if (wizardSubtitle) {
    wizardSubtitle.textContent = 'Takes under 2 minutes · Supplies included · Confirmed on WhatsApp';
  }

  if (_currentWizardStep === 1) {
    if (modalContent) modalContent.classList.add('size-step-active');
    if (wizardStepSize) wizardStepSize.classList.add('active');
    pStep1.classList.add('active');
    if (wizardTitle) wizardTitle.textContent = 'Select home size';
    wizardBackBtn.style.visibility = 'hidden';
    wizardNextBtn.style.display = 'none';
    bookingSubmitBtn.style.display = 'none';
    if (submitMicro) submitMicro.style.display = 'none';
  } else if (_currentWizardStep === 2) {
    wizardStepPlan.classList.add('active');
    pStep1.classList.add('active');
    if (wizardTitle) wizardTitle.textContent = 'Pick your plan';
    wizardBackBtn.style.visibility = 'visible';
    wizardNextBtn.style.display = 'block';
    wizardNextBtn.innerHTML = 'Next &rarr;';
    bookingSubmitBtn.style.display = 'none';
    if (submitMicro) submitMicro.style.display = 'none';
  } else if (_currentWizardStep === 3) {
    if (wizardStepDays) wizardStepDays.classList.add('active');
    pStep1.classList.add('completed');
    pDiv1.style.background = 'var(--neon-green)';
    pStep2.classList.add('active');
    if (wizardTitle) wizardTitle.textContent = 'Pick your cleaning days';
    syncPreferredDaysUI();
    wizardBackBtn.style.visibility = 'visible';
    wizardNextBtn.style.display = 'block';
    wizardNextBtn.innerHTML = 'Next &rarr;';
    bookingSubmitBtn.style.display = 'none';
    if (submitMicro) submitMicro.style.display = 'none';
  } else if (_currentWizardStep === 4) {
    wizardStepSchedule.classList.add('active');
    pStep1.classList.add('completed');
    pDiv1.style.background = 'var(--neon-green)';
    pStep2.classList.add('active');

    const freq = normalizeFreq(visitsSelect && visitsSelect.value) || 'MONTHLY';
    const filterHint = document.getElementById('calendar-filter-hint');
    const dateLabel = document.getElementById('calendar-date-label');
    const singleSupplies = document.getElementById('schedule-supplies-row');

    if (freq === 'ONE_TIME') {
      if (wizardTitle) wizardTitle.textContent = 'Pick your date & time';
      if (dateLabel) dateLabel.textContent = 'Preferred Date *';
      if (filterHint) filterHint.style.display = 'none';
      if (singleSupplies) singleSupplies.style.display = 'block';
    } else {
      if (wizardTitle) wizardTitle.textContent = 'Pick your start date';
      if (dateLabel) dateLabel.textContent = 'Target Start Date *';
      const picked = getSelectedPreferredDays();
      if (filterHint) {
        filterHint.textContent = picked.length
          ? 'Showing dates matching: ' + picked.join(' & ')
          : '';
        filterHint.style.display = picked.length ? 'block' : 'none';
      }
      if (singleSupplies) singleSupplies.style.display = 'none';
      autoSelectNearestMatchingStartDate();
    }
    renderCalendar();

    wizardBackBtn.style.visibility = 'visible';
    wizardNextBtn.style.display = 'block';
    wizardNextBtn.innerHTML = 'Next &rarr;';
    bookingSubmitBtn.style.display = 'none';
    if (submitMicro) submitMicro.style.display = 'none';
  } else if (_currentWizardStep === 5) {
    wizardStepContact.classList.add('active');
    pStep1.classList.add('completed');
    pDiv1.style.background = 'var(--neon-green)';
    pStep2.classList.add('completed');
    pDiv2.style.background = 'var(--neon-green)';
    pStep3.classList.add('active');
    if (wizardTitle) wizardTitle.textContent = 'Where are we cleaning?';
    wizardBackBtn.style.visibility = 'visible';
    wizardNextBtn.style.display = 'none';
    bookingSubmitBtn.style.display = 'block';
    if (submitMicro) submitMicro.style.display = 'block';
  }
}

function updateVerifyStepDetails() {
  const nameVal = (document.getElementById('booking-name')?.value || '').trim();
  const emailVal = (document.getElementById('booking-email')?.value || '').trim();
  const areaEl = document.getElementById('booking-area');
  const areaLabel = areaEl && areaEl.selectedIndex > 0
    ? areaEl.options[areaEl.selectedIndex].text.trim()
    : '';
  const locationVal = (document.getElementById('booking-location')?.value || '').trim();
  const verifyLocText = locationVal && areaLabel && !locationVal.toLowerCase().includes(areaLabel.toLowerCase())
    ? `${locationVal}, ${areaLabel}`
    : (locationVal || (areaLabel ? `${areaLabel}, Ibadan` : '-'));

  const nameEl = document.getElementById('verify-customer-name');
  const emailEl = document.getElementById('verify-customer-email');
  const locEl = document.getElementById('verify-location');
  const avatarEl = document.getElementById('verify-avatar');

  if (nameEl) nameEl.textContent = nameVal || '-';
  if (emailEl) emailEl.textContent = emailVal || '-';
  if (locEl) locEl.textContent = verifyLocText;

  // Avatar initials
  const initials = nameVal.split(/\s+/).map(n => n[0]).filter(Boolean).join('').substring(0, 2).toUpperCase();
  if (avatarEl) avatarEl.textContent = initials || '-';

  // Plan details
  const selectedPlan = planInput.value;
  let bedroomLabel = "2 Bedroom Flat";
  const bedMatch = selectedPlan.match(/(\d+)\s*Bedroom/i);
  if (bedMatch) {
    bedroomLabel = `${bedMatch[1]} Bedroom Flat`;
  } else if (selectedPlan.includes("1 Bedroom")) bedroomLabel = "1 Bedroom Flat";
  else if (selectedPlan.includes("2 Bedroom")) bedroomLabel = "2 Bedroom Flat";
  else if (selectedPlan.includes("3 Bedroom")) bedroomLabel = "3 Bedroom Flat";
  else if (selectedPlan.includes("4 Bedroom")) bedroomLabel = "4 Bedroom Flat";

  document.getElementById('verify-plan-name').textContent = bedroomLabel;

  // Date & Time
  const dateVal = document.getElementById('booking-date-display').value || 'Select Date';
  const scheduleVal = document.getElementById('booking-schedule').value || '';
  let timeStr = "";
  if (scheduleVal) {
    if (scheduleVal.includes("8am - 12pm")) timeStr = "8:00 am";
    else if (scheduleVal.includes("1pm - 5pm")) timeStr = "1:00 pm";
    else if (scheduleVal.includes("8am - 11am")) timeStr = "10:00 am";
    else if (scheduleVal.includes("11am - 2pm")) timeStr = "12:30 pm";
    else if (scheduleVal.includes("12pm - 2pm")) timeStr = "1:00 pm";
    else if (scheduleVal.includes("2pm - 5pm")) timeStr = "3:00 pm";
    else timeStr = scheduleVal;
  }
  document.getElementById('verify-date-time').textContent = `${dateVal}${timeStr ? ', ' + timeStr : ''}`;

  // Plan + total
  const b = currentPlanPrice();
  const verifyTotal = document.getElementById('verify-total-price');
  const verifyTotalLabel = document.getElementById('verify-total-label');
  const verifyExtras = document.getElementById('verify-extras');

  if (!b) {
    if (verifyExtras) verifyExtras.textContent = 'Plan: not selected';
    if (verifyTotal) verifyTotal.textContent = 'TBD';
    return;
  }

  const meta = FREQ_META[b.freq];
  const freqText = b.freq === 'ONE_TIME'
    ? `${bedroomLabel.replace(' Flat', '')} (Single visit)`
    : `${bedroomLabel.replace(' Flat', '')} (${meta.title} · ${meta.subtitle})`;

  if (verifyExtras) verifyExtras.textContent = `Plan: cleanse.ng ${freqText}`;
  if (verifyTotal) verifyTotal.textContent = nairaFmt(b.total);
  if (verifyTotalLabel) {
    verifyTotalLabel.textContent = b.freq === 'ONE_TIME' ? 'Total Price' : 'Total / month';
  }
}

// ── CUSTOM INLINE CALENDAR STATE & LOGIC ──
let calendarYear, calendarMonth;
const calendarMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const CANONICAL_DAY_SLOTS = ["8am - 12pm", "1pm - 5pm"];
const SUNDAY_ONLY_DAY_SLOT = "1pm - 5pm";
// Merged availability (Google Sheet + saved Cleanse invoices + confirmed online bookings)
let bookedSlots = {};
let sheetBookedSlots = {};
let platformBookedSlots = {};
let liveActiveProsCount = null;
let _lastPlatformSyncAt = 0;

// Google Sheet ID for manual booking sync
const GOOGLE_SHEET_ID = "14IMdMV4R_SsgJ2fQ6JmDOpGZynSgCZt4Z31QaGRzD7M";

function normalizeDateKey(dateStr) {
  const s = String(dateStr || '').trim().replace(/\//g, '-');
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (!m) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function rebuildBookedSlots() {
  const merged = {};
  [sheetBookedSlots, platformBookedSlots].forEach((source) => {
    if (!source || typeof source !== 'object') return;
    Object.keys(source).forEach((rawDate) => {
      const dateKey = normalizeDateKey(rawDate);
      if (!dateKey) return;
      const entries = Array.isArray(source[rawDate]) ? source[rawDate] : [];
      entries.forEach((rawSlot) => {
        const slot = normalizeSlot(rawSlot);
        if (!slot) return;
        if (!merged[dateKey]) merged[dateKey] = [];
        merged[dateKey].push(slot);
      });
    });
  });
  bookedSlots = merged;
  renderCalendar();

  if (bookingDateInput && bookingDateInput.value && bookingSchedulePillsContainer) {
    const parts = bookingDateInput.value.split('-').map(Number);
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      const pickedDate = new Date(parts[0], parts[1] - 1, parts[2]);
      if (!isNaN(pickedDate.getTime())) {
        updateSchedulePills(pickedDate.getDay());
        updateBookingSummary();
      }
    }
  }
}

async function syncPlatformAvailability(force) {
  const now = Date.now();
  if (!force && now - _lastPlatformSyncAt < 8000) return;
  _lastPlatformSyncAt = now;

  try {
    const response = await fetch(`/api/v1/public/availability?t=${now}`, { cache: 'no-store' });
    if (!response.ok) return;

    const json = await response.json();
    const rawSlots = json && json.ok && json.data && json.data.slots;
    if (!rawSlots || typeof rawSlots !== 'object') return;

    const activePros = json && json.ok && json.data && typeof json.data.active_pros === 'number'
      ? json.data.active_pros
      : null;
    if (activePros !== null) {
      liveActiveProsCount = Math.max(0, Math.floor(activePros));
    }

    const next = {};
    Object.keys(rawSlots).forEach((dateKey) => {
      const normDate = normalizeDateKey(dateKey);
      if (!normDate) return;
      const arr = Array.isArray(rawSlots[dateKey]) ? rawSlots[dateKey] : [];
      const clean = arr.map(normalizeSlot).filter(Boolean);
      if (clean.length) next[normDate] = clean;
    });

    platformBookedSlots = next;
    rebuildBookedSlots();
  } catch (err) {
    console.error("Failed to sync platform calendar availability:", err);
  }
}

async function syncBookingsFromSpreadsheet() {
  if (!GOOGLE_SHEET_ID || GOOGLE_SHEET_ID.includes("YOUR_SPREADSHEET_ID")) {
    console.log("No Google Sheet ID configured. Using local/fallback bookedSlots data.");
    return;
  }

  const url = `https://docs.google.com/spreadsheets/d/${GOOGLE_SHEET_ID}/gviz/tq?tqx=out:csv&t=${Date.now()}`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Network response was not ok");

    const csvText = await response.text();
    parseSpreadsheetCSV(csvText);
  } catch (err) {
    console.error("Failed to sync bookings from Google Sheet:", err);
  }
}

async function syncAllAvailability(force) {
  await Promise.allSettled([
    syncBookingsFromSpreadsheet(),
    syncPlatformAvailability(Boolean(force)),
  ]);
}

async function syncTestimonialsFromSpreadsheet() {
  if (!GOOGLE_SHEET_ID || GOOGLE_SHEET_ID.includes("YOUR_SPREADSHEET_ID")) {
    return;
  }

  const url = `https://docs.google.com/spreadsheets/d/${GOOGLE_SHEET_ID}/gviz/tq?tqx=out:csv&sheet=Testimonials`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Network response was not ok");

    const csvText = await response.text();
    const testimonials = parseTestimonialsCSV(csvText);

    if (testimonials.length > 0) {
      renderTestimonials(testimonials);
    }
  } catch (err) {
    console.error("Failed to sync testimonials from Google Sheet:", err);
  }
}

function parseTestimonialsCSV(csvText) {
  const lines = csvText.split(/\r?\n/);
  if (lines.length <= 1) return []; // Header only or empty

  const list = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;

    // Split CSV correctly respecting potential quotes
    const cols = [];
    let currentCell = '';
    let inQuotes = false;
    for (let charIndex = 0; charIndex < line.length; charIndex++) {
      const char = line[charIndex];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        cols.push(currentCell.trim());
        currentCell = '';
      } else {
        currentCell += char;
      }
    }
    cols.push(currentCell.trim());

    // Clean columns
    const cleanCols = cols.map(cell => cell.replace(/^["']|["']$/g, '').trim());

    if (cleanCols.length >= 2) {
      const quoteVal = cleanCols[0];
      const authorVal = cleanCols[1];
      if (quoteVal && authorVal) {
        list.push({ quote: quoteVal, author: authorVal });
      }
    }
  }
  return list;
}

// "Chidinma · GRA, Ibadan" -> name on one line, title/location beneath it.
// Mirrors the static markup in home.html.
function buildTestimonialAuthor(author) {
  const parts = String(author || '').split(/\s+[·•|–]\s+/);
  const el = document.createElement('div');
  el.className = 'testimonial-author';
  const name = document.createElement('span');
  name.className = 'testimonial-name';
  name.textContent = parts[0].trim();
  el.appendChild(name);
  if (parts.length > 1) {
    const role = document.createElement('span');
    role.className = 'testimonial-role';
    role.textContent = parts.slice(1).join(' · ').trim();
    el.appendChild(role);
  }
  return el;
}

function renderTestimonials(list) {
  const track = document.querySelector('.testimonial-track');
  const dotsContainer = document.querySelector('.t-dots');
  if (!track || !dotsContainer) return;

  track.innerHTML = '';
  dotsContainer.innerHTML = '';

  list.forEach((item, index) => {
    const slide = document.createElement('div');
    slide.className = `testimonial-slide${index === 0 ? ' active' : ''}`;

    const quoteEl = document.createElement('p');
    quoteEl.className = 'testimonial-quote';
    quoteEl.textContent = item.quote;

    slide.appendChild(quoteEl);
    slide.appendChild(buildTestimonialAuthor(item.author));
    track.appendChild(slide);

    const dot = document.createElement('div');
    dot.className = `t-dot${index === 0 ? ' active' : ''}`;
    dot.setAttribute('data-index', index);
    dotsContainer.appendChild(dot);
  });

  initTestimonialSlider();
}

function normalizeSlot(slotStr) {
  if (!slotStr) return "";
  const s = slotStr.toString().toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (!s) return "";
  if (
    s === "8am - 12pm" || s === "8am-12pm" ||
    s === "8am - 11am" || s === "8am-11am" ||
    s.includes("8am") || s.includes("8:00") || s.includes("morning") ||
    s.includes("11am") || s.includes("11:00")
  ) return "8am - 12pm";
  if (
    s === "1pm - 5pm" || s === "1pm-5pm" ||
    s === "2pm - 5pm" || s === "2pm-5pm" ||
    s.includes("1pm") || s.includes("13:00") ||
    s.includes("2pm") || s.includes("14:00") ||
    s.includes("3pm") || s.includes("midday") || s.includes("noon") ||
    s.includes("afternoon") || s.includes("evening")
  ) return "1pm - 5pm";
  const hhmm = /^(\d{1,2}):\d{2}/.exec(s);
  if (hhmm) {
    const h = parseInt(hhmm[1], 10);
    if (h >= 0 && h <= 23) return h < 12 ? "8am - 12pm" : "1pm - 5pm";
  }
  return "";
}

function getDayAvailability(dateStr, isSunday, activeTeamsCount) {
  const allowed = isSunday ? [SUNDAY_ONLY_DAY_SLOT] : CANONICAL_DAY_SLOTS;
  const raw = bookedSlots[dateStr] || [];
  const counts = {};
  allowed.forEach((s) => { counts[s] = 0; });
  raw.forEach((s) => {
    const norm = normalizeSlot(s);
    if (norm && Object.prototype.hasOwnProperty.call(counts, norm)) {
      counts[norm] += 1;
    }
  });
  let usedCapacity = 0;
  allowed.forEach((s) => {
    usedCapacity += Math.min(counts[s], activeTeamsCount);
  });
  const maxSlots = allowed.length * activeTeamsCount;
  return {
    maxSlots,
    usedCapacity,
    slotsLeft: Math.max(0, maxSlots - usedCapacity),
    isFullyBooked: usedCapacity >= maxSlots,
    isPartiallyBooked: usedCapacity > 0 && usedCapacity < maxSlots,
  };
}

function parseSpreadsheetCSV(csvText) {
  const lines = csvText.split(/\r?\n/);
  const nextSheetSlots = {};

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;

    const cols = line.split(',').map(cell => {
      return cell.replace(/^["']|["']$/g, '').trim();
    });

    if (cols.length >= 2) {
      const normalizedDate = normalizeDateKey(cols[0]); // e.g. "2026-06-25"
      const slotVal = normalizeSlot(cols[1]); // e.g. "8am - 11am"
      const statusVal = cols[2] ? cols[2].toLowerCase() : "";

      if (normalizedDate && slotVal && (statusVal === "booked" || statusVal === "yes" || statusVal === "")) {
        if (!nextSheetSlots[normalizedDate]) {
          nextSheetSlots[normalizedDate] = [];
        }
        if (!nextSheetSlots[normalizedDate].includes(slotVal)) {
          nextSheetSlots[normalizedDate].push(slotVal);
        }
      }
    }
  }

  sheetBookedSlots = nextSheetSlots;
  rebuildBookedSlots();
}

function initCustomCalendar() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  calendarYear = tomorrow.getFullYear();
  calendarMonth = tomorrow.getMonth();

  renderCalendar();
}

function renderCalendar() {
  const container = document.getElementById('calendar-widget-container');
  if (!container) return;

  container.innerHTML = `
    <div class="calendar-widget">
      <div class="calendar-header">
        <div class="calendar-month-year" id="calendar-month-year-label">${calendarMonths[calendarMonth]} <span>${calendarYear}</span></div>
        <div class="calendar-nav-btns">
          <button type="button" class="calendar-nav-btn" id="calendar-prev-month">&lt;</button>
          <button type="button" class="calendar-nav-btn" id="calendar-next-month">&gt;</button>
        </div>
      </div>
      <div class="calendar-grid-header">
        <div>M</div><div>T</div><div>W</div><div>T</div><div>F</div><div>S</div><div>S</div>
      </div>
      <div class="calendar-grid-days" id="calendar-grid-days-container"></div>
      <div class="calendar-booking-message" id="calendar-booking-message"></div>
    </div>
  `;

  const daysContainer = document.getElementById('calendar-grid-days-container');
  const prevBtn = document.getElementById('calendar-prev-month');
  const nextBtn = document.getElementById('calendar-next-month');

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Disable prev month button if showing current month
  const isCurrentMonth = (calendarYear === today.getFullYear() && calendarMonth === today.getMonth());
  if (isCurrentMonth) {
    if (prevBtn) {
      prevBtn.disabled = true;
      prevBtn.style.opacity = '0.3';
      prevBtn.style.cursor = 'not-allowed';
    }
  } else {
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        calendarMonth--;
        if (calendarMonth < 0) {
          calendarMonth = 11;
          calendarYear--;
        }
        renderCalendar();
      });
    }
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      calendarMonth++;
      if (calendarMonth > 11) {
        calendarMonth = 0;
        calendarYear++;
      }
      renderCalendar();
    });
  }

  // Generate grid days
  // First day index (Mon-Sun: 0-6)
  let firstDayIndex = new Date(calendarYear, calendarMonth, 1).getDay();
  if (firstDayIndex === 0) {
    firstDayIndex = 6; // Sunday is 6
  } else {
    firstDayIndex = firstDayIndex - 1; // Mon-Sat: 0-5
  }

  const daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();

  // Fill initial empty cells
  for (let i = 0; i < firstDayIndex; i++) {
    const emptyCell = document.createElement('div');
    emptyCell.className = 'calendar-day-cell empty';
    daysContainer.appendChild(emptyCell);
  }

  // Fill actual day cells
  const activeDateVal = bookingDateInput.value; // yyyy-mm-dd format

  for (let day = 1; day <= daysInMonth; day++) {
    const cellDate = new Date(calendarYear, calendarMonth, day);
    cellDate.setHours(0, 0, 0, 0);

    const cellDateStr = `${calendarYear}-${String(calendarMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const isCellToday = cellDate.getTime() === today.getTime();
    const isCellPast = cellDate < today;
    const isCellSunday = cellDate.getDay() === 0;

    const cell = document.createElement('div');
    cell.className = 'calendar-day-cell';
    cell.textContent = day;

    const activeTeamsCount = getActiveTeamsCount();
    const { isFullyBooked, isPartiallyBooked, slotsLeft } = getDayAvailability(cellDateStr, isCellSunday, activeTeamsCount);
    const allowedDayNums = getAllowedDayNumbers();
    const matchesChosenDay = !allowedDayNums || allowedDayNums.indexOf(cellDate.getDay()) > -1;
    const isSelectable = !isCellPast && !isCellToday && matchesChosenDay;

    if (isCellToday) {
      cell.classList.add('today');
    } else if (isCellPast || !matchesChosenDay) {
      cell.classList.add('disabled');
    } else if (isSelectable) {
      if (isFullyBooked) {
        cell.classList.add('fully-booked');
        cell.setAttribute('data-tooltip', '0 Available');
        cell.addEventListener('click', () => {
          const msgEl = document.getElementById('calendar-booking-message');
          if (msgEl) msgEl.textContent = 'This date is fully booked. Please select another date.';
        });
      } else {
        cell.classList.add('selectable');
        cell.setAttribute('data-tooltip', `${slotsLeft} Available`);
        if (isPartiallyBooked) {
          cell.classList.add('partially-booked');
        }

        if (activeDateVal === cellDateStr) {
          cell.classList.add('selected');
        }

        cell.addEventListener('click', () => {
          bookingDateInput.value = cellDateStr;

          const formattedDate = cellDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
          document.getElementById('booking-date-display').value = formattedDate;

          // Clear any fully-booked message
          const msgEl = document.getElementById('calendar-booking-message');
          if (msgEl) msgEl.textContent = '';
          const step2ValMsg = document.getElementById('step2-validation-msg');
          if (step2ValMsg) step2ValMsg.textContent = '';

          const dayOfWeek = cellDate.getDay();

          transitionModalSize(() => {
            const slotsContainer = document.getElementById('schedule-slots-container');
            if (slotsContainer) slotsContainer.style.display = 'block';
            updateSchedulePills(dayOfWeek);
            updateBookingSummary();
            if (typeof saveSessionState === 'function') saveSessionState();

            // Auto-scroll to slots container
            setTimeout(() => {
              if (slotsContainer) {
                slotsContainer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              }
            }, 380);
          });

          // Re-render to update selected highlight
          renderCalendar();
        });
      }
    }

    daysContainer.appendChild(cell);
  }
}

function openBookingModal(planName) {
  _modalOpenTime = Date.now();
  isPromoFlow = false; // Reset to false for standard bookings
  syncPlatformAvailability(false);
  _trackEvent('booking_intent', {
    plan_name: planName || 'unselected',
  });

  // Clear validation messages
  ['step1-validation-msg', 'step2-validation-msg', 'step3-validation-msg', 'step4-validation-msg', 'coupon-validation-msg', 'calendar-booking-message'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = '';
      if (id === 'coupon-validation-msg') el.style.display = 'none';
    }
  });

  const content = document.querySelector('.booking-modal-content');
  if (content) {
    content.classList.remove('confirmed');
    content.classList.remove('verify-step-active');
    content.style.height = 'auto';
  }

  // Clear defaults
  bookingDateInput.value = "";
  document.getElementById('booking-date-display').value = "";
  const slotsContainer = document.getElementById('schedule-slots-container');
  if (slotsContainer) slotsContainer.style.display = 'none';

  const agreeCheckbox = document.getElementById('booking-agree-policy');
  if (agreeCheckbox) agreeCheckbox.checked = true;

  // Restore session state
  if (typeof restoreSessionState === 'function') {
    restoreSessionState(planName);
  }

  const apartmentSizeGroup = document.getElementById('apartment-size-group');
  if (apartmentSizeGroup) {
    apartmentSizeGroup.style.display = 'block';
  }

  if (planName) {
    // Check if option exists in select
    let optionExists = Array.from(planInput.options).some(opt => opt.value === planName);
    if (!optionExists) {
      const tempOpt = document.createElement('option');
      tempOpt.value = planName;
      tempOpt.textContent = planName;
      tempOpt.selected = true;
      tempOpt.dataset.customOption = "true";
      planInput.appendChild(tempOpt);
    }
    planInput.value = planName;
    _isPlanPreSelected = true;

    const br = bedroomsFromText(planName) || selectedPricingBedrooms || 2;
    if (apartmentSizeInput) {
      apartmentSizeInput.value = `${br} Bedroom`;
      document.querySelectorAll('.apt-card').forEach(card => {
        card.classList.toggle('active', card.getAttribute('data-val') === `${br} Bedroom`);
      });
    }
    const freq = normalizeFreq(planName);
    if (freq && visitsSelect) visitsSelect.value = freq;

    if (freq === 'ONE_TIME') {
      _currentWizardStep = 4;
    } else if (freq) {
      _currentWizardStep = 3;
    } else {
      _currentWizardStep = 2;
    }
  } else {
    _isPlanPreSelected = false;
    const defaultSize = `${selectedPricingBedrooms || 2} Bedroom`;
    if (apartmentSizeInput) {
      apartmentSizeInput.value = '';
      document.querySelectorAll('.apt-card').forEach(card => card.classList.remove('active'));
    }
    if (visitsSelect) visitsSelect.value = 'MONTHLY';
    setPlanValue(`${defaultSize} · ${FREQ_META.MONTHLY.title}`);
    _currentWizardStep = 1;
  }

  handlePlanChange();
  updateWizardUI();
  updateBookingSummary();

  // Render custom calendar
  initCustomCalendar();

  formContainer.style.display = 'block';
  successContainer.classList.remove('active');
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function handlePlanChange() {
  const planName = planInput.value;
  const step1ValMsg = document.getElementById('step1-validation-msg');
  if (step1ValMsg) step1ValMsg.textContent = '';

  if (apartmentSizeInput) {
    let apartmentSize = "";
    if (planName.includes("1 Bedroom")) apartmentSize = "1 Bedroom";
    else if (planName.includes("2 Bedroom")) apartmentSize = "2 Bedroom";
    else if (planName.includes("3 Bedroom")) apartmentSize = "3 Bedroom";
    else if (planName.includes("4 Bedroom")) apartmentSize = "4 Bedroom";
    else if (planName.includes("5 Bedroom")) apartmentSize = "5 Bedroom";
    apartmentSizeInput.value = apartmentSize;

    // Sync custom cards active class
    const aptCards = document.querySelectorAll('.apt-card');
    aptCards.forEach(card => {
      if (card.getAttribute('data-val') === apartmentSize) {
        card.classList.add('active');
      } else {
        card.classList.remove('active');
      }
    });
  }

  // Carry any frequency embedded in the plan name into the canonical code.
  const embeddedFreq = normalizeFreq(planName);
  if (embeddedFreq) visitsSelect.value = embeddedFreq;

  if (planSummary) planSummary.style.display = 'none';

  updateFrequencyCards();
  updateBookingSummary();
}

function transitionModalSize(actionCallback) {
  const content = document.querySelector('.booking-modal-content');
  if (!content) {
    actionCallback();
    return;
  }

  const prevHeight = content.offsetHeight;
  const prevWidth = content.offsetWidth;
  const prevOverflow = content.style.overflow;

  content.style.overflow = 'hidden';
  content.style.transition = 'none';
  content.style.height = prevHeight + 'px';
  content.style.width = prevWidth + 'px';

  actionCallback();

  // Reset styles temporarily to get auto layout calculations
  content.style.height = 'auto';
  content.style.width = '';

  const newHeight = content.offsetHeight;
  const newWidth = content.offsetWidth;

  // Set back to start value to prepare transition
  content.style.height = prevHeight + 'px';
  content.style.width = prevWidth + 'px';
  content.offsetHeight; // force reflow

  // Apply transitions for height, width, and max-width
  content.style.transition = 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1), height 0.35s cubic-bezier(0.4, 0, 0.2, 1), width 0.35s cubic-bezier(0.4, 0, 0.2, 1), max-width 0.35s cubic-bezier(0.4, 0, 0.2, 1)';
  content.style.height = newHeight + 'px';
  content.style.width = newWidth + 'px';

  setTimeout(() => {
    content.style.height = 'auto';
    content.style.width = '';
    content.style.overflow = prevOverflow;
  }, 360);
}

function changeWizardStep(nextStep, direction) {
  const steps = {
    1: wizardStepSize,
    2: wizardStepPlan,
    3: wizardStepDays,
    4: wizardStepSchedule,
    5: wizardStepContact
  };

  const currentStepEl = steps[_currentWizardStep];
  const nextStepEl = steps[nextStep];

  if (!currentStepEl || !nextStepEl) return;

  wizardNextBtn.disabled = true;
  wizardBackBtn.disabled = true;

  if (direction === 'next') {
    currentStepEl.classList.add('leaving-left');
  } else {
    currentStepEl.classList.add('leaving-right');
  }

  setTimeout(() => {
    transitionModalSize(() => {
      currentStepEl.classList.remove('active', 'leaving-left', 'leaving-right');

      _currentWizardStep = nextStep;

      if (direction === 'next') {
        nextStepEl.classList.add('entering-right');
      } else {
        nextStepEl.classList.add('entering-left');
      }
      nextStepEl.classList.add('active');

      void nextStepEl.offsetWidth;

      nextStepEl.classList.remove('entering-right', 'entering-left');

      updateWizardUI();
    });

    wizardNextBtn.disabled = false;
    wizardBackBtn.disabled = false;
  }, 220);
}

if (wizardNextBtn) {
  wizardNextBtn.addEventListener('click', () => {
    if (_currentWizardStep === 1) {
      if (apartmentSizeInput && !apartmentSizeInput.value) {
        apartmentSizeInput.reportValidity();
        return;
      }
      changeWizardStep(2, 'next');
    } else if (_currentWizardStep === 2) {
      if (!visitsSelect.value) {
        const step1ValMsg = document.getElementById('step1-validation-msg');
        if (step1ValMsg) step1ValMsg.textContent = "Please select a plan option.";
        return;
      }
      const freq = normalizeFreq(visitsSelect.value) || 'MONTHLY';
      changeWizardStep(freq === 'ONE_TIME' ? 4 : 3, 'next');
    } else if (_currentWizardStep === 3) {
      const freq = normalizeFreq(visitsSelect && visitsSelect.value) || 'MONTHLY';
      const neededDays = freq === 'MONTHLY' ? 2 : 1;
      const pickedDays = getSelectedPreferredDays();
      const stepDaysVal = document.getElementById('step-days-validation-msg');

      if (pickedDays.length < neededDays) {
        if (stepDaysVal) stepDaysVal.textContent = neededDays === 2 ? 'Please pick 2 preferred cleaning days.' : 'Please pick your preferred cleaning day.';
        return;
      }
      changeWizardStep(4, 'next');
    } else if (_currentWizardStep === 4) {
      const step2ValMsg = document.getElementById('step2-validation-msg');
      const dateVal = bookingDateInput.value;
      if (!dateVal) {
        if (step2ValMsg) step2ValMsg.textContent = "Please select a date on the calendar.";
        return;
      }

      const selectedD = new Date(dateVal);
      selectedD.setHours(0, 0, 0, 0);
      const todayD = new Date();
      todayD.setHours(0, 0, 0, 0);
      if (selectedD.getTime() === todayD.getTime()) {
        if (step2ValMsg) step2ValMsg.textContent = "Same-day bookings are not allowed. Please select a future date.";
        return;
      }

      const allowedDayNums = getAllowedDayNumbers();
      if (allowedDayNums && allowedDayNums.indexOf(selectedD.getDay()) === -1) {
        if (step2ValMsg) step2ValMsg.textContent = "Please choose a start date that matches your selected cleaning day(s).";
        return;
      }

      if (!bookingScheduleSelect.value) {
        if (step2ValMsg) step2ValMsg.textContent = "Please select an arrival window.";
        return;
      }

      changeWizardStep(5, 'next');
    }
  });
}

if (wizardBackBtn) {
  wizardBackBtn.addEventListener('click', () => {
    if (_currentWizardStep === 1) {
      closeBookingModal();
    } else if (_currentWizardStep === 4) {
      const freq = normalizeFreq(visitsSelect && visitsSelect.value) || 'MONTHLY';
      changeWizardStep(freq === 'ONE_TIME' ? 2 : 3, 'back');
    } else {
      changeWizardStep(_currentWizardStep - 1, 'back');
    }
  });
}

const verifyBackBtn = document.getElementById('verify-back-btn');
if (verifyBackBtn) {
  verifyBackBtn.addEventListener('click', () => {
    changeWizardStep(4, 'back');
  });
}

if (planInput) {
  planInput.addEventListener('change', handlePlanChange);
}

if (apartmentSizeInput) {
  apartmentSizeInput.addEventListener('change', () => {
    const size = apartmentSizeInput.value;
    if (size) {
      planInput.value = `${size} · Pay Per Visit`;
    } else {
      planInput.value = "";
    }
    handlePlanChange();
  });

  // Handle click on custom apartment size cards — updates prices and advances to Step 2
  document.addEventListener('click', (e) => {
    const card = e.target.closest('.apt-card');
    if (card) {
      const val = card.getAttribute('data-val');
      apartmentSizeInput.value = val;
      document.querySelectorAll('.apt-card').forEach(c => c.classList.toggle('active', c === card));
      const freq = normalizeFreq(visitsSelect && visitsSelect.value) || 'MONTHLY';
      setPlanValue(`${val} · ${FREQ_META[freq].title}`);
      updateFrequencyCards();
      updateBookingSummary();
      if (_currentWizardStep === 1) {
        setTimeout(() => {
          changeWizardStep(2, 'next');
        }, 150);
      }
    }
  });
}

function closeBookingModal() {
  if (modal) modal.classList.remove('active');

  // reset policy checkbox & close policy overlay if open
  const policyModal = document.getElementById('customer-policy-modal');
  if (policyModal) policyModal.classList.remove('active');

  const agreeCheckbox = document.getElementById('booking-agree-policy');
  if (agreeCheckbox) agreeCheckbox.checked = false;

  document.body.style.overflow = '';
}

if (closeBtn) closeBtn.addEventListener('click', closeBookingModal);
if (successCloseBtn) successCloseBtn.addEventListener('click', closeBookingModal);

// Close modal when clicking outside content
if (modal) {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      closeBookingModal();
    }
  });
}

// Step 4 micro-interactions
const editPencil = document.getElementById('verify-edit-pencil');
if (editPencil) {
  editPencil.addEventListener('click', () => {
    changeWizardStep(3, 'back');
  });
}

const addMoreBtn = document.getElementById('verify-add-more-btn');
if (addMoreBtn) {
  addMoreBtn.addEventListener('click', () => {
    changeWizardStep(1, 'back');
  });
}

const couponLink = document.getElementById('verify-coupon-link');
if (couponLink) {
  couponLink.addEventListener('click', (e) => {
    e.preventDefault();
    const code = prompt("Enter your Coupon Code:");
    const couponMsg = document.getElementById('coupon-validation-msg');
    if (couponMsg) {
      couponMsg.textContent = '';
      couponMsg.style.display = 'none';
    }
    if (code) {
      if (couponMsg) {
        couponMsg.textContent = `Coupon "${code}" applied! (Discount applied on WhatsApp)`;
        couponMsg.style.color = '#008080';
        couponMsg.style.display = 'block';
      }
    }
  });
}

// Customer Policy Modal Logic
const policyModal = document.getElementById('customer-policy-modal');
const policyLink = document.getElementById('policy-link');
const policyCloseBtn = document.getElementById('policy-modal-close-btn');
const policyAgreeBtn = document.getElementById('policy-modal-agree-btn');

if (policyLink && policyModal) {
  // policyLink navigates natively to customer.html in a new tab (via target="_blank")
}

if (policyCloseBtn && policyModal) {
  policyCloseBtn.addEventListener('click', () => {
    policyModal.classList.remove('active');
  });
}

if (policyAgreeBtn && policyModal) {
  policyAgreeBtn.addEventListener('click', () => {
    const agreeCheckbox = document.getElementById('booking-agree-policy');
    if (agreeCheckbox) {
      agreeCheckbox.checked = true;
    }
    policyModal.classList.remove('active');
  });
}

if (policyModal) {
  policyModal.addEventListener('click', (e) => {
    if (e.target === policyModal) {
      policyModal.classList.remove('active');
    }
  });
}

// Multi-step modal triggers temporarily disconnected in favor of direct WhatsApp booking links.
// Only elements keeping [data-open-booking] (if any are added back) will open the modal.
document.querySelectorAll('[data-open-booking]').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    openBookingModal("");
  });
});

if (bookingForm) {
  // Handle Form Submission
  bookingForm.addEventListener('submit', (e) => {
    e.preventDefault();

    // Clear any previous submit validation message
    const step3Val = document.getElementById('step3-validation-msg');
    if (step3Val) step3Val.textContent = '';

    // Validate policy checkbox
    const agreeCheckbox = document.getElementById('booking-agree-policy');
    if (agreeCheckbox && !agreeCheckbox.checked) {
      if (step3Val) step3Val.textContent = "Please agree to the Customer Policy before submitting.";
      return;
    }

    // ─── Security: Honeypot check ───
    const honeypot = document.getElementById('booking-website');
    if (honeypot && honeypot.value) {
      formContainer.style.display = 'none';
      successContainer.classList.add('active');
      document.getElementById('success-whatsapp-btn').href = '#';
      return;
    }

    // ─── Security: Timing guard ───
    if (_modalOpenTime && (Date.now() - _modalOpenTime < _sc.minFormTimeMs)) {
      if (step3Val) step3Val.textContent = 'Please take a moment to review your details before submitting.';
      return;
    }

    // ─── Security: Rate limiting ───
    if (!_checkRateLimit()) {
      if (step3Val) step3Val.textContent = "You've submitted multiple bookings recently. Please wait a few minutes before trying again.";
      return;
    }

    // Extract and sanitize values
    const selectedPlan = _sanitize(planInput.value, 100);
    const fullName = _sanitize(document.getElementById('booking-name').value, 100);
    const phone = document.getElementById('booking-phone').value.trim();
    const location = _sanitize(document.getElementById('booking-location').value, 200);
    const preferredDate = _sanitize(document.getElementById('booking-date-display').value, 50);
    const schedule = _sanitize(document.getElementById('booking-schedule').value, 100);
    const preferredDays = _sanitize((document.getElementById('booking-preferred-days')?.value || '').replace(/,/g, ' &'), 80);
    const suppliesMode = selectedSuppliesMode();
    const suppliesLabel = suppliesMode === 'cleanse' ? 'Cleanse supplies (included)' : 'Using my own products';
    const preferences = _sanitize(document.getElementById('booking-preferences').value || 'None', 1000) || 'None';

    // ─── Security: Input validation ───
    if (fullName.length < 2) {
      if (step3Val) step3Val.textContent = 'Please enter a valid name (at least 2 characters).';
      return;
    }
    if (!_validatePhone(phone)) {
      if (step3Val) step3Val.textContent = 'Please enter a valid WhatsApp number (7-15 digits).';
      return;
    }
    const areaSelect = document.getElementById('booking-area');
    if (areaSelect && !areaSelect.value) {
      if (step3Val) step3Val.textContent = 'Please select your estate or area.';
      return;
    }
    if (location.length < 3) {
      if (step3Val) step3Val.textContent = 'Please enter your house address & landmark.';
      return;
    }

    const sanitizedPhone = phone.replace(/[^\d\s+\-()]/g, '');
    const area = areaSelect && areaSelect.selectedIndex > 0
      ? _sanitize(areaSelect.options[areaSelect.selectedIndex].text, 50)
      : 'Not specified';

    // Calculate pricing details from the canonical matrix.
    const waPrice = currentPlanPrice();
    const bedrooms = waPrice ? waPrice.bedrooms : (currentBedrooms() || 2);
    const homeText = `${bedrooms} Bedroom`;

    let waMessage = '';
    if (waPrice && waPrice.freq === 'ONE_TIME') {
      // Template B: Single Visit Clean
      waMessage =
        `Hi Cleanse! I'd like to book a single visit clean.\n\n` +
        `*Service:* One-Off Regular Clean\n` +
        `*Home Size:* ${homeText}\n` +
        `*Preferred Date:* ${preferredDate}\n` +
        `*Time Window:* ${schedule}\n` +
        `*Supplies:* ${suppliesLabel}\n\n` +
        `*Name:* ${fullName}\n` +
        `*Phone:* ${sanitizedPhone}\n` +
        `*Area:* ${area}\n` +
        `*Address:* ${location}\n` +
        `*Notes:* ${preferences}\n\n` +
        `*Total:* ${nairaFmt(waPrice.total)} (paid in full upon confirmation)\n\n` +
        `Please confirm availability so I can book my slot.`;
    } else {
      // Template A: Monthly Plan (Once a Week or Twice a Week)
      const fullTotal = waPrice ? waPrice.total : 0;
      const halfTotal = Math.round(fullTotal / 2);
      const afterVisit = waPrice && waPrice.visits === 4 ? 2 : 4;
      const planLabel = waPrice && waPrice.freq === 'WEEKLY'
        ? 'Once a Week (4 visits/mo)'
        : 'Twice a Week (8 visits/mo)';

      waMessage =
        `Hi Cleanse! I'd like to start a monthly cleaning plan.\n\n` +
        `*Plan:* ${planLabel}\n` +
        `*Home Size:* ${homeText}\n` +
        `*Preferred Days:* ${preferredDays || 'Flexible'}\n` +
        `*Time Window:* ${schedule}\n` +
        `*Start Date:* ${preferredDate}\n` +
        `*Supplies:* ${suppliesLabel}\n\n` +
        `*Name:* ${fullName}\n` +
        `*Phone:* ${sanitizedPhone}\n` +
        `*Area:* ${area}\n` +
        `*Address:* ${location}\n` +
        `*Notes:* ${preferences}\n\n` +
        `*Month 1 Trust Split:* ${nairaFmt(halfTotal)} upfront to start (${nairaFmt(halfTotal)} balance after visit ${afterVisit}) | Full rate: ${nairaFmt(fullTotal)}/mo\n\n` +
        `Please confirm availability so I can lock in my start date.`;
    }

    const whatsappUrl = _getWaUrl(waMessage);

    _trackEvent('booking_submitted', {
      plan_name: selectedPlan,
      home_type: homeText,
      frequency: waPrice ? waPrice.freq : 'CUSTOM',
      value: waPrice ? waPrice.total : 0,
      currency: 'NGN',
      area: area,
    });

    // Set the WhatsApp link on the thank you page
    document.getElementById('success-whatsapp-btn').href = whatsappUrl;

    // Immediately open WhatsApp URL in a new window/tab
    window.open(whatsappUrl, '_blank');

    // Clear saved session state so a new booking starts fresh
    sessionStorage.removeItem('cleanse_booking_state');

    // Transition modal to success view
    transitionModalSize(() => {
      formContainer.style.display = 'none';
      successContainer.classList.add('active');
      const content = document.querySelector('.booking-modal-content');
      if (content) {
        content.classList.remove('verify-step-active');
        content.classList.remove('mobile-show-summary');
        content.classList.add('confirmed');
      }
    });
  });
}

// Custom Pricing Modal Logic for >4 Bedrooms
const customPricingLink = document.getElementById('custom-bedrooms-link');
const customModal = document.getElementById('custom-bedrooms-modal');
const customCloseBtn = document.getElementById('custom-modal-close-btn');
const customSubmitBtn = document.getElementById('custom-bedrooms-submit-btn');
const customInput = document.getElementById('custom-bedrooms-count');

if (customPricingLink) {
  customPricingLink.addEventListener('click', (e) => {
    e.preventDefault();
    customModal.classList.add('active');
    document.body.style.overflow = 'hidden';
  });
}

if (customCloseBtn) {
  customCloseBtn.addEventListener('click', () => {
    customModal.classList.remove('active');
    document.body.style.overflow = '';
  });
}

// Close when clicking outside content
if (customModal) {
  customModal.addEventListener('click', (e) => {
    if (e.target === customModal) {
      customModal.classList.remove('active');
      document.body.style.overflow = '';
    }
  });
}

if (customSubmitBtn) {
  customSubmitBtn.addEventListener('click', () => {
    const numRooms = _sanitize(customInput.value, 10).replace(/[^\d]/g, '');
    if (numRooms && numRooms.trim() !== "") {
      customModal.classList.remove('active');
      document.body.style.overflow = '';
      openBookingModal(`${numRooms} Bedrooms · Custom Plan`);
    }
  });
}

// Specialized Services Modal Logic & Sliding Pill Indicator
const specModal = document.getElementById('specialized-services-modal');
const specLinks = document.querySelectorAll('[data-open-specialized]');
const specCloseBtn = document.getElementById('specialized-modal-close-btn');
const specTabs = document.querySelector('.spec-tabs');
const specTabBtns = document.querySelectorAll('.spec-tab-btn');
const specPanels = document.querySelectorAll('.spec-panel');

function positionSpecIndicator(animate) {
  if (!specTabs) return;
  let pill = specTabs.querySelector('.spec-tab-indicator');
  if (!pill) {
    pill = document.createElement('span');
    pill.className = 'spec-tab-indicator';
    pill.setAttribute('aria-hidden', 'true');
    specTabs.prepend(pill);
    specTabs.classList.add('has-indicator');
    animate = false;
  }
  const active = specTabs.querySelector('.spec-tab-btn.active');
  if (!active) return;
  pill.classList.toggle('no-anim', !animate);
  pill.style.width = active.offsetWidth + 'px';
  pill.style.transform = 'translateX(' + active.offsetLeft + 'px)';
  if (!animate) {
    void pill.offsetWidth;
    pill.classList.remove('no-anim');
  }
}

specLinks.forEach(link => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    if (specModal) {
      specModal.classList.add('active');
      document.body.style.overflow = 'hidden';
      // Snap pill into position once modal is visible
      requestAnimationFrame(() => {
        positionSpecIndicator(false);
      });
    }
  });
});

if (specCloseBtn && specModal) {
  specCloseBtn.addEventListener('click', () => {
    specModal.classList.remove('active');
    document.body.style.overflow = '';
  });
}

if (specModal) {
  specModal.addEventListener('click', (e) => {
    if (e.target === specModal) {
      specModal.classList.remove('active');
      document.body.style.overflow = '';
    }
  });
}

// Specialized modal tab switching
specTabBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.getAttribute('data-spec-tab');
    specTabBtns.forEach(b => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    specPanels.forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    const panel = document.getElementById('spec-panel-' + target);
    if (panel) panel.classList.add('active');
    // Glide the purple pill under the newly active button
    positionSpecIndicator(true);
  });
});

window.addEventListener('resize', () => {
  if (specModal && specModal.classList.contains('active')) {
    positionSpecIndicator(false);
  }
});

// ═══════════════════════════════════════
// PRICING SERVICE TABS (Regular / Deep / Move-in-out / Post-fumigation)
// ═══════════════════════════════════════
const svcTabs = document.querySelector('.svc-tabs');
const svcTabBtns = document.querySelectorAll('.svc-tab-btn');
const svcPanels = document.querySelectorAll('.svc-panel');

// Same gliding pill as the size picker; uses x and y so it still works when
// the tabs wrap into two rows on phones.
function positionSvcIndicator(animate) {
  if (!svcTabs) return;
  let pill = svcTabs.querySelector('.svc-tab-indicator');
  if (!pill) {
    pill = document.createElement('span');
    pill.className = 'svc-tab-indicator';
    pill.setAttribute('aria-hidden', 'true');
    svcTabs.prepend(pill);
    svcTabs.classList.add('has-indicator');
    animate = false;
  }
  const active = svcTabs.querySelector('.svc-tab-btn.active');
  if (!active) return;
  pill.classList.toggle('no-anim', !animate);
  pill.style.width = active.offsetWidth + 'px';
  pill.style.height = active.offsetHeight + 'px';
  pill.style.transform = 'translate(' + active.offsetLeft + 'px, ' + active.offsetTop + 'px)';
  if (!animate) {
    void pill.offsetWidth;
    pill.classList.remove('no-anim');
  }
}

function selectSvcTab(name, animate, focus) {
  const btn = document.querySelector('.svc-tab-btn[data-svc-tab="' + name + '"]');
  if (!btn) return false;
  svcTabBtns.forEach(b => {
    const on = b === btn;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
  });
  svcPanels.forEach(p => {
    const on = p.id === 'svc-panel-' + name;
    p.classList.toggle('active', on);
    p.hidden = !on;
  });
  if (focus) btn.focus();
  positionSvcIndicator(animate);
  return true;
}

if (svcTabs) {
  svcTabBtns.forEach(btn => {
    btn.addEventListener('click', () => selectSvcTab(btn.getAttribute('data-svc-tab'), true));
  });
  // Arrow keys move between tabs (WAI-ARIA tabs pattern)
  svcTabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const list = Array.from(svcTabBtns);
    const i = list.findIndex(b => b.classList.contains('active'));
    const next = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
    e.preventDefault();
    selectSvcTab(next.getAttribute('data-svc-tab'), true, true);
  });

  // Deep links: /#deep-cleaning, /#move-in-move-out-cleaning, /#post-fumigation-cleaning
  const svcHashes = {
    '#regular-cleaning': 'regular',
    '#deep-cleaning': 'deep',
    '#move-in-move-out-cleaning': 'move',
    '#post-fumigation-cleaning': 'fumigation'
  };
  function applySvcHash() {
    const name = svcHashes[window.location.hash];
    if (name && selectSvcTab(name, false)) {
      const pricing = document.getElementById('pricing');
      if (pricing) pricing.scrollIntoView();
    }
  }
  window.addEventListener('hashchange', applySvcHash);
  applySvcHash();

  positionSvcIndicator(false);
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => positionSvcIndicator(false)).observe(svcTabs);
  } else {
    window.addEventListener('resize', () => positionSvcIndicator(false));
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => positionSvcIndicator(false));
  }
}

// Clear step3 / step4 validation errors on input changes
['booking-name', 'booking-email', 'booking-phone', 'booking-location', 'booking-agree-policy'].forEach(id => {
  const el = document.getElementById(id);
  if (el) {
    const clearMsg = () => {
      const step3ValMsg = document.getElementById('step3-validation-msg');
      if (step3ValMsg) step3ValMsg.textContent = '';
      const step4ValMsg = document.getElementById('step4-validation-msg');
      if (step4ValMsg) step4ValMsg.textContent = '';
    };
    el.addEventListener('input', clearMsg);
    el.addEventListener('change', clearMsg);
  }
});

// ═══════════════════════════════════════
// UX ENHANCEMENTS & PERSISTENCE MODULE
// ═══════════════════════════════════════

function validateStep3Field(id, validatorFn, errorMsg) {
  const el = document.getElementById(id);
  if (!el) return false;
  const formGroup = el.closest('.form-group');
  if (!formGroup) return false;
  const errorEl = formGroup.querySelector('.field-error-msg');
  const val = el.value.trim();

  // Clear states
  formGroup.classList.remove('invalid', 'valid');
  if (errorEl) errorEl.textContent = '';

  if (el.required && !val) {
    formGroup.classList.add('invalid');
    if (errorEl) errorEl.textContent = 'This field is required.';
    return false;
  }

  if (val && validatorFn && !validatorFn(val)) {
    formGroup.classList.add('invalid');
    if (errorEl) errorEl.textContent = errorMsg;
    return false;
  }

  formGroup.classList.add('valid');
  return true;
}

function runRealtimeValidation() {
  const nameInput = document.getElementById('booking-name');
  const emailInput = document.getElementById('booking-email');
  const phoneInput = document.getElementById('booking-phone');
  const locationInput = document.getElementById('booking-location');

  if (nameInput) {
    nameInput.addEventListener('input', () => {
      validateStep3Field('booking-name', (v) => v.length >= 2, 'Please enter at least 2 characters.');
    });
  }
  if (emailInput) {
    emailInput.addEventListener('input', () => {
      validateStep3Field('booking-email', _validateEmail, 'Please enter a valid email address.');
    });
  }
  if (phoneInput) {
    phoneInput.addEventListener('input', () => {
      validateStep3Field('booking-phone', _validatePhone, 'Please enter a valid phone number (7-15 digits).');
    });
  }
  if (locationInput) {
    locationInput.addEventListener('input', () => {
      validateStep3Field('booking-location', (v) => v.length > 0, 'This field is required.');
    });
  }
}

function saveSessionState() {
  const state = {
    plan: planInput.value || '',
    visits: visitsSelect.value || '',
    date: bookingDateInput.value || '',
    dateDisplay: document.getElementById('booking-date-display').value || '',
    schedule: bookingScheduleSelect.value || '',
    name: document.getElementById('booking-name').value || '',
    email: document.getElementById('booking-email').value || '',
    phone: document.getElementById('booking-phone').value || '',
    location: document.getElementById('booking-location').value || '',
    preferences: document.getElementById('booking-preferences').value || '',
    currentStep: _currentWizardStep || 1
  };
  sessionStorage.setItem('cleanse_booking_state', JSON.stringify(state));
}

function restoreSessionState(forcePlanName) {
  try {
    const raw = sessionStorage.getItem('cleanse_booking_state');
    if (!raw) return;
    const state = JSON.parse(raw);

    // Restore inputs
    if (state.name) document.getElementById('booking-name').value = state.name;
    if (state.email) document.getElementById('booking-email').value = state.email;
    if (state.phone) document.getElementById('booking-phone').value = state.phone;
    if (state.location) document.getElementById('booking-location').value = state.location;
    if (state.preferences) document.getElementById('booking-preferences').value = state.preferences;

    if (state.date) {
      bookingDateInput.value = state.date;
      const parts = state.date.split('-');
      if (parts.length === 3) {
        _selectedDateObject = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      }
    }
    if (state.dateDisplay) document.getElementById('booking-date-display').value = state.dateDisplay;
    if (state.schedule) bookingScheduleSelect.value = state.schedule;

    if (!forcePlanName) {
      if (state.plan) {
        let optionExists = Array.from(planInput.options).some(opt => opt.value === state.plan);
        if (!optionExists) {
          const tempOpt = document.createElement('option');
          tempOpt.value = state.plan;
          tempOpt.textContent = state.plan;
          planInput.appendChild(tempOpt);
        }
        planInput.value = state.plan;
      }
      if (state.visits) visitsSelect.value = state.visits;
      if (state.currentStep) _currentWizardStep = state.currentStep;
    } else {
      _currentWizardStep = isRoutinePlanLabel(forcePlanName) ? 2 : 1;
    }

    handlePlanChange();
    updateBookingSummary();
  } catch (e) {
    console.error('Error restoring session state:', e);
  }
}

function setupStep4InlineEditing() {
  const editPencil = document.getElementById('verify-edit-pencil');
  const viewState = document.getElementById('verify-customer-view-state');
  const editState = document.getElementById('verify-customer-edit-state');
  const inputName = document.getElementById('verify-input-name');
  const inputEmail = document.getElementById('verify-input-email');
  const saveBtn = document.getElementById('verify-save-btn');
  const cancelBtn = document.getElementById('verify-cancel-btn');

  if (editPencil && viewState && editState) {
    // Cloning to clear previous click listeners
    const newEditPencil = editPencil.cloneNode(true);
    editPencil.replaceWith(newEditPencil);

    newEditPencil.addEventListener('click', (e) => {
      e.preventDefault();
      viewState.style.display = 'none';
      editState.style.display = 'flex';
      if (inputName) inputName.value = document.getElementById('booking-name').value;
      if (inputEmail) inputEmail.value = document.getElementById('booking-email').value;
    });
  }

  if (saveBtn && viewState && editState) {
    saveBtn.addEventListener('click', (e) => {
      e.preventDefault();

      const nameVal = inputName.value.trim();
      const emailVal = inputEmail.value.trim();
      let isValid = true;

      inputName.classList.remove('invalid');
      inputEmail.classList.remove('invalid');

      if (nameVal.length < 2) {
        inputName.classList.add('invalid');
        isValid = false;
      }
      if (!_validateEmail(emailVal)) {
        inputEmail.classList.add('invalid');
        isValid = false;
      }

      if (!isValid) return;

      document.getElementById('booking-name').value = nameVal;
      document.getElementById('booking-email').value = emailVal;

      saveSessionState();
      updateVerifyStepDetails();

      viewState.style.display = 'flex';
      editState.style.display = 'none';
    });
  }

  if (cancelBtn && viewState && editState) {
    cancelBtn.addEventListener('click', (e) => {
      e.preventDefault();
      viewState.style.display = 'flex';
      editState.style.display = 'none';
    });
  }
}

// Safari/iOS outside-form submit workaround
function setupSafariFormSubmitWorkaround() {
  const mobileConfirmBtn = document.querySelector('.mobile-confirm-btn');
  if (mobileConfirmBtn) {
    mobileConfirmBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const bookingForm = document.getElementById('booking-plan-form');
      if (bookingForm) {
        const step4Val = document.getElementById('step4-validation-msg');
        if (step4Val) step4Val.textContent = '';

        if (typeof bookingForm.requestSubmit === 'function') {
          bookingForm.requestSubmit();
        } else {
          const submitEvent = new Event('submit', { cancelable: true, bubbles: true });
          bookingForm.dispatchEvent(submitEvent);
        }
      }
    });
  }
}

// Initialize all features on load
window.addEventListener('DOMContentLoaded', () => {
  runRealtimeValidation();
  setupStep4InlineEditing();
  setupSafariFormSubmitWorkaround();
  restoreSessionState();

  // Initialize testimonial slider & fetch live calendar/sheet availability
  initTestimonialSlider();
  syncAllAvailability(true);
  syncTestimonialsFromSpreadsheet();

  // Periodically fetch updates every 5 minutes (300,000 ms)
  setInterval(() => {
    syncAllAvailability(true);
    syncTestimonialsFromSpreadsheet();
  }, 300000);

  // Watch inputs for autosave
  const persistFields = [
    'booking-selected-plan', 'booking-visits', 'booking-date',
    'booking-date-display', 'booking-schedule', 'booking-name',
    'booking-email', 'booking-phone', 'booking-location',
    'booking-preferences'
  ];
  persistFields.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', saveSessionState);
      el.addEventListener('change', saveSessionState);
    }
  });
});


// Waitlist Modal logic
const waitlistModal = document.getElementById('waitlist-modal');
const waitlistCloseBtn = document.getElementById('waitlist-modal-close-btn');
const waitlistSuccessCloseBtn = document.getElementById('waitlist-success-close-btn');
const waitlistFormContainer = document.getElementById('waitlist-form-container');
const waitlistSuccessContainer = document.getElementById('waitlist-success-container');
const waitlistForm = document.getElementById('waitlist-form');

const waitlistAreaSelect = document.getElementById('waitlist-area');
const waitlistAreaOtherInput = document.getElementById('waitlist-area-other');

let _waitlistModalOpenTime = 0;

function openWaitlistModal() {
  _waitlistModalOpenTime = Date.now();
  if (waitlistFormContainer) waitlistFormContainer.style.display = 'flex';
  if (waitlistSuccessContainer) {
    waitlistSuccessContainer.style.display = 'none';
    waitlistSuccessContainer.classList.remove('active');
  }
  if (waitlistAreaSelect && waitlistAreaOtherInput) {
    waitlistAreaSelect.style.display = 'block';
    waitlistAreaSelect.value = '';
    waitlistAreaOtherInput.style.display = 'none';
    waitlistAreaOtherInput.value = '';
    waitlistAreaOtherInput.required = false;
  }
  if (waitlistModal) {
    waitlistModal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }
}

function closeWaitlistModal() {
  if (waitlistModal) {
    waitlistModal.classList.remove('active');
    document.body.style.overflow = '';
  }
  sessionStorage.setItem('waitlist_popup_dismissed', 'true');
}

if (waitlistCloseBtn) waitlistCloseBtn.addEventListener('click', closeWaitlistModal);
if (waitlistSuccessCloseBtn) waitlistSuccessCloseBtn.addEventListener('click', closeWaitlistModal);

if (waitlistModal) {
  waitlistModal.addEventListener('click', (e) => {
    if (e.target === waitlistModal) {
      closeWaitlistModal();
    }
  });
}

if (waitlistAreaSelect && waitlistAreaOtherInput) {
  waitlistAreaSelect.addEventListener('change', () => {
    if (waitlistAreaSelect.value === 'Other') {
      waitlistAreaSelect.style.display = 'none';
      waitlistAreaOtherInput.style.display = 'block';
      waitlistAreaOtherInput.required = true;
      waitlistAreaOtherInput.focus();
    }
  });
}

if (waitlistForm) {
  waitlistForm.addEventListener('submit', (e) => {
    e.preventDefault();

    const valMsg = document.getElementById('waitlist-validation-msg');
    if (valMsg) valMsg.textContent = '';

    const honeypot = document.getElementById('waitlist-website');
    if (honeypot && honeypot.value) {
      // Bot detected
      if (waitlistFormContainer) waitlistFormContainer.style.display = 'none';
      if (waitlistSuccessContainer) {
        waitlistSuccessContainer.style.display = 'flex';
        waitlistSuccessContainer.classList.add('active');
      }
      return;
    }

    if (_waitlistModalOpenTime && (Date.now() - _waitlistModalOpenTime < 2000)) {
      if (valMsg) valMsg.textContent = 'Please take a moment to review your details before submitting.';
      return;
    }

    const name = _sanitize(document.getElementById('waitlist-name').value, 100);
    const phone = document.getElementById('waitlist-phone').value.trim();
    
    let area = "";
    if (waitlistAreaSelect && waitlistAreaSelect.style.display === 'none' && waitlistAreaOtherInput) {
      area = _sanitize(waitlistAreaOtherInput.value, 100);
    } else if (waitlistAreaSelect) {
      area = _sanitize(waitlistAreaSelect.value, 100);
    }

    if (name.length < 2) {
      if (valMsg) valMsg.textContent = 'Please enter a valid name (at least 2 characters).';
      return;
    }
    if (!_validatePhone(phone)) {
      if (valMsg) valMsg.textContent = 'Please enter a valid phone number (7-15 digits).';
      return;
    }
    if (!area || area.trim() === "") {
      if (valMsg) valMsg.textContent = 'Please specify your estate / area.';
      return;
    }

    // Save to local storage
    const waitlist = JSON.parse(localStorage.getItem('cleanse_waitlist_signups') || '[]');
    waitlist.push({ name, phone, area, timestamp: new Date().toISOString() });
    localStorage.setItem('cleanse_waitlist_signups', JSON.stringify(waitlist));

    sessionStorage.setItem('waitlist_popup_dismissed', 'true');
    if (waitlistFormContainer) waitlistFormContainer.style.display = 'none';
    if (waitlistSuccessContainer) {
      waitlistSuccessContainer.style.display = 'flex';
      waitlistSuccessContainer.classList.add('active');
    }
  });
}

// Clear waitlist validation errors on input changes
['waitlist-name', 'waitlist-phone', 'waitlist-area', 'waitlist-area-other'].forEach(id => {
  const el = document.getElementById(id);
  if (el) {
    const clearMsg = () => {
      const valMsg = document.getElementById('waitlist-validation-msg');
      if (valMsg) valMsg.textContent = '';
    };
    el.addEventListener('input', clearMsg);
    el.addEventListener('change', clearMsg);
  }
});

// Promotional Modal Logic for First-Time Users
let selectedPromoType = 'monthly';

window.addEventListener('DOMContentLoaded', () => {
  const promoModal = document.getElementById('promo-modal');
  const optOnetime = document.getElementById('promo-opt-onetime');
  const optMonthly = document.getElementById('promo-opt-monthly');

  if (optOnetime && optMonthly) {
    optOnetime.addEventListener('click', () => {
      selectedPromoType = 'onetime';
      optOnetime.style.border = '3px solid var(--deep-purple)';
      optOnetime.style.boxShadow = '4px 4px 0px var(--deep-purple)';
      optOnetime.querySelector('span').style.color = 'var(--deep-purple)';

      optMonthly.style.border = '2px solid var(--border)';
      optMonthly.style.boxShadow = 'none';
      optMonthly.querySelector('span').style.color = 'var(--mid-gray)';
    });

    optMonthly.addEventListener('click', () => {
      selectedPromoType = 'monthly';
      optMonthly.style.border = '3px solid var(--deep-purple)';
      optMonthly.style.boxShadow = '4px 4px 0px var(--deep-purple)';
      optMonthly.querySelector('span').style.color = 'var(--deep-purple)';

      optOnetime.style.border = '2px solid var(--border)';
      optOnetime.style.boxShadow = 'none';
      optOnetime.querySelector('span').style.color = 'var(--mid-gray)';
    });
  }
  const promoClaimBtn = document.getElementById('promo-claim-btn');
  const promoDeclineBtn = document.getElementById('promo-decline-btn');
  const promoCloseBtn = document.getElementById('promo-close-btn');

  // Allow forcing the promo modal display via URL query parameters for testing/review
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('force_promo') || urlParams.has('forcePromo') || urlParams.has('promo')) {
    localStorage.removeItem('cleanse_promo_dismissed');
    sessionStorage.removeItem('cleanse_promo_dismissed');
  }

  // Check if user has already seen/dismissed the promo (check both localStorage and sessionStorage)
  const hasSeenPromo = localStorage.getItem('cleanse_promo_dismissed') || sessionStorage.getItem('cleanse_promo_dismissed');

  if (!hasSeenPromo && promoModal) {
    // Show immediately after 2 seconds of being on the website with clean ease-in transition
    setTimeout(() => {
      promoModal.classList.add('active');
      document.body.style.overflow = 'hidden'; // Disable background scrolling
    }, 2000);
  }

  function dismissPromo(claim) {
    if (promoModal) {
      promoModal.classList.remove('active');
      document.body.style.overflow = ''; // Restore background scrolling
    }
    localStorage.setItem('cleanse_promo_dismissed', 'true');
    sessionStorage.setItem('cleanse_promo_dismissed', 'true');
    if (claim) {
      isPromoApplied = true;
      localStorage.setItem('cleanse_promo_applied', 'true');
      
      // Update homepage pricing cards and booking steps instantly
      updatePricing();
      updateFrequencyCards();
      updateBookingSummary();

      // Automatically launch the booking modal at Step 1 (Size selection)
      // Since isPromoApplied is true and selectedPromoType is set, it will auto-default
      // to the correct plan type (Routine Cleaning or Pay Per Visit) on Step 2.
      openBookingModal("");
      isPromoFlow = true; // Mark as promotional flow for back navigation
    }
  }

  if (promoClaimBtn) {
    promoClaimBtn.addEventListener('click', () => dismissPromo(true));
  }
  if (promoCloseBtn) {
    promoCloseBtn.addEventListener('click', () => dismissPromo(false));
  }

  // Close promo modal when clicking outside the card content (backdrop click)
  if (promoModal) {
    promoModal.addEventListener('click', (e) => {
      if (e.target === promoModal) {
        dismissPromo(false);
      }
    });
  }

  const triggerPromoBtn = document.getElementById('trigger-promo-btn');
  if (triggerPromoBtn) {
    triggerPromoBtn.addEventListener('click', () => {
      if (promoModal) {
        promoModal.style.display = 'flex';
        promoModal.classList.add('active');
      }
    });
  }

  // Listen for active team updates from Admin Panel
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === 'cleanse_active_teams') {
      if (typeof renderCalendar === 'function') renderCalendar();
    }
  });
});

// ═══════════════════════════════════════
// CONTINUOUS HERO SLIDESHOW
// ═══════════════════════════════════════
function initHeroSlideshow() {
  const track = document.getElementById('hero-slides-track');
  const container = document.getElementById('hero-slideshow');
  const dots = document.querySelectorAll('#hero-slide-indicators .hero-dot');
  if (!track || !container) return;

  let currentIndex = 0;
  const totalSlides = 6; // 3 originals + 3 continuous clones
  const realCount = 3;
  const intervalMs = 4500;
  let timer = null;
  let isTransitioning = false;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function updateDots(activeRealIndex) {
    dots.forEach((dot, idx) => {
      if (idx === activeRealIndex) {
        dot.classList.add('active');
        dot.setAttribute('aria-current', 'true');
      } else {
        dot.classList.remove('active');
        dot.removeAttribute('aria-current');
      }
    });
  }

  function goToSlide(index, animate = true) {
    // Reduced motion disables the CSS transition, so transitionend never fires: jump straight to the real slide
    if (reduceMotion.matches) {
      animate = false;
      index = index % realCount;
    }
    if (!animate) {
      track.classList.add('no-anim');
    } else {
      track.classList.remove('no-anim');
      isTransitioning = true;
    }

    const offsetPct = -(index * (100 / totalSlides));
    track.style.transform = `translate3d(${offsetPct}%, 0, 0)`;

    if (!animate) {
      void track.offsetHeight; // Force reflow to commit instant jump
      track.classList.remove('no-anim');
    }

    currentIndex = index;
    updateDots(index % realCount);
  }

  function nextSlide() {
    if (isTransitioning) return;
    goToSlide(currentIndex + 1, true);
  }

  track.addEventListener('transitionend', (e) => {
    if (e.target !== track || e.propertyName !== 'transform') return;
    isTransitioning = false;
    // Seamless continuous loop: when reaching clone at index 2, snap to index 0 without animation
    if (currentIndex >= realCount) {
      goToSlide(currentIndex % realCount, false);
    }
  });

  function startAutoplay() {
    stopAutoplay();
    timer = setInterval(nextSlide, intervalMs);
  }

  function stopAutoplay() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  dots.forEach((dot) => {
    dot.addEventListener('click', () => {
      const target = parseInt(dot.getAttribute('data-slide'), 10);
      if (isNaN(target) || isTransitioning) return;
      goToSlide(target, true);
      startAutoplay();
    });
  });

  container.addEventListener('mouseenter', stopAutoplay);
  container.addEventListener('mouseleave', startAutoplay);
  container.addEventListener('touchstart', stopAutoplay, { passive: true });
  container.addEventListener('touchend', startAutoplay, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopAutoplay();
    } else {
      startAutoplay();
    }
  });

  startAutoplay();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initHeroSlideshow);
} else {
  initHeroSlideshow();
}


// ═══════════════════════════════════════
// SLOW ZOOM REVEAL FOR IMAGES
// ═══════════════════════════════════════
(function () {
  var imgs = document.querySelectorAll('.img-zoom');
  if (!imgs.length) return;
  if (!('IntersectionObserver' in window)) {
    imgs.forEach(function (img) { img.classList.add('is-visible'); });
    return;
  }
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15 });
  imgs.forEach(function (img) { observer.observe(img); });
})();
