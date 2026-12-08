import { MODULES, ORDER_PERMISSIONS, REVIEWER_APIS, REVIEWER_PAGES, isReviewer } from '../config/access.js';
import { canAdmin,hasPermission,landingPage } from '../services/permissionService.js';
import { accessContext } from '../services/territoryService.js';
import { isProductSheetPublicRead } from '../routes/productSheetProxy.js';
import { isCatalogPublicRead } from '../routes/catalog.js';
export const CUSTOMER_STOCK_ROLES=['super_admin','executive'];
// จัดการออเดอร์ออนไลน์ (WooCommerce): orders_view or orders_update (update implies view). Company-wide website orders, not territory data.
export const canViewOrders=user=>ORDER_PERMISSIONS.some(p=>hasPermission(user,p));
// หน้าเว็บไซต์: Super Admin, or a per-user grant made by Super Admin (/order-permissions.html). Role grants are
// deliberately ignored so nobody but Super Admin can hand this out (e.g. via a delegated roles_manage).
export const canViewExecSales=user=>!!user&&(['super_admin','executive'].includes(user.role)||(user.additionalPermissions||[]).includes('exec_sales_view'));
// ผู้เข้าชมเว็บไซต์: same rule, separate per-user grant.
export const canViewWebAnalytics=user=>!!user&&(['super_admin','executive'].includes(user.role)||(user.additionalPermissions||[]).includes('web_analytics_view'));
export const requireLogin=(req,res,next)=>req.auth?next():res.status(401).json({error:'กรุณาเข้าสู่ระบบ',code:'AUTH_REQUIRED'});
export const requireRole=(...roles)=>(req,res,next)=>roles.includes(req.auth?.role)?next():res.status(403).json({error:'ไม่มีสิทธิ์เข้าถึง'});
export const requireSuperAdmin=requireRole('super_admin');
export const requirePermission=permission=>(req,res,next)=>hasPermission(req.auth,permission)?next():res.status(403).json({error:'ไม่มีสิทธิ์เข้าถึง'});
export function requireSalesTerritory(req,res,next) {
  if(req.auth.scope!=='territory')return next();
  if(req.territory && Object.values(req.territory.mapping).some(v=>Array.isArray(v)&&v.length))return next();
  if(req.path.startsWith('/api/'))return res.status(403).json({error:req.auth.territories.length?'กรุณาเลือกเขตที่มีการกำหนด Mapping แล้ว':'ยังไม่ได้รับการกำหนดเขตการขาย กรุณาติดต่อผู้ดูแลระบบ',code:'TERRITORY_REQUIRED'});
  return res.redirect('/select-territory.html');
}
export function installAccess(app) {
  app.use((req,res,next)=>{
    if(!req.auth)return next(); // Only auth's explicitly public resources reach here anonymously.
    let path;
    // Express routing and Windows static files are case-insensitive, so the policy must be too.
    try{path=decodeURIComponent(req.path).replace(/\/+$/,'').toLowerCase()||'/';}catch{return res.status(400).end();}
    if(/%|\\|\/\//.test(path))return res.status(400).json({error:'URL ไม่ถูกต้อง'});
    const forbidden=()=>path.startsWith('/api/')?res.status(403).json({error:'ไม่มีสิทธิ์เข้าถึง'}):res.status(403).send('<meta charset="utf-8"><p>ไม่มีสิทธิ์เข้าถึงหน้านี้</p><a href="/access-denied.html">กลับหน้าบัญชี</a>');
    // แคตตาล็อกสินค้า (E-Catalog): PDF books + pdf.js, no SML data. Everyone (also without login, see auth.js), every role, read-only.
    if(isCatalogPublicRead(req))return next();
    // Adding / removing catalog books: catalog_manage (Super Admin always; grantable per role/user).
    if(path==='/api/catalogs'||path.startsWith('/api/catalogs/'))return hasPermission(req.auth,'catalog_manage')?next():forbidden();
    // Reviewer: read-only allowlist, nothing else (403), whatever other rules or permissions say.
    if(isReviewer(req.auth.role)){
      const asset=/^\/[\w./-]+\.(?:js|css|png|svg|ico|woff2?|webmanifest)$/.test(path);
      const readable=REVIEWER_PAGES.includes(path)||REVIEWER_APIS.some(p=>path===p||path.startsWith(p+'/'))||asset;
      return readable&&['GET','HEAD'].includes(req.method)?next():forbidden();
    }
    // Every signed-in user may read their own activity and the data-protection page.
    if(['/my-activity.html','/data-protection.html','/api/me/activity','/api/data-protection/cleanup'].includes(path))return next();
    if(['/select-territory.html','/access-denied.html'].includes(path))return next();
    // จัดการออเดอร์ออนไลน์: page + every /api/online-orders route need an order permission (403 even when the URL is typed directly);
    // updates additionally need orders_update (route middleware). The permission page is Super Admin only.
    if(path==='/online-orders.html'||path==='/api/online-orders'||path.startsWith('/api/online-orders/'))return canViewOrders(req.auth)?next():forbidden();
    if(path==='/exec-sales.html'||path==='/api/exec-sales'||path.startsWith('/api/exec-sales/'))return canViewExecSales(req.auth)?next():forbidden();
    if(path==='/web-analytics.html'||path==='/api/web-analytics')return canViewWebAnalytics(req.auth)?next():forbidden();
    if(path==='/order-permissions.html')return req.auth.role==='super_admin'?next():forbidden();
    if(path==='/system-admin.html')return canAdmin(req.auth)?next():forbidden();
    if(path==='/pending-product-images.html')return req.auth.role==='super_admin'?next():forbidden();
    if(path==='/woo-stock-sync.html'||path==='/api/woo-stock-sync'||path.startsWith('/api/woo-stock-sync/'))return req.auth.role==='super_admin'?next():forbidden();
    // ลูกค้า & สต็อก: Super Admin / ผู้บริหาร that see every territory (whole-company stock and movements).
    if(path==='/customer-stock.html'||path==='/api/customer-stock'||path.startsWith('/api/customer-stock/'))
      return CUSTOMER_STOCK_ROLES.includes(req.auth.role)&&req.auth.scope!=='territory'?next():forbidden();
    // Proxied product-sheet tool: viewing is public, editing the product workbook is super_admin only.
    if(path==='/product-sheet'||path.startsWith('/product-sheet/'))return isProductSheetPublicRead(req)||req.auth.role==='super_admin'?next():forbidden();
    // หน้าตรวจหมวดสินค้า (proxied tool, no SML data): Super Admin, or users given category_preview; not in the side menu.
    if(path==='/category-preview'||path.startsWith('/category-preview/'))return hasPermission(req.auth,'category_preview')?next():forbidden();
    if(path.startsWith('/api/admin/'))return next(); // Route-specific middleware is mandatory below.
    if(path==='/api/connection-status')return next();
    // ดาวน์โหลดข้อมูลสินค้าเป็นสิทธิ์แยก (Super Admin มีเสมอ) ต้องกันที่ API ด้วย ไม่ใช่แค่ซ่อนปุ่ม
    if(path==='/api/products/export'&&!hasPermission(req.auth,'product_export'))return forbidden();
    // อัปโหลดใบราคาใหม่: สิทธิ์แยก price_list_manage (Super Admin มีเสมอ, ให้คนอื่นได้รายบุคคล)
    if(path==='/api/products/price-list'&&!['GET','HEAD'].includes(req.method)&&!hasPermission(req.auth,'price_list_manage'))return forbidden();
    // สินค้าขายดีเป็นสิทธิ์แยก Super Admin มอบให้เป็นรายบุคคล ซ่อนปุ่มอย่างเดียวไม่พอ ต้องกันที่ API ด้วย
    const wantsBestSellers=path==='/api/products/best-seller'
      ||((path==='/api/products'||path==='/api/products/export')&&typeof req.query.best==='string'&&req.query.best!==''&&req.query.best!=='off');
    if(wantsBestSellers&&!hasPermission(req.auth,'best_sellers'))return forbidden();
    const module=MODULES.find(m=>m.pages.includes(path)||m.apis.some(p=>path===p||path.startsWith(p+'/')));
    if(!module){
      // Static assets contain no data. All unknown data/page routes fail closed.
      if(/^\/[\w./-]+\.(?:js|css|png|svg|ico|woff2?)$/.test(path))return next();
      return forbidden();
    }
    if(!module.permissions.some(p=>hasPermission(req.auth,p))) {
      if(path==='/')return res.redirect(landingPage(req.auth));
      return forbidden();
    }
    if(req.auth.scope==='territory'&&module.permissions.includes('reports'))return res.status(403).send(path.startsWith('/api/')?{error:'รายงาน SML แบบ native ยังไม่รองรับการจำกัดเขต กรุณาใช้หน้าวิเคราะห์หรือภาพรวม'}:'รายงาน SML แบบ native ยังไม่รองรับการจำกัดเขต');
    if(module.permissions.includes('price_stock')) {
      // Shared product reference data is available before territory selection.
      // An empty scope still excludes territory-owned inventory and transactions.
      const territory=req.territory||(req.auth.scope==='territory'?{mapping:{teams:[],customerCodes:[],consignmentPrefixes:[]}}:null);
      return accessContext.run({territory,module:module.permissions[0]},next);
    }
    requireSalesTerritory(req,res,()=>accessContext.run({territory:req.territory,module:module.permissions[0]},next));
  });
}
