// Step 5b: replace already-applied JPG photos with their WebP copies (same position) in the dashboard
// (access.sqlite product_images) and website CSV (image-overrides.json), and list the WebP ids in
// product-sheet/data/webp-ids.json so the CSV links end with #.webp. Backs up all three first. Dry run unless --apply.
// Needs: <jpg>.ids.json and <webp>.ids.json from drive-ids.mjs; webp manifest items = { code, src: <jpg out>, out: <webp out> }.
// Usage: node tools/product-images/swap-webp.mjs test-results/x-manifest.json test-results/x-webp-manifest.json [--apply]
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { appDb, OVERRIDES } from './lib.mjs';

const [jpgManifest, webpManifest] = process.argv.slice(2).filter(a => a !== '--apply');
const apply = process.argv.includes('--apply');
if (!jpgManifest || !webpManifest) throw new Error('usage: swap-webp.mjs <jpg-manifest> <webp-manifest> [--apply]');
const WEBP_IDS = 'product-sheet/data/webp-ids.json';
const key = p => p.split('/').slice(-2).join('/');
const jpgIds = JSON.parse(readFileSync(jpgManifest.replace(/\.json$/, '.ids.json'), 'utf8'));
const webpIds = JSON.parse(readFileSync(webpManifest.replace(/\.json$/, '.ids.json'), 'utf8'));
const map = {}; // jpg id -> webp id
for (const it of JSON.parse(readFileSync(webpManifest, 'utf8'))) {
  const from = jpgIds[key(it.src)], to = webpIds[key(it.out)];
  if (!from || !to) throw new Error('missing Drive id (run drive-ids.mjs --save): ' + (from ? it.out : it.src));
  map[from] = to;
}
const swap = id => map[id] || id;
const overrides = JSON.parse(readFileSync(OVERRIDES, 'utf8'));
const webpList = JSON.parse(readFileSync(WEBP_IDS, 'utf8'));
const db = appDb(false);
const now = new Date().toISOString(), stamp = now.replace(/[:.]/g, '-');
let dash = 0, csv = 0;
if (apply) {
  db.exec(`VACUUM INTO 'data/backups/access-before-webp-${stamp}.sqlite'`);
  copyFileSync(OVERRIDES, `data/backups/image-overrides-before-webp-${stamp}.json`);
  copyFileSync(WEBP_IDS, `data/backups/webp-ids-before-${stamp}.json`);
  db.exec('BEGIN');
}
try {
  for (const row of db.prepare('SELECT code, links_json FROM product_images').all()) {
    const links = JSON.parse(row.links_json);
    const next = links.map(l => l.replace(/[-\w]{25,}/, swap));
    if (next.join() !== links.join()) {
      dash++;
      if (apply) db.prepare('UPDATE product_images SET links_json=?, updated_at=? WHERE code=?').run(JSON.stringify(next), now, row.code);
    }
  }
  for (const o of Object.values(overrides)) {
    if (!Array.isArray(o.images) || !o.images.some(id => map[id])) continue;
    o.images = o.images.map(swap); o.updatedAt = now; csv++;
  }
  const list = [...new Set([...webpList, ...Object.values(map)])];
  if (apply) { db.exec('COMMIT'); writeFileSync(OVERRIDES, JSON.stringify(overrides, null, 2)); writeFileSync(WEBP_IDS, JSON.stringify(list, null, 4)); }
} catch (e) { if (apply) db.exec('ROLLBACK'); throw e; }
console.log(`${Object.keys(map).length} รูป → WebP | แดชบอร์ด ${dash} รหัส | CSV ${csv} รหัส ${apply ? '(บันทึกแล้ว)' : '(ทดลอง — เพิ่ม --apply เพื่อบันทึก)'}`);
