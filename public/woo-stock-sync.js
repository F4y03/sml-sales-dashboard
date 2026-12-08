// เช็กสต็อกเว็บ (Super Admin only — the server answers 403 to anyone else on the page and the API).
// Read-only: shows the last automatic SML -> website stock run and a live comparison. Nothing is written.
(() => {
  const $ = id => document.getElementById(id);
  const fmt = n => (n === null || n === undefined) ? '—' : Number(n).toLocaleString('th-TH');
  const when = iso => iso ? new Date(iso).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const LABEL = {
    same: ['ตรงแล้ว', 'green'], differ: ['ไม่ตรง (รอบหน้าจะแก้ให้)', 'red'], unmanaged: ['ไม่ได้นับสต็อกบนเว็บ', 'neutral'],
    unknown: ['SML ไม่มียอด (ข้าม)', 'gold'], nomatch: ['ไม่มีรหัสใน SML', 'blue'],
  };
  let rows = [], filter = 'differ';

  async function api(path, options = {}) {
    let response;
    try {
      response = await fetch(path, { cache: 'no-store', ...options, headers: options.method ? { 'Content-Type': 'application/json', 'X-PRPlus-Request': '1' } : {} });
    } catch { throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองใหม่'); }
    let data = null;
    try { data = await response.json(); } catch {}
    if (response.status === 403) throw new Error('เฉพาะ Super Admin เท่านั้นที่ดูหน้านี้ได้');
    if (!response.ok) throw new Error(data?.error || 'โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่');
    return data;
  }

  function card(label, value) {
    const div = document.createElement('div');
    div.className = 'ws-card';
    const s = document.createElement('small'); s.textContent = label;
    const b = document.createElement('strong'); b.textContent = value;
    div.append(s, b);
    return div;
  }

  async function loadAuto() {
    try {
      const data = await api('/api/woo-stock-sync');
      $('auto-note').textContent = data.enabled ? `เปิดอยู่ · อัปเดตทุก ${data.everyMinutes} นาที` : 'ปิดอยู่บนเครื่องนี้ (WOO_STOCK_SYNC=0)';
      const last = data.last;
      if (!last) { $('auto-state').textContent = 'ยังไม่เคยรันบนเครื่องนี้'; return; }
      $('auto-state').textContent = `รันเมื่อ ${when(last.finishedAt)}` + (data.enabled ? ` · รอบถัดไปประมาณ ${when(new Date(Date.parse(last.finishedAt) + data.everyMinutes * 60000).toISOString())}` : '');
      $('auto-cards').replaceChildren(
        card('อัปเดตไป', fmt(last.written)), card('ล้มเหลว', fmt(last.failed)), card('ตรงอยู่แล้ว', fmt(last.same)),
        card('ไม่ได้นับสต็อก', fmt(last.unmanaged)), card('สินค้าบนเว็บ', fmt(last.products)));
      $('auto-cards').hidden = false;
    } catch (error) { $('auto-state').textContent = error.message; }
  }

  function render() {
    const q = $('search').value.trim().toLowerCase();
    // Typing a search looks through every product, whatever group button is selected.
    const list = rows.filter(r => q ? (r.sku.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) : (!filter || r.state === filter));
    $('rows-empty').textContent = q ? `ไม่พบ "${$('search').value.trim()}"` : 'ไม่มีรายการในกลุ่มนี้';
    const body = $('rows-body');
    body.replaceChildren(...list.slice(0, 1500).map(r => {
      const tr = document.createElement('tr');
      const td = (text, cls) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; return c; };
      const badge = document.createElement('span');
      badge.className = 'oo-badge'; [badge.textContent, badge.dataset.tone] = LABEL[r.state];
      const st = document.createElement('td'); st.append(badge);
      tr.append(td(r.sku), td(r.name), td(r.web === null ? 'ไม่นับ' : fmt(r.web), 'ws-num'), td(r.sml === null ? '—' : fmt(r.sml), 'ws-num'), st);
      return tr;
    }));
    $('rows-empty').hidden = list.length > 0;
    $('rows-wrap').hidden = list.length === 0;
  }

  async function check() {
    const btn = $('check-btn');
    btn.disabled = true;
    $('check-state').hidden = false;
    $('check-state').textContent = 'กำลังเทียบยอด… (ใช้เวลาประมาณ 30 วินาที)';
    try {
      const data = await api('/api/woo-stock-sync/check', { method: 'POST', body: '{}' });
      rows = data.rows || [];
      const count = s => rows.filter(r => r.state === s).length;
      const differ = count('differ');
      if (differ === 0 && filter === 'differ') { // nothing to fix → show everything instead of an empty table
        filter = '';
        document.querySelectorAll('#filters button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.state === '')));
      }
      document.querySelectorAll('#filters button').forEach(b => {
        const s = b.dataset.state, base = b.textContent.replace(/\s\(\d[\d,]*\)$/, '');
        b.textContent = `${base} (${fmt(s ? count(s) : rows.length)})`;
      });
      $('check-verdict').textContent = differ === 0
        ? `✅ ยอดตรงกับ SML ทุกรายการที่นับสต็อก (${fmt(count('same'))} รายการ)`
        : `⚠️ ไม่ตรง ${fmt(differ)} รายการ — ระบบจะแก้ให้เองในรอบอัปเดตถัดไป`;
      $('check-note').textContent = `เช็กเมื่อ ${when(data.checkedAt)}`;
      $('check-state').hidden = true;
      $('check-wrap').hidden = false;
      render();
    } catch (error) {
      $('check-state').textContent = error.message;
    } finally { btn.disabled = false; }
  }

  $('filters').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    filter = b.dataset.state;
    document.querySelectorAll('#filters button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    render();
  });
  $('search').addEventListener('input', render);
  $('check-btn').addEventListener('click', () => { loadAuto(); check(); });
  loadAuto();
  check();
})();
