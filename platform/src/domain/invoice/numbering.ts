/**
 * Invoice numbering helpers.
 * Computes the next sequential CLN-XXX number from active saved invoices so
 * failed inserts or deleted trailing drafts never leave gaps in numbering.
 */

const CLN_NUM_RE = /^CLN-(\d+)$/i;

export function parseInvoiceNumber(value: unknown): number | null {
  const m = String(value ?? "").trim().match(CLN_NUM_RE);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function formatInvoiceNumber(n: number): string {
  const safe = Math.max(1, Math.floor(n));
  return `CLN-${safe < 1000 ? String(safe).padStart(3, "0") : String(safe)}`;
}

/**
 * Returns the next sequential invoice number after the highest existing
 * `CLN-<n>` number, falling back to `minStart` (default 2, since CLN-001 was
 * issued by hand) when no saved invoices exist.
 */
export function nextSequentialInvoiceNumber(
  existingNumbers: Iterable<unknown>,
  minStart = 2
): string {
  let maxNum = minStart - 1;
  for (const raw of existingNumbers) {
    const n = parseInvoiceNumber(raw);
    if (n !== null && n > maxNum) maxNum = n;
  }
  return formatInvoiceNumber(maxNum + 1);
}
