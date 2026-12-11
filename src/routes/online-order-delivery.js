// ยืนยันได้รับสินค้า — did a shipped (completed) website order reach the customer?
// No carrier API (not every carrier has one): three sources, first one wins —
//   1. customer clicks "ได้รับสินค้าแล้ว" on the website (Code Snippet "PRPLUS – ยืนยันได้รับสินค้า" writes the meta below),
//   2. an admin confirms in the Dashboard (POST /api/online-orders/:id/delivery),
//   3. nobody reported a problem within closeDays of shipping → counted as received (computed, never written).
// The WooCommerce status stays `completed`, so sales reports / cards / charts are unchanged. Nothing touches SML.
export const DELIVERY_META = {
  at: 'prplus_delivered_at', via: 'prplus_delivered_via', by: 'prplus_delivered_by',
  issue: 'prplus_delivery_issue', issueAt: 'prplus_delivery_issue_at', issueBy: 'prplus_delivery_issue_by',
  carrier: 'prplus_shipped_carrier',
  asked: 'prplus_delivery_asked_at', // "ได้รับสินค้าแล้วหรือยัง?" e-mail sent by the website snippet
};
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sniff } from './online-order-docs.js';

const DAY = 86400000;
// Same-day carriers: warn after 1 day, close after 2. Parcel carriers: warn after 5, close after 7.
const FAST = /lalamove|ขนส่งของร้านเอง|ส่งเอง/i;
export const deliveryRule = carrier => (FAST.test(String(carrier || '')) ? { warnDays: 1, closeDays: 2 } : { warnDays: 5, closeDays: 7 });

// String value of a meta key, latest entry wins ('' = cleared / not set).
export const metaValue = (o, key) => {
  const hit = (o?.meta_data || []).findLast(m => m.key === key);
  return typeof hit?.value === 'string' ? hit.value.trim().slice(0, 300) : '';
};
// Carrier named in a tracking note ("จัดส่งสินค้าแล้ว\nขนส่ง: X\nเลขพัสดุ: Y"), for orders shipped before the carrier meta existed.
export const carrierFromNotes = notes => {
  for (const n of notes || []) {
    const m = String(n.note || '').match(/ขนส่ง:\s*([^\n<]+)/);
    if (m) return m[1].trim().slice(0, 60);
  }
  return '';
};

const isoOrNull = v => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

// state: confirmed (customer/admin) · issue (problem reported, never auto-closed) · auto (closeDays passed) ·
// overdue (warnDays passed: check the carrier / call the customer) · transit. null = not a shipped order.
export function deliveryState(o, { now = Date.now(), carrier: hint = '' } = {}) {
  if (!o || o.status !== 'completed') return null;
  const carrier = metaValue(o, DELIVERY_META.carrier) || hint || '';
  const rule = deliveryRule(carrier);
  const shippedAt = o.date_completed_gmt ? new Date(String(o.date_completed_gmt).replace(/Z?$/, 'Z')) : null;
  const shipped = shippedAt && !Number.isNaN(shippedAt.getTime()) ? shippedAt.getTime() : null;
  const base = { carrier, warnDays: rule.warnDays, closeDays: rule.closeDays, shippedAt: shipped ? new Date(shipped).toISOString() : null,
    days: shipped ? Math.max(0, Math.floor((now - shipped) / DAY)) : null, askedAt: isoOrNull(metaValue(o, DELIVERY_META.asked)) };
  const issue = metaValue(o, DELIVERY_META.issue);
  if (issue) return { ...base, state: 'issue', issue, issueAt: isoOrNull(metaValue(o, DELIVERY_META.issueAt)), issueBy: metaValue(o, DELIVERY_META.issueBy) };
  const at = metaValue(o, DELIVERY_META.at);
  if (at) {
    const via = metaValue(o, DELIVERY_META.via);
    return { ...base, state: 'confirmed', deliveredAt: isoOrNull(at), via: via === 'customer' ? 'customer' : 'admin', by: metaValue(o, DELIVERY_META.by) };
  }
  if (shipped === null) return { ...base, state: 'transit' };
  if (now - shipped >= rule.closeDays * DAY) return { ...base, state: 'auto', deliveredAt: new Date(shipped + rule.closeDays * DAY).toISOString(), via: 'auto' };
  return { ...base, state: now - shipped >= rule.warnDays * DAY ? 'overdue' : 'transit', warnAt: new Date(shipped + rule.warnDays * DAY).toISOString(), closeAt: new Date(shipped + rule.closeDays * DAY).toISOString() };
}

const ORDER = { issue: 0, overdue: 1, transit: 2 };
const FIELDS = 'id,number,status,date_created_gmt,date_completed_gmt,total,currency,billing,shipping,payment_method,payment_method_title,line_items,customer_note,meta_data';

// หลักฐานการรับสินค้า (รูปส่งสำเร็จจากแอปขนส่ง / แชตลูกค้า / PDF): data/order-delivery/<order>/ + index.json (not in Git).
const MAX_BYTES = 10 * 1024 * 1024, MAX_FILES = 10;
const TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const safeName = (name, ext) => (String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100).replace(/\.[^.]*$/, '') || 'หลักฐาน') + '.' + ext;

export function installOrderDelivery(app, audit, { woo, handle, bad, orderId, requirePermission, detailOrder, sameSite = (_q, _s, n) => n(),
  dir = fileURLToPath(new URL('../../data/order-delivery/', import.meta.url)) }) {
  const orderDir = id => resolve(dir, String(id));
  const readIndex = id => { try { return JSON.parse(readFileSync(resolve(orderDir(id), 'index.json'), 'utf8')); } catch { return []; } };
  const writeIndex = (id, list) => { mkdirSync(orderDir(id), { recursive: true }); writeFileSync(resolve(orderDir(id), 'index.json'), JSON.stringify(list, null, 1)); };
  const publicFiles = id => readIndex(id).map(({ id: fid, name, mime, size, by, at }) => ({ id: fid, name, mime, size, by, at }));
  const notFound = () => Object.assign(new Error('nf'), { status: 404, publicMessage: 'ไม่พบไฟล์นี้' });
  const fileOf = (id, fid) => { const f = readIndex(id).find(x => x.id === fid); if (!f) throw notFound(); return f; };

  app.get('/api/online-orders/:id/delivery/files/:file', handle((req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const f = fileOf(id, String(req.params.file)), path = resolve(orderDir(id), f.stored);
    if (!existsSync(path)) throw notFound();
    res.set({ 'Content-Type': f.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }).send(readFileSync(path));
  }));
  // Raw body upload: Content-Type = file type, X-File-Name = URI-encoded original name. Magic bytes checked.
  app.post('/api/online-orders/:id/delivery/files', sameSite, requirePermission('orders_update'), handle(async (req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    if (!TYPES[String(req.get('content-type') || '').split(';')[0].trim().toLowerCase()]) throw Object.assign(bad('รองรับเฉพาะไฟล์ JPG, PNG และ PDF'), { status: 415 });
    if (Number(req.get('content-length')) > MAX_BYTES) throw Object.assign(bad('ไฟล์ใหญ่เกิน 10 MB'), { status: 413 });
    const list = readIndex(id);
    if (list.length >= MAX_FILES) throw bad(`แนบได้สูงสุด ${MAX_FILES} ไฟล์ต่อออเดอร์`);
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BYTES) throw Object.assign(bad('ไฟล์ใหญ่เกิน 10 MB'), { status: 413 }); chunks.push(c); }
    const buf = Buffer.concat(chunks), mime = sniff(buf);
    if (!size || !mime) throw bad('ไฟล์นี้ไม่ใช่ JPG, PNG หรือ PDF');
    const cur = (await woo.wc(`orders/${id}`, { query: { _fields: 'id,status' } })).data;
    if (cur?.status !== 'completed') throw bad('แนบหลักฐานได้เฉพาะออเดอร์ที่ส่งแล้ว');
    let name = ''; try { name = decodeURIComponent(String(req.get('x-file-name') || '')); } catch { /* default name */ }
    const fid = randomUUID(), stored = fid + '.' + TYPES[mime];
    mkdirSync(orderDir(id), { recursive: true });
    writeFileSync(resolve(orderDir(id), stored), buf);
    list.push({ id: fid, name: safeName(name, TYPES[mime]), stored, mime, size, by: req.auth.full_name || req.auth.username, at: new Date().toISOString() });
    writeIndex(id, list);
    audit.record(req.auth, 'orders.delivery_file_upload', 'online_orders', { orderId: id, size, mime }, null, req.socket.remoteAddress);
    res.status(201).json({ files: publicFiles(id) });
  }));
  app.delete('/api/online-orders/:id/delivery/files/:file', sameSite, requirePermission('orders_update'), handle((req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const f = fileOf(id, String(req.params.file));
    writeIndex(id, readIndex(id).filter(x => x.id !== f.id));
    rmSync(resolve(orderDir(id), f.stored), { force: true });
    audit.record(req.auth, 'orders.delivery_file_delete', 'online_orders', { orderId: id }, null, req.socket.remoteAddress);
    res.json({ files: publicFiles(id) });
  }));

  // Carrier of older orders (no carrier meta yet), read from their tracking note once and kept in memory.
  const carrierCache = new Map();
  async function carrierHints(orders, now) {
    const need = orders.filter(o => !metaValue(o, DELIVERY_META.carrier) && !carrierCache.has(o.id)
      && !metaValue(o, DELIVERY_META.at) && !metaValue(o, DELIVERY_META.issue)
      && o.date_completed_gmt && now - Date.parse(String(o.date_completed_gmt).replace(/Z?$/, 'Z')) < 8 * DAY).slice(0, 40);
    await Promise.all(need.map(async o => {
      try { carrierCache.set(o.id, carrierFromNotes((await woo.wc(`orders/${o.id}/notes`, { query: { type: 'customer' } })).data)); } catch { /* unknown carrier → parcel rule */ }
    }));
    return id => carrierCache.get(id) || '';
  }

  // Completed orders that may still be waiting: modified in the last 60 days (completing / meta writes bump it).
  async function openDeliveries(filters = {}, now = Date.now()) {
    const all = [];
    for (let page = 1; page <= 5; page++) {
      const r = await woo.wc('orders', { query: { status: 'completed', modified_after: new Date(now - 60 * DAY).toISOString().slice(0, 19), dates_are_gmt: true,
        per_page: 100, page, orderby: 'date', order: 'desc', _fields: FIELDS, ...filters } });
      all.push(...(r.data || []));
      if (page >= (r.totalPages || 1)) break;
    }
    const hint = await carrierHints(all, now);
    return all.map(o => ({ o, d: deliveryState(o, { now, carrier: hint(o.id) }) })).filter(x => x.d && ORDER[x.d.state] !== undefined)
      .sort((a, b) => ORDER[a.d.state] - ORDER[b.d.state] || String(a.d.shippedAt).localeCompare(String(b.d.shippedAt)));
  }

  async function counts() {
    const rows = await openDeliveries();
    const n = s => rows.filter(x => x.d.state === s).length;
    return { deliveryOverdue: n('overdue'), deliveryIssue: n('issue'), deliveryTransit: n('transit') };
  }

  // ยืนยันรับ / แจ้งปัญหา / เคลียร์ปัญหา / ยกเลิกการยืนยัน — completed orders only, orders_update required.
  app.post('/api/online-orders/:id/delivery', requirePermission('orders_update'), handle(async (req, res) => {
    const id = orderId(req.params.id), action = req.body?.action;
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    if (!['confirm', 'issue', 'resolve', 'undo'].includes(action)) throw bad('คำสั่งไม่ถูกต้อง');
    const extra = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    const cur = (await woo.wc(`orders/${id}`, { query: { _fields: 'id,status,date_completed_gmt,meta_data' } })).data;
    const before = deliveryState(cur);
    if (!before) throw bad('ยืนยันการรับสินค้าได้เฉพาะออเดอร์ที่ส่งแล้ว (สำเร็จ / ส่งแล้ว)');
    if (action === 'issue' && !extra) throw bad('กรุณาระบุปัญหา เช่น ลูกค้าแจ้งว่ายังไม่ได้รับของ');
    if (action === 'resolve' && before.state !== 'issue') throw bad('ออเดอร์นี้ไม่มีปัญหาค้างอยู่ กรุณารีเฟรช');
    if (action === 'undo' && before.state !== 'confirmed') throw bad('ออเดอร์นี้ยังไม่ได้ยืนยันรับ กรุณารีเฟรช');
    const who = req.auth.full_name || req.auth.username, now = new Date().toISOString(), M = DELIVERY_META;
    const set = pairs => Object.entries(pairs).map(([key, value]) => ({ key, value }));
    const clearDelivered = { [M.at]: '', [M.via]: '', [M.by]: '' }, clearIssue = { [M.issue]: '', [M.issueAt]: '', [M.issueBy]: '' };
    const meta = {
      confirm: { [M.at]: now, [M.via]: 'admin', [M.by]: who, ...clearIssue },
      issue: { [M.issue]: extra, [M.issueAt]: now, [M.issueBy]: who, ...clearDelivered },
      resolve: clearIssue,
      undo: clearDelivered,
    }[action];
    const label = { confirm: 'ยืนยันว่าลูกค้าได้รับสินค้าแล้ว', issue: 'แจ้งปัญหาการจัดส่ง', resolve: 'เคลียร์ปัญหาการจัดส่งแล้ว', undo: 'ยกเลิกการยืนยันรับสินค้า' }[action];
    const r = await woo.wc(`orders/${id}`, { method: 'PUT', body: { meta_data: set(meta) } });
    await woo.wc(`orders/${id}/notes`, { method: 'POST', body: { customer_note: false, note: `${label}${extra ? `\n${action === 'issue' ? 'ปัญหา' : 'หมายเหตุ'}: ${extra}` : ''}\nโดย ${who} (Dashboard)` } });
    audit.record(req.auth, 'orders.delivery_' + action, 'online_orders', { orderId: id, from: before.state }, null, req.socket.remoteAddress);
    res.json({ order: detailOrder(r.data) });
  }));

  return { openDeliveries, counts, carrierHints, files: publicFiles };
}
