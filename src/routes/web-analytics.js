// หน้าผู้เข้าชมเว็บไซต์ — Google Analytics 4 (proplusaudio.com) visitors, sources, pages, devices, cities, plus a
// conversion rate against WooCommerce paid orders. Access: same rule as ยอดขายเว็บไซต์ (canViewExecSales, checked in
// src/middleware/access.js for the page and /api/web-analytics). Read-only; answers cached 5 minutes per range.
import { createGaClient, GaError } from '../services/ga4.js';
import { createWooClient, WooError } from '../services/wooCommerceApi.js';

const TTL = 5 * 60 * 1000;
const validDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1;
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const TOTALS = ['activeUsers', 'newUsers', 'sessions', 'screenPageViews', 'engagementRate', 'averageSessionDuration'];

const rows = (report, metricNames) => (report?.rows || []).map(r => ({
  keys: (r.dimensionValues || []).map(d => d.value),
  ...Object.fromEntries(metricNames.map((m, i) => [m, num(r.metricValues?.[i]?.value)])),
}));

export function installWebAnalytics(app, { env = process.env, fetchImpl } = {}) {
  const ga = createGaClient(env, fetchImpl);
  const woo = createWooClient(env, fetchImpl);
  const cache = new Map();
  const bad = message => Object.assign(new Error(message), { status: 400, publicMessage: message });

  async function paidOrders(start, end) {
    if (!woo.configured()) return null;
    const r = await woo.wc('orders', { query: { status: 'processing,completed,on-hold', after: start + 'T00:00:00', before: end + 'T23:59:59', per_page: 1, _fields: 'id' } });
    return r.total;
  }

  async function build(start, end) {
    const len = daysBetween(start, end);
    const prevEnd = addDays(start, -1), prevStart = addDays(prevEnd, -(len - 1));
    const range = [{ startDate: start, endDate: end }];
    const metric = names => names.map(name => ({ name }));
    const top = (dimension, metrics, limit = 10) => ({ dateRanges: range, dimensions: [{ name: dimension }], metrics: metric(metrics), orderBys: [{ metric: { metricName: metrics[0] }, desc: true }], limit });
    const [totals, daily, sources, devices, cities] = await ga.batch([
      { dateRanges: [...range, { startDate: prevStart, endDate: prevEnd }], metrics: metric(TOTALS) },
      { dateRanges: range, dimensions: [{ name: 'date' }], metrics: metric(['activeUsers', 'sessions', 'screenPageViews']), orderBys: [{ dimension: { dimensionName: 'date' } }], limit: 400 },
      top('sessionDefaultChannelGroup', ['sessions', 'activeUsers']),
      top('deviceCategory', ['sessions', 'activeUsers']),
      top('city', ['activeUsers', 'sessions']),
    ]);
    const [pages, referrers] = await ga.batch([
      { dateRanges: range, dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }], metrics: metric(['screenPageViews', 'activeUsers']), orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 10 },
      top('sessionSource', ['sessions', 'activeUsers']),
    ]);
    // With two date ranges GA adds a "dateRange" dimension: date_range_0 = current, date_range_1 = previous.
    const pick = name => {
      const row = (totals?.rows || []).find(r => r.dimensionValues?.[0]?.value === name);
      return Object.fromEntries(TOTALS.map((m, i) => [m, num(row?.metricValues?.[i]?.value)]));
    };
    const [orders, prevOrders] = await Promise.all([paidOrders(start, end), paidOrders(prevStart, prevEnd)]).catch(() => [null, null]);
    const dailyMap = new Map(rows(daily, ['activeUsers', 'sessions', 'screenPageViews']).map(r => [r.keys[0], r]));
    const series = [];
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const r = dailyMap.get(d.replace(/-/g, ''));
      series.push({ date: d, activeUsers: r?.activeUsers || 0, sessions: r?.sessions || 0, screenPageViews: r?.screenPageViews || 0 });
    }
    return {
      start, end, prevStart, prevEnd,
      current: { ...pick('date_range_0'), orders }, previous: { ...pick('date_range_1'), orders: prevOrders },
      series,
      channels: rows(sources, ['sessions', 'activeUsers']).map(r => ({ name: r.keys[0], sessions: r.sessions, users: r.activeUsers })),
      sources: rows(referrers, ['sessions', 'activeUsers']).map(r => ({ name: r.keys[0], sessions: r.sessions, users: r.activeUsers })),
      devices: rows(devices, ['sessions', 'activeUsers']).map(r => ({ name: r.keys[0], sessions: r.sessions, users: r.activeUsers })),
      cities: rows(cities, ['activeUsers', 'sessions']).map(r => ({ name: r.keys[0], users: r.activeUsers, sessions: r.sessions })),
      pages: rows(pages, ['screenPageViews', 'activeUsers']).map(r => ({ path: r.keys[0], title: r.keys[1], views: r.screenPageViews, users: r.activeUsers })),
      loadedAt: new Date().toISOString(),
    };
  }

  app.get('/api/web-analytics', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const { start, end } = req.query;
      if (!validDate(start) || !validDate(end) || start > end || daysBetween(start, end) > 366) throw bad('กรุณาเลือกช่วงวันที่ให้ถูกต้อง (ไม่เกิน 366 วัน)');
      const key = start + '|' + end, hit = cache.get(key);
      let promise = hit && Date.now() - hit.at < TTL ? hit.promise : null;
      if (!promise) {
        promise = build(start, end).catch(e => { cache.delete(key); throw e; });
        cache.set(key, { at: Date.now(), promise });
        if (cache.size > 40) cache.delete(cache.keys().next().value);
      }
      res.json(await promise);
    } catch (error) {
      if (error instanceof GaError || error instanceof WooError) return res.status(error.status).json({ error: error.message, code: error.code });
      if (error?.publicMessage) return res.status(error.status).json({ error: error.publicMessage });
      console.error('Web analytics failed:', error?.code || error?.name || 'INTERNAL');
      res.status(500).json({ error: 'ระบบขัดข้อง กรุณาลองใหม่' });
    }
  });
}
