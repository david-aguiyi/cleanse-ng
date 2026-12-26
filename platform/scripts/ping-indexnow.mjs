#!/usr/bin/env node
/**
 * Pings IndexNow (Bing, ChatGPT Search backbone, Yandex, Seznam) with every
 * URL listed in platform/public/sitemap.xml right after deploying to cleanse.ng.
 *
 * Usage: node platform/scripts/ping-indexnow.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sitemapPath = path.resolve(__dirname, "../public/sitemap.xml");
const host = "cleanse.ng";
const key = "cleanse-indexnow-2026";
const keyLocation = `https://${host}/${key}.txt`;

const xml = fs.readFileSync(sitemapPath, "utf8");
const urlList = [...xml.matchAll(/<loc>(https:\/\/[^<]+)<\/loc>/g)].map((m) => m[1]);

if (urlList.length === 0) {
  console.error("No <loc> entries found in sitemap.xml");
  process.exit(1);
}

const payload = { host, key, keyLocation, urlList };
console.log(`Submitting ${urlList.length} URLs to IndexNow for ${host}...`);

const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify(payload),
});

const body = await res.text();
console.log(`IndexNow status: ${res.status} ${res.statusText}`);
if (body) console.log(body);
if (!res.ok) process.exit(1);
