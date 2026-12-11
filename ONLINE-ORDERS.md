# จัดการออเดอร์ออนไลน์ (WooCommerce · proplusaudio.com)

หน้า `/online-orders.html` (เมนู WORKSPACE ต่อจาก "ยอดขายออนไลน์") — ออเดอร์และยอดขายของเว็บไซต์ ไม่แตะ SML

## สิทธิ์
- `orders_view` = ดูออเดอร์อย่างเดียว, `orders_update` = ดู + เปลี่ยนสถานะ / ใส่เลขพัสดุ / โน้ต (update ถือว่าดูได้ด้วย)
- Super Admin มีเสมอ; role `admin` **ไม่ได้**เป็นค่าเริ่มต้นแล้ว (ถอดออก 2026-11-23 ด้วย `orders_admin_revoke_v1` ใน accessStore) — ทั้งสองเมนูซ่อนจากทุกคนจนกว่า Super Admin จะเปิดให้รายคน
- ผู้ใช้อื่น: Super Admin เปิดรายคนที่ `/order-permissions.html` (เก็บเป็น `user_permissions`) — มีผลทันที ไม่ต้อง login ใหม่
- บันทึกการเปลี่ยนสิทธิ์ใน `activity_logs` action `orders.permission` {userId, from, to}; เปลี่ยนสถานะ = `orders.status`, โน้ต = `orders.note`
- Backend: `src/middleware/access.js` ตอบ 403 ทุก `/api/online-orders/*` และหน้า ถ้าไม่มีสิทธิ์; route เขียนต้อง `orders_update`; `/api/admin/order-permissions` และหน้า permission = Super Admin เท่านั้น
- ข้อมูลเว็บเป็นของทั้งบริษัท ไม่จำกัดเขตการขาย — ให้สิทธิ์ Sales ได้ แต่จะเห็นออเดอร์ทั้งหมด

## WooCommerce
- `src/services/wooCommerceApi.js` Basic Auth ด้วย `WC_KEY` / `WC_SECRET` (server เท่านั้น, https เท่านั้น); `WC_BASE_URL` ไม่บังคับ (ค่าเริ่มต้น `https://proplusaudio.com/wp-json/wc/v3/`)
- คีย์ต้องเป็น Read/Write (เปลี่ยนสถานะ/เพิ่มโน้ต); ป้ายผู้ส่งบนใบปะหน้าใช้ `WC_SENDER_NAME` / `WC_SENDER_PHONE` + ที่อยู่ร้านจาก `settings/general`
- การ์ด: รอชำระ = pending + on-hold, รอจัด = processing, ส่งแล้ววันนี้ = completed ที่ `date_completed_gmt` ≥ 00:00 เวลาไทย, ค้างเกิน 2 วัน = processing ที่สั่งก่อน 48 ชม.
- ยอดขาย: การ์ดจาก `reports/sales` (ยอดเฉลี่ย = total_sales ÷ total_orders), กราฟรายวันจาก `wc-analytics/reports/revenue/stats?interval=day` (ถ้าล้มเหลวใช้ totals รายวันจาก `reports/sales`), ขายดีจาก `reports/top_sellers` (เรียงตามจำนวนชิ้น)
- เลขพัสดุ = โน้ต `customer_note: true` (ลูกค้าได้อีเมล); โน้ตทีม / Serial = `customer_note: false`
- ส่งเลขพัสดุตอนออเดอร์เป็น `processing` (รอจัดส่ง) → เปลี่ยนเป็น `completed` ให้อัตโนมัติ (มี confirm + audit `via: tracking`); สถานะอื่นไม่แตะ; ถ้าเปลี่ยนสถานะพลาด โน้ตยังอยู่และแจ้งให้เปลี่ยนเอง

## ยืนยันได้รับสินค้า (เพิ่ม 2026-12-11)
- ไม่ใช้ API ขนส่ง (ใช้ได้ไม่ครบทุกเจ้า) — 3 ทาง อันไหนมาก่อนใช้อันนั้น: ลูกค้ากดบนเว็บ / แอดมินกดใน Dashboard / ครบกำหนดแล้วนับว่าได้รับ (คำนวณ ไม่เขียนลงเว็บ)
- สถานะ WooCommerce ยังเป็น `completed` เหมือนเดิม (รายงาน/การ์ด/กราฟไม่เปลี่ยน); เก็บเป็น meta บนออเดอร์: `prplus_delivered_at|via(customer/admin)|by`, `prplus_delivery_issue|_at|_by` (ค่าว่าง = ไม่มี), `prplus_shipped_carrier` (บันทึกตอนส่งเลขพัสดุ; ออเดอร์เก่าอ่านจากโน้ต "ขนส่ง: X")
- กำหนดเวลา (`deliveryRule`): Lalamove / ขนส่งของร้านเอง เตือน 1 วัน ปิด 2 วัน; ขนส่งอื่น/ไม่ทราบ เตือน 5 วัน ปิด 7 วัน — นับจาก `date_completed_gmt`; มีปัญหา (issue) = ไม่ปิดอัตโนมัติจนกว่าจะเคลียร์
- โค้ด: `src/routes/online-order-delivery.js` (`deliveryState`, `POST /api/online-orders/:id/delivery` action confirm/issue/resolve/undo ต้อง `orders_update`, โน้ตภายใน + log `orders.delivery_*`); แท็บ "📦 รอยืนยันรับ" (`status=delivery`, สแกน completed ที่แก้ไขใน 60 วัน) + การ์ด "รอยืนยันรับ (ต้องเช็ก)" = เกินกำหนด + มีปัญหา (นับไม่ได้ = null แสดง —)
- หลักฐาน (รูปส่งสำเร็จ/แชต/PDF): JPG/PNG/PDF ≤ 10 MB, ≤ 10 ไฟล์/ออเดอร์ (ตรวจ magic bytes), เฉพาะออเดอร์ completed — เก็บที่ `data/order-delivery/<order>/` + `index.json` (ไม่เข้า Git, ไม่ขึ้นเว็บ); `GET|POST|DELETE /api/online-orders/:id/delivery/files[/:file]` (POST/DELETE ต้อง `orders_update`), log `orders.delivery_file_upload|delete`
- ฝั่งลูกค้า: Code Snippet `wordpress/prplus-delivery-confirm.php` (วางเองใน Snippets บนเว็บ) — ปุ่มใต้ตารางออเดอร์ + ลิงก์ในอีเมลเลขพัสดุ/ออเดอร์สำเร็จ; ลิงก์อีเมลเปิดหน้ายืนยันก่อน (เขียนเฉพาะ POST กันตัวสแกนเมลกดเอง); ตรวจด้วย order key
- ทดสอบ: `node --test tests/test-online-order-delivery.js`

## ขอใบกำกับภาษี (ใบเสร็จ / ใบกำกับภาษีทางอีเมล)
- ลูกค้าขอตอน checkout บนเว็บ → meta `_pp_doc_type` (both/receipt/tax…), `_pp_doc_entity` (company/person), `_pp_doc_name`, `_pp_doc_taxid`, `_pp_doc_branch`, `_pp_doc_addr` (`new` = ใช้ `_pp_doc_address`, อื่นๆ = ที่อยู่ billing) — อ่านใน `taxDocRequest` (`src/routes/online-order-docs.js`)
- แท็บ "🧾 ขอใบกำกับภาษี" (`status=taxdocs`): สแกน 500 ออเดอร์ล่าสุด (WooCommerce กรอง meta ไม่ได้) ตัด cancelled/failed; ยังไม่ส่งขึ้นก่อน
- แอดมิน (`orders_update`) อัปโหลด PDF/JPG/PNG ≤ 10 MB, ≤ 10 ไฟล์/ออเดอร์ (ตรวจ magic bytes) → เก็บที่ `data/order-docs/<order>/` + ตาราง `order_doc_files`; ดูไฟล์ได้ทุกคนที่มีสิทธิ์ดูออเดอร์
- กดส่ง → ไฟล์ทั้งหมดแนบในอีเมลฉบับเดียวผ่าน SMTP (`src/services/mailer.js`, env `SMTP_HOST/PORT/USER/PASS/FROM`, `SMTP_BCC`, `MAIL_SHOP_NAME`) ถึงอีเมล billing (แก้ได้) → บันทึก `order_doc_sends`, โน้ตภายในบนออเดอร์, log `orders.doc_upload|doc_delete|doc_send|doc_cancel`
- ยกเลิกการส่ง (`POST /api/online-orders/:id/docs/sends/:send/cancel`, ต้องมีเหตุผล): อีเมลดึงคืนไม่ได้ — บันทึกว่ายกเลิก (คอลัมน์ `cancelled_*` ใน `order_doc_sends`) + (ถ้าติ๊ก) อีเมลแจ้งลูกค้าให้งดใช้เอกสาร + โน้ตภายใน; ไม่เหลือการส่งที่ใช้ได้ = ไฟล์กลับเป็น "ยังไม่ส่ง"
- ไม่ตั้ง SMTP = อัปโหลดได้ แต่ส่งไม่ได้ (503 + ข้อความเตือนบนหน้า); ส่งพลาด = 502 ไม่บันทึกว่าส่งแล้ว

## ทดสอบ
`node --test tests/test-online-orders.js` (fake fetch + fake mailer, ไม่เรียกเว็บ/ส่งเมลจริง)

# เว็บไซต์ (`/exec-sales.html`, เดิมชื่อ "ยอดขายผู้บริหาร")

- สิทธิ์ `exec_sales_view`: Super Admin และ role ผู้บริหาร (executive) เห็นเสมอ; คนอื่นต้องได้สิทธิ์รายบุคคลจาก Super Admin (คอลัมน์ "เห็นเมนูเว็บไซต์" ใน `/order-permissions.html`) — `canViewExecSales` **ไม่นับสิทธิ์จาก role** เพื่อไม่ให้คนที่มี roles_manage แจกเองได้
- Log: `activity_logs` action `exec_sales.permission` {userId, from, to}
- API (`src/routes/exec-sales.js`, แคชในหน่วยความจำ 1 นาทีต่อช่วงวันที่ (หน้าเว็บรีเฟรชเองทุก 1 นาที)): `/api/exec-sales/overview`, `/timeline?interval=hour|day|week|month` (รายชั่วโมงเฉพาะช่วง ≤ 7 วัน), `/export?format=xlsx|csv`
- ช่วงก่อนหน้า = จำนวนวันเท่ากัน ต่อท้ายก่อนวันเริ่ม; การ์ดจาก `wc-analytics/reports/revenue/stats` (ยอดสุทธิ = net_revenue, ส่วนลด = coupons) — ส่วนลด/คืนเงินที่เพิ่มขึ้นแสดงสีแดง
- กราฟ (5 อัน): ยอดขายตามเวลา, ออเดอร์ตามสถานะ, สินค้าขายดี, หมวดหมู่, จังหวัด/ภาค — เอาวิธีชำระ / heatmap / ลูกค้าใหม่-เก่า / รายเดือนปีต่อปี ออกตามที่ผู้ใช้สั่ง (2026-11-20)
- กราฟสถานะ / จังหวัด คำนวณจาก `wc/v3/orders` (สูงสุด 5,000 ออเดอร์ต่อช่วง; เกินนั้นมีหมายเหตุ); จังหวัดจากรหัสไปรษณีย์ (`thaiPostcode.js`), ภาคจากรายชื่อจังหวัดใน `REGIONS`; จังหวัดนับเฉพาะ processing/completed/on-hold และใช้ยอดออเดอร์ (รวมค่าส่ง)
- คลิกกราฟ → `online-orders.html?start=&end=&product=&status=` (เฉพาะคนที่มีสิทธิ์ดูออเดอร์)
- ทดสอบ: `node --test tests/test-exec-sales.js`

## ตรวจการชำระเงิน
- แท็บ/การ์ด "ตรวจชำระ" = pending + on-hold + processing ที่จ่ายด้วยโอนเงิน (bacs / ชื่อมี "โอน") แต่ยังไม่มีใครยืนยันใน Dashboard (ไม่มี meta `prplus_payment_verified`) — เป็นแท็บเริ่มต้นเมื่อเปิดหน้า; "รอจัดส่ง" = processing ที่เหลือ (สแกนสูงสุด 1,000 ออเดอร์)
- หน้ารายละเอียดแสดงยอดที่ต้องได้รับ + ธนาคารที่ลูกค้าแจ้ง (`_pp_from_bank`) + รูปสลิป
  - สลิป Seed Confirm: Code Snippet "PRPLUS Dashboard – slip" บนเว็บ เพิ่ม `wc/v3/prplus-slips/<order>` (หา `seed_confirm_log` ที่ `seed_confirm_order` = ออเดอร์) และ `wc/v3/prplus-slip-image/<id>` (ส่งต่อให้ `admin_post_seed_confirm_slip`) — ต้อง `edit_shop_orders`; ถ้า snippet ปิด = ไม่พบสลิป
  - Dashboard proxy รูปที่ `GET /api/online-orders/:id/slip/:slip` (ตรวจว่าสลิปเป็นของออเดอร์นั้นก่อน; คีย์อยู่ server เท่านั้น)
  - สำรอง `findSlips`: URL รูป https จาก meta ที่ชื่อเกี่ยวกับ slip/payment หรือจากโน้ต
- `POST /api/online-orders/:id/payment` (orders_update): confirm = `set_paid` + processing + โน้ตภายในว่าใครตรวจ; reject = โน้ต (เลือกแจ้งลูกค้าได้) สถานะคงเดิม; cancel = ต้องมีเหตุผล → cancelled + (ถ้าติ๊ก) โน้ตแจ้งลูกค้าพร้อมเหตุผล + โน้ตภายใน; log `orders.payment_confirm|reject|cancel`
- ออเดอร์ที่อยู่ในคิวตรวจชำระ เปิดแล้วแสดงเฉพาะกล่องตรวจชำระ (ยอด, ธนาคาร, ข้อความลูกค้า, สลิป, ยืนยัน/ไม่พบยอด/ยกเลิก)

## อัปเดตสต็อกเว็บจาก SML อัตโนมัติ (ทุกชั่วโมง)
- ไฟล์: `src/services/wooStockSync.js` (เริ่มใน `server.js`), สั่งเองได้: `node --env-file=.env scripts/woo-stock-sync.mjs` (ดูอย่างเดียว) / `--write` (เขียนจริง), เทสต์ `tests/test-woo-stock-sync.js`
- อ่าน `ic_inventory.balance_qty` ผ่าน pool อ่านอย่างเดียว ไม่เขียน SML; เขียนเฉพาะ `stock_quantity` บนเว็บ (ภาษาไทย WCML ส่งต่อให้ภาษาอังกฤษเอง)
- จับคู่ด้วยรหัสสินค้า = SKU (ไม่สนตัวเล็ก/ใหญ่) ห้ามจับคู่ด้วยชื่อ; balance NULL = ข้าม (NULL != 0); ติดลบ = 0 (สินค้าหมด); สินค้าที่ไม่ได้เปิด "จัดการสต็อก" ไม่แตะ แค่รายงาน
- ทุก 1 นาทีเช็กว่าครั้งสุดท้ายที่สำเร็จเกิน `WOO_STOCK_SYNC_MINUTES` (ค่าเริ่ม 60, ต่ำสุด 5) หรือยัง; ผลล่าสุดอยู่ที่ `data/woo-stock-sync.json`; ปิดด้วย `WOO_STOCK_SYNC=0`
- หน้าเช็ก: `/woo-stock-sync.html` (เมนู "เช็กสต็อกเว็บ", Super Admin เท่านั้น) — `GET /api/woo-stock-sync` = ผลรอบล่าสุด, `POST /api/woo-stock-sync/check` = เทียบสดแบบอ่านอย่างเดียว (`compareStock`) ไม่เขียนเว็บ/SML

## แจ้งเตือนออเดอร์ใหม่
- `/api/online-orders/summary` ส่ง `recent` (20 ออเดอร์ล่าสุดตาม id) + `taxDocsWaiting` (ขอใบกำกับภาษีที่ยังไม่ส่ง ใน 100 ออเดอร์ล่าสุด)
- หน้าเว็บเรียก summary ทุก 1 นาที (แม้อยู่แท็บอื่น); id ที่มากกว่าค่าที่ `รับทราบ` ล่าสุด (localStorage `oo-seen-order-id` ต่อเบราว์เซอร์) = ใหม่ → แถบแจ้งเตือน + เสียง (ปิดได้) + ตัวเลขบนชื่อแท็บ + แจ้งเตือนบนเครื่องถ้าอนุญาต; ตัวเลขบนปุ่ม ตรวจชำระ / รอจัดส่ง / ขอใบกำกับภาษี

## ผู้เข้าชมเว็บไซต์ (Google Analytics 4)
- หน้า `web-analytics.html` + API `GET /api/web-analytics?start=&end=` (ไม่เกิน 366 วัน) สิทธิ์แยก `web_analytics_view` (`canViewWebAnalytics`): Super Admin และ role ผู้บริหาร เห็นเสมอ; คนอื่นได้รายบุคคลจาก Super Admin (คอลัมน์ "เห็นผู้เข้าชมเว็บไซต์" ใน `/order-permissions.html`, API `PUT /api/admin/order-permissions/:id/web-analytics`, log `web_analytics.permission`) ไม่นับสิทธิ์จาก role; ตอนเพิ่มสิทธิ์ครั้งแรกคัดลอกให้คนที่มี `exec_sales_view` อยู่แล้ว; เมนูอยู่ใต้ "ยอดขายเว็บไซต์"
- `.env`: `GA4_PROPERTY_ID` (ตัวเลข property) + `GOOGLE_APPLICATION_CREDENTIALS` (path ไฟล์ key ของ Service Account ที่มีสิทธิ์ Viewer ใน GA) — key อยู่นอก repo ห้ามส่งเข้า Git/browser
- `src/services/ga4.js` เซ็น JWT ด้วย node:crypto (ไม่มี dependency เพิ่ม), cache token; route cache ผล 5 นาทีต่อช่วงวันที่
- แสดง: ผู้ใช้/เซสชัน/การเปิดดูหน้า/ผู้ใช้ใหม่ เทียบช่วงก่อนหน้าความยาวเท่ากัน, กราฟรายวัน, ช่องทาง, แหล่งที่มา, หน้ายอดนิยม, อุปกรณ์, เมือง
- อัตราสั่งซื้อ = ออเดอร์ WooCommerce สถานะ processing/completed/on-hold ในช่วงเดียวกัน ÷ เซสชัน GA (ออเดอร์ในถังขยะไม่นับ)
