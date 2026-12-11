// ใบเสร็จ / ใบกำกับภาษี for website (WooCommerce) orders.
// The customer asks for the document in the website's checkout form (order meta _pp_doc_*). In the Dashboard the
// admin uploads the files (PDF / JPG / PNG), then presses ส่ง: the files go to the customer as e-mail attachments
// over SMTP (src/services/mailer.js). Files are kept under data/order-docs/<order id>/ (not in Git) and are only
// served to signed-in users with an order permission (src/middleware/access.js covers /api/online-orders/*).
// Upload / delete / send need orders_update. Nothing touches SML.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requirePermission } from '../middleware/access.js';
import { sameSite } from '../middleware/auth.js';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 10;
const TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const DOC_TYPE = { receipt: 'ใบเสร็จรับเงิน', tax: 'ใบกำกับภาษี', tax_invoice: 'ใบกำกับภาษี', invoice: 'ใบกำกับภาษี', both: 'ใบเสร็จรับเงิน + ใบกำกับภาษี' };
const ENTITY = { company: 'นิติบุคคล', person: 'บุคคลธรรมดา', individual: 'บุคคลธรรมดา' };

const str = v => (typeof v === 'string' ? v.trim() : '');
const meta = (o, key) => str((o.meta_data || []).find(m => m.key === key && typeof m.value === 'string')?.value).replace(/<[^>]*>/g, '').slice(0, 300);
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// What the customer asked for in the checkout form; null when the order has no request.
export function taxDocRequest(o, billingLines = []) {
  const type = meta(o, '_pp_doc_type');
  if (!type) return null;
  const entity = meta(o, '_pp_doc_entity');
  const address = meta(o, '_pp_doc_addr') === 'new' && meta(o, '_pp_doc_address') ? [meta(o, '_pp_doc_address')] : billingLines;
  return { type, typeLabel: DOC_TYPE[type] || type, entity, entityLabel: ENTITY[entity] || entity, name: meta(o, '_pp_doc_name'),
    taxId: meta(o, '_pp_doc_taxid'), branch: meta(o, '_pp_doc_branch'), address };
}

// Magic bytes, so a renamed file of another kind is refused.
export function sniff(buf) {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}
const safeName = (name, ext) => {
  const base = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return (base.replace(/\.[^.]*$/, '') || 'document') + '.' + ext;
};

// Formal Thai letter: subject line, order details (number, date, amount, items), who the document is issued to,
// the attached files, contact line and signature. Same content as plain text and HTML.
export function docEmail({ customer, docLabel, number, order, request, files, message, shop }) {
  const date = order.date_created_gmt ? new Date(String(order.date_created_gmt).replace(/Z?$/, 'Z')).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const total = Number.isFinite(Number(order.total)) ? '฿' + Number(order.total).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  const items = (order.line_items || []).slice(0, 20).map(i => `${str(i.name).replace(/<[^>]*>/g, '')} × ${Number(i.quantity) || 0}`);
  const details = [['เลขที่คำสั่งซื้อ', '#' + number], ['วันที่สั่งซื้อ', date], ['ยอดชำระ', total], ['รายการสินค้า', items.join('\n')],
    ['ออกเอกสารในนาม', request?.name || ''], ['เลขประจำตัวผู้เสียภาษี', request?.taxId || ''], ['สาขา', request?.branch || ''],
    ['เอกสารแนบ', `${files.length} ไฟล์`]].filter(([, v]) => v);
  const intro = `ตามที่ท่านได้แจ้งความประสงค์ขอ${docLabel} สำหรับคำสั่งซื้อเลขที่ #${number} ทางร้านขอนำส่งเอกสารดังกล่าวตามไฟล์แนบมาพร้อมอีเมลฉบับนี้ โดยมีรายละเอียดดังนี้`;
  const contact = `หากพบข้อมูลในเอกสารไม่ถูกต้อง หรือมีข้อสงสัยประการใด กรุณาตอบกลับอีเมลฉบับนี้${shop.phone ? ` หรือติดต่อร้านได้ที่หมายเลข ${shop.phone}` : ''}`;
  const sign = ['ขอแสดงความนับถือ', shop.name, ...(shop.company ? [shop.company] : []), ...(shop.website ? [shop.website] : [])];
  const text = [`เรียน คุณ${customer}`, '', `เรื่อง นำส่ง${docLabel} คำสั่งซื้อเลขที่ #${number}`, '', intro, '',
    ...details.map(([k, v]) => `${k}: ${v.replace(/\n/g, ', ')}`), ...(message ? ['', `หมายเหตุจากร้าน: ${message}`] : []), '',
    contact, '', 'ขอขอบพระคุณที่ไว้วางใจเลือกซื้อสินค้ากับเรา', '', ...sign].join('\n');
  const cell = 'padding:6px 12px;border:1px solid #e5e7eb;vertical-align:top';
  const html = `<div style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.7;color:#111827;max-width:640px">
<p style="margin:0 0 12px">เรียน คุณ${escHtml(customer)}</p>
<p style="margin:0 0 12px"><strong>เรื่อง นำส่ง${escHtml(docLabel)} คำสั่งซื้อเลขที่ #${escHtml(number)}</strong></p>
<p style="margin:0 0 12px">${escHtml(intro)}</p>
<table style="border-collapse:collapse;margin:0 0 16px;font-size:14px">${details.map(([k, v]) => `<tr><td style="${cell};background:#f9fafb;white-space:nowrap;font-weight:bold">${escHtml(k)}</td><td style="${cell}">${escHtml(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>
${message ? `<p style="margin:0 0 12px"><strong>หมายเหตุจากร้าน:</strong> ${escHtml(message).replace(/\n/g, '<br>')}</p>` : ''}
<p style="margin:0 0 12px">${escHtml(contact)}</p>
<p style="margin:0 0 16px">ขอขอบพระคุณที่ไว้วางใจเลือกซื้อสินค้ากับเรา</p>
<p style="margin:0">${sign.map((s, i) => i === 1 ? `<strong>${escHtml(s)}</strong>` : escHtml(s)).join('<br>')}</p>
</div>`;
  return { text, html };
}

export function installOrderDocs(app, store, audit, { woo, mailer, handle, bad, orderId, dir = fileURLToPath(new URL('../../data/order-docs/', import.meta.url)), shop = {} }) {
  const orderDir = id => resolve(dir, String(id));
  const files = id => store.all('SELECT id,file_name AS name,mime,size,uploaded_by AS uploadedBy,uploaded_at AS uploadedAt,sent_at AS sentAt FROM order_doc_files WHERE order_id=? ORDER BY id', id);
  const sends = id => store.all(`SELECT id,to_email AS email,file_names AS files,sent_by AS sentBy,sent_at AS sentAt,cancelled_at AS cancelledAt,cancelled_by AS cancelledBy,
    cancel_reason AS cancelReason,cancel_notified AS cancelNotified,channel,doc_no AS docNo FROM order_doc_sends WHERE order_id=? ORDER BY id DESC`, id)
    .map(s => ({ ...s, files: JSON.parse(s.files || '[]'), cancelNotified: s.cancelNotified === '1' }));
  const issued = id => store.get('SELECT doc_no AS docNo,issued_by AS issuedBy,issued_at AS issuedAt FROM order_doc_issued WHERE order_id=?', id) || null;
  const docsOf = id => ({ files: files(id), sends: sends(id), issued: issued(id), mailReady: mailer.configured() });
  // Per-order doc state for the list: waiting, issued (ทำเอกสารแล้ว), ready (files uploaded, not sent), sent (any channel).
  function docStates(ids) {
    const out = new Map(ids.map(id => [id, { files: 0, unsent: 0, sent: false, issued: false, channel: null }]));
    if (!ids.length) return out;
    const ph = ids.map(() => '?').join(',');
    for (const r of store.all(`SELECT order_id FROM order_doc_issued WHERE order_id IN (${ph})`, ...ids)) out.get(r.order_id).issued = true;
    for (const r of store.all(`SELECT order_id,channel FROM order_doc_sends WHERE cancelled_at IS NULL AND order_id IN (${ph}) ORDER BY id`, ...ids)) out.get(r.order_id).channel = r.channel || 'อีเมล';
    for (const r of store.all(`SELECT order_id,COUNT(*) n,SUM(sent_at IS NULL) u FROM order_doc_files WHERE order_id IN (${ph}) GROUP BY order_id`, ...ids)) Object.assign(out.get(r.order_id), { files: r.n, unsent: r.u });
    for (const r of store.all(`SELECT DISTINCT order_id FROM order_doc_sends WHERE cancelled_at IS NULL AND order_id IN (${ph})`, ...ids)) out.get(r.order_id).sent = true;
    return out;
  }
  const notFound = msg => Object.assign(new Error(msg), { status: 404, publicMessage: msg });
  const fileRow = (id, fileId) => {
    const row = orderId(fileId) && store.get('SELECT * FROM order_doc_files WHERE id=? AND order_id=?', Number(fileId), id);
    if (!row) throw notFound('ไม่พบไฟล์นี้');
    return row;
  };
  const who = req => req.auth.full_name || req.auth.username;

  app.get('/api/online-orders/:id/docs/:file', handle((req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const row = fileRow(id, req.params.file), path = resolve(orderDir(id), row.stored_name);
    if (!existsSync(path)) throw notFound('ไม่พบไฟล์นี้');
    res.set({ 'Content-Type': row.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(row.file_name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
      .send(readFileSync(path));
  }));

  // Raw body upload: Content-Type = file type, X-File-Name = URI-encoded original name.
  app.post('/api/online-orders/:id/docs', sameSite, requirePermission('orders_update'), handle(async (req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const declared = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!TYPES[declared]) throw Object.assign(bad('รองรับเฉพาะไฟล์ PDF, JPG และ PNG'), { status: 415 });
    if (Number(req.get('content-length')) > MAX_BYTES) throw Object.assign(bad('ไฟล์ใหญ่เกิน 10 MB'), { status: 413 });
    if (files(id).length >= MAX_FILES) throw bad(`แนบได้สูงสุด ${MAX_FILES} ไฟล์ต่อออเดอร์`);
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > MAX_BYTES) throw Object.assign(bad('ไฟล์ใหญ่เกิน 10 MB'), { status: 413 }); chunks.push(chunk); }
    const buf = Buffer.concat(chunks);
    const mime = sniff(buf);
    if (!size || !mime) throw bad('ไฟล์นี้ไม่ใช่ PDF, JPG หรือ PNG');
    await woo.wc(`orders/${id}`, { query: { _fields: 'id' } }); // the order must exist on the website (404 otherwise)
    let name = '';
    try { name = decodeURIComponent(String(req.get('x-file-name') || '')); } catch { /* bad encoding → default name */ }
    const stored = randomUUID() + '.' + TYPES[mime];
    mkdirSync(orderDir(id), { recursive: true });
    writeFileSync(resolve(orderDir(id), stored), buf);
    store.run('INSERT INTO order_doc_files(order_id,file_name,stored_name,mime,size,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?,?)',
      id, safeName(name, TYPES[mime]), stored, mime, size, who(req), new Date().toISOString());
    audit.record(req.auth, 'orders.doc_upload', 'online_orders', { orderId: id, size, mime }, null, req.socket.remoteAddress);
    res.status(201).json(docsOf(id));
  }));

  app.delete('/api/online-orders/:id/docs/:file', sameSite, requirePermission('orders_update'), handle((req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const row = fileRow(id, req.params.file);
    store.run('DELETE FROM order_doc_files WHERE id=?', row.id);
    rmSync(resolve(orderDir(id), row.stored_name), { force: true });
    audit.record(req.auth, 'orders.doc_delete', 'online_orders', { orderId: id }, null, req.socket.remoteAddress);
    res.json(docsOf(id));
  }));

  // ส่ง: every file of the order goes in one e-mail to the customer (billing e-mail unless another is given).
  app.post('/api/online-orders/:id/docs/send', sameSite, requirePermission('orders_update'), handle(async (req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    if (!mailer.configured()) throw Object.assign(new Error('mail'), { status: 503, publicMessage: 'ยังไม่ได้ตั้งค่าอีเมลผู้ส่ง (SMTP) ของ Dashboard กรุณาติดต่อผู้ดูแลระบบ' });
    const list = store.all('SELECT * FROM order_doc_files WHERE order_id=? ORDER BY id', id);
    if (!list.length) throw bad('กรุณาอัปโหลดไฟล์ก่อนส่ง');
    const order = (await woo.wc(`orders/${id}`, { query: { _fields: 'id,number,billing,meta_data,date_created_gmt,total,line_items' } })).data || {};
    const to = str(req.body?.email) || str(order.billing?.email);
    if (!EMAIL.test(to) || to.length > 120) throw bad('อีเมลลูกค้าไม่ถูกต้อง');
    const message = str(req.body?.message).slice(0, 1000);
    const request = taxDocRequest(order);
    const docLabel = request?.typeLabel || 'ใบเสร็จรับเงิน / ใบกำกับภาษี';
    const number = String(order.number || id);
    const customer = request?.name || [order.billing?.first_name, order.billing?.last_name].filter(Boolean).join(' ') || 'ลูกค้า';
    const shopName = shop.name || 'Pro Plus Audio', shopPhone = shop.phone || '';
    const attachments = list.map(f => ({ filename: f.file_name, content: readFileSync(resolve(orderDir(id), f.stored_name)), contentType: f.mime }));
    const mail = docEmail({ customer, docLabel, number, order, request, files: list.map(f => f.file_name), message, shop: { ...shop, name: shopName, phone: shopPhone } });
    try {
      await mailer.send({ to, subject: `นำส่ง${docLabel} คำสั่งซื้อเลขที่ #${number} — ${shopName}`, text: mail.text, html: mail.html, attachments });
    } catch (error) {
      console.error('Order doc e-mail failed:', id, error?.code || error?.responseCode || error?.name);
      throw Object.assign(new Error('mail'), { status: 502, publicMessage: 'ส่งอีเมลไม่สำเร็จ กรุณาลองใหม่ (ยังไม่ได้ส่งถึงลูกค้า)' });
    }
    const now = new Date().toISOString(), names = list.map(f => f.file_name);
    store.run('INSERT INTO order_doc_sends(order_id,to_email,file_names,sent_by,sent_at) VALUES(?,?,?,?,?)', id, to, JSON.stringify(names), who(req), now);
    store.run('UPDATE order_doc_files SET sent_at=? WHERE order_id=? AND sent_at IS NULL', now, id);
    audit.record(req.auth, 'orders.doc_send', 'online_orders', { orderId: id, files: names.length }, null, req.socket.remoteAddress);
    // Internal note on the website order, so the team sees it there too. The e-mail has gone either way.
    await woo.wc(`orders/${id}/notes`, { method: 'POST', body: { customer_note: false, note: `ส่ง${docLabel}ทางอีเมลแล้ว (${names.length} ไฟล์) ถึง ${to}\n${names.join('\n')}\nโดย ${who(req)} (Dashboard)` } }).catch(() => {});
    res.json(docsOf(id));
  }));

  // ทำเอกสารแล้ว: the document was made in the accounting program (optionally with its number). DELETE = undo.
  app.post('/api/online-orders/:id/docs/issued', sameSite, requirePermission('orders_update'), handle(async (req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const docNo = str(req.body?.docNo).slice(0, 60);
    await woo.wc(`orders/${id}`, { query: { _fields: 'id' } });
    store.run('INSERT INTO order_doc_issued(order_id,doc_no,issued_by,issued_at) VALUES(?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET doc_no=excluded.doc_no,issued_by=excluded.issued_by,issued_at=excluded.issued_at',
      id, docNo || null, who(req), new Date().toISOString());
    audit.record(req.auth, 'orders.doc_issued', 'online_orders', { orderId: id }, null, req.socket.remoteAddress);
    await woo.wc(`orders/${id}/notes`, { method: 'POST', body: { customer_note: false, note: `ทำใบเสร็จ/ใบกำกับภาษีแล้ว${docNo ? ` เลขที่ ${docNo}` : ''}\nโดย ${who(req)} (Dashboard)` } }).catch(() => {});
    res.json(docsOf(id));
  }));
  app.post('/api/online-orders/:id/docs/issued/undo', sameSite, requirePermission('orders_update'), handle((req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    store.run('DELETE FROM order_doc_issued WHERE order_id=?', id);
    audit.record(req.auth, 'orders.doc_unissued', 'online_orders', { orderId: id }, null, req.socket.remoteAddress);
    res.json(docsOf(id));
  }));

  // ส่งแล้วทางช่องทางอื่น (ไม่ผ่านอีเมลของ Dashboard): recorded as a send with a channel, so the order counts as sent.
  const CHANNELS = ['อีเมล (ส่งเอง)', 'LINE', 'ไปรษณีย์', 'ส่งไปกับสินค้า', 'ลูกค้ารับเอง', 'อื่นๆ'];
  app.post('/api/online-orders/:id/docs/manual-send', sameSite, requirePermission('orders_update'), handle(async (req, res) => {
    const id = orderId(req.params.id);
    if (!id) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const channel = str(req.body?.channel);
    if (!CHANNELS.includes(channel)) throw bad('กรุณาเลือกช่องทางที่ส่ง');
    const detail = str(req.body?.detail).slice(0, 200);
    const docNo = str(req.body?.docNo).slice(0, 60);
    await woo.wc(`orders/${id}`, { query: { _fields: 'id' } });
    const now = new Date().toISOString(), names = files(id).map(f => f.name);
    store.run('INSERT INTO order_doc_sends(order_id,to_email,file_names,sent_by,sent_at,channel,doc_no) VALUES(?,?,?,?,?,?,?)', id, detail, JSON.stringify(names), who(req), now, channel, docNo || null);
    store.run('UPDATE order_doc_files SET sent_at=? WHERE order_id=? AND sent_at IS NULL', now, id);
    if (docNo || !issued(id)) store.run('INSERT INTO order_doc_issued(order_id,doc_no,issued_by,issued_at) VALUES(?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET doc_no=COALESCE(excluded.doc_no,doc_no)', id, docNo || null, who(req), now);
    audit.record(req.auth, 'orders.doc_manual_send', 'online_orders', { orderId: id, channel }, null, req.socket.remoteAddress);
    await woo.wc(`orders/${id}/notes`, { method: 'POST', body: { customer_note: false, note: `ส่งใบเสร็จ/ใบกำกับภาษีแล้ว ทาง${channel}${detail ? ` (${detail})` : ''}${docNo ? `\nเลขที่ ${docNo}` : ''}\nโดย ${who(req)} (Dashboard)` } }).catch(() => {});
    res.json(docsOf(id));
  }));

  // ยกเลิกการส่ง: an e-mail cannot be recalled. The send is marked void (reason + who), and when notify is set the
  // customer gets a formal notice to disregard the documents of that e-mail.
  app.post('/api/online-orders/:id/docs/sends/:send/cancel', sameSite, requirePermission('orders_update'), handle(async (req, res) => {
    const id = orderId(req.params.id), sendId = orderId(req.params.send);
    if (!id || !sendId) throw bad('เลขออเดอร์ไม่ถูกต้อง');
    const row = store.get('SELECT * FROM order_doc_sends WHERE id=? AND order_id=?', sendId, id);
    if (!row) throw notFound('ไม่พบประวัติการส่งนี้');
    if (row.cancelled_at) throw bad('รายการนี้ยกเลิกไปแล้ว');
    const reason = str(req.body?.reason).slice(0, 500);
    if (!reason) throw bad('กรุณาระบุเหตุผลที่ยกเลิก');
    const notify = req.body?.notify === true && !row.channel; // ส่งทางช่องทางอื่น: ไม่มีอีเมลให้แจ้ง
    const order = (await woo.wc(`orders/${id}`, { query: { _fields: 'id,number,billing,meta_data' } })).data || {};
    const request = taxDocRequest(order);
    const docLabel = request?.typeLabel || 'ใบเสร็จรับเงิน / ใบกำกับภาษี';
    const number = String(order.number || id);
    if (notify) {
      if (!mailer.configured()) throw Object.assign(new Error('mail'), { status: 503, publicMessage: 'ยังไม่ได้ตั้งค่าอีเมลผู้ส่ง (SMTP) — ยกเลิกโดยไม่แจ้งลูกค้าได้' });
      const customer = request?.name || [order.billing?.first_name, order.billing?.last_name].filter(Boolean).join(' ') || 'ลูกค้า';
      const sentOn = new Date(row.sent_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' น.';
      const names = JSON.parse(row.file_names || '[]');
      const lines = [`เรียน คุณ${customer}`, '', `เรื่อง แจ้งยกเลิก${docLabel} คำสั่งซื้อเลขที่ #${number}`, '',
        `ทางร้านขอแจ้งยกเลิก${docLabel} สำหรับคำสั่งซื้อเลขที่ #${number} ที่ได้นำส่งทางอีเมลเมื่อวันที่ ${sentOn} กรุณางดใช้เอกสารดังกล่าว`,
        '', `เอกสารที่ยกเลิก: ${names.join(', ')}`, `เหตุผล: ${reason}`, '',
        'ทางร้านจะดำเนินการนำส่งเอกสารฉบับที่ถูกต้องให้ท่านโดยเร็ว ขออภัยในความไม่สะดวกมา ณ ที่นี้',
        `หากมีข้อสงสัยประการใด กรุณาตอบกลับอีเมลฉบับนี้${shop.phone ? ` หรือติดต่อร้านได้ที่หมายเลข ${shop.phone}` : ''}`, '',
        'ขอแสดงความนับถือ', shop.name || 'Pro Plus Audio', ...(shop.company ? [shop.company] : []), ...(shop.website ? [shop.website] : [])];
      try {
        await mailer.send({ to: row.to_email, subject: `แจ้งยกเลิก${docLabel} คำสั่งซื้อเลขที่ #${number} — ${shop.name || 'Pro Plus Audio'}`, text: lines.join('\n'),
          html: `<div style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.7;color:#111827;max-width:640px">${lines.map(l => l ? `<p style="margin:0">${escHtml(l)}</p>` : '<br>').join('')}</div>` });
      } catch (error) {
        console.error('Order doc cancel e-mail failed:', id, error?.code || error?.responseCode || error?.name);
        throw Object.assign(new Error('mail'), { status: 502, publicMessage: 'ส่งอีเมลแจ้งยกเลิกไม่สำเร็จ ยังไม่ได้ยกเลิก กรุณาลองใหม่' });
      }
    }
    store.run('UPDATE order_doc_sends SET cancelled_at=?,cancelled_by=?,cancel_reason=?,cancel_notified=? WHERE id=?', new Date().toISOString(), who(req), reason, notify ? '1' : '0', sendId);
    // No valid send left → the files count as not sent again.
    if (!store.get('SELECT 1 FROM order_doc_sends WHERE order_id=? AND cancelled_at IS NULL', id)) store.run('UPDATE order_doc_files SET sent_at=NULL WHERE order_id=?', id);
    audit.record(req.auth, 'orders.doc_cancel', 'online_orders', { orderId: id, sendId, notify }, null, req.socket.remoteAddress);
    await woo.wc(`orders/${id}/notes`, { method: 'POST', body: { customer_note: false, note: `ยกเลิก${docLabel}ที่ส่งถึง ${row.to_email}\nเหตุผล: ${reason}\n${notify ? 'ส่งอีเมลแจ้งลูกค้าแล้ว' : 'ไม่ได้แจ้งลูกค้า'}\nโดย ${who(req)} (Dashboard)` } }).catch(() => {});
    res.json(docsOf(id));
  }));

  return { docsOf, docStates };
}
