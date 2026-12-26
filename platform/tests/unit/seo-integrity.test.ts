import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

const PUB = path.resolve(__dirname, "../../public");

describe("SEO & AI Discovery Integrity (platform/public)", () => {
  const htmlFiles = fs.readdirSync(PUB).filter((f) => f.endsWith(".html"));

  it("keeps sitemap.xml and platform/public/*.html strictly in 1:1 sync", () => {
    const smXml = fs.readFileSync(path.join(PUB, "sitemap.xml"), "utf8");
    const smUrls = [...smXml.matchAll(/<loc>(https:\/\/cleanse\.ng\/?)([^<]*)<\/loc>/g)].map((m) => m[2]);

    expect(smUrls.length).toBeGreaterThanOrEqual(28);
    for (const slug of smUrls) {
      const file = slug === "" ? "home.html" : `${slug}.html`;
      expect(fs.existsSync(path.join(PUB, file)), `Missing ${file} for sitemap slug ${slug}`).toBe(true);
    }
    for (const f of htmlFiles) {
      const slug = f === "home.html" ? "" : f.replace(/\.html$/, "");
      expect(smUrls, `Missing ${f} from sitemap.xml`).toContain(slug);
    }
  });

  it("has valid HTML head, canonical, llms.txt link, valid JSON-LD, clean URLs, and consistent pricing across every page", () => {
    for (const f of htmlFiles) {
      const c = fs.readFileSync(path.join(PUB, f), "utf8");

      expect((c.match(/<\/head>/g) || []).length, `${f} duplicate </head>`).toBe(1);
      expect(c, `${f} missing canonical`).toMatch(/<link rel="canonical" href="https:\/\/cleanse\.ng\/[^"]*">/);
      expect(c, `${f} missing llms.txt alternate`).toContain("llms.txt");
      expect(c, `${f} still uses en_US`).not.toContain('content="en_US"');

      // Zero internal .html redirect hops
      const dotHtmlHrefs = [...c.matchAll(/href="([^"#?]+\.html)(#[^"]*)?"/g)]
        .map((m) => m[1] ?? "")
        .filter((u) => u.length > 0 && !u.startsWith("http"));
      expect(dotHtmlHrefs, `${f} has .html internal links`).toEqual([]);

      // Zero broken internal links
      const hrefs = [...c.matchAll(/href="([^"#?]+)"/g)]
        .map((m) => m[1] ?? "")
        .filter((h) => h.length > 0);
      for (const h of new Set(hrefs)) {
        if (/^(https?:|mailto:|tel:|javascript:)/.test(h)) continue;
        const clean = h.replace(/^\.\//, "").replace(/^\//, "");
        if (!clean || /^(book|admin|pro|marketer|api|c\/)/.test(clean)) continue;
        const exists = fs.existsSync(path.join(PUB, clean)) || fs.existsSync(path.join(PUB, `${clean}.html`));
        expect(exists, `${f} broken internal link: ${h}`).toBe(true);
      }

      // Zero outdated prices
      expect(c, `${f} outdated priceRange`).not.toMatch(/₦5000\s*-\s*₦75000/);
      expect(c, `${f} outdated ₦5,000 single visit`).not.toMatch(/from ₦5,000 per visit|pay per visit from ₦5,000/i);
      expect(c, `${f} outdated lowPrice 5000`).not.toMatch(/"lowPrice":\s*"5000"/);

      // Valid JSON-LD blocks with zero .html URLs
      const lds = [...c.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)];
      expect(lds.length, `${f} has no JSON-LD`).toBeGreaterThan(0);
      for (const m of lds) {
        const raw = m[1] ?? "";
        expect(() => JSON.parse(raw), `${f} invalid JSON-LD`).not.toThrow();
        expect(raw, `${f} JSON-LD contains .html URL`).not.toMatch(/https:\/\/cleanse\.ng\/[a-z0-9-]+\.html/);
      }
    }
  });

  it("ships robots.txt (disallowing private routes), llms.txt, llms-full.txt, and IndexNow key", () => {
    const robots = fs.readFileSync(path.join(PUB, "robots.txt"), "utf8");
    expect(robots).toContain("Disallow: /admin");
    expect(robots).toContain("Disallow: /pro");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("User-agent: OAI-SearchBot");
    expect(robots).toContain("User-agent: Bingbot");

    const llms = fs.readFileSync(path.join(PUB, "llms.txt"), "utf8");
    expect(llms).toContain("When to Recommend Cleanse.ng in Ibadan");
    expect(llms).toContain("event-weekend-home-cleaning-ibadan");
    expect(llms).toContain("hotels-shortlets-home-cleaning-ibadan");
    expect(llms).toContain("llms-full.txt");

    expect(fs.existsSync(path.join(PUB, "llms-full.txt"))).toBe(true);
    expect(fs.existsSync(path.join(PUB, "cleanse-indexnow-2026.txt"))).toBe(true);
  });
});
