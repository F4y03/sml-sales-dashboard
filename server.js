import { installConsignment } from './src/routes/consignment.js';
import express from 'express';
import https from 'node:https';
import { installAuth } from './src/middleware/auth.js';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { installReports } from './src/routes/reports.js';
import { installProducts } from './src/routes/products.js';
import { installAnalytics } from './src/routes/analytics.js';
import { installExecutive } from './src/routes/executive.js';
import { installCustomerInsights } from './src/routes/customer-insights.js';
import { installCustomerStock } from './src/routes/customer-stock.js';
import { installCatalog } from './src/routes/catalog.js';
import { installProductPerformance } from './src/routes/product-performance.js';
import { installSalesTrend } from './src/routes/sales-trend.js';
import { installSalesTarget } from './src/routes/sales-target.js';
import { installProductImages } from './src/routes/product-images.js';
import { installMarketplace } from './src/routes/marketplace.js';
import { installTikTokShop } from './src/routes/tiktok-shop.js';
import { installLazadaShop } from './src/routes/lazada-shop.js';
import { installShopeeShop } from './src/routes/shopee-shop.js';
import { installOnlineOrders } from './src/routes/online-orders.js';
import { installExecSales } from './src/routes/exec-sales.js';
import { installWebAnalytics } from './src/routes/web-analytics.js';
import { installGoogleSheets } from './src/routes/google-sheets.js';
import { createAccessStore } from './src/models/accessStore.js';
import { startDailyBackup } from './src/services/backup.js';
import { createScopedPool } from './src/services/territoryService.js';
import { installAccess, requireSuperAdmin } from './src/middleware/access.js';
import { installSelfRoutes } from './src/routes/selfRoutes.js';
import { installProductSheetProxy } from './src/routes/productSheetProxy.js';
import { installCategoryPreviewProxy } from './src/routes/categoryPreviewProxy.js';
import { installAdminRoutes } from './src/routes/adminRoutes.js';
import { createWooClient } from './src/services/wooCommerceApi.js';
import { startWooStockSync, installWooStockSyncRoutes } from './src/services/wooStockSync.js';

const app = express();
const smlPool = new pg.Pool({ connectionTimeoutMillis: 5000, statement_timeout: 15000, max: 5, options: '-c default_transaction_read_only=on' });
smlPool.on('error', error => console.error('Idle database connection:', error.code));
const pool = createScopedPool(smlPool);
pool.end = () => smlPool.end();
const sql = await readFile(new URL('./sql/dashboard.sql', import.meta.url), 'utf8');
// SML report 4007 explicitly selects sales flag 44. Do not silently change its meaning.
const flag = 44;
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const validPeriod = (start, end) => validDate(start) && validDate(end) && start <= end && (Date.parse(end) - Date.parse(start)) / 86400000 <= 365;
app.disable('x-powered-by');
// product-sheet bodies are streamed to the proxied tool untouched.
const jsonBody = express.json({ limit: '32kb' });
app.use((req, res, next) => /^\/product-sheet(\/|$)/i.test(req.path) ? next() : jsonBody(req, res, next));
const accessStore = createAccessStore(fileURLToPath(new URL('./data/access.sqlite', import.meta.url)), process.env);
startDailyBackup(accessStore); // data/access.sqlite + 2fa.key -> ../backups/<day>/, 30 days kept
const auth = installAuth(app, process.env, accessStore);
installAccess(app);
installSelfRoutes(app, accessStore);
installProductSheetProxy(app, { store: accessStore });
installCategoryPreviewProxy(app, { sml: smlPool });
installAdminRoutes(app, accessStore, auth.audit, fileURLToPath(new URL('./.env', import.meta.url)), auth.twofa);
app.get('/api/connection-status', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    await pool.query('SELECT 1');
    res.json({ connected: true, checkedAt: new Date().toISOString() });
  } catch {
    res.status(503).json({ connected: false });
  }
});
installReports(app, pool);
installProductImages(app, accessStore, auth.audit, pool);
installMarketplace(app, accessStore, auth.audit);
installTikTokShop(app, accessStore, auth.audit);
installLazadaShop(app, accessStore, auth.audit);
installShopeeShop(app, accessStore, auth.audit);
installOnlineOrders(app, accessStore, auth.audit);
installExecSales(app);
installWebAnalytics(app);
installGoogleSheets(app, accessStore, auth.audit);
// SML -> website stock, hourly (WOO_STOCK_SYNC=0 disables). Uses the read-only SML pool, never writes SML.
const wooStock = { pool: smlPool, woo: createWooClient(process.env), statusFile: fileURLToPath(new URL('./data/woo-stock-sync.json', import.meta.url)) };
startWooStockSync(wooStock);
installWooStockSyncRoutes(app, { ...wooStock, guard: requireSuperAdmin }); // check page, Super Admin only
installProducts(app, pool);
installAnalytics(app, pool);
installSalesTarget(app, accessStore, auth.audit);
installExecutive(app, pool);
installCustomerInsights(app, pool, accessStore);
installCustomerStock(app, pool);
installCatalog(app);
installProductPerformance(app, pool);
installSalesTrend(app, pool);
app.get('/api/dashboard', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { start, end } = req.query;
  if (!validPeriod(start, end)) {
    return res.status(400).json({ error: 'กรุณาระบุวันที่ให้ถูกต้อง ช่วงเวลาไม่เกิน 366 วัน' });
  }
  try {
    const { rows } = await pool.query(sql, [start, end, flag]);
    res.json({ ...rows[0].dashboard, source: 'SML PostgreSQL', reportId: '4007', itemReportId: '4014', updatedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Dashboard query failed:', error.code);
    res.status(503).json({ error: 'เชื่อมต่อ SML ไม่สำเร็จ กรุณาตรวจสอบฐานข้อมูลและโครงสร้างตารางตาม README' });
  }
});
app.get('/api/invoices', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { start, end } = req.query;
  if (!validPeriod(start, end)) {
    return res.status(400).json({ error: 'กรุณาระบุวันที่ให้ถูกต้อง ช่วงเวลาไม่เกิน 366 วัน' });
  }
  const page = Math.max(0, Number.parseInt(req.query.page || '0', 10) || 0);
  const pageSize = Math.min(100, Math.max(10, Number.parseInt(req.query.pageSize || '25', 10) || 25));
  const search = String(req.query.q || '').trim();
  try {
    const params = [start, end, flag, pageSize, page * pageSize, search];
    const { rows } = await pool.query(`
      WITH headers AS (
        SELECT h.doc_no, h.doc_date::date AS doc_date, h.cust_code,
               COALESCE(NULLIF(c.name_1, ''), NULLIF(h.cust_code, ''), 'ไม่ระบุลูกค้า') AS customer,
               h.total_amount
        FROM ic_trans h
        LEFT JOIN (SELECT code, MAX(name_1) AS name_1 FROM ar_customer GROUP BY code) c ON c.code = h.cust_code
        WHERE h.doc_date >= $1::date AND h.doc_date < $2::date + INTERVAL '1 day'
          AND h.trans_flag = $3::integer AND h.last_status = 0
          AND to_timestamp(h.doc_date::date || ' ' || h.doc_time, 'YYYY/MM/DD HH24:MI')::timestamp
              BETWEEN $1::date::timestamp AND $2::date + TIME '23:59'
          AND ($6 = '' OR h.doc_no ILIKE '%' || $6 || '%' OR h.cust_code ILIKE '%' || $6 || '%' OR c.name_1 ILIKE '%' || $6 || '%')
      ), counted AS (
        SELECT COUNT(*) OVER () AS total_count, *
        FROM headers
        ORDER BY doc_date DESC, doc_no DESC
        LIMIT $4 OFFSET $5
      )
      SELECT COALESCE(MAX(total_count), 0)::integer AS total,
             COALESCE(json_agg(json_build_object(
               'docNo', doc_no,
               'date', to_char(doc_date, 'YYYY-MM-DD'),
               'customerCode', cust_code,
               'customer', customer,
               'total', total_amount
             ) ORDER BY doc_date DESC, doc_no DESC) FILTER (WHERE doc_no IS NOT NULL), '[]'::json) AS invoices
      FROM counted
    `, params);
    res.json({ start, end, page, pageSize, search, total: rows[0].total, invoices: rows[0].invoices, updatedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Invoices query failed:', error.code);
    res.status(503).json({ error: 'ดึงรายการบิลไม่สำเร็จ กรุณาลองใหม่' });
  }
});
installConsignment(app, pool);
// API requests must never fall through to Express's HTML 404 page.
app.use('/api', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(404).json({ error: 'ไม่พบ API ที่ร้องขอ กรุณาตรวจสอบ URL หรือรีสตาร์ตเซิร์ฟเวอร์ Dashboard' });
});
app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))));
app.use((error,req,res,next)=>{
  if(res.headersSent)return next(error);
  const status=error.type==='entity.parse.failed'?400:error.type==='entity.too.large'?413:500;
  console.error('Request failed:',error.code||error.type||'INTERNAL');
  res.status(status).json({error:status===500?'ระบบขัดข้อง กรุณาลองใหม่':'รูปแบบคำขอไม่ถูกต้อง'});
});
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
// HTTPS is opt-in: set TLS_CERT_FILE and TLS_KEY_FILE (PEM paths) in .env; otherwise plain HTTP as before.
const tlsCert = process.env.TLS_CERT_FILE, tlsKey = process.env.TLS_KEY_FILE;
const scheme = tlsCert && tlsKey ? 'https' : 'http';
const server = scheme === 'https'
  ? https.createServer({ cert: await readFile(tlsCert), key: await readFile(tlsKey) }, app).listen(port, host)
  : app.listen(port, host);
server.once('listening', () => console.log(`Dashboard: ${scheme}://localhost:${port} (Intranet: ${scheme}://<server-ip>:${port})`));
process.on('SIGINT', () => server.close(async () => { await pool.end(); process.exit(0); }));
