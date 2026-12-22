// Checks ddgd.json, the file the hub (dandoesgamedev.github.io) reads to make this game's card.
// Run: node scripts/validate-manifest.mjs
import { readFileSync } from 'node:fs';

const STATUSES = ['live', 'wip', 'hidden'];
const errors = [];
let m;

try {
  m = JSON.parse(readFileSync('ddgd.json', 'utf8'));
} catch (e) {
  console.error(`ddgd.json: ${e.message}`);
  process.exit(1);
}

for (const key of ['title', 'tag', 'detail']) {
  if (typeof m[key] !== 'string' || !m[key].trim()) errors.push(`"${key}" must be a non-empty string`);
}
if (!STATUSES.includes(m.status)) errors.push(`"status" must be one of ${STATUSES.join(', ')}`);
if (typeof m.version !== 'string' || !/^\d+\.\d+(\.\d+)?$/.test(m.version)) errors.push('"version" must be a string like "1.0" or "0.2.1" (no leading v)');
else if (m.status === 'live' && parseInt(m.version, 10) < 1) errors.push('"version" must be 1.0 or above when "status" is "live"');
if (m.order !== undefined && typeof m.order !== 'number') errors.push('"order" must be a number');
if (m.url !== undefined && !/^https:\/\//.test(m.url)) errors.push('"url" must start with https://');
if (m.detail && m.detail.length > 140) errors.push('"detail" is over 140 characters (the card will overflow)');

if (errors.length) {
  errors.forEach(e => console.error(`ddgd.json: ${e}`));
  process.exit(1);
}
console.log(`ddgd.json OK: ${m.title} v${m.version} (${m.status})`);
