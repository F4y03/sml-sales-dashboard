import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliveryState, deliveryRule, carrierFromNotes, installOrderDelivery, DELIVERY_META as M } from '../src/routes/online-order-delivery.js';

const DAY = 86400000, NOW = Date.parse('2026-12-11T05:00:00Z');
const shipped = daysAgo => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 19); // WooCommerce *_gmt: no zone suffix
const order = (daysAgo, meta = [], extra = {}) => ({ id: 7, status: 'completed', date_completed_gmt: shipped(daysAgo), meta_data: meta, ...extra });

test('deliveryState: rules per carrier, manual confirm, issue blocks auto-close', () => {
  assert.deepEqual(deliveryRule('Lalamove'), { warnDays: 1, closeDays: 2 });
  assert.deepEqual(deliveryRule('ขนส่งของร้านเอง'), { warnDays: 1, closeDays: 2 });
  assert.deepEqual(deliveryRule('Kerry Express'), { warnDays: 5, closeDays: 7 });
  assert.deepEqual(deliveryRule(''), { warnDays: 5, closeDays: 7 });

  assert.equal(deliveryState({ ...order(1), status: 'processing' }), null);
  // Lalamove: transit < 1 day, overdue 1–2 days, auto after 2.
  const lala = [{ key: M.carrier, value: 'Lalamove' }];
  assert.equal(deliveryState(order(0.5, lala), { now: NOW }).state, 'transit');
  assert.equal(deliveryState(order(1.5, lala), { now: NOW }).state, 'overdue');
  const auto = deliveryState(order(3, lala), { now: NOW });
  assert.equal(auto.state, 'auto');
  assert.equal(auto.deliveredAt, new Date(NOW - 1 * DAY).toISOString());
  // Parcel carrier (or unknown): overdue from day 5, auto from day 7.
  assert.equal(deliveryState(order(3), { now: NOW }).state, 'transit');
  assert.equal(deliveryState(order(6), { now: NOW }).state, 'overdue');
  assert.equal(deliveryState(order(8), { now: NOW }).state, 'auto');
  // Carrier hint from the tracking note when the order has no carrier meta.
  assert.equal(deliveryState(order(1.5), { now: NOW, carrier: 'Lalamove' }).state, 'overdue');
  // Confirmed by customer / admin.
  const c = deliveryState(order(1, [{ key: M.at, value: '2026-12-10T08:00:00Z' }, { key: M.via, value: 'customer' }]), { now: NOW });
  assert.deepEqual([c.state, c.via, c.deliveredAt], ['confirmed', 'customer', '2026-12-10T08:00:00.000Z']);
  // An open issue is never auto-closed; a cleared one ('') no longer counts.
  assert.equal(deliveryState(order(30, [{ key: M.issue, value: 'ลูกค้าบอกยังไม่ได้รับ' }]), { now: NOW }).state, 'issue');
  assert.equal(deliveryState(order(30, [{ key: M.issue, value: 'x' }, { key: M.issue, value: '' }]), { now: NOW }).state, 'auto');

  assert.equal(carrierFromNotes([{ note: 'อื่นๆ' }, { note: 'จัดส่งสินค้าแล้ว\nขนส่ง: Lalamove\nเลขพัสดุ: 3645' }]), 'Lalamove');
  assert.equal(carrierFromNotes([{ note: 'ไม่มี' }]), '');
});

async function fixture(t, start) {
  let cur = { ...start };
  const calls = [], audits = [];
  const woo = { wc: async (path, opts = {}) => {
    calls.push({ path, ...opts });
    if (path === 'orders/7' && opts.method === 'PUT') {
      for (const m of opts.body.meta_data) cur.meta_data = [...cur.meta_data.filter(x => x.key !== m.key), m];
      return { data: cur };
    }
    if (path === 'orders/7') return { data: cur };
    if (path === 'orders/7/notes') return { data: { id: 1 } };
    if (path === 'orders') return { data: [cur], totalPages: 1 };
    throw new Error('unexpected ' + path);
  } };
  const app = express(); app.use(express.json());
  let perm = true;
  app.use((req, _res, next) => { req.auth = { username: 'admin1', full_name: 'แอดมิน' }; next(); });
  const handle = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.publicMessage || e.message }); } };
  const bad = m => Object.assign(new Error(m), { status: 400, publicMessage: m });
  const requirePermission = () => (_req, res, next) => (perm ? next() : res.status(403).json({ error: 'no' }));
  const dir = mkdtempSync(join(tmpdir(), 'order-delivery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const api = installOrderDelivery(app, { record: (...a) => audits.push(a) }, { dir, woo, handle, bad, orderId: v => Number(v) || null, requirePermission, detailOrder: o => ({ delivery: deliveryState(o) }) });
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const post = body => fetch(`http://127.0.0.1:${server.address().port}/api/online-orders/7/delivery`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const base = `http://127.0.0.1:${server.address().port}/api/online-orders/7/delivery/files`;
  const upload = (type, bytes, name = 'pod.png') => fetch(base, { method: 'POST', headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(name) }, body: bytes });
  return { dir, base, upload, post, calls, audits, api, setPerm: v => { perm = v; }, get: () => cur };
}

test('POST delivery: confirm / issue / resolve / undo write order meta + internal note, completed orders only', async t => {
  const f = await fixture(t, order(1, [{ key: M.carrier, value: 'Lalamove' }]));
  f.setPerm(false);
  assert.equal((await f.post({ action: 'confirm' })).status, 403);
  f.setPerm(true);
  assert.equal((await f.post({ action: 'bogus' })).status, 400);
  assert.equal((await f.post({ action: 'issue' })).status, 400, 'issue needs a reason');
  assert.equal((await f.post({ action: 'undo' })).status, 400, 'nothing to undo yet');

  let r = await (await f.post({ action: 'issue', note: 'ลูกค้าแจ้งยังไม่ได้รับ' })).json();
  assert.equal(r.order.delivery.state, 'issue');
  const note = f.calls.findLast(c => c.path === 'orders/7/notes').body;
  assert.equal(note.customer_note, false);
  assert.match(note.note, /แจ้งปัญหาการจัดส่ง\nปัญหา: ลูกค้าแจ้งยังไม่ได้รับ\nโดย แอดมิน/);
  // Problems show up in the รอยืนยันรับ list / counts.
  assert.deepEqual(await f.api.counts(), { deliveryOverdue: 0, deliveryIssue: 1, deliveryTransit: 0 });

  r = await (await f.post({ action: 'confirm', note: 'เห็นรูปในแอป' })).json();
  assert.equal(r.order.delivery.state, 'confirmed');
  assert.equal(r.order.delivery.by, 'แอดมิน');
  assert.equal(f.get().meta_data.find(m => m.key === M.issue).value, '', 'confirm clears the issue');
  assert.equal((await f.api.openDeliveries()).length, 0);

  r = await (await f.post({ action: 'undo' })).json();
  // back to the computed state (transit / overdue / auto, by date)
  assert.notEqual(r.order.delivery.state, 'confirmed');
  assert.deepEqual(f.audits.map(a => a[1]), ['orders.delivery_issue', 'orders.delivery_confirm', 'orders.delivery_undo']);

  // Not shipped → refused.
  f.get().status = 'processing';
  assert.equal((await f.post({ action: 'confirm' })).status, 400);
});

test('หลักฐานการรับสินค้า: upload JPG/PNG/PDF (magic bytes), list, serve, delete; completed orders only', async t => {
  const f = await fixture(t, order(1));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  assert.equal((await f.upload('image/gif', png)).status, 415);
  assert.equal((await f.upload('image/png', Buffer.from('not a png'))).status, 400);
  const up = await f.upload('image/png', png, 'รูปส่งสำเร็จ Lalamove.png');
  assert.equal(up.status, 201);
  const { files } = await up.json();
  assert.equal(files.length, 1);
  assert.equal(files[0].name, 'รูปส่งสำเร็จ Lalamove.png');
  assert.equal(files[0].stored, undefined, 'stored file name stays on the server');
  assert.equal(f.api.files(7).length, 1);
  const got = await fetch(f.base + '/' + files[0].id);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), png);
  assert.equal((await fetch(f.base + '/../../x')).status, 404);
  const del = await (await fetch(f.base + '/' + files[0].id, { method: 'DELETE' })).json();
  assert.deepEqual(del.files, []);
  assert.deepEqual(readdirSync(join(f.dir, '7')), ['index.json']);
  f.get().status = 'processing';
  assert.equal((await f.upload('image/png', png)).status, 400);
});
