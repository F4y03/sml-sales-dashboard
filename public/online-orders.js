// จัดการออเดอร์ออนไลน์ (WooCommerce · proplusaudio.com). All data comes from /api/online-orders/* (server keeps the
// WooCommerce keys); the server re-checks orders_view / orders_update on every call, the UI only hides controls.
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text != null) n.textContent = text; return n; };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const money = (n, digits = 2) => '฿' + Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: digits });
  const count = n => Number(n || 0).toLocaleString('th-TH');
  const TZ = 'Asia/Bangkok';
  const thaiDateTime = iso => (iso ? new Date(iso).toLocaleString('th-TH', { timeZone: TZ, day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' น.' : '—');
  const thaiDate = ymd => new Date(ymd + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const telHref = phone => 'tel:' + String(phone).replace(/[^\d+]/g, '');

  const STATUS = {
    pending: ['รอชำระเงิน', 'gold'], 'on-hold': ['พักไว้ / รอตรวจสลิป', 'gold'], processing: ['รอจัดส่ง', 'blue'],
    completed: ['สำเร็จ / ส่งแล้ว', 'green'], cancelled: ['ยกเลิก', 'neutral'], refunded: ['คืนเงิน', 'red'],
    failed: ['ชำระไม่สำเร็จ', 'red'], 'checkout-draft': ['ร่าง', 'neutral'],
  };
  const TAB_LABEL = { verify: 'ตรวจชำระ', processing: 'รอจัดส่ง', completed: 'ส่งแล้ว', delivery: 'รอยืนยันรับ', closed: 'ยกเลิก/คืนเงิน', any: 'ทั้งหมด', taxdocs: 'ขอใบกำกับภาษี' };
  // ขอใบกำกับภาษี tab: where the documents of an order stand.
  const docBadge = d => {
    const [label, tone] = d?.sent ? (d.unsent ? [`ส่งแล้ว · มีไฟล์ใหม่ ${d.unsent}`, 'gold'] : [`ส่งเอกสารแล้ว · ${d.channel || 'อีเมล'}`, 'green'])
      : d?.files ? [`อัปโหลดแล้ว ${d.files} ไฟล์ · ยังไม่ส่ง`, 'blue'] : d?.issued ? ['ทำเอกสารแล้ว · ยังไม่ส่ง', 'blue'] : ['รอทำเอกสาร', 'gold'];
    const b = el('span', 'oo-badge', label); b.dataset.tone = tone; return b;
  };
  // Single WooCommerce statuses (e.g. from a ยอดขายเว็บไซต์ chart link) open the tab that contains them.
  const TAB_OF = { pending: 'verify', 'on-hold': 'verify', processing: 'processing', completed: 'completed', cancelled: 'closed', refunded: 'closed', failed: 'closed', 'checkout-draft': 'any' };
  const CARRIERS = ['Kerry Express', 'Flash Express', 'J&T Express', 'ไปรษณีย์ไทย (EMS)', 'ไปรษณีย์ไทย (ลงทะเบียน)', 'Best Express', 'Ninja Van', 'DHL eCommerce', 'SCG Express', 'Nim Express', 'Lalamove', 'ขนส่งของร้านเอง'];
  // ยืนยันได้รับสินค้า (server: src/routes/online-order-delivery.js). d = order.delivery, null for non-shipped orders.
  const dayText = n => (n == null ? '' : n < 1 ? 'วันนี้' : `${n} วัน`);
  const deliveryInfo = d => {
    if (!d) return null;
    if (d.state === 'confirmed') return { tone: 'green', label: '✅ ได้รับแล้ว', sub: d.via === 'customer' ? 'ลูกค้ากดยืนยันเอง' : `ยืนยันโดย ${d.by || 'แอดมิน'}` };
    if (d.state === 'auto') return { tone: 'green', label: '✅ ได้รับแล้ว (อัตโนมัติ)', sub: `ครบ ${d.closeDays} วันหลังส่ง ไม่มีใครแจ้งปัญหา` };
    if (d.state === 'issue') return { tone: 'red', label: '⚠️ มีปัญหาการจัดส่ง', sub: d.issue || '' };
    if (d.state === 'overdue') return { tone: 'gold', label: `⏰ เกินกำหนด · ส่งมา ${dayText(d.days)}`, sub: 'ควรเช็กกับขนส่งหรือโทรถามลูกค้า' };
    return { tone: 'neutral', label: d.days == null ? '🚚 ระหว่างส่ง' : `🚚 ระหว่างส่ง · ${dayText(d.days)}`, sub: '' };
  };
  const deliveryTag = d => { const i = deliveryInfo(d); if (!i) return null; const t = el('small', 'oo-dlv-tag', i.label); t.dataset.tone = i.tone; if (i.sub) t.title = i.sub; return t; };
  const verifyBadge = () => { const b = el('span', 'oo-badge', 'รอตรวจสลิป'); b.dataset.tone = 'gold'; return b; };
  const badge = status => { const [label, tone] = STATUS[status] || [status, 'neutral']; const b = el('span', 'oo-badge', label); b.dataset.tone = tone; return b; };

  async function api(path, { method = 'GET', body } = {}) {
    let response;
    try {
      response = await fetch(path, {
        method, cache: 'no-store',
        headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-PRPlus-Request': '1' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่'); }
    let data = null;
    try { data = await response.json(); } catch {}
    if (response.status === 403) throw new Error(data?.error === 'ไม่มีสิทธิ์เข้าถึง' ? 'คุณไม่มีสิทธิ์ทำรายการนี้ กรุณาติดต่อ Super Admin' : data?.error || 'คุณไม่มีสิทธิ์ทำรายการนี้');
    if (!response.ok) throw new Error(data?.error || 'เรียกข้อมูลไม่สำเร็จ กรุณาลองใหม่');
    return data;
  }

  // ---------- state
  const state = { view: 'orders', status: 'verify', page: 1, search: '', me: { canUpdate: false }, ordersReq: 0, summaryReq: 0, salesLoaded: false, filter: null };
  // Drill-down from หน้าเว็บไซต์: ?start=&end=&product=&pname=&status= (the server validates every value again).
  {
    const p = new URLSearchParams(location.search), ymd = /^d{4}-d{2}-d{2}$/;
    if (ymd.test(p.get('start') || '') || /^d+$/.test(p.get('product') || '')) {
      state.filter = { start: ymd.test(p.get('start') || '') ? p.get('start') : '', end: ymd.test(p.get('end') || '') ? p.get('end') : '', product: /^d+$/.test(p.get('product') || '') ? p.get('product') : '', pname: (p.get('pname') || '').slice(0, 120) };
      const st = p.get('status');
      if (st && (TAB_LABEL[st] || TAB_OF[st])) state.status = TAB_LABEL[st] ? st : TAB_OF[st];
    }
  }
  const thShort = ymd => new Date(ymd + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
  function renderFilterChip() {
    document.querySelector('.oo-filter-chip')?.remove();
    const f = state.filter;
    if (!f) return;
    const parts = [];
    if (f.start) parts.push(f.start === f.end || !f.end ? 'วันที่ ' + thShort(f.start) : `${thShort(f.start)} – ${thShort(f.end)}`);
    if (f.product) parts.push('สินค้า ' + (f.pname || '#' + f.product));
    const chip = el('div', 'oo-filter-chip');
    chip.append(el('span', '', 'กรองจากหน้าเว็บไซต์: ' + parts.join(' · ')));
    const x = el('button', 'mp-btn mp-btn-sm', '✕ ล้างตัวกรอง'); x.type = 'button';
    x.addEventListener('click', () => { state.filter = null; history.replaceState(null, '', location.pathname + location.hash); state.page = 1; renderFilterChip(); loadOrders(); });
    chip.append(x);
    document.querySelector('#orders-panel .mp-panel-head').after(chip);
  }
  const live = $('live');
  const setLive = (text, s) => { live.textContent = text; if (s) live.dataset.state = s; else delete live.dataset.state; };

  // ---------- view switching
  const viewTabs = [...document.querySelectorAll('.mp-tabs [role=tab]')];
  function selectView(view, push = true) {
    state.view = view;
    document.body.dataset.view = view;
    viewTabs.forEach(t => t.setAttribute('aria-selected', String(t.dataset.view === view)));
    $('view-orders').hidden = view !== 'orders';
    $('orders-panel').hidden = view !== 'orders';
    $('view-sales').hidden = view !== 'sales';
    $('sales-panels').hidden = view !== 'sales';
    if (push && !location.hash.startsWith('#order-')) history.replaceState(null, '', view === 'sales' ? '#sales' : location.pathname + location.search);
    if (view === 'sales' && !state.salesLoaded) loadSales();
  }
  viewTabs.forEach(t => t.addEventListener('click', () => selectView(t.dataset.view)));

  // ---------- summary cards
  async function loadSummary() {
    const id = ++state.summaryReq;
    $('summary-status').textContent = '';
    $('summary-status').className = 'ov-status';
    document.querySelector('.oo-kpis').classList.add('is-loading');
    try {
      const s = await api('/api/online-orders/summary');
      if (id !== state.summaryReq) return;
      $('kpi-awaiting').textContent = count(s.awaitingPayment);
      $('kpi-awaiting-foot').textContent = `รอชำระเงิน ${count(s.pending)} · พักไว้ ${count(s.onHold)} · โอนแล้วรอตรวจ ${count(s.unverified || 0)}`;
      $('kpi-processing').textContent = count(s.processing);
      $('kpi-today').textContent = count(s.completedToday);
      $('kpi-overdue').textContent = count(s.overdue);
      $('kpi-overdue').classList.toggle('down', s.overdue > 0);
      // รอยืนยันรับ: null = could not be counted (shown as —, never as 0).
      const dlv = s.deliveryOverdue == null ? null : s.deliveryOverdue + s.deliveryIssue;
      $('kpi-delivery').textContent = dlv == null ? '—' : count(dlv);
      $('kpi-delivery').classList.toggle('down', dlv > 0);
      $('kpi-delivery-foot').textContent = dlv == null ? 'นับไม่สำเร็จ ลองรีเฟรชอีกครั้ง' : `เกินกำหนด ${count(s.deliveryOverdue)} · มีปัญหา ${count(s.deliveryIssue)} · ระหว่างส่ง ${count(s.deliveryTransit)}`;
      handleAlerts(s);
    } catch (error) {
      if (id !== state.summaryReq) return;
      for (const k of ['kpi-awaiting', 'kpi-processing', 'kpi-today', 'kpi-overdue', 'kpi-delivery']) $(k).textContent = '—';
      $('summary-status').textContent = 'โหลดสรุปไม่สำเร็จ: ' + error.message;
      $('summary-status').className = 'ov-status error';
    } finally {
      if (id === state.summaryReq) document.querySelector('.oo-kpis').classList.remove('is-loading');
    }
  }
  // ---------- new-order alerts: the summary carries the newest orders; ids above the last acknowledged one are new.
  // Banner + sound + tab title, and a desktop notification while the tab is in the background (if allowed).
  const SEEN_KEY = 'oo-seen-order-id', SOUND_KEY = 'oo-alert-sound';
  const baseTitle = document.title;
  let alertedMax = 0, audioCtx = null;
  const tabCount = (status, n) => {
    const btn = document.querySelector(`.oo-status-tabs [data-status="${status}"]`);
    if (!btn) return;
    let b = btn.querySelector('.oo-tab-count');
    if (!n) { b?.remove(); return; }
    if (!b) { b = el('span', 'oo-tab-count'); btn.append(b); }
    b.textContent = n > 99 ? '99+' : String(n);
  };
  function beep() {
    if (localStorage.getItem(SOUND_KEY) === 'off') return;
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      const t = audioCtx.currentTime;
      for (const [i, f] of [880, 1320].entries()) {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(audioCtx.destination);
        g.gain.setValueAtTime(0.0001, t + i * 0.22); g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.22 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.22 + 0.2);
        o.start(t + i * 0.22); o.stop(t + i * 0.22 + 0.21);
      }
    } catch { /* no audio: banner still shows */ }
  }
  // Browsers only allow sound after the user has interacted with the page once.
  document.addEventListener('pointerdown', () => { try { audioCtx ||= new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch {} }, { once: true });

  function alertControls() {
    if (document.querySelector('.oo-alert-ctl')) return;
    const box = el('span', 'oo-alert-ctl');
    const sound = el('button', 'mp-btn mp-btn-sm'); sound.type = 'button';
    const paintSound = () => { sound.textContent = localStorage.getItem(SOUND_KEY) === 'off' ? '🔕 เสียงปิด' : '🔔 เสียงเปิด'; };
    sound.addEventListener('click', () => { localStorage.setItem(SOUND_KEY, localStorage.getItem(SOUND_KEY) === 'off' ? 'on' : 'off'); paintSound(); if (localStorage.getItem(SOUND_KEY) !== 'off') beep(); });
    paintSound(); box.append(sound);
    if ('Notification' in window && Notification.permission === 'default') {
      const ask = el('button', 'mp-btn mp-btn-sm', '🖥 เปิดแจ้งเตือนบนเครื่อง'); ask.type = 'button';
      ask.addEventListener('click', async () => { await Notification.requestPermission(); ask.remove(); });
      box.append(ask);
    }
    live.after(box);
  }

  function handleAlerts(s) {
    alertControls();
    tabCount('verify', s.awaitingPayment); tabCount('processing', s.processing); tabCount('taxdocs', s.taxDocsWaiting);
    if (s.deliveryOverdue != null) tabCount('delivery', s.deliveryOverdue + s.deliveryIssue);
    docReminder = s; renderDocReminder();
    const recent = s.recent || [];
    if (!recent.length) return;
    const max = Math.max(...recent.map(o => o.id));
    const seen = Number(localStorage.getItem(SEEN_KEY));
    if (!seen) { localStorage.setItem(SEEN_KEY, String(max)); return; } // first visit: start from now
    const fresh = recent.filter(o => o.id > seen).sort((a, b) => b.id - a.id);
    renderAlert(fresh);
    if (!fresh.length || max <= alertedMax) return;
    const isNew = fresh.filter(o => o.id > alertedMax);
    alertedMax = max;
    beep();
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      const o = isNew[0];
      const n = new Notification(isNew.length > 1 ? `ออเดอร์ใหม่ ${isNew.length} รายการ` : `ออเดอร์ใหม่ #${o.number}`,
        { body: isNew.slice(0, 3).map(x => `#${x.number} ${x.customer} ${money(x.total)}${x.taxDoc ? ' · ขอใบกำกับภาษี' : ''}`).join('\n'), tag: 'oo-new-order' });
      n.onclick = () => { window.focus(); n.close(); };
    }
  }

  // Standing reminder (no dismiss): orders that asked for ใบเสร็จ/ใบกำกับภาษี and still have no document sent.
  let docReminder = null;
  function renderDocReminder() {
    document.querySelector('.oo-doc-reminder')?.remove();
    const list = docReminder?.taxDocsPending || [], total = docReminder?.taxDocsWaiting || 0;
    if (!total) return;
    const unsent = list.filter(o => o.stage === 'unsent').length;
    const box = el('div', 'oo-new-alert oo-doc-reminder'); box.setAttribute('role', 'status');
    const txt = el('div', 'oo-new-alert-text');
    txt.append(el('strong', '', `🧾 ยังไม่ได้ทำใบเสร็จ / ใบกำกับภาษี ${count(total)} ออเดอร์` + (unsent ? ` (ทำแล้วแต่ยังไม่ส่ง ${unsent})` : '')));
    const items = el('ul');
    for (const o of list.slice(0, 5)) {
      const li = el('li');
      const a = el('button', 'oo-new-link', `#${o.number}`); a.type = 'button';
      a.addEventListener('click', () => openOrder(o.id));
      li.append(a, document.createTextNode(` ${o.customer} · ${money(o.total)} · ${thaiDateTime(o.dateCreated)} · ${o.stage === 'todo' ? 'รอทำเอกสาร' : 'ทำแล้ว ยังไม่ส่ง'}`),
        el('div', 'oo-doc-todo', o.stage === 'todo'
          ? 'ต้องทำ: ① ออกใบเสร็จ/ใบกำกับภาษี → ② เปิดออเดอร์ กด "✓ ทำเอกสารแล้ว" (หรืออัปโหลดไฟล์ PDF/JPG) → ③ กด "ส่งอีเมลถึงลูกค้า" หรือถ้าส่งทางอื่น (แนบไปกับสินค้า/LINE) กด "📦 บันทึกว่าส่งแล้ว"'
          : 'ต้องทำ: เปิดออเดอร์ แล้วกด "ส่งอีเมลถึงลูกค้า" หรือถ้าส่งทางอื่น (แนบไปกับสินค้า/LINE) กด "📦 บันทึกว่าส่งแล้ว"'));
      items.append(li);
    }
    if (total > 5) items.append(el('li', 'mp-muted', `และอีก ${count(total - 5)} ออเดอร์`));
    txt.append(items);
    const go = el('button', 'mp-btn mp-btn-sm', 'ไปทำเอกสาร'); go.type = 'button';
    go.addEventListener('click', () => setStatus('taxdocs'));
    box.append(txt);
    if (state.status !== 'taxdocs') box.append(go);
    $('summary-status').after(box);
  }

  function acknowledge(fresh) {
    if (fresh.length) localStorage.setItem(SEEN_KEY, String(Math.max(Number(localStorage.getItem(SEEN_KEY)) || 0, ...fresh.map(o => o.id))));
    renderAlert([]);
  }
  function renderAlert(fresh) {
    document.querySelector('.oo-new-alert')?.remove();
    document.title = fresh.length ? `(${fresh.length}) ${baseTitle}` : baseTitle;
    if (!fresh.length) return;
    const box = el('div', 'oo-new-alert'); box.setAttribute('role', 'alert');
    const txt = el('div', 'oo-new-alert-text');
    txt.append(el('strong', '', `🔔 มีออเดอร์ใหม่ ${fresh.length} รายการ`));
    const items = el('ul');
    for (const o of fresh.slice(0, 5)) {
      const li = el('li');
      const a = el('button', 'oo-new-link', `#${o.number}`); a.type = 'button';
      a.addEventListener('click', () => { acknowledge(fresh); openOrder(o.id); });
      li.append(a, document.createTextNode(` ${o.customer} · ${money(o.total)} · ${STATUS[o.status]?.[0] || o.status}${o.taxDoc ? ' · 🧾 ขอใบกำกับภาษี' : ''}`));
      items.append(li);
    }
    if (fresh.length > 5) items.append(el('li', 'mp-muted', `และอีก ${fresh.length - 5} รายการ`));
    txt.append(items);
    const ok = el('button', 'mp-btn mp-btn-sm', 'รับทราบ'); ok.type = 'button';
    ok.addEventListener('click', () => acknowledge(fresh));
    box.append(txt, ok);
    $('summary-status').after(box);
  }

  document.querySelectorAll('.oo-kpis [data-filter]').forEach(card => {
    const go = () => { setStatus(card.dataset.filter); };
    card.addEventListener('click', go);
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });

  // ---------- order list
  const statusButtons = [...document.querySelectorAll('.oo-status-tabs [data-status]')];
  function setStatus(status) {
    state.status = status; state.page = 1;
    statusButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.status === status)));
    renderDocReminder();
    loadOrders();
  }
  statusButtons.forEach(b => b.addEventListener('click', () => setStatus(b.dataset.status)));
  $('search-form').addEventListener('submit', e => { e.preventDefault(); state.search = $('search').value.trim(); state.page = 1; loadOrders(); });
  $('search').addEventListener('search', () => { if (!$('search').value && state.search) { state.search = ''; state.page = 1; loadOrders(); } });
  $('prev').addEventListener('click', () => { if (state.page > 1) { state.page--; loadOrders(); } });
  $('next').addEventListener('click', () => { state.page++; loadOrders(); });

  async function loadOrders({ quiet = false } = {}) {
    const id = ++state.ordersReq;
    const stateEl = $('orders-state');
    $('orders-title').textContent = 'ออเดอร์ · ' + TAB_LABEL[state.status] + (state.search ? ` · ค้นหา "${state.search}"` : '');
    if (!quiet) { stateEl.hidden = false; stateEl.removeAttribute('data-state'); stateEl.textContent = 'กำลังโหลดออเดอร์…'; $('orders-wrap').classList.add('is-loading'); }
    try {
      const q = new URLSearchParams({ status: state.status, page: state.page, per_page: 50 });
      if (state.search) q.set('q', state.search);
      if (state.filter?.start) { q.set('start', state.filter.start); q.set('end', state.filter.end || state.filter.start); }
      if (state.filter?.product) q.set('product', state.filter.product);
      const data = await api('/api/online-orders?' + q);
      if (id !== state.ordersReq) return;
      renderOrders(data);
      setLive('อัปเดตล่าสุด ' + new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.', 'connected');
    } catch (error) {
      if (id !== state.ordersReq) return;
      setLive('เชื่อมต่อเว็บไซต์ไม่สำเร็จ', 'failed');
      if (quiet && !$('orders-wrap').hidden) return; // keep the last good list on a failed background refresh
      $('orders-wrap').hidden = true; $('pager').hidden = true; $('orders-count').textContent = '';
      stateEl.hidden = false; stateEl.dataset.state = 'error'; stateEl.textContent = 'โหลดออเดอร์ไม่สำเร็จ: ' + error.message;
    } finally {
      if (id === state.ordersReq) $('orders-wrap').classList.remove('is-loading');
    }
  }

  function renderOrders(data) {
    const stateEl = $('orders-state');
    $('orders-count').textContent = data.total ? `ทั้งหมด ${count(data.total)} ออเดอร์` : '';
    if (!data.orders.length) {
      $('orders-wrap').hidden = true; $('pager').hidden = true;
      stateEl.hidden = false; stateEl.removeAttribute('data-state');
      stateEl.textContent = state.search ? 'ไม่พบออเดอร์ที่ตรงกับคำค้นหา' : state.status === 'taxdocs' ? 'ยังไม่มีลูกค้าขอใบเสร็จ / ใบกำกับภาษี (ดูจาก 500 ออเดอร์ล่าสุด)' : state.status === 'delivery' ? 'ไม่มีออเดอร์ที่รอยืนยันรับ — ออเดอร์ที่ส่งแล้วได้รับครบทุกรายการ' : 'ไม่มีออเดอร์ในสถานะนี้';
      return;
    }
    stateEl.hidden = true;
    const overdueBefore = Date.now() - 2 * 86400000;
    $('orders-body').replaceChildren(...data.orders.map(o => {
      const tr = el('tr', 'oo-row');
      tr.tabIndex = 0;
      tr.setAttribute('role', 'link');
      tr.setAttribute('aria-label', `เปิดออเดอร์ #${o.number}`);
      const no = el('td', 'oo-no');
      no.append(el('strong', '', '#' + o.number));
      if (o.hasNote) { const n = el('span', 'oo-note-dot', '✎'); n.title = 'ลูกค้าฝากข้อความ'; n.setAttribute('aria-label', 'ลูกค้าฝากข้อความ'); no.append(n); }
      const date = el('td', '', thaiDateTime(o.dateCreated));
      if (o.status === 'processing' && Date.parse(o.dateCreated) < overdueBefore) { date.append(el('span', 'oo-late', 'ค้าง')); }
      const cust = el('td', 'oo-cust');
      cust.append(el('span', '', o.customer));
      if (o.phone) cust.append(el('small', '', o.phone));
      const st = el('td');
      if (o.docs) { st.append(docBadge(o.docs), el('small', 'oo-doc-type', o.taxDocType || '')); }
      else st.append(o.needsVerify && o.status === 'processing' ? verifyBadge() : badge(o.status));
      const dTag = deliveryTag(o.delivery); if (dTag) st.append(dTag);
      tr.append(no, date, cust, el('td', 'num', money(o.total)), el('td', 'oo-pay', o.paymentMethod || '—'), st);
      const open = () => openOrder(o.id);
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
      return tr;
    }));
    $('orders-wrap').hidden = false;
    $('pager').hidden = data.totalPages <= 1;
    $('page-label').textContent = `หน้า ${count(data.page)} / ${count(data.totalPages)}`;
    $('prev').disabled = data.page <= 1;
    $('next').disabled = data.page >= data.totalPages;
  }

  // ---------- order detail
  const dialog = $('order-dialog'), body = $('od-body');
  let current = null, detailReq = 0;
  $('od-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { if (location.hash.startsWith('#order-')) history.replaceState(null, '', state.view === 'sales' ? '#sales' : location.pathname + location.search); current = null; });

  async function openOrder(id) {
    const req = ++detailReq;
    history.replaceState(null, '', '#order-' + id);
    $('od-title').textContent = 'ออเดอร์ #' + id;
    $('od-sub').textContent = '';
    body.replaceChildren(el('p', 'mp-muted', 'กำลังโหลดรายละเอียด…'));
    if (!dialog.open) dialog.showModal();
    try {
      const data = await api('/api/online-orders/' + encodeURIComponent(id));
      if (req !== detailReq) return;
      current = data;
      renderDetail();
    } catch (error) {
      if (req !== detailReq) return;
      const p = el('p', 'oo-error', 'โหลดรายละเอียดไม่สำเร็จ: ' + error.message);
      const retry = el('button', 'mp-btn mp-btn-sm', 'ลองใหม่');
      retry.type = 'button'; retry.addEventListener('click', () => openOrder(id));
      body.replaceChildren(p, retry);
    }
  }

  function section(title, ...children) {
    const s = el('section', 'od-card oo-sec');
    s.append(el('h3', 'od-h', title), ...children);
    return s;
  }
  function line(label, value, cls = '') { const d = el('div', 'od-line ' + cls); d.append(el('span', '', label), el('span', '', value)); return d; }

  function renderDetail() {
    const { order: o, notes } = current;
    const canUpdate = Boolean(current.canUpdate);
    $('od-title').textContent = 'ออเดอร์ #' + o.number;
    $('od-sub').replaceChildren(o.needsVerify ? verifyBadge() : badge(o.status), document.createTextNode(' สั่งซื้อ ' + thaiDateTime(o.dateCreated)));
    // ตรวจชำระ: show only the payment-check box (slip, confirm, not found, cancel).
    if (o.needsVerify) { body.replaceChildren(paymentCheck(o, canUpdate)); return; }
    const parts = [];

    if (o.customerNote) {
      const box = el('div', 'oo-customer-note');
      box.append(el('strong', '', '📝 ข้อความจากลูกค้า'), el('p', '', o.customerNote));
      parts.push(box);
    }

    // Items
    const list = el('ul', 'oo-items');
    for (const item of o.items) {
      const li = el('li', 'oo-item');
      if (item.image) { const img = el('img'); img.src = item.image; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; li.append(img); }
      else li.append(el('span', 'oo-noimg', '📦'));
      const info = el('div', 'oo-item-info');
      info.append(el('strong', '', item.name));
      const meta = el('small', '', [item.sku ? 'SKU ' + item.sku : 'ไม่มี SKU', ...item.options.map(op => `${op.name}: ${op.value}`)].join(' · '));
      info.append(meta);
      const qty = el('div', 'oo-item-qty');
      qty.append(el('span', '', `${count(item.quantity)} × ${money(item.price)}`), el('strong', '', money(item.total)));
      li.append(info, qty);
      list.append(li);
    }
    const totals = el('div', 'od-money oo-totals');
    totals.append(line('ค่าสินค้า', money(o.subtotal)));
    if (o.discountTotal) totals.append(line('ส่วนลด' + (o.coupons.length ? ` (${o.coupons.join(', ')})` : ''), '−' + money(o.discountTotal), 'od-neg'));
    for (const f of o.fees) totals.append(line(f.name, money(f.total)));
    totals.append(line('ค่าจัดส่ง', money(o.shippingTotal)));
    const net = line('ยอดรวม', money(o.total), 'od-net'); totals.append(net);
    parts.push(section(`สินค้า (${count(o.itemCount)} ชิ้น)`, list, totals));

    // Shipping
    const ship = el('div', 'oo-ship');
    ship.append(el('strong', '', o.shipping.name || '—'));
    for (const l of o.shipping.lines) ship.append(el('span', '', l));
    if (o.shipping.phone) { const a = el('a', 'oo-tel', '📞 ' + o.shipping.phone); a.href = telHref(o.shipping.phone); ship.append(a); }
    const method = el('p', 'od-note', 'วิธีจัดส่ง: ' + (o.shippingMethods.map(m => m.title).join(', ') || '—'));
    parts.push(section('ที่อยู่จัดส่ง', ship, method));
    // ยืนยันได้รับสินค้า: first when it needs attention or when opened from the รอยืนยันรับ tab.
    if (o.delivery) {
      const dSec = deliverySection(o, canUpdate);
      if (state.status === 'delivery' || ['issue', 'overdue'].includes(o.delivery.state)) parts.splice(o.customerNote ? 1 : 0, 0, dSec); else parts.push(dSec);
    }

    // Payment
    const pay = el('div', 'od-money');
    pay.append(line('วิธีชำระ', o.paymentMethod || '—'));
    pay.append(line('ชำระเมื่อ', o.datePaid ? thaiDateTime(o.datePaid) : 'ยังไม่ชำระ', o.datePaid ? '' : 'od-dim'));
    if (o.transactionId) pay.append(line('เลขอ้างอิง', o.transactionId));
    if (o.billing.email) pay.append(line('อีเมล', o.billing.email));
    if (o.billing.phone && o.billing.phone !== o.shipping.phone) { const d = line('เบอร์ผู้สั่งซื้อ', ''); const a = el('a', 'oo-tel', o.billing.phone); a.href = telHref(o.billing.phone); d.lastChild.append(a); pay.append(d); }
    // ตรวจการชำระเงิน: shown first while the order waits for payment / slip check.
    if (o.needsVerify) parts.splice(o.customerNote ? 1 : 0, 0, paymentCheck(o, canUpdate));
    parts.push(section('การชำระเงิน', pay));
    // ใบเสร็จ / ใบกำกับภาษี: first when opened from the ขอใบกำกับภาษี tab.
    const docSec = docsSection(o, current.docs || { files: [], sends: [] }, canUpdate);
    if (state.status === 'taxdocs') parts.splice(o.customerNote ? 1 : 0, 0, docSec); else parts.push(docSec);

    // Actions
    const printRow = el('div', 'oo-actions');
    const pl = el('button', 'mp-btn mp-btn-sm', '🖨 ใบรายการสินค้า (A6)'); pl.type = 'button'; pl.addEventListener('click', () => printDoc('packing'));
    const lb = el('button', 'mp-btn mp-btn-sm', '🖨 ใบปะหน้า (A6)'); lb.type = 'button'; lb.addEventListener('click', () => printDoc('label'));
    const both = el('button', 'mp-btn mp-btn-sm', '🖨 พิมพ์ทั้งสองใบ'); both.type = 'button'; both.addEventListener('click', () => printDoc('both'));
    printRow.append(pl, lb, both);
    if (canUpdate) parts.push(section('อัปเดตออเดอร์', statusForm(o), trackingForm(o), noteForm(o), printRow));
    else parts.push(section('พิมพ์เอกสาร', printRow, el('p', 'od-note', 'คุณมีสิทธิ์ดูออเดอร์อย่างเดียว — การเปลี่ยนสถานะ/เพิ่มโน้ตต้องได้รับสิทธิ์ "ดู + อัปเดต" จาก Super Admin')));

    // Notes
    const notesList = el('ol', 'oo-notes');
    if (!notes.length) notesList.append(el('li', 'mp-muted', 'ยังไม่มีโน้ต'));
    const NOTES_SHOWN = 3; // latest few; the rest behind "ดูทั้งหมด"
    notes.forEach((n, i) => {
      const li = el('li', 'oo-note');
      li.dataset.customer = String(n.customerNote);
      if (i >= NOTES_SHOWN) li.hidden = true;
      const head = el('div', 'oo-note-head');
      head.append(el('span', 'oo-note-type', n.customerNote ? 'แจ้งลูกค้า' : 'ภายใน'), el('small', '', `${thaiDateTime(n.date)}${n.author ? ' · ' + n.author : ''}`));
      li.append(head, el('p', '', n.note));
      notesList.append(li);
    });
    const noteParts = [notesList];
    if (notes.length > NOTES_SHOWN) {
      const more = el('button', 'mp-btn mp-btn-sm oo-notes-more', `ดูทั้งหมด (${notes.length})`); more.type = 'button';
      more.addEventListener('click', () => {
        const open = more.dataset.open !== 'true';
        more.dataset.open = String(open);
        notesList.querySelectorAll('.oo-note').forEach((li, i) => { if (i >= NOTES_SHOWN) li.hidden = !open; });
        more.textContent = open ? 'ย่อ' : `ดูทั้งหมด (${notes.length})`;
      });
      noteParts.push(more);
    }
    parts.push(section('โน้ตของออเดอร์', ...noteParts));
    body.replaceChildren(...parts);
  }

  // ---------- ใบเสร็จ / ใบกำกับภาษี: upload the files, then e-mail them to the customer (server sends over SMTP).
  const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
  const fileSize = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  async function uploadDoc(orderId, file) {
    let response;
    try {
      response = await fetch(`/api/online-orders/${orderId}/docs`, { method: 'POST', cache: 'no-store', body: file,
        headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name), 'X-PRPlus-Request': '1' } });
    } catch { throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ'); }
    let data = null;
    try { data = await response.json(); } catch {}
    if (!response.ok) throw new Error(data?.error || 'อัปโหลดไม่สำเร็จ');
    return data;
  }

  function docsSection(o, docs, canUpdate, errorText = '') {
    const sec = el('section', 'od-card oo-sec oo-docs-sec');
    sec.append(el('h3', 'od-h', '🧾 ใบเสร็จ / ใบกำกับภาษี'));
    const rerender = (next, err = '') => { current.docs = next; sec.replaceWith(docsSection(o, next, canUpdate, err)); };
    const r = o.taxDoc;
    if (r) {
      const info = el('div', 'od-money');
      info.append(line('เอกสารที่ขอ', r.typeLabel));
      if (r.entityLabel) info.append(line('ในนาม', r.entityLabel));
      if (r.name) info.append(line('ชื่อ', r.name));
      if (r.taxId) info.append(line('เลขผู้เสียภาษี', r.taxId));
      if (r.branch) info.append(line('สาขา', r.branch));
      if (r.address?.length) info.append(line('ที่อยู่', r.address.join(' ')));
      sec.append(info);
      // คัดลอกข้อมูลออกเอกสาร (ชื่อ / เลขผู้เสียภาษี / สาขา / ที่อยู่) ไปวางในโปรแกรมออกใบกำกับภาษี
      const copyText = [r.name && `ชื่อ: ${r.name}`, r.taxId && `เลขประจำตัวผู้เสียภาษี: ${r.taxId}`, r.branch && `สาขา: ${r.branch}`,
        r.address?.length && `ที่อยู่: ${r.address.join(' ')}`].filter(Boolean).join('\n');
      if (copyText) {
        const copy = el('button', 'mp-btn mp-btn-sm oo-copy', '📋 คัดลอกข้อมูลใบกำกับภาษี');
        copy.type = 'button';
        copy.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(copyText);
            copy.textContent = '✅ คัดลอกแล้ว';
          } catch { copy.textContent = 'คัดลอกไม่สำเร็จ'; }
          setTimeout(() => { copy.textContent = '📋 คัดลอกข้อมูลใบกำกับภาษี'; }, 2000);
        });
        sec.append(copy);
      }
    } else sec.append(el('p', 'od-note', 'ลูกค้าไม่ได้ขอเอกสารตอนสั่งซื้อ — แนบส่งได้ถ้าลูกค้าขอทางช่องทางอื่น'));

    const msg = formStatus();
    if (errorText) { msg.dataset.state = 'error'; msg.textContent = errorText; }
    const call = async (btn, path, opts) => {
      btn.disabled = true; msg.dataset.state = ''; msg.textContent = 'กำลังบันทึก…';
      try { await api(path, opts); await refreshNotes(); renderDetail(); if (state.status === 'taxdocs') loadOrders({ quiet: true }); }
      catch (error) { btn.disabled = false; msg.dataset.state = 'error'; msg.textContent = 'บันทึกไม่สำเร็จ: ' + error.message; }
    };
    // สถานะเอกสาร: ① ทำเอกสาร ② ส่งให้ลูกค้า (อีเมลจาก Dashboard หรือช่องทางอื่น)
    const live = docs.sends.find(s => !s.cancelledAt);
    const steps = el('div', 'oo-doc-steps');
    const step = (done, text, sub) => { const s = el('div', 'oo-doc-step'); s.dataset.done = done ? '1' : ''; s.append(el('strong', '', (done ? '✅ ' : '⏳ ') + text)); if (sub) s.append(el('small', '', sub)); return s; };
    const isIssued = docs.issued || docs.files.length || live;
    steps.append(
      step(isIssued, 'ทำเอกสารแล้ว', docs.issued ? `${docs.issued.docNo ? 'เลขที่ ' + docs.issued.docNo + ' · ' : ''}${docs.issued.issuedBy} · ${thaiDateTime(docs.issued.issuedAt)}` : isIssued ? 'มีไฟล์เอกสารแล้ว' : 'ยังไม่ได้ทำ'),
      step(live, 'ส่งให้ลูกค้าแล้ว', live ? `${live.channel || 'อีเมล'}${live.email ? ' · ' + live.email : ''} · ${live.sentBy} · ${thaiDateTime(live.sentAt)}` : 'ยังไม่ได้ส่ง'));
    if (canUpdate) {
      // ยกเลิกในกล่องสถานะ: ส่งแล้ว → ยกเลิกการส่งล่าสุด; ทำเอกสารแล้ว → ยกเลิกได้เมื่อยังไม่มีการส่ง
      const xBtn = () => { const b = el('button', 'mp-btn mp-btn-sm oo-step-x', 'ยกเลิก'); b.type = 'button'; return b; };
      if (live) {
        const b = xBtn();
        b.addEventListener('click', async () => {
          const reason = prompt(`เหตุผลที่ยกเลิกการส่ง (${live.channel || 'อีเมล'})`, '');
          if (reason === null) return;
          if (!reason.trim()) { msg.dataset.state = 'error'; msg.textContent = 'กรุณาระบุเหตุผลที่ยกเลิก'; return; }
          const notify = !live.channel && await confirmChange(`ส่งอีเมลแจ้ง ${live.email} ให้งดใช้เอกสารฉบับนี้ด้วยไหม?\n(กด "ยกเลิก" = ไม่แจ้งลูกค้า)`);
          call(b, `/api/online-orders/${o.id}/docs/sends/${live.id}/cancel`, { method: 'POST', body: { reason: reason.trim(), notify } });
        });
        steps.children[1].append(b);
      } else if (docs.issued) {
        const b = xBtn();
        b.addEventListener('click', async () => { if (await confirmChange('ยกเลิกสถานะ "ทำเอกสารแล้ว"?')) call(b, `/api/online-orders/${o.id}/docs/issued/undo`, { method: 'POST' }); });
        steps.children[0].append(b);
      }
    }
    sec.append(steps);
    if (canUpdate) {
      const acts = el('div', 'oo-actions');
      if (!docs.issued && !live) {
        const b = el('button', 'mp-btn mp-btn-sm', '✔ ทำเอกสารแล้ว'); b.type = 'button';
        b.addEventListener('click', () => {
          const docNo = prompt('เลขที่เอกสาร (ไม่บังคับ)', '');
          if (docNo === null) return;
          call(b, `/api/online-orders/${o.id}/docs/issued`, { method: 'POST', body: { docNo: docNo.trim() } });
        });
        acts.append(b);
      }
      if (!live) {
        const b = el('button', 'mp-btn mp-btn-sm', '📦 บันทึกว่าส่งแล้ว (ช่องทางอื่น)'); b.type = 'button';
        b.addEventListener('click', () => {
          b.hidden = true;
          const form = el('form', 'oo-form oo-manual-send');
          const ch = el('select', 'mp-input'); ch.required = true;
          ch.append(new Option('— เลือกช่องทาง —', ''), ...['อีเมล (ส่งเอง)', 'LINE', 'ไปรษณีย์', 'ส่งไปกับสินค้า', 'ลูกค้ารับเอง', 'อื่นๆ'].map(v => new Option(v, v)));
          const l1 = el('label', '', 'ส่งทาง'); l1.append(ch);
          const det = el('input', 'mp-input'); det.maxLength = 200; det.placeholder = 'เช่น LINE คุณภารดี / เลขพัสดุ';
          const l2 = el('label', '', 'รายละเอียด (ไม่บังคับ)'); l2.append(det);
          const no = el('input', 'mp-input'); no.maxLength = 60; no.value = docs.issued?.docNo || '';
          const l3 = el('label', '', 'เลขที่เอกสาร (ไม่บังคับ)'); l3.append(no);
          const ok = el('button', 'mp-btn mp-btn-sm mp-btn-primary', 'บันทึก'); ok.type = 'submit';
          const cancel = el('button', 'mp-btn mp-btn-sm', 'ยกเลิก'); cancel.type = 'button';
          cancel.addEventListener('click', () => { form.remove(); b.hidden = false; });
          form.append(l1, l2, l3, ok, cancel);
          form.addEventListener('submit', e => { e.preventDefault(); call(ok, `/api/online-orders/${o.id}/docs/manual-send`, { method: 'POST', body: { channel: ch.value, detail: det.value.trim(), docNo: no.value.trim() } }); });
          acts.after(form); ch.focus();
        });
        acts.append(b);
      }
      if (acts.childElementCount) sec.append(acts);
    }
    // Files
    const list = el('ul', 'oo-docs');
    if (!docs.files.length) list.append(el('li', 'mp-muted', 'ยังไม่มีไฟล์'));
    for (const f of docs.files) {
      const li = el('li', 'oo-doc');
      const a = el('a', '', (f.mime === 'application/pdf' ? '📄 ' : '🖼 ') + f.name);
      a.href = `/api/online-orders/${o.id}/docs/${f.id}`; a.target = '_blank'; a.rel = 'noopener';
      const meta = el('small', '', `${fileSize(f.size)} · ${f.uploadedBy} · ${thaiDateTime(f.uploadedAt)}`);
      const info = el('div', 'oo-doc-info'); info.append(a, meta);
      li.append(info);
      if (f.sentAt) { const b = el('span', 'oo-badge', 'ส่งแล้ว'); b.dataset.tone = 'green'; li.append(b); }
      if (canUpdate) {
        const del = el('button', 'mp-btn mp-btn-sm', 'ลบ'); del.type = 'button';
        del.addEventListener('click', async () => {
          if (!(await confirmChange(`ลบไฟล์ "${f.name}"?`))) return;
          del.disabled = true;
          try { rerender(await api(`/api/online-orders/${o.id}/docs/${f.id}`, { method: 'DELETE' })); }
          catch (error) { del.disabled = false; msg.dataset.state = 'error'; msg.textContent = 'ลบไม่สำเร็จ: ' + error.message; }
        });
        li.append(del);
      }
      list.append(li);
    }
    sec.append(list);

    if (canUpdate) {
      const input = el('input'); input.type = 'file'; input.multiple = true; input.accept = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'; input.hidden = true;
      const up = el('button', 'mp-btn mp-btn-sm', '＋ อัปโหลดไฟล์ (PDF / JPG / PNG)'); up.type = 'button';
      up.addEventListener('click', () => input.click());
      input.addEventListener('change', async () => {
        const chosen = [...input.files];
        input.value = '';
        const badFile = chosen.find(f => !DOC_TYPES.includes(f.type) || f.size > 10 * 1048576);
        if (badFile) { msg.dataset.state = 'error'; msg.textContent = `"${badFile.name}" ใช้ไม่ได้ — รองรับเฉพาะ PDF / JPG / PNG ขนาดไม่เกิน 10 MB`; return; }
        up.disabled = true;
        let next = null;
        try {
          for (const [i, f] of chosen.entries()) { msg.dataset.state = ''; msg.textContent = `กำลังอัปโหลด ${i + 1}/${chosen.length}: ${f.name}`; next = await uploadDoc(o.id, f); }
          rerender(next);
        } catch (error) {
          // Files uploaded before the failure stay listed; the error stays visible.
          const text = 'อัปโหลดไม่สำเร็จ: ' + error.message;
          if (next) rerender(next, text); else { up.disabled = false; msg.dataset.state = 'error'; msg.textContent = text; }
        }
      });
      const row = el('div', 'oo-actions'); row.append(up, input);
      sec.append(row);

      // Send
      const form = el('form', 'oo-form oo-doc-send');
      const email = el('input', 'mp-input'); email.type = 'email'; email.required = true; email.maxLength = 120; email.value = o.billing.email || ''; email.autocomplete = 'off';
      const l1 = el('label', '', 'อีเมลลูกค้า'); l1.append(email);
      const note = el('textarea', 'mp-input'); note.rows = 2; note.maxLength = 1000; note.placeholder = 'ข้อความถึงลูกค้า (ไม่บังคับ)';
      const l2 = el('label', 'oo-wide', 'ข้อความเพิ่มเติม'); l2.append(note);
      const n = docs.files.length;
      const send = el('button', 'mp-btn mp-btn-sm mp-btn-primary', n ? `📧 ส่งอีเมลถึงลูกค้า (${n} ไฟล์)` : '📧 ส่งอีเมลถึงลูกค้า'); send.type = 'submit';
      send.disabled = !n || !docs.mailReady;
      form.append(l1, l2, send);
      if (!docs.mailReady) form.append(el('small', 'oo-hint oo-warn', 'ยังไม่ได้ตั้งค่าอีเมลผู้ส่ง (SMTP) ของ Dashboard — อัปโหลดไฟล์เก็บไว้ได้ แต่ยังส่งอีเมลไม่ได้'));
      else if (!n) form.append(el('small', 'oo-hint', 'อัปโหลดไฟล์ก่อน แล้วจึงกดส่ง ไฟล์ทั้งหมดจะแนบไปในอีเมลฉบับเดียว'));
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const to = email.value.trim();
        const ok = await confirmChange(`ส่งอีเมลพร้อมไฟล์แนบ ${n} ไฟล์\nถึง ${to}\nของออเดอร์ #${o.number}?\n\n${docs.files.map(f => '• ' + f.name).join('\n')}`);
        if (!ok) return;
        setBusy(form, true); msg.dataset.state = ''; msg.textContent = 'กำลังส่งอีเมล…';
        try {
          await api(`/api/online-orders/${o.id}/docs/send`, { method: 'POST', body: { email: to, message: note.value.trim() } });
          await refreshNotes(); // reloads docs + the internal note the server added
          renderDetail();
          if (state.status === 'taxdocs') loadOrders({ quiet: true });
        } catch (error) { setBusy(form, false); msg.dataset.state = 'error'; msg.textContent = 'ส่งไม่สำเร็จ: ' + error.message; }
      });
      sec.append(form);
    }
    sec.append(msg);

    // History
    if (docs.sends.length) {
      const hist = el('ul', 'oo-doc-sends');
      for (const s of docs.sends) {
        const li = el('li', 'oo-doc-send-row');
        const head = el('div', 'oo-doc-send-head');
        const what = s.channel ? `ส่งทาง${s.channel}${s.email ? ' (' + s.email + ')' : ''}${s.docNo ? ' · เลขที่ ' + s.docNo : ''}` : `ส่งอีเมลถึง ${s.email} · ${s.files.length} ไฟล์`;
        head.append(el('span', s.cancelledAt ? 'oo-cancelled' : '', `${s.cancelledAt ? '🚫' : '✅'} ${what} · ${thaiDateTime(s.sentAt)} · โดย ${s.sentBy}`));
        li.append(head);
        if (s.cancelledAt) {
          li.append(el('small', 'oo-cancel-note', `ยกเลิกแล้ว ${thaiDateTime(s.cancelledAt)} โดย ${s.cancelledBy} · เหตุผล: ${s.cancelReason}${s.cancelNotified ? ' · แจ้งลูกค้าทางอีเมลแล้ว' : ' · ไม่ได้แจ้งลูกค้า'}`));
        } else if (canUpdate) {
          const btn = el('button', 'mp-btn mp-btn-sm', 'ยกเลิก'); btn.type = 'button';
          head.append(btn);
          btn.addEventListener('click', () => {
            btn.hidden = true;
            const form = el('form', 'oo-form oo-cancel-form');
            const reason = el('input', 'mp-input'); reason.required = true; reason.maxLength = 500; reason.placeholder = 'เช่น ชื่อบริษัทในเอกสารผิด';
            const l1 = el('label', 'oo-wide', 'เหตุผลที่ยกเลิก'); l1.append(reason);
            const notify = el('input'); notify.type = 'checkbox'; notify.checked = !s.channel;
            const l2 = el('label', 'oo-check'); l2.append(notify, document.createTextNode(' ส่งอีเมลแจ้งลูกค้าว่าให้งดใช้เอกสารฉบับนี้'));
            const ok = el('button', 'mp-btn mp-btn-sm mp-btn-primary', 'ยืนยันยกเลิก'); ok.type = 'submit';
            const no = el('button', 'mp-btn mp-btn-sm', 'ไม่ยกเลิก'); no.type = 'button';
            no.addEventListener('click', () => { form.remove(); btn.hidden = false; });
            const st = formStatus();
            form.append(l1, ...(s.channel ? [] : [l2]), ok, no, st);
            form.addEventListener('submit', async e => {
              e.preventDefault();
              setBusy(form, true); st.dataset.state = ''; st.textContent = notify.checked ? 'กำลังส่งอีเมลแจ้งยกเลิก…' : 'กำลังบันทึก…';
              try {
                await api(`/api/online-orders/${o.id}/docs/sends/${s.id}/cancel`, { method: 'POST', body: { reason: reason.value.trim(), notify: notify.checked } });
                await refreshNotes(); renderDetail();
                if (state.status === 'taxdocs') loadOrders({ quiet: true });
              } catch (error) { setBusy(form, false); st.dataset.state = 'error'; st.textContent = 'ยกเลิกไม่สำเร็จ: ' + error.message; }
            });
            li.append(form);
            reason.focus();
          });
        }
        hist.append(li);
      }
      sec.append(el('p', 'od-note', 'ประวัติการส่ง'), hist);
    }
    return sec;
  }

  function paymentCheck(o, canUpdate) {
    const box = el('section', 'od-card oo-sec oo-paycheck');
    box.append(el('h3', 'od-h', '💳 ตรวจการชำระเงิน'));
    const amt = el('div', 'oo-pay-amount'); amt.append(el('small', '', 'ยอดที่ต้องได้รับ'), el('strong', '', money(o.total)));
    const meta = el('div', 'od-money');
    meta.append(line('วิธีชำระ', o.paymentMethod || '—'), line('สั่งซื้อเมื่อ', thaiDateTime(o.dateCreated)), line('ชื่อผู้สั่งซื้อ', o.billing.name || o.shipping.name || '—'));
    box.append(amt, meta);
    // ข้อมูลที่ลูกค้ากรอกตอนแจ้งโอน (Seed Confirm); falls back to the bank saved on the order.
    const given = (label, value) => line(label, value || 'ไม่ได้ระบุ', value ? '' : 'od-dim');
    const confs = o.confirmations || [];
    const ev = el('div', 'oo-evidence'), info = el('div', 'oo-evidence-info');
    if (!confs.length) {
      const c = el('div', 'od-money oo-confirm');
      c.append(el('h4', 'oo-confirm-h', 'ข้อมูลที่ลูกค้าแจ้งโอน'), given('โอนจากธนาคาร', o.fromBank), given('ชื่อบัญชีผู้โอน', o.fromAccName), given('เลขบัญชีผู้โอน', o.fromAccNo));
      info.append(c);
    }
    for (const cf of confs) {
      const c = el('div', 'od-money oo-confirm');
      c.append(el('h4', 'oo-confirm-h', 'ข้อมูลที่ลูกค้าแจ้งโอน' + (cf.submittedAt ? ' · ' + thaiDateTime(cf.submittedAt) : '')));
      if (cf.amount != null) {
        const diff = Math.round((cf.amount - o.total) * 100) / 100;
        const amtLine = line('ยอดที่แจ้งโอน', money(cf.amount) + (diff === 0 ? ' ✓ ตรงกับยอดออเดอร์' : ` ⚠ ${diff > 0 ? 'เกิน' : 'ขาด'} ${money(Math.abs(diff))}`));
        amtLine.dataset.match = String(diff === 0);
        c.append(amtLine);
      } else c.append(given('ยอดที่แจ้งโอน', ''));
      const fromBank = o.fromBank || (/โอนจากธนาคาร:\s*([^)]*\)?)/.exec(cf.detail)?.[1] ?? '');
      c.append(given('โอนจากธนาคาร', fromBank));
      c.append(given('ชื่อบัญชีผู้โอน', o.fromAccName), given('เลขบัญชีผู้โอน', o.fromAccNo));
      c.append(given('วันเวลาที่โอน', cf.transferDate), given('ชื่อผู้แจ้ง', cf.name), given('เบอร์ติดต่อ', cf.contact));
      // บัญชีร้าน: ซ่อนถ้าเป็นค่าเดียวกับบัญชีผู้โอนที่แสดงแล้ว (ข้อมูลซ้ำ)
      const toParts = [cf.toBank, cf.toAccountName, cf.toAccountNo].filter(x => x && !/^x+$/i.test(x));
      const shown = [fromBank, o.fromAccName, o.fromAccNo].filter(Boolean);
      if (!toParts.length || !toParts.every(x => shown.includes(x))) c.append(given('โอนเข้าบัญชีร้าน', toParts.join(' · ')));
      if (cf.remark && cf.remark !== cf.detail) c.append(line('หมายเหตุจากลูกค้า', cf.remark));
      // ข้อความรายละเอียด: ตัดส่วนธนาคาร/เลขบัญชี/ชื่อบัญชีที่แสดงในบรรทัดด้านบนแล้ว เหลือเฉพาะข้อความอื่น (เช่น รายการสินค้า)
      if (cf.detail) {
        const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        let rest = cf.detail;
        for (const [label, v] of [['โอนจากธนาคาร', fromBank], ['เลขบัญชี', o.fromAccNo], ['ชื่อบัญชี', o.fromAccName]])
          if (v) rest = rest.replace(new RegExp(esc(label) + '\\s*:\\s*' + esc(v)), ' ');
        rest = rest.replace(/\s+/g, ' ').trim();
        if (rest) c.append(line('รายละเอียด', rest));
      }
      info.append(c);
    }
    const slips = el('div', 'oo-slips');
    if (o.slips?.length) for (const u of o.slips) { const a = el('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; const img = el('img'); img.src = u; img.alt = 'สลิปการโอน'; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; a.append(img); a.addEventListener('click', e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); openSlip(u); }); slips.append(a); }
    else slips.append(el('p', 'od-note', 'เว็บไซต์ไม่ได้เก็บรูปสลิปไว้ในออเดอร์ — ตรวจยอดเงินเข้าจากแอปธนาคาร หรือดูสลิปในอีเมล "Admin Checking Payment" / แชท LINE'));
    ev.append(info, slips); box.append(ev);
    if (o.customerNote) { const cn = el('div', 'oo-customer-note'); cn.append(el('strong', '', '📝 ข้อความจากลูกค้า'), el('p', '', o.customerNote)); box.append(cn); }
    if (!canUpdate) { box.append(el('p', 'od-note', 'ต้องมีสิทธิ์ "ดู + อัปเดต" จึงยืนยันการชำระเงินได้')); return box; }
    const form = el('form', 'oo-form');
    const at = el('input', 'mp-input'); at.maxLength = 40; at.placeholder = 'เช่น 20/11 14:32 น.';
    const l1 = el('label', '', 'เวลาโอนตามสลิป (ไม่บังคับ)'); l1.append(at);
    const note = el('input', 'mp-input'); note.maxLength = 500; note.placeholder = 'เช่น ธนาคาร/เลขอ้างอิง หรือเหตุผลที่ไม่พบยอด';
    const l2 = el('label', '', 'หมายเหตุ'); l2.append(note);
    const ok = el('button', 'mp-btn mp-btn-sm mp-btn-primary', '✓ ยืนยันรับเงิน → ย้ายไปรอจัดส่ง'); ok.type = 'button';
    const no = el('button', 'mp-btn mp-btn-sm', '✕ ไม่พบยอดเงิน'); no.type = 'button';
    const notifyWrap = el('label', 'oo-check'); const notify = el('input'); notify.type = 'checkbox'; notifyWrap.append(notify, document.createTextNode(' แจ้งลูกค้าว่ายังไม่พบยอด (ลูกค้าได้รับอีเมล)'));
    const msg = formStatus();
    const acts = el('div', 'oo-pay-actions'); acts.append(ok, no);
    form.append(l1, l2, acts, notifyWrap, msg);
    const send = async (action) => {
      if (action === 'reject' && !note.value.trim()) { msg.dataset.state = 'error'; msg.textContent = 'กรุณาระบุเหตุผลที่ไม่พบยอดเงินในช่องหมายเหตุ'; note.focus(); return; }
      const yes = await confirmChange(action === 'confirm'
        ? `ยืนยันว่าได้รับเงิน ${money(o.total)} ของออเดอร์ #${o.number} แล้ว?\n\nสถานะจะเปลี่ยนเป็น "รอจัดส่ง" และบันทึกว่าคุณเป็นผู้ตรวจ`
        : `บันทึกว่าไม่พบยอดเงินของออเดอร์ #${o.number}?\nสถานะยังคงเดิม${notify.checked ? '\nลูกค้าจะได้รับอีเมลแจ้ง' : ''}`);
      if (!yes) return;
      setBusy(form, true); msg.dataset.state = ''; msg.textContent = 'กำลังบันทึก…';
      try {
        await api(`/api/online-orders/${o.id}/payment`, { method: 'POST', body: { action, note: note.value.trim(), transferAt: at.value.trim(), notifyCustomer: notify.checked } });
        await refreshNotes(); renderDetail(); loadOrders({ quiet: true }); loadSummary();
      } catch (error) { msg.dataset.state = 'error'; msg.textContent = 'บันทึกไม่สำเร็จ: ' + error.message; setBusy(form, false); }
    };
    ok.addEventListener('click', () => send('confirm'));
    no.addEventListener('click', () => send('reject'));
    box.append(form, cancelForm(o));
    return box;
  }

  // ยกเลิกคำสั่งซื้อ from the ตรวจชำระ box: reason required, optional email to the customer.
  function cancelForm(o) {
    const form = el('form', 'oo-form oo-cancel');
    form.append(el('h4', 'oo-cancel-h', '🚫 ยกเลิกคำสั่งซื้อ'));
    const reason = el('textarea', 'mp-input'); reason.rows = 2; reason.maxLength = 500; reason.placeholder = 'เช่น ยอดโอนไม่ครบ / ลูกค้าขอยกเลิก / สินค้าหมด';
    const l1 = el('label', 'oo-wide', 'เหตุผลที่ยกเลิก (จำเป็น)'); l1.append(reason);
    const notifyWrap = el('label', 'oo-check'); const notify = el('input'); notify.type = 'checkbox'; notify.checked = !s.channel;
    notifyWrap.append(notify, document.createTextNode(' ส่งอีเมลแจ้งเหตุผลให้ลูกค้า' + (o.billing.email ? ` (${o.billing.email})` : '')));
    const btn = el('button', 'mp-btn mp-btn-sm oo-btn-danger', 'ยกเลิกคำสั่งซื้อ'); btn.type = 'submit';
    const msg = formStatus();
    form.append(l1, notifyWrap, btn, msg);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const why = reason.value.trim();
      if (!why) { msg.dataset.state = 'error'; msg.textContent = 'กรุณาระบุเหตุผลที่ยกเลิก'; reason.focus(); return; }
      const yes = await confirmChange(`ยกเลิกคำสั่งซื้อ #${o.number} (${money(o.total)})?\n\nเหตุผล: ${why}\n${notify.checked ? 'ลูกค้าจะได้รับอีเมลแจ้งเหตุผล' : 'ไม่ส่งอีเมลแจ้งลูกค้า'}\n\nสถานะจะเปลี่ยนเป็น "ยกเลิก"`);
      if (!yes) return;
      setBusy(form, true); msg.dataset.state = ''; msg.textContent = 'กำลังยกเลิก…';
      try {
        await api(`/api/online-orders/${o.id}/payment`, { method: 'POST', body: { action: 'cancel', note: why, notifyCustomer: notify.checked } });
        await refreshNotes(); renderDetail(); loadOrders({ quiet: true }); loadSummary();
      } catch (error) { msg.dataset.state = 'error'; msg.textContent = 'ยกเลิกไม่สำเร็จ: ' + error.message; setBusy(form, false); }
    });
    return form;
  }

  // Slip lightbox: a dialog on top of the order dialog; click anywhere / Esc / ✕ closes it.
  let slipBox = null;
  function openSlip(url) {
    if (!slipBox) {
      slipBox = el('dialog', 'oo-lightbox');
      slipBox.setAttribute('aria-label', 'สลิปการโอน');
      const close = el('button', 'oo-lightbox-close', '✕'); close.type = 'button'; close.setAttribute('aria-label', 'ปิด');
      const img = el('img'); img.alt = 'สลิปการโอน'; img.referrerPolicy = 'no-referrer';
      const open = el('a', 'oo-lightbox-open', 'เปิดในแท็บใหม่ ↗'); open.target = '_blank'; open.rel = 'noopener noreferrer';
      slipBox.append(close, img, open);
      slipBox.addEventListener('click', e => { if (e.target !== open) slipBox.close(); });
      document.body.append(slipBox);
    }
    slipBox.querySelector('img').src = url;
    slipBox.querySelector('a').href = url;
    slipBox.showModal();
  }

  // ---------- ยืนยันได้รับสินค้า: confirm / report a problem / clear it / undo (orders_update; the server re-checks).
  function deliverySection(o, canUpdate) {
    const d = o.delivery, info = deliveryInfo(d);
    const box = el('div', 'oo-dlv');
    const stateBox = el('div', 'oo-dlv-state'); stateBox.dataset.tone = info.tone;
    stateBox.append(el('strong', '', info.label));
    if (info.sub) stateBox.append(el('small', '', info.sub));
    box.append(stateBox);
    const facts = el('div', 'od-money');
    facts.append(line('ขนส่ง', d.carrier || 'ไม่ระบุ', d.carrier ? '' : 'od-dim'));
    facts.append(line('ส่งเมื่อ', d.shippedAt ? thaiDateTime(d.shippedAt) : '—'));
    facts.append(line('อีเมลถามลูกค้า', d.askedAt ? 'ส่งแล้ว ' + thaiDateTime(d.askedAt) : 'ยังไม่ได้ส่ง', d.askedAt ? '' : 'od-dim'));
    if (d.state === 'confirmed') facts.append(line('ได้รับเมื่อ', thaiDateTime(d.deliveredAt)));
    if (d.state === 'auto') facts.append(line('ถือว่าได้รับเมื่อ', thaiDateTime(d.deliveredAt)));
    if (d.state === 'issue') facts.append(line('แจ้งปัญหาเมื่อ', `${thaiDateTime(d.issueAt)}${d.issueBy ? ' · ' + d.issueBy : ''}`));
    if (d.state === 'transit' || d.state === 'overdue') facts.append(line('ปิดงานอัตโนมัติ', `${thaiDateTime(d.closeAt)} (ส่งแล้ว ${d.closeDays} วัน ถ้าไม่มีใครแจ้งปัญหา)`));
    box.append(facts, deliveryFiles(o, canUpdate));
    if (!canUpdate) return section('การรับสินค้า', box);

    const form = el('form', 'oo-dlv-actions');
    const note = el('textarea', 'mp-input'); note.rows = 2; note.maxLength = 500;
    note.placeholder = d.state === 'issue' ? 'วิธีที่เคลียร์ปัญหา (ไม่บังคับ)' : 'หมายเหตุ เช่น เห็นรูปส่งสำเร็จในแอป Lalamove / โทรถามลูกค้าแล้ว — ถ้าจะแจ้งปัญหา ต้องกรอกช่องนี้';
    const msg = formStatus();
    const btn = (label, action, primary) => { const b = el('button', 'mp-btn mp-btn-sm' + (primary ? ' mp-btn-primary' : ''), label); b.type = 'button'; b.addEventListener('click', () => submit(action)); return b; };
    const buttons = [];
    if (d.state !== 'confirmed') buttons.push(btn('✅ ยืนยันว่าลูกค้าได้รับแล้ว', 'confirm', true));
    if (d.state === 'issue') buttons.push(btn('เคลียร์ปัญหาแล้ว (ยังไม่ยืนยันรับ)', 'resolve'));
    else buttons.push(btn('⚠️ แจ้งปัญหา', 'issue'));
    if (d.state === 'confirmed') buttons.push(btn('ยกเลิกการยืนยัน', 'undo'));
    form.append(note, ...buttons, msg);
    async function submit(action) {
      const text = note.value.trim();
      if (action === 'issue' && !text) { msg.dataset.state = 'error'; msg.textContent = 'กรุณาพิมพ์ปัญหาในช่องหมายเหตุก่อน เช่น ลูกค้าแจ้งว่ายังไม่ได้รับของ'; note.focus(); return; }
      const ask = { confirm: `ยืนยันว่าลูกค้าได้รับสินค้าออเดอร์ #${o.number} แล้ว?`, issue: `แจ้งปัญหาการจัดส่งออเดอร์ #${o.number}?\n\nออเดอร์จะค้างในการ์ด "รอยืนยันรับ" และไม่ปิดงานอัตโนมัติจนกว่าจะเคลียร์`,
        resolve: `เคลียร์ปัญหาออเดอร์ #${o.number}?\n\nระบบจะกลับไปนับวันปิดงานอัตโนมัติตามปกติ`, undo: `ยกเลิกการยืนยันรับสินค้าออเดอร์ #${o.number}?` }[action];
      if (!(await confirmChange(ask + '\n\nลูกค้าไม่เห็นข้อความนี้ (บันทึกเป็นโน้ตภายใน)'))) return;
      setBusy(form, true); msg.dataset.state = ''; msg.textContent = 'กำลังบันทึก…';
      try {
        await api(`/api/online-orders/${o.id}/delivery`, { method: 'POST', body: { action, note: text } });
        await refreshNotes();
        renderDetail();
        loadOrders({ quiet: true }); loadSummary();
      } catch (error) { msg.dataset.state = 'error'; msg.textContent = 'บันทึกไม่สำเร็จ: ' + error.message; setBusy(form, false); }
    }
    box.append(form);
    return section('การรับสินค้า', box);
  }

  // หลักฐานการรับสินค้า: JPG / PNG / PDF ≤ 10 MB, ≤ 10 files (server checks again). Kept on the Dashboard server only.
  function deliveryFiles(o, canUpdate) {
    const wrap = el('div', 'oo-dlv-files');
    const files = current.deliveryFiles || [];
    wrap.append(el('strong', 'oo-dlv-files-h', `📎 หลักฐาน (${files.length})`));
    if (files.length) {
      const ul = el('ul', 'oo-dlv-file-list');
      for (const f of files) {
        const li = el('li');
        const url = `/api/online-orders/${o.id}/delivery/files/${encodeURIComponent(f.id)}`;
        if (f.mime.startsWith('image/')) { const a = el('a', 'oo-dlv-thumb'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; const img = el('img'); img.src = url; img.alt = f.name; img.loading = 'lazy'; a.append(img); li.append(a); }
        const info = el('div', 'oo-dlv-file-info');
        const a = el('a', '', f.name); a.href = url; a.target = '_blank'; a.rel = 'noopener';
        info.append(a, el('small', '', `${fileSize(f.size)} · ${f.by || ''} · ${thaiDateTime(f.at)}`));
        li.append(info);
        if (canUpdate) {
          const x = el('button', 'mp-btn mp-btn-sm', 'ลบ'); x.type = 'button';
          x.addEventListener('click', async () => {
            if (!(await confirmChange(`ลบไฟล์ "${f.name}"?`))) return;
            try { const r = await api(`/api/online-orders/${o.id}/delivery/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' }); current.deliveryFiles = r.files; renderDetail(); }
            catch (error) { msg.dataset.state = 'error'; msg.textContent = 'ลบไม่สำเร็จ: ' + error.message; }
          });
          li.append(x);
        }
        ul.append(li);
      }
      wrap.append(ul);
    } else wrap.append(el('small', 'mp-muted', 'ยังไม่มีไฟล์ — เช่น รูปส่งสำเร็จจากแอปขนส่ง หรือรูปแชตที่ลูกค้าแจ้งว่าได้รับแล้ว'));
    const msg = formStatus();
    if (canUpdate) {
      const input = el('input'); input.type = 'file'; input.accept = DOC_TYPES.join(','); input.multiple = true; input.hidden = true;
      const pick = el('button', 'mp-btn mp-btn-sm', '📎 แนบไฟล์ (JPG / PNG / PDF)'); pick.type = 'button';
      pick.addEventListener('click', () => input.click());
      input.addEventListener('change', async () => {
        const chosen = [...input.files]; input.value = '';
        for (const file of chosen) {
          if (!DOC_TYPES.includes(file.type)) { msg.dataset.state = 'error'; msg.textContent = `${file.name}: รองรับเฉพาะ JPG, PNG และ PDF`; return; }
          if (file.size > 10 * 1048576) { msg.dataset.state = 'error'; msg.textContent = `${file.name}: ไฟล์ใหญ่เกิน 10 MB`; return; }
        }
        pick.disabled = true;
        try {
          for (const [i, file] of chosen.entries()) {
            msg.dataset.state = ''; msg.textContent = `กำลังอัปโหลด ${i + 1}/${chosen.length}…`;
            let response;
            try { response = await fetch(`/api/online-orders/${o.id}/delivery/files`, { method: 'POST', cache: 'no-store', body: file, headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name), 'X-PRPlus-Request': '1' } }); }
            catch { throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ'); }
            let data = null; try { data = await response.json(); } catch {}
            if (!response.ok) throw new Error(data?.error || 'อัปโหลดไม่สำเร็จ');
            current.deliveryFiles = data.files;
          }
          renderDetail();
        } catch (error) { msg.dataset.state = 'error'; msg.textContent = 'อัปโหลดไม่สำเร็จ: ' + error.message; pick.disabled = false; }
      });
      wrap.append(input, pick);
    }
    wrap.append(msg);
    return wrap;
  }

  const formStatus = () => el('p', 'oo-form-status', '');
  function setBusy(form, busy) { form.querySelectorAll('button,input,select,textarea').forEach(x => { x.disabled = busy; }); }

  function statusForm(o) {
    const form = el('form', 'oo-form');
    const label = el('label', '', 'เปลี่ยนสถานะ');
    const select = el('select', 'mp-input');
    for (const s of ['pending', 'on-hold', 'processing', 'completed', 'cancelled', 'refunded', 'failed']) {
      const op = el('option', '', STATUS[s][0]); op.value = s; if (s === o.status) op.selected = true; select.append(op);
    }
    label.append(select);
    const btn = el('button', 'mp-btn mp-btn-sm mp-btn-primary', 'บันทึกสถานะ'); btn.type = 'submit';
    const msg = formStatus();
    form.append(label, btn, msg);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (select.value === o.status) { msg.dataset.state = 'error'; msg.textContent = 'สถานะเหมือนเดิม ไม่ต้องบันทึก'; return; }
      const ok = await confirmChange(`เปลี่ยนสถานะออเดอร์ #${o.number}\nจาก "${STATUS[o.status]?.[0] || o.status}" เป็น "${STATUS[select.value][0]}"?` + (['completed', 'cancelled', 'refunded'].includes(select.value) ? '\n\nเว็บไซต์อาจส่งอีเมลแจ้งลูกค้าอัตโนมัติ' : ''));
      if (!ok) { select.value = o.status; return; }
      setBusy(form, true); msg.dataset.state = ''; msg.textContent = 'กำลังบันทึก…';
      try {
        const r = await api(`/api/online-orders/${o.id}/status`, { method: 'PUT', body: { status: select.value } });
        current.order = r.order;
        await refreshNotes();
        renderDetail();
        loadOrders({ quiet: true }); loadSummary();
      } catch (error) { msg.dataset.state = 'error'; msg.textContent = 'บันทึกไม่สำเร็จ: ' + error.message; setBusy(form, false); }
    });
    return form;
  }

  function trackingForm(o) {
    const form = el('form', 'oo-form');
    const carrier = el('select', 'mp-input'); carrier.required = true;
    const blank = el('option', '', 'เลือกขนส่ง'); blank.value = ''; carrier.append(blank);
    for (const c of CARRIERS) { const op = el('option', '', c); op.value = c; carrier.append(op); }
    const l1 = el('label', '', 'ขนส่ง'); l1.append(carrier);
    const tracking = el('input', 'mp-input'); tracking.required = true; tracking.maxLength = 60; tracking.placeholder = 'เช่น TH0123456789'; tracking.autocomplete = 'off'; tracking.pattern = '[A-Za-z0-9\\- ]+';
    const l2 = el('label', '', 'เลขพัสดุ'); l2.append(tracking);
    const btn = el('button', 'mp-btn mp-btn-sm mp-btn-primary', 'ส่งเลขพัสดุให้ลูกค้า'); btn.type = 'submit';
    const willComplete = o.status === 'processing';
    const hint = el('small', 'oo-hint', 'บันทึกเป็นโน้ตแจ้งลูกค้า (ลูกค้าได้รับอีเมลจากเว็บไซต์)' + (willComplete ? ' และเปลี่ยนสถานะเป็น "สำเร็จ / ส่งแล้ว" ให้อัตโนมัติ' : ''));
    const msg = formStatus();
    form.append(l1, l2, btn, hint, msg);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const t = tracking.value.trim();
      if (willComplete) {
        const ok = await confirmChange(`ส่งเลขพัสดุ ${t} (${carrier.value}) ให้ลูกค้า\nและเปลี่ยนสถานะออเดอร์ #${o.number} เป็น "สำเร็จ / ส่งแล้ว"?\n\nเว็บไซต์จะส่งอีเมลแจ้งลูกค้า`);
        if (!ok) return;
      }
      setBusy(form, true); msg.dataset.state = ''; msg.textContent = 'กำลังบันทึก…';
      try {
        const r = await api(`/api/online-orders/${o.id}/notes`, { method: 'POST', body: { kind: 'tracking', carrier: carrier.value, tracking: t } });
        await refreshNotes();
        renderDetail();
        if (r.statusChange && !r.statusChange.skipped) { loadOrders({ quiet: true }); loadSummary(); }
        if (r.statusChange?.error) alert('ส่งเลขพัสดุแล้ว แต่เปลี่ยนสถานะไม่สำเร็จ: ' + r.statusChange.error + '\nกรุณาเปลี่ยนสถานะเองที่ "เปลี่ยนสถานะ"');
      } catch (error) { msg.dataset.state = 'error'; msg.textContent = 'บันทึกไม่สำเร็จ: ' + error.message; setBusy(form, false); }
    });
    return form;
  }

  function noteForm(o) {
    const form = el('form', 'oo-form');
    const kind = el('select', 'mp-input');
    for (const [v, t] of [['internal', 'โน้ตภายในทีม'], ['serial', 'Serial number']]) { const op = el('option', '', t); op.value = v; kind.append(op); }
    const l1 = el('label', '', 'ประเภท'); l1.append(kind);
    const text = el('textarea', 'mp-input'); text.required = true; text.maxLength = 1000; text.rows = 2; text.placeholder = 'ลูกค้าไม่เห็นโน้ตนี้';
    const l2 = el('label', 'oo-wide', 'ข้อความ'); l2.append(text);
    kind.addEventListener('change', () => { text.placeholder = kind.value === 'serial' ? 'เช่น SN: A1B2C3, A1B2C4' : 'ลูกค้าไม่เห็นโน้ตนี้'; });
    const btn = el('button', 'mp-btn mp-btn-sm', 'บันทึกโน้ต'); btn.type = 'submit';
    const msg = formStatus();
    form.append(l1, l2, btn, msg);
    form.addEventListener('submit', e => submitNote(e, form, msg, { kind: kind.value, text: text.value.trim() }, o));
    return form;
  }

  async function submitNote(e, form, msg, payload, o) {
    e.preventDefault();
    setBusy(form, true); msg.dataset.state = ''; msg.textContent = 'กำลังบันทึก…';
    try {
      await api(`/api/online-orders/${o.id}/notes`, { method: 'POST', body: payload });
      await refreshNotes();
      renderDetail();
    } catch (error) { msg.dataset.state = 'error'; msg.textContent = 'บันทึกไม่สำเร็จ: ' + error.message; setBusy(form, false); }
  }
  async function refreshNotes() {
    try { const d = await api('/api/online-orders/' + current.order.id); current = d; } catch { /* the saved change still stands; notes refresh on reopen */ }
  }

  const confirmDialog = $('confirm-dialog');
  function confirmChange(text) {
    $('confirm-text').textContent = text;
    confirmDialog.returnValue = '';
    confirmDialog.showModal();
    $('confirm-ok').focus();
    return new Promise(resolve => confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'ok'), { once: true }));
  }

  // ---------- print (A6 packing list / shipping label)
  let storeInfo = null;
  async function printDoc(kind) {
    const o = current?.order;
    if (!o) return;
    const win = window.open('', '_blank', 'width=520,height=760');
    if (!win) { alert('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต Pop-up สำหรับเว็บนี้'); return; }
    win.document.write('<p style="font-family:sans-serif">กำลังเตรียมเอกสาร…</p>');
    if (!storeInfo) storeInfo = await api('/api/online-orders/store').catch(() => ({ name: 'PROPLUS AUDIO', lines: [], phone: '' }));
    const packing = `
      <section class="page">
        <header><div><b>${esc(storeInfo.name)}</b><small>ใบรายการสินค้า</small></div><div class="r"><b>#${esc(o.number)}</b><small>${esc(thaiDateTime(o.dateCreated))}</small></div></header>
        <p class="to"><b>${esc(o.shipping.name)}</b> ${esc(o.shipping.phone)}</p>
        <table><thead><tr><th>สินค้า</th><th class="n">จำนวน</th></tr></thead><tbody>
        ${o.items.map(i => `<tr><td>${esc(i.name)}<small>${esc([i.sku && 'SKU ' + i.sku, ...i.options.map(op => op.name + ': ' + op.value)].filter(Boolean).join(' · '))}</small></td><td class="n">${esc(count(i.quantity))}</td></tr>`).join('')}
        </tbody><tfoot><tr><td>รวม</td><td class="n">${esc(count(o.itemCount))} ชิ้น</td></tr></tfoot></table>
        ${o.customerNote ? `<p class="note"><b>ข้อความจากลูกค้า:</b> ${esc(o.customerNote)}</p>` : ''}
        <p class="foot">ยอดรวม ${esc(money(o.total))} · ${esc(o.paymentMethod)}</p>
        <p class="check">☐ หยิบสินค้าครบ &nbsp; ☐ ตรวจสภาพ &nbsp; ☐ แพ็คแล้ว</p>
      </section>`;
    const label = `
      <section class="page label">
        <div class="dn-head"><img src="${location.origin}/assets/pr-plus-logo.png" alt="PRO PLUS"><div class="dn-title"><b>ใบรายการจัดส่งสินค้า</b><b>Delivery Note</b></div></div>
        <div class="dn-sec">
          <h1>เลขที่คำสั่งซื้อ #${esc(o.number)}</h1>
          <p class="dn-h">ข้อมูลผู้สั่งซื้อ (ผู้รับ)</p>
          <p><b>${esc(o.shipping.name)}</b><br>เบอร์ติดต่อ : ${esc(o.shipping.phone || '-')}</p>
          <p class="dn-h">ที่อยู่ผู้รับ</p>
          <p>${o.shipping.lines.map(l => esc(l)).join('<br>')}</p>
        </div>
        <div class="dn-sec dn-items">
          <div class="dn-row dn-h"><span>รายละเอียดสินค้า</span><span>จำนวน</span></div>
          ${o.items.map(i => `<div class="dn-row"><span>${esc(i.name)}${i.options.map(op => `<br>${esc(op.name + ': ' + op.value)}`).join('')}${i.sku ? `<br>SKU ${esc(i.sku)}` : ''}</span><span class="n">${esc(count(i.quantity))}</span></div>`).join('')}
          ${/ปลายทาง|cod/i.test(o.paymentMethod) ? `<div class="cod">เก็บเงินปลายทาง ${esc(money(o.total))}</div>` : ''}
        </div>
        <div class="dn-sec dn-from">ผู้จัดส่ง : ${esc(storeInfo.name)}${storeInfo.lines.map(l => `<br>${esc(l)}`).join('')}${storeInfo.phone ? `<br>${esc(storeInfo.phone)}` : ''}</div>
      </section>`;
    const pages = kind === 'packing' ? packing : kind === 'label' ? label : packing + label;
    win.document.open();
    win.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>ออเดอร์ #${esc(o.number)}</title>
      <style>
        @page { size: A6 portrait; margin: 5mm; }
        * { box-sizing: border-box; }
        body { margin: 0; font-family: "IBM Plex Sans Thai", "Leelawadee UI", Tahoma, sans-serif; font-size: 10.5pt; color: #000; background: #fff; }
        .page { width: 95mm; min-height: 136mm; padding: 1mm; page-break-after: always; break-after: page; }
        .page:last-child { page-break-after: auto; break-after: auto; }
        header { display: flex; justify-content: space-between; gap: 4mm; border-bottom: 1.5px solid #000; padding-bottom: 2mm; margin-bottom: 2mm; }
        header b { display: block; font-size: 12pt; } header small, td small { display: block; font-size: 8.5pt; color: #333; } .r { text-align: right; }
        .to { margin: 0 0 2mm; } table { width: 100%; border-collapse: collapse; }
        th, td { border-bottom: 1px solid #999; padding: 1.4mm 1mm; text-align: left; vertical-align: top; } th { font-size: 9pt; } .n { text-align: right; white-space: nowrap; width: 14mm; }
        tfoot td { font-weight: 700; border-bottom: 0; } .note { border: 1.5px solid #000; padding: 2mm; margin: 2mm 0; } .foot { margin: 2mm 0 0; font-size: 9pt; } .check { margin: 3mm 0 0; font-size: 9pt; }
        .label { display: flex; flex-direction: column; font-family: "Kanit", "IBM Plex Sans Thai", "Leelawadee UI", Tahoma, sans-serif; font-size: 10pt; line-height: 1.35; }
        .dn-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 3mm; padding-bottom: 2mm; border-bottom: 1.2mm solid #1a1a1a; }
        .dn-head img { width: 24mm; height: auto; filter: grayscale(1) brightness(0); }
        .dn-title { text-align: right; } .dn-title b { display: block; font-size: 13pt; line-height: 1.2; } .dn-title b + b { font-size: 12pt; }
        .dn-sec { padding: 2.5mm 0; border-bottom: 1.2mm solid #1a1a1a; } .dn-sec p { margin: 0 0 2mm; } .dn-sec p:last-child { margin-bottom: 0; }
        .dn-sec h1 { font-size: 14pt; margin: 0 0 2mm; } .dn-h { font-weight: 600; }
        .dn-items { flex: 1; } .dn-row { display: flex; justify-content: space-between; gap: 3mm; margin-bottom: 2mm; } .dn-row .n { min-width: 10mm; text-align: center; }
        .dn-from { border-bottom: 0; font-size: 9.5pt; }
        .cod { border: 2px solid #000; padding: 2mm; text-align: center; font-size: 13pt; font-weight: 700; }
        @media screen { body { background: #eee; } .page { background: #fff; margin: 8px auto; box-shadow: 0 1px 6px #0003; } }
      </style></head><body>${pages}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => { try { win.print(); } catch {} }, 300);
  }

  // ---------- sales (WooCommerce reports)
  const salesPresets = [...document.querySelectorAll('#sales-filters [data-preset]')];
  let chart = null, lastSales = null, salesReq = 0;
  function presetRange(name) {
    const t = new Date();
    switch (name) {
      case '7d': return [iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 6)), iso(t)];
      case 'month': return [iso(new Date(t.getFullYear(), t.getMonth(), 1)), iso(t)];
      case 'prev-month': return [iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), iso(new Date(t.getFullYear(), t.getMonth(), 0))];
      case 'year': return [iso(new Date(t.getFullYear(), 0, 1)), iso(t)];
      default: return [iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 29)), iso(t)];
    }
  }
  function applyPreset(name) {
    salesPresets.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.preset === name)));
    [$('sales-start').value, $('sales-end').value] = presetRange(name);
  }
  salesPresets.forEach(b => b.addEventListener('click', () => { applyPreset(b.dataset.preset); loadSales(); }));
  for (const id of ['sales-start', 'sales-end']) $(id).addEventListener('input', () => salesPresets.forEach(b => b.setAttribute('aria-pressed', 'false')));
  $('sales-filters').addEventListener('submit', e => { e.preventDefault(); loadSales(); });
  applyPreset('30d');

  async function loadSales() {
    const id = ++salesReq, start = $('sales-start').value, end = $('sales-end').value, status = $('sales-status');
    if (!start || !end || start > end) { status.textContent = 'กรุณาเลือกช่วงวันที่ให้ถูกต้อง'; status.className = 'ov-status error'; return; }
    state.salesLoaded = true;
    status.textContent = 'กำลังโหลดยอดขาย…'; status.className = 'ov-status';
    document.querySelector('.oo-sales-kpis').classList.add('is-loading');
    $('display-period').textContent = `${thaiDate(start)} – ${thaiDate(end)}`;
    try {
      const data = await api(`/api/online-orders/sales?start=${start}&end=${end}`);
      if (id !== salesReq) return;
      lastSales = data;
      $('kpi-sales').textContent = money(data.totalSales);
      $('kpi-sales-foot').textContent = data.totalRefunds ? `คืนเงิน ${money(data.totalRefunds)}` : 'จากรายงานยอดขาย WooCommerce';
      $('kpi-orders').textContent = count(data.orders);
      $('kpi-orders-foot').textContent = `${count(data.totalItems)} ชิ้น`;
      $('kpi-aov').textContent = data.orders ? money(data.averagePerOrder) : '—';
      renderDaily(data);
      renderTop(data);
      status.textContent = '';
    } catch (error) {
      if (id !== salesReq) return;
      for (const k of ['kpi-sales', 'kpi-orders', 'kpi-aov']) $(k).textContent = '—';
      status.textContent = 'โหลดยอดขายไม่สำเร็จ: ' + error.message; status.className = 'ov-status error';
      $('top-list').replaceChildren(el('li', 'mp-empty', 'ไม่มีข้อมูล'));
      $('daily-empty').hidden = false; $('daily-empty').textContent = 'ไม่มีข้อมูล'; document.querySelector('#sales-panels .mp-chart').hidden = true;
      chart?.destroy(); chart = null;
    } finally {
      if (id === salesReq) document.querySelector('.oo-sales-kpis').classList.remove('is-loading');
    }
  }

  function renderDaily(data) {
    const byDate = new Map(data.daily.map(d => [d.date, d]));
    const dates = [];
    for (let d = new Date(data.start + 'T00:00:00'); iso(d) <= data.end; d.setDate(d.getDate() + 1)) dates.push(iso(d));
    const values = dates.map(d => byDate.get(d)?.sales || 0), orders = dates.map(d => byDate.get(d)?.orders || 0);
    const hasData = values.some(Boolean);
    $('daily-source').textContent = data.dailySource === 'wc-analytics' ? 'WooCommerce Analytics' : 'รายงานยอดขาย WooCommerce';
    $('daily-empty').hidden = hasData; $('daily-empty').textContent = 'ไม่มียอดขายในช่วงวันที่นี้';
    const chartBox = document.querySelector('#sales-panels .mp-chart');
    chartBox.hidden = !hasData;
    const head = el('tr'); head.append(el('th', '', 'วันที่'), el('th', 'num', 'ยอดขาย'), el('th', 'num', 'ออเดอร์'));
    const thead = el('thead'); thead.append(head);
    const tbody = el('tbody');
    dates.forEach((d, i) => { if (!values[i] && !orders[i]) return; const tr = el('tr'); tr.append(el('td', '', thaiDate(d)), el('td', 'num', money(values[i])), el('td', 'num', count(orders[i]))); tbody.append(tr); });
    $('daily-table').replaceChildren(thead, tbody);
    if (!hasData || !window.Chart) { chart?.destroy(); chart = null; return; }
    const style = getComputedStyle(document.documentElement), v = n => style.getPropertyValue(n).trim();
    const colors = { bar: v('--brand') || '#d80600', ink: v('--muted') || '#888', line: v('--line') || '#ddd' };
    chart?.destroy();
    chart = new window.Chart($('daily-chart'), {
      type: 'bar',
      data: {
        labels: dates.map(d => new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })),
        datasets: [{ label: 'ยอดขาย', data: values, backgroundColor: colors.bar, borderRadius: 4, borderSkipped: 'bottom', maxBarThickness: 28 }],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => `ยอดขาย: ${money(ctx.parsed.y)}`, footer: items => `${count(orders[items[0].dataIndex])} ออเดอร์` } } },
        scales: {
          x: { grid: { display: false }, ticks: { color: colors.ink, maxRotation: 0, autoSkip: true, maxTicksLimit: 10 } },
          y: { beginAtZero: true, grid: { color: colors.line }, border: { display: false }, ticks: { color: colors.ink, callback: val => money(val, 0) } },
        },
      },
    });
  }

  function renderTop(data) {
    const list = $('top-list');
    if (!data.topSellers.length) { list.replaceChildren(el('li', 'mp-empty', 'ไม่มีสินค้าที่ขายได้ในช่วงนี้')); return; }
    const max = data.topSellers[0].quantity || 1;
    list.replaceChildren(...data.topSellers.map((item, i) => {
      const li = el('li', 'mp-rank-item');
      li.append(el('span', 'mp-rank-no', String(i + 1)));
      const b = el('div', 'mp-rank-body');
      const title = el('strong', '', item.name); title.title = item.name;
      const meta = el('small', 'mp-rank-meta');
      if (item.sku) meta.append(el('span', '', item.sku));
      if (item.price) meta.append(el('span', '', money(item.price)));
      const bar = el('span', 'mp-bar'); bar.style.setProperty('--w', (item.quantity / max * 100).toFixed(1) + '%');
      b.append(title, meta, bar);
      const value = el('div', 'mp-rank-value');
      value.append(el('strong', '', count(item.quantity) + ' ชิ้น'));
      li.append(b, value);
      return li;
    }));
  }
  window.addEventListener('dashboard-theme-change', () => { if (lastSales && state.view === 'sales') renderDaily(lastSales); });

  // ---------- boot + auto refresh every 2 minutes
  $('refresh').addEventListener('click', () => { if (state.view === 'sales') loadSales(); else { loadSummary(); loadOrders(); } });
  // Summary (new-order alerts) every minute, also in a background tab; the list every 2 minutes while visible.
  setInterval(() => loadSummary(), 60000);
  setInterval(() => { if (!document.hidden && state.view === 'orders') loadOrders({ quiet: true }); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.view === 'orders') loadOrders({ quiet: true }); });

  api('/api/online-orders/me').then(me => {
    state.me = me;
    $('perm-link').hidden = !me.canManagePermissions;
    if (!me.configured) { const a = $('config-alert'); a.hidden = false; a.textContent = 'ยังไม่ได้ตั้งค่าการเชื่อมต่อเว็บไซต์ (WC_KEY / WC_SECRET ใน .env ของ server) — ข้อมูลจะแสดงไม่ได้จนกว่าผู้ดูแลระบบจะตั้งค่า'; }
  }).catch(error => { const a = $('config-alert'); a.hidden = false; a.textContent = error.message; });

  const hash = location.hash;
  statusButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.status === state.status)));
  renderFilterChip();
  selectView(hash === '#sales' ? 'sales' : 'orders', false);
  loadSummary();
  loadOrders();
  const m = /^#order-(\d+)$/.exec(hash);
  if (m) openOrder(Number(m[1]));
})();
