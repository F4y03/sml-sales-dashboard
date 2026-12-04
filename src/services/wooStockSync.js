// SML -> WooCommerce stock sync (one way). Reads ic_inventory.balance_qty (read-only pool) and sets
// stock_quantity on proplusaudio.com products whose SKU equals the SML code (case-insensitive).
// Rules (agreed with the owner 2026-12-04):
// - match by code only, never by name
// - SML balance NULL = unknown -> product is skipped (NULL stock != 0); negative -> 0 (shows "out of stock")
// - only products that already have "manage stock" on are updated; others are reported, not changed
// - WPML/WCML copies stock to the English translation, so only the default-language products are written
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const HOUR_MS = 3600000;
const BATCH = 100;

export async function loadSmlStock(pool) {
  const { rows } = await pool.query(
    `SELECT btrim(code) AS code, MAX(balance_qty)::float8 AS qty
       FROM ic_inventory
      WHERE COALESCE(btrim(code), '') <> ''
      GROUP BY btrim(code)`);
  const map = new Map();
  for (const r of rows) map.set(String(r.code).toUpperCase(), r.qty === null ? null : Number(r.qty));
  return map;
}

export async function loadWooProducts(woo, fields = 'id,sku,status,manage_stock,stock_quantity') {
  const out = [];
  for (let page = 1; ; page++) {
    const { data, totalPages } = await woo.wc('products', {
      query: { per_page: 100, page, status: 'any', lang: 'th', _fields: fields },
      timeout: 60000,
    });
    out.push(...(data || []));
    if (!data?.length || page >= (totalPages || page)) break;
  }
  return out;
}

// Pure: decide what to change. Returns { updates:[{id,sku,from,to}], counts, noMatch:[sku], unmanaged:[sku] }
export function planStockSync(products, sml) {
  const updates = [], noMatch = [], unmanaged = [], unknown = [];
  let same = 0;
  for (const p of products) {
    const sku = String(p.sku || '').trim();
    if (!sku || p.status === 'trash') continue;
    const key = sku.toUpperCase();
    if (!sml.has(key)) { if (p.status === 'publish') noMatch.push(sku); continue; }
    const qty = sml.get(key);
    if (qty === null || !Number.isFinite(qty)) { unknown.push(sku); continue; }
    if (!p.manage_stock) { unmanaged.push(sku); continue; }
    const to = Math.max(0, Math.floor(qty));
    if (p.stock_quantity === to) { same++; continue; }
    updates.push({ id: p.id, sku, from: p.stock_quantity, to });
  }
  return { updates, noMatch, unmanaged, unknown, counts: { products: products.length, same, update: updates.length, noMatch: noMatch.length, unmanaged: unmanaged.length, unknown: unknown.length } };
}

export async function runStockSync({ pool, woo, dryRun = false, log = console }) {
  const startedAt = new Date().toISOString();
  const [sml, products] = await Promise.all([loadSmlStock(pool), loadWooProducts(woo)]);
  const plan = planStockSync(products, sml);
  let written = 0;
  const failed = [];
  if (!dryRun) {
    for (let i = 0; i < plan.updates.length; i += BATCH) {
      const chunk = plan.updates.slice(i, i + BATCH);
      const { data } = await woo.wc('products/batch', { method: 'POST', query: { lang: 'th' }, body: { update: chunk.map(u => ({ id: u.id, stock_quantity: u.to })) }, timeout: 120000 });
      for (const r of data?.update || []) r?.error ? failed.push(r.id) : written++;
    }
  }
  const result = { startedAt, finishedAt: new Date().toISOString(), dryRun, smlCodes: sml.size, ...plan.counts, written, failed: failed.length, changes: plan.updates.slice(0, 500), noMatchSkus: plan.noMatch, unmanagedSkus: plan.unmanaged };
  log.log?.(`Woo stock sync${dryRun ? ' (dry run)' : ''}: ${plan.counts.update} to update, ${written} written, ${failed.length} failed, ${plan.counts.same} unchanged, ${plan.counts.noMatch} no SML code, ${plan.counts.unmanaged} stock not managed`);
  return result;
}

// Pure: every web product with a SKU next to its SML balance, for the Super Admin check page.
// state: same | differ (would be updated) | unmanaged | unknown (SML NULL) | nomatch (no SML code)
export function compareStock(products, sml) {
  const rows = [];
  for (const p of products) {
    const sku = String(p.sku || '').trim();
    if (!sku || p.status === 'trash') continue;
    const key = sku.toUpperCase();
    const has = sml.has(key), raw = has ? sml.get(key) : undefined;
    const known = has && raw !== null && Number.isFinite(raw);
    const target = known ? Math.max(0, Math.floor(raw)) : null;
    const state = !has ? 'nomatch' : !known ? 'unknown' : !p.manage_stock ? 'unmanaged' : p.stock_quantity === target ? 'same' : 'differ';
    rows.push({ id: p.id, sku, name: p.name || '', status: p.status, web: p.manage_stock ? p.stock_quantity : null, sml: known ? raw : null, target, state });
  }
  return rows;
}

// GET  /api/woo-stock-sync        -> last automatic run (status file)
// POST /api/woo-stock-sync/check  -> live read-only comparison (writes nothing anywhere)
export function installWooStockSyncRoutes(app, { pool, woo, statusFile, guard }) {
  app.get('/api/woo-stock-sync', guard, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    let last = null;
    try { last = JSON.parse(readFileSync(statusFile, 'utf8')); } catch {}
    res.json({ last, enabled: process.env.WOO_STOCK_SYNC !== '0' && woo.configured(), everyMinutes: Math.max(5, Number(process.env.WOO_STOCK_SYNC_MINUTES) || 60) });
  });
  let checking = null;
  app.post('/api/woo-stock-sync/check', guard, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      checking ||= (async () => {
        const [sml, products] = await Promise.all([loadSmlStock(pool), loadWooProducts(woo, 'id,sku,name,status,manage_stock,stock_quantity')]);
        return { checkedAt: new Date().toISOString(), rows: compareStock(products, sml) };
      })().finally(() => { checking = null; });
      res.json(await checking);
    } catch (error) {
      console.error('Woo stock check failed:', error.code || error.name);
      res.status(502).json({ error: 'ดึงข้อมูลจากเว็บหรือ SML ไม่สำเร็จ กรุณาลองใหม่' });
    }
  });
}

// Hourly schedule inside the dashboard process. Disable with WOO_STOCK_SYNC=0.
export function startWooStockSync({ pool, woo, env = process.env, statusFile, now = Date.now, setTimer = setInterval }) {
  if (env.WOO_STOCK_SYNC === '0' || !woo.configured()) return null;
  const everyMs = Math.max(5, Number(env.WOO_STOCK_SYNC_MINUTES) || 60) * 60000;
  let running = false;
  const lastAt = () => { try { return Date.parse(JSON.parse(readFileSync(statusFile, 'utf8')).finishedAt) || 0; } catch { return 0; } };
  const tick = async () => {
    if (running || now() - lastAt() < everyMs) return;
    running = true;
    try {
      const result = await runStockSync({ pool, woo });
      mkdirSync(dirname(statusFile), { recursive: true });
      writeFileSync(statusFile, JSON.stringify(result, null, 1));
    } catch (error) {
      console.error('Woo stock sync failed:', error.code || error.name, String(error.message || '').slice(0, 160));
    } finally { running = false; }
  };
  const timer = setTimer(tick, 60000); // check every minute (minimum interval 5 minutes); runs when the last success is older than the interval
  timer?.unref?.();
  setTimeout(tick, 60000).unref?.(); // first check one minute after start
  return { tick, everyMs, HOUR_MS };
}
