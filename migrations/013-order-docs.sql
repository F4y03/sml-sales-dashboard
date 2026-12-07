-- ใบเสร็จ / ใบกำกับภาษี of website (WooCommerce) orders: files the admin uploads (stored under data/order-docs/<order>/)
-- and each e-mail that sent them to the customer.
CREATE TABLE IF NOT EXISTS order_doc_files (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL,
  file_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS order_doc_files_order ON order_doc_files(order_id);
CREATE TABLE IF NOT EXISTS order_doc_sends (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL,
  to_email TEXT NOT NULL,
  file_names TEXT NOT NULL,
  sent_by TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_doc_sends_order ON order_doc_sends(order_id);
