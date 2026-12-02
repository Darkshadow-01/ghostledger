#!/usr/bin/env node
/**
 * Stamp Subresource Integrity on the built entry document.
 *
 * Vite has no first-party SRI, and the app ships one entry script plus one stylesheet.
 * Assets are same-origin under `script-src 'self'`, so this is not a CDN defence: it
 * detects a swapped or corrupted build artifact before a browser executes it.
 *
 * Usage: node scripts/sri.mjs [distDir]   (exits non-zero if anything is left unsigned)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] ?? 'dist';
const htmlPath = path.join(root, 'index.html');
if (!fs.existsSync(htmlPath)) {
  console.error(`sri: ${htmlPath} missing — run vite build first`);
  process.exit(1);
}

const localAsset = (tag) => {
  const src = /\bsrc="([^"]+)"/i.exec(tag)?.[1];
  if (src) return src;
  if (!/\brel="stylesheet"/i.test(tag)) return null;
  return /\bhref="([^"]+)"/i.exec(tag)?.[1] ?? null;
};

let stamped = 0;
let localAssets = 0;
let failures = 0;

const html = fs.readFileSync(htmlPath, 'utf8').replace(/<(script|link)\b[^>]*>/gi, (tag) => {
  const src = localAsset(tag);
  if (!src || !src.startsWith('/')) return tag;
  localAssets += 1;
  if (/\bintegrity=/.test(tag)) return tag;

  const file = path.join(root, src.split('?')[0].replace(/^\//, ''));
  if (!fs.existsSync(file)) {
    console.error(`sri: asset referenced but missing: ${src}`);
    failures += 1;
    return tag;
  }

  const digest = crypto.createHash('sha384').update(fs.readFileSync(file)).digest('base64');
  stamped += 1;
  return tag.replace(/\s*\/?>$/, (end) => ` integrity="sha384-${digest}"${end}`);
});

if (failures > 0) process.exit(1);
if (localAssets === 0) {
  console.error('sri: no local assets found — build output changed shape?');
  process.exit(1);
}

if (stamped > 0) fs.writeFileSync(htmlPath, html);
console.log(
  stamped > 0
    ? `sri: stamped ${stamped} asset(s) in ${htmlPath}`
    : `sri: all ${localAssets} local asset(s) already signed`
);
