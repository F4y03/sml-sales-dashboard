import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PERMISSIONS, ROLES, INITIAL_TERRITORIES } from '../config/access.js';

export function createAccessStore(path = ':memory:', env = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive:true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  for (const file of ['001-access.sql','002-security.sql','003-product-images.sql','004-product-image-imports.sql','005-unmatched-product-images.sql','006-product-image-files.sql','007-marketplace.sql','008-marketplace-shops.sql','009-tiktok-api.sql','010-lazada-api.sql','011-shopee-api.sql','012-retention-runs.sql','013-order-docs.sql']) db.exec(readFileSync(new URL('../../migrations/'+file, import.meta.url), 'utf8'));
  // Per-user override: an 'all'-scope role (e.g. Admin) can be limited to assigned territories.
  // Per-account 2FA exemption (e.g. a marketplace app-review account); off for everyone unless set explicitly.
  // Fee breakdown per settlement row: JSON {fee type: positive amount deducted}; NULL = the source gave no breakdown.
  // ยกเลิกเอกสารที่ส่งแล้ว (an e-mail cannot be recalled; the send is marked void, optionally with a notice to the customer).
  for (const col of ['cancelled_at', 'cancelled_by', 'cancel_reason', 'cancel_notified']) if (!db.prepare("SELECT 1 FROM pragma_table_info('order_doc_sends') WHERE name=?").get(col)) db.exec(`ALTER TABLE order_doc_sends ADD COLUMN ${col} TEXT`);
  // ส่งเอกสารทางช่องทางอื่น (รับเอง / LINE / ไปรษณีย์ ...): channel NULL = ส่งอีเมลจาก Dashboard. doc_no = เลขที่เอกสาร.
  for (const col of ['channel', 'doc_no']) if (!db.prepare("SELECT 1 FROM pragma_table_info('order_doc_sends') WHERE name=?").get(col)) db.exec(`ALTER TABLE order_doc_sends ADD COLUMN ${col} TEXT`);
  // ทำเอกสารแล้ว (ออกในโปรแกรมบัญชีแล้ว ยังไม่ได้ส่งลูกค้า).
  db.exec('CREATE TABLE IF NOT EXISTS order_doc_issued (order_id INTEGER PRIMARY KEY, doc_no TEXT, issued_by TEXT NOT NULL, issued_at TEXT NOT NULL)');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('marketplace_settlements') WHERE name='fee_detail'").get()) db.exec('ALTER TABLE marketplace_settlements ADD COLUMN fee_detail TEXT');
  // Shopee API only: {goods, refund, items:{sku: sales}} from get_escrow_detail, used to correct the order's sales/refund/status.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('marketplace_settlements') WHERE name='order_money'").get()) db.exec('ALTER TABLE marketplace_settlements ADD COLUMN order_money TEXT');
  // Day the platform paid the money out (YYYY-MM-DD, Bangkok), for reports by payout date. Shopee only for now.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('marketplace_settlements') WHERE name='paid_date'").get()) db.exec('ALTER TABLE marketplace_settlements ADD COLUMN paid_date TEXT');
  // Time of day the order was placed ("HH:MM:SS", Thai time), null when the source gives only a date.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('marketplace_orders') WHERE name='order_time'").get()) db.exec('ALTER TABLE marketplace_orders ADD COLUMN order_time TEXT');
  if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='two_factor_exempt'").get()) db.exec("ALTER TABLE users ADD COLUMN two_factor_exempt INTEGER NOT NULL DEFAULT 0 CHECK(two_factor_exempt IN (0,1))");
  if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='scope_override'").get()) db.exec("ALTER TABLE users ADD COLUMN scope_override TEXT CHECK(scope_override IN ('territory'))");
  // TikTok app a connection / OAuth state belongs to ('' = TIKTOK_APP_KEY, '2' = TIKTOK_APP_KEY_2, …): each seller company has its own in-house app.
  for (const table of ['tiktok_connections','tiktok_oauth_states']) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name='app'").get(table)) db.exec(`ALTER TABLE ${table} ADD COLUMN app TEXT NOT NULL DEFAULT ''`);
  }
  // Marketplace seller shop (008); NULL = uploaded before shops existed.
  for (const table of ['marketplace_uploads','marketplace_orders','marketplace_settlements']) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name='shop_id'").get(table)) db.exec(`ALTER TABLE ${table} ADD COLUMN shop_id INTEGER REFERENCES marketplace_shops(id)`);
  }
  const store = {
    db, path,
    all: (sql, ...params) => db.prepare(sql).all(...params),
    get: (sql, ...params) => db.prepare(sql).get(...params),
    run: (sql, ...params) => db.prepare(sql).run(...params),
    transaction(fn) { db.exec('BEGIN IMMEDIATE'); try { const result=fn(); db.exec('COMMIT'); return result; } catch(e) { db.exec('ROLLBACK'); throw e; } },
    close: () => db.close(),
  };
  store.transaction(() => {
    // ผู้เข้าชมเว็บไซต์ got its own grant: on first run copy it to everyone who already saw it via exec_sales_view.
    const firstWebAnalytics=!store.get("SELECT 1 FROM permissions WHERE code='web_analytics_view'");
    for (const [code,name] of Object.entries(PERMISSIONS)) store.run('INSERT OR IGNORE INTO permissions(code,name) VALUES(?,?)',code,name);
    if (firstWebAnalytics) store.run("INSERT OR IGNORE INTO user_permissions SELECT up.user_id,(SELECT id FROM permissions WHERE code='web_analytics_view') FROM user_permissions up JOIN permissions p ON p.id=up.permission_id WHERE p.code='exec_sales_view'");
    for (const [code,name,scope,permissions] of ROLES) {
      const added=store.run('INSERT OR IGNORE INTO roles(code,name,scope,built_in) VALUES(?,?,?,1)',code,name,scope);
      if (added.changes) for (const p of permissions) store.run('INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code=? AND p.code=?',code,p);
    }
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','territories_seeded')) {
      for (const [code,name,teams] of INITIAL_TERRITORIES) store.run('INSERT OR IGNORE INTO sales_territories(code,name,mapping_json) VALUES(?,?,?)',code,name,JSON.stringify({teams,customerCodes:[],consignmentPrefixes:teams.map(x=>'ฝ'+x)}));
      store.run('INSERT INTO system_settings VALUES(?,?)','territories_seeded','true');
    }
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','northeast_name_v2')) {
      store.run('UPDATE sales_territories SET name=? WHERE code=?','ภาคตะวันออกเฉียงเหนือ','NORTHEAST');
      store.run('INSERT INTO system_settings VALUES(?,?)','northeast_name_v2','true');
    }
    // best_sellers is a new permission; INSERT OR IGNORE above only wires permissions for roles created
    // just now, so an existing super_admin row from before this change needs it granted explicitly once.
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','best_sellers_super_admin_v1')) {
      store.run("INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='super_admin' AND p.code='best_sellers' AND NOT EXISTS(SELECT 1 FROM role_permissions WHERE role_id=r.id AND permission_id=p.id)");
      store.run('INSERT INTO system_settings VALUES(?,?)','best_sellers_super_admin_v1','true');
    }
    // product_images (edit product photo links) is granted to Super Admin once, the same way as best_sellers.
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','product_images_super_admin_v1')) {
      store.run("INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='super_admin' AND p.code='product_images' AND NOT EXISTS(SELECT 1 FROM role_permissions WHERE role_id=r.id AND permission_id=p.id)");
      store.run('INSERT INTO system_settings VALUES(?,?)','product_images_super_admin_v1','true');
    }
    // price_list_manage (upload a new price-list Excel): Super Admin once; others only when Super Admin grants it per user.
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','price_list_manage_super_admin_v1')) {
      store.run("INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='super_admin' AND p.code='price_list_manage' AND NOT EXISTS(SELECT 1 FROM role_permissions WHERE role_id=r.id AND permission_id=p.id)");
      store.run('INSERT INTO system_settings VALUES(?,?)','price_list_manage_super_admin_v1','true');
    }
    // Everyone except Sales may edit product photo links: grant the existing Executive/Admin roles once.
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','product_images_roles_v1')) {
      store.run("INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code IN ('executive','admin') AND p.code='product_images' AND NOT EXISTS(SELECT 1 FROM role_permissions WHERE role_id=r.id AND permission_id=p.id)");
      store.run('INSERT INTO system_settings VALUES(?,?)','product_images_roles_v1','true');
    }
    // Marketplace upload is new: existing Admin roles may upload files (they never see the numbers).
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','marketplace_upload_admin_v1')) {
      store.run("INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='admin' AND p.code='marketplace_upload' AND NOT EXISTS(SELECT 1 FROM role_permissions WHERE role_id=r.id AND permission_id=p.id)");
      store.run('INSERT INTO system_settings VALUES(?,?)','marketplace_upload_admin_v1','true');
    }
    // Executives see online sales (Shopee / Lazada / TikTok): grant the existing Executive role once (removable later in System Admin).
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','marketplace_view_executive_v1')) {
      store.run("INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='executive' AND p.code='marketplace_view' AND NOT EXISTS(SELECT 1 FROM role_permissions WHERE role_id=r.id AND permission_id=p.id)");
      store.run('INSERT INTO system_settings VALUES(?,?)','marketplace_view_executive_v1','true');
    }
    // จัดการออเดอร์ออนไลน์ (WooCommerce) is new: the existing Admin role may view and update orders (granted once; removable in System Admin).
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','orders_admin_v1')) {
      store.run("INSERT INTO role_permissions SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='admin' AND p.code IN ('orders_view','orders_update') AND NOT EXISTS(SELECT 1 FROM role_permissions WHERE role_id=r.id AND permission_id=p.id)");
      store.run('INSERT INTO system_settings VALUES(?,?)','orders_admin_v1','true');
    }
    // 2026-11-23: hidden from everyone except Super Admin until Super Admin grants it per user (/order-permissions.html).
    if (!store.get('SELECT 1 FROM system_settings WHERE key=?','orders_admin_revoke_v1')) {
      store.run("DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE code='admin') AND permission_id IN (SELECT id FROM permissions WHERE code IN ('orders_view','orders_update'))");
      store.run('INSERT INTO system_settings VALUES(?,?)','orders_admin_revoke_v1','true');
    }
    // Menu renamed to "เว็บไซต์": keep the label shown in System Admin in step with PERMISSIONS.
    store.run('UPDATE permissions SET name=? WHERE code=? AND name<>?',PERMISSIONS.exec_sales_view,'exec_sales_view',PERMISSIONS.exec_sales_view);
    // Import the existing account once; never overwrite managed users on restart.
    if (!store.get('SELECT 1 FROM users LIMIT 1') && env.AUTH_USERNAME && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(env.AUTH_PASSWORD_HASH || '')) {
      store.run("INSERT INTO users(username,password_hash,full_name,role_id) SELECT ?,?,?,id FROM roles WHERE code='super_admin'",env.AUTH_USERNAME,env.AUTH_PASSWORD_HASH,env.AUTH_USERNAME);
    }
  });
  return store;
}
