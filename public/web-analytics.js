// ผู้เข้าชมเว็บไซต์ — Google Analytics 4 via /api/web-analytics (server keeps the key, checks permission, caches 5 min).
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text != null) n.textContent = text; return n; };
  const count = n => Number(n || 0).toLocaleString('th-TH');
  const pct = n => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 }) + '%';
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const thDate = s => parse(s).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
  const CHANNEL = { 'Organic Search': 'ค้นหา (Google ฯลฯ)', Direct: 'พิมพ์เข้าเว็บตรง', 'Organic Social': 'โซเชียล (Facebook, LINE ฯลฯ)', Referral: 'ลิงก์จากเว็บอื่น', 'Paid Search': 'โฆษณาค้นหา', 'Paid Social': 'โฆษณาโซเชียล', Email: 'อีเมล', Unassigned: 'ไม่ระบุ', 'Organic Shopping': 'Shopping (ไม่เสียเงิน)', 'Organic Video': 'วิดีโอ (YouTube ฯลฯ)', Display: 'โฆษณาแบนเนอร์', 'Cross-network': 'โฆษณาหลายเครือข่าย' };
  const DEVICE = { mobile: 'มือถือ', desktop: 'คอมพิวเตอร์', tablet: 'แท็บเล็ต', 'smart tv': 'สมาร์ททีวี' };
  const state = { start: '', end: '', req: 0, chart: null };

  function presetRange(name) {
    const t = new Date(), y = t.getFullYear(), m = t.getMonth(), d = t.getDate();
    switch (name) {
      case 'today': return [iso(t), iso(t)];
      case 'yesterday': { const x = new Date(y, m, d - 1); return [iso(x), iso(x)]; }
      case '28d': return [iso(new Date(y, m, d - 27)), iso(t)];
      case 'month': return [iso(new Date(y, m, 1)), iso(t)];
      case 'prev-month': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
      default: return [iso(new Date(y, m, d - 6)), iso(t)];
    }
  }
  const presets = [...document.querySelectorAll('[data-preset]')];
  function choose(name) {
    presets.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.preset === name)));
    const custom = name === 'custom';
    $('custom-dates').hidden = !custom; $('custom-apply').hidden = !custom;
    if (custom) { $('start').value = state.start; $('end').value = state.end; return; }
    [state.start, state.end] = presetRange(name);
    load();
  }
  presets.forEach(b => b.addEventListener('click', () => choose(b.dataset.preset)));
  $('filters').addEventListener('submit', e => {
    e.preventDefault();
    if (!$('start').value || !$('end').value || $('start').value > $('end').value) return;
    state.start = $('start').value; state.end = $('end').value; load();
  });

  function setLoading(on) {
    $('kpis').classList.toggle('is-loading', on);
    document.querySelectorAll('.es-panel').forEach(p => p.classList.toggle('is-loading', on));
    $('live').textContent = on ? 'กำลังโหลด…' : $('live').textContent;
  }

  function kpis(d) {
    const conv = o => (o.orders == null || !o.sessions ? null : (o.orders / o.sessions) * 100);
    const values = {
      activeUsers: [d.current.activeUsers, d.previous.activeUsers, count],
      sessions: [d.current.sessions, d.previous.sessions, count],
      screenPageViews: [d.current.screenPageViews, d.previous.screenPageViews, count],
      newUsers: [d.current.newUsers, d.previous.newUsers, count],
      conversion: [conv(d.current), conv(d.previous), pct],
    };
    for (const card of document.querySelectorAll('#kpis [data-kpi]')) {
      const [cur, prev, f] = values[card.dataset.kpi];
      const badge = card.querySelector('.ov-badge');
      card.querySelector('.ov-value').textContent = cur == null ? 'ไม่มีข้อมูล' : f(cur);
      card.querySelector('.es-prev').textContent = 'ช่วงก่อน ' + (prev == null ? '—' : f(prev));
      if (cur != null && prev) {
        const p = ((cur - prev) / prev) * 100;
        badge.textContent = `${p >= 0 ? '▲' : '▼'} ${Math.abs(p).toLocaleString('th-TH', { maximumFractionDigits: 1 })}%`;
        badge.className = 'ov-badge ' + (Math.abs(p) < 0.05 ? 'neutral' : p > 0 ? 'up' : 'down');
      } else { badge.textContent = cur ? 'ใหม่' : '—'; badge.className = 'ov-badge neutral'; }
      badge.hidden = false;
    }
    const conv0 = $('kpis').querySelector('[data-kpi="conversion"] .es-prev');
    if (d.current.orders != null) conv0.textContent += ` · ${count(d.current.orders)} ออเดอร์ / ${count(d.current.sessions)} เซสชัน`;
  }

  function daily(d) {
    const s = getComputedStyle(document.documentElement), v = n => s.getPropertyValue(n).trim();
    const c = { users: v('--es-c1'), sessions: v('--es-c2'), views: v('--es-c3'), muted: v('--muted') || '#888', line: v('--line') || '#ddd' };
    const series = [['ผู้ใช้', 'activeUsers', c.users], ['เซสชัน', 'sessions', c.sessions], ['การเปิดดูหน้า', 'screenPageViews', c.views]];
    $('legend-daily').replaceChildren(...series.map(([label, , color]) => { const sp = el('span'); const i = el('i', 'line'); i.style.setProperty('--c', color); sp.append(i, document.createTextNode(label)); return sp; }));
    state.chart?.destroy();
    if (!window.Chart) return;
    state.chart = new Chart($('chart-daily'), {
      type: 'line',
      data: { labels: d.series.map(r => thDate(r.date)), datasets: series.map(([label, key, color]) => ({ label, data: d.series.map(r => r[key]), borderColor: color, backgroundColor: color, tension: 0.3, pointRadius: d.series.length > 40 ? 0 : 3, borderWidth: 2 })) },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false } },
        scales: { x: { ticks: { color: c.muted, maxRotation: 0, autoSkip: true }, grid: { display: false } }, y: { beginAtZero: true, ticks: { color: c.muted, precision: 0 }, grid: { color: c.line } } } },
    });
  }

  function table(id, list, { name, sub, value, unit, extra }) {
    const host = $(id);
    if (!list.length) { host.replaceChildren(el('p', 'ga-empty', 'ไม่มีข้อมูลในช่วงนี้')); return; }
    const max = Math.max(...list.map(value)) || 1;
    host.replaceChildren(...list.map(r => {
      const row = el('div', 'ga-row'), bar = el('span', 'ga-bar');
      bar.style.width = (value(r) / max) * 100 + '%';
      const n = el('span', 'ga-name', name(r)); n.title = name(r);
      if (sub) { const s = sub(r); if (s) n.append(el('small', '', s)); }
      const val = el('span', 'ga-val', count(value(r)) + ' ' + unit);
      if (extra) val.append(el('small', '', extra(r)));
      row.append(bar, n, val);
      return row;
    }));
  }

  async function load() {
    const req = ++state.req;
    $('display-period').textContent = `${thDate(state.start)} – ${thDate(state.end)}`;
    $('error').hidden = true;
    setLoading(true);
    try {
      const r = await fetch(`/api/web-analytics?start=${state.start}&end=${state.end}`, { cache: 'no-store' });
      const data = await r.json().catch(() => null);
      if (req !== state.req) return;
      if (r.status === 403 && !data?.code) throw new Error('คุณไม่มีสิทธิ์ดูหน้านี้ กรุณาติดต่อ Super Admin');
      if (!r.ok) throw new Error(data?.error || 'ดึงข้อมูลไม่สำเร็จ กรุณาลองใหม่');
      $('display-prev').textContent = `${thDate(data.prevStart)} – ${thDate(data.prevEnd)}`;
      kpis(data); daily(data);
      const usersOf = r => `${count(r.users)} คน`;
      table('channels', data.channels, { name: r => CHANNEL[r.name] || r.name, sub: r => (CHANNEL[r.name] ? r.name : ''), value: r => r.sessions, unit: 'เซสชัน', extra: usersOf });
      table('sources', data.sources, { name: r => (r.name === '(direct)' ? 'เข้าตรง (direct)' : r.name), value: r => r.sessions, unit: 'เซสชัน', extra: usersOf });
      table('pages', data.pages, { name: r => r.title || r.path, sub: r => decodeURI(r.path), value: r => r.views, unit: 'ครั้ง', extra: usersOf });
      table('devices', data.devices, { name: r => DEVICE[r.name] || r.name, value: r => r.sessions, unit: 'เซสชัน', extra: usersOf });
      table('cities', data.cities, { name: r => (r.name === '(not set)' ? 'ไม่ทราบ' : r.name), value: r => r.users, unit: 'คน', extra: r => `${count(r.sessions)} เซสชัน` });
      $('live').textContent = 'อัปเดต ' + new Date(data.loadedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
    } catch (error) {
      if (req !== state.req) return;
      $('error').textContent = error.message; $('error').hidden = false;
      $('live').textContent = 'โหลดไม่สำเร็จ';
      document.querySelectorAll('#kpis .ov-value').forEach(v => { v.textContent = '—'; });
      document.querySelectorAll('.ga-table').forEach(t => t.replaceChildren());
      state.chart?.destroy(); state.chart = null;
    } finally { if (req === state.req) setLoading(false); }
  }

  choose('7d');
  setInterval(() => { if (!document.hidden) load(); }, 5 * 60 * 1000);
})();
