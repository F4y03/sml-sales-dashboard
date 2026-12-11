<?php
/**
 * Code Snippet: "PRPLUS – ยืนยันได้รับสินค้า"  (proplusaudio.com → Snippets → Add New → Run everywhere)
 *
 * The customer confirms that a shipped order arrived. It writes the order meta that the Dashboard reads
 * (src/routes/online-order-delivery.js); the order status stays "completed".
 *   - Button under the order table: track-order result, My Account → orders, and the order-received page.
 *   - Link in the shipping e-mails (tracking note + order completed) → a page with a confirm button.
 *     The link only opens a page; the meta is written only by the POST button, so mail scanners
 *     that open links cannot confirm by themselves.
 * Only the order key (a secret in the customer's e-mail / order link) authorises it — no login needed.
 */
if (!defined('ABSPATH')) exit;

if (!defined('PRPLUS_DLV_AT')) define('PRPLUS_DLV_AT', 'prplus_delivered_at');
if (!defined('PRPLUS_DLV_VIA')) define('PRPLUS_DLV_VIA', 'prplus_delivered_via');
if (!defined('PRPLUS_DLV_BY')) define('PRPLUS_DLV_BY', 'prplus_delivered_by');
if (!defined('PRPLUS_DLV_ISSUE')) define('PRPLUS_DLV_ISSUE', 'prplus_delivery_issue');
if (!defined('PRPLUS_DLV_CARRIER')) define('PRPLUS_DLV_CARRIER', 'prplus_shipped_carrier');

// Same deadlines as the Dashboard: Lalamove / own delivery closes after 2 days, parcel carriers after 7.
// Carrier: order meta (saved by the Dashboard when it sends the tracking number); older orders → the tracking note.
function prplus_dlv_carrier($order) {
  $carrier = (string) $order->get_meta(PRPLUS_DLV_CARRIER);
  if ($carrier !== '') return $carrier;
  foreach (wc_get_order_notes(['order_id' => $order->get_id(), 'type' => 'customer']) as $n) {
    if (preg_match('/ขนส่ง:\s*([^\n<]+)/u', $n->content, $m)) return trim($m[1]);
  }
  return '';
}

function prplus_dlv_close_days($order) {
  $carrier = prplus_dlv_carrier($order);
  return preg_match('/lalamove|ขนส่งของร้านเอง|ส่งเอง/iu', $carrier) ? 2 : 7;
}

// confirmed | issue | auto | waiting | null (not shipped)
function prplus_dlv_state($order) {
  if (!$order || $order->get_status() !== 'completed') return null;
  if (trim((string) $order->get_meta(PRPLUS_DLV_ISSUE)) !== '') return 'issue';
  if (trim((string) $order->get_meta(PRPLUS_DLV_AT)) !== '') return 'confirmed';
  $done = $order->get_date_completed();
  if ($done && time() - $done->getTimestamp() >= prplus_dlv_close_days($order) * DAY_IN_SECONDS) return 'auto';
  return 'waiting';
}

function prplus_dlv_order_from_request($id, $key) {
  $order = wc_get_order(absint($id));
  if (!$order || !is_string($key) || $key === '' || !hash_equals($order->get_order_key(), $key)) return null;
  return $order;
}

function prplus_dlv_form($order) {
  ob_start(); ?>
  <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>" class="prplus-received-form">
    <input type="hidden" name="action" value="prplus_confirm_received">
    <input type="hidden" name="order_id" value="<?php echo esc_attr($order->get_id()); ?>">
    <input type="hidden" name="key" value="<?php echo esc_attr($order->get_order_key()); ?>">
    <button type="submit" class="button prplus-received-btn">✅ ฉันได้รับสินค้าแล้ว</button>
  </form>
  <?php return ob_get_clean();
}

// 1) Box under the order table.
add_action('woocommerce_order_details_after_order_table', function ($order) {
  $state = prplus_dlv_state($order);
  if (!$state) return;
  echo '<div class="prplus-received" data-state="' . esc_attr($state) . '" style="margin:16px 0;padding:14px 16px;border:1px solid #e5e5e5;border-radius:12px">';
  if (isset($_GET['prplus_received_ok'])) echo '<p style="margin:0 0 6px;color:#1a7f37"><strong>ขอบคุณครับ บันทึกว่าได้รับสินค้าแล้ว</strong></p>';
  if ($state === 'confirmed') {
    $at = strtotime((string) $order->get_meta(PRPLUS_DLV_AT));
    echo '<p style="margin:0"><strong>✅ ได้รับสินค้าแล้ว</strong>' . ($at ? ' เมื่อ ' . esc_html(wp_date('j M Y H:i', $at)) . ' น.' : '') . '</p>';
  } elseif ($state === 'issue') {
    echo '<p style="margin:0"><strong>ร้านกำลังตรวจสอบการจัดส่งของคำสั่งซื้อนี้</strong> หากมีข้อสงสัย โทร 02-328-2082</p>';
  } elseif ($state === 'auto') {
    echo '<p style="margin:0"><strong>✅ จัดส่งสำเร็จ</strong></p>';
  } else {
    echo '<p style="margin:0 0 10px">ได้รับสินค้าแล้วหรือยัง? กดยืนยันเพื่อให้ร้านทราบ — ถ้ายังไม่ได้รับหรือสินค้ามีปัญหา โทร 02-328-2082</p>';
    echo prplus_dlv_form($order);
  }
  echo '</div>';
});

// 2) Link in the shipping e-mails.
add_action('woocommerce_email_after_order_table', function ($order, $sent_to_admin, $plain_text, $email) {
  if ($sent_to_admin || !$order || !$email) return;
  $is_tracking = $email->id === 'customer_note' && strpos((string) ($email->customer_note ?? ''), 'เลขพัสดุ') !== false;
  if (!$is_tracking && $email->id !== 'customer_completed_order') return;
  if (in_array(prplus_dlv_state($order), ['confirmed', 'issue', 'auto'], true)) return;
  $url = add_query_arg(['prplus_received' => $order->get_id(), 'k' => $order->get_order_key()], home_url('/'));
  if ($plain_text) {
    echo "\nได้รับสินค้าแล้ว? กดยืนยันที่: " . esc_url_raw($url) . "\n";
  } else {
    echo '<p style="margin:20px 0;text-align:center"><a href="' . esc_url($url) . '" style="display:inline-block;padding:12px 22px;background:#d50000;color:#fff;border-radius:8px;text-decoration:none;font-weight:bold">✅ ได้รับสินค้าแล้ว กดยืนยันที่นี่</a></p>';
  }
}, 20, 4);

// 3) Page opened from the e-mail link: shows the order and a confirm button (no change on GET).
add_action('template_redirect', function () {
  if (!isset($_GET['prplus_received'])) return;
  nocache_headers();
  $order = prplus_dlv_order_from_request($_GET['prplus_received'], isset($_GET['k']) ? sanitize_text_field(wp_unslash($_GET['k'])) : '');
  if (!$order) wp_die('ไม่พบคำสั่งซื้อ หรือลิงก์ไม่ถูกต้อง', 'ยืนยันได้รับสินค้า', ['response' => 404]);
  $state = prplus_dlv_state($order);
  $html = '<h2>คำสั่งซื้อ #' . esc_html($order->get_order_number()) . '</h2>';
  if (isset($_GET['prplus_received_ok']) || $state === 'confirmed') $html .= '<p><strong>✅ บันทึกว่าได้รับสินค้าแล้ว ขอบคุณครับ</strong></p>';
  elseif ($state === 'waiting' || $state === 'auto') $html .= '<p>กดปุ่มด้านล่างเพื่อยืนยันว่าได้รับสินค้าแล้ว</p>' . prplus_dlv_form($order) . '<p>ถ้ายังไม่ได้รับหรือสินค้ามีปัญหา โทร 02-328-2082</p>';
  elseif ($state === 'issue') $html .= '<p>ร้านกำลังตรวจสอบการจัดส่งของคำสั่งซื้อนี้ หากมีข้อสงสัย โทร 02-328-2082</p>';
  else $html .= '<p>คำสั่งซื้อนี้ยังไม่ได้จัดส่ง</p>';
  $html .= '<p><a href="' . esc_url(home_url('/')) . '">← กลับหน้าแรก</a></p>';
  wp_die($html, 'ยืนยันได้รับสินค้า', ['response' => 200]);
});

// 4) The confirm button (guests and logged-in customers).
function prplus_dlv_confirm_post() {
  $order = prplus_dlv_order_from_request($_POST['order_id'] ?? 0, isset($_POST['key']) ? sanitize_text_field(wp_unslash($_POST['key'])) : '');
  if (!$order) wp_die('ไม่พบคำสั่งซื้อ หรือลิงก์ไม่ถูกต้อง', 'ยืนยันได้รับสินค้า', ['response' => 404]);
  if ($order->get_status() !== 'completed') wp_die('คำสั่งซื้อนี้ยังไม่ได้จัดส่ง', 'ยืนยันได้รับสินค้า', ['response' => 400]);
  if (trim((string) $order->get_meta(PRPLUS_DLV_AT)) === '') {
    $name = trim($order->get_billing_first_name() . ' ' . $order->get_billing_last_name());
    $order->update_meta_data(PRPLUS_DLV_AT, gmdate('c'));
    $order->update_meta_data(PRPLUS_DLV_VIA, 'customer');
    $order->update_meta_data(PRPLUS_DLV_BY, $name !== '' ? $name : 'ลูกค้า');
    $order->update_meta_data(PRPLUS_DLV_ISSUE, ''); // the customer says it arrived
    $order->save();
    $order->add_order_note('ลูกค้ากดยืนยันว่าได้รับสินค้าแล้ว (เว็บไซต์)', false, false);
  }
  $back = wp_get_referer();
  $back = $back ? $back : add_query_arg(['prplus_received' => $order->get_id(), 'k' => $order->get_order_key()], home_url('/'));
  wp_safe_redirect(add_query_arg('prplus_received_ok', '1', $back));
  exit;
}
add_action('admin_post_prplus_confirm_received', 'prplus_dlv_confirm_post');
add_action('admin_post_nopriv_prplus_confirm_received', 'prplus_dlv_confirm_post');

// 5) "ได้รับสินค้าแล้วหรือยัง?" e-mail — once per order, 1 day after shipping (Lalamove / own delivery) or 3 days
//    (parcel carriers), only while nobody has confirmed / reported a problem. Runs hourly on WP-Cron.
//    Orders shipped before this feature was switched on are never mailed (no flood of old customers).
if (!defined('PRPLUS_DLV_ASKED')) define('PRPLUS_DLV_ASKED', 'prplus_delivery_asked_at');

function prplus_dlv_ask_after_days($order) { return prplus_dlv_close_days($order) === 2 ? 1 : 3; }

add_action('init', function () {
  if (!get_option('prplus_dlv_ask_since')) update_option('prplus_dlv_ask_since', time(), false);
  if (!wp_next_scheduled('prplus_dlv_ask_cron')) wp_schedule_event(time() + 300, 'hourly', 'prplus_dlv_ask_cron');
});

// E-mail layout (inline styles + tables so Gmail / Outlook / phone mail apps show it the same).
function prplus_dlv_ask_html($d) {
  $red = '#d50000'; $font = "'Prompt','Kanit',Tahoma,Arial,sans-serif";
  $rows = '';
  foreach ($d['items'] as $it) {
    $img = $it['image'] ? '<img src="' . esc_url($it['image']) . '" width="64" height="64" alt="" style="display:block;width:64px;height:64px;object-fit:cover;border-radius:10px;border:1px solid #eee;background:#fff">'
      : '<div style="width:64px;height:64px;border-radius:10px;background:#f1f1f1;text-align:center;line-height:64px;font-size:26px">📦</div>';
    $rows .= '<tr><td width="76" style="padding:10px 0;vertical-align:top">' . $img . '</td>'
      . '<td style="padding:10px 0;vertical-align:top;font-size:14px;line-height:1.5;color:#222">' . esc_html($it['name'])
      . '<div style="color:#888;font-size:13px;margin-top:2px">จำนวน ' . (int) $it['qty'] . ' ชิ้น</div></td>'
      . '<td align="right" style="padding:10px 0;vertical-align:top;font-size:14px;font-weight:bold;color:#222;white-space:nowrap">' . esc_html($it['total']) . '</td></tr>';
  }
  $logo = $d['logo'] ? '<img src="' . esc_url($d['logo']) . '" height="64" alt="' . esc_attr($d['shop']) . '" style="display:block;height:64px;width:auto;margin:0 auto">'
    : '<div style="font-size:22px;font-weight:bold;color:' . $red . '">' . esc_html($d['shop']) . '</div>';
  return '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' . esc_html($d['subject']) . '</title></head>'
  . '<body style="margin:0;padding:0;background:#f3f3f5;font-family:' . $font . '">'
  . '<div style="display:none;max-height:0;overflow:hidden">ร้านส่งคำสั่งซื้อ #' . esc_html($d['number']) . ' แล้ว กดยืนยันเมื่อได้รับสินค้านะครับ</div>'
  . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f3f5"><tr><td align="center" style="padding:28px 12px">'
  . '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 4px 18px rgba(0,0,0,.06)">'
  // logo bar
  . '<tr><td style="padding:22px 24px;border-bottom:4px solid ' . $red . ';text-align:center">' . $logo . '</td></tr>'
  // hero
  . '<tr><td align="center" style="padding:36px 32px 8px">'
  . '<h1 style="margin:0 0 8px;text-align:center;font-size:26px;line-height:1.35;color:#111;font-weight:bold">ได้รับสินค้าแล้วหรือยังครับ?</h1>'
  . '<p style="margin:0;font-size:15px;line-height:1.7;color:#555">สวัสดีครับ คุณ' . esc_html($d['name']) . '<br>ร้านจัดส่งคำสั่งซื้อของคุณแล้ว เมื่อได้รับสินค้าเรียบร้อย<br>รบกวนกดปุ่มด้านล่างเพื่อให้ร้านทราบด้วยนะครับ</p>'
  . '</td></tr>'
  // button
  . '<tr><td align="center" style="padding:26px 32px 8px">'
  . '<a href="' . esc_url($d['url']) . '" style="display:inline-block;background:' . $red . ';color:#ffffff;text-decoration:none;font-size:18px;font-weight:bold;padding:16px 44px;border-radius:999px;box-shadow:0 6px 16px rgba(213,0,0,.28)">✅&nbsp; ได้รับสินค้าแล้ว</a>'
  . '<div style="margin-top:10px;font-size:12px;color:#999">กดครั้งเดียวจบ ไม่ต้องเข้าสู่ระบบ</div>'
  . '</td></tr>'
  // order card
  . '<tr><td style="padding:26px 32px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #eeeeee;border-radius:14px"><tr><td style="padding:18px 20px">'
  . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
  . '<td style="font-size:15px;font-weight:bold;color:#111">คำสั่งซื้อ #' . esc_html($d['number']) . '</td>'
  . '<td align="right"><span style="display:inline-block;background:#e8f6ee;color:#1a7f37;font-size:12px;font-weight:bold;padding:4px 12px;border-radius:999px">จัดส่งแล้ว</span></td></tr></table>'
  . '<div style="font-size:13px;color:#777;margin:6px 0 8px">จัดส่งเมื่อ ' . esc_html($d['shipped']) . ($d['carrier'] ? ' · ' . esc_html($d['carrier']) : '') . ($d['tracking'] ? ' · เลขพัสดุ ' . esc_html($d['tracking']) : '') . '</div>'
  . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eeeeee">' . $rows . '</table>'
  . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eeeeee"><tr><td style="padding-top:12px;font-size:14px;color:#555">ยอดรวม</td><td align="right" style="padding-top:12px;font-size:17px;font-weight:bold;color:' . $red . '">' . esc_html($d['total']) . '</td></tr></table>'
  . '</td></tr></table></td></tr>'
  // problem box
  . '<tr><td style="padding:20px 32px 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff8e6;border-radius:12px"><tr><td style="padding:14px 18px;font-size:14px;line-height:1.6;color:#6b4e00">'
  . '<strong>ยังไม่ได้รับ หรือสินค้ามีปัญหา?</strong><br>ตอบกลับอีเมลนี้ หรือโทร <a href="tel:023282082" style="color:' . $red . ';font-weight:bold;text-decoration:none">02-328-2082</a> ร้านจะรีบตรวจสอบให้ครับ'
  . '</td></tr></table></td></tr>'
  // footer
  . '<tr><td align="center" style="background:#141414;padding:22px 24px;font-size:13px;line-height:1.7;color:#bbbbbb">'
  . '<strong style="color:#ffffff">' . esc_html($d['shop']) . '</strong><br>โทร 02-328-2082 · <a href="' . esc_url($d['home']) . '" style="color:#ffffff;text-decoration:none">' . esc_html(preg_replace('#^https?://#', '', untrailingslashit($d['home']))) . '</a><br>'
  . '<span style="color:#777">ขอบคุณที่เลือกซื้อสินค้ากับเราครับ</span></td></tr>'
  . '</table></td></tr></table></body></html>';
}

function prplus_dlv_ask_email($order, $to = null) {
  $to = $to ?: $order->get_billing_email();
  if (!is_email($to)) return false;
  $items = [];
  foreach ($order->get_items() as $item) {
    $p = $item->get_product();
    $img = $p && $p->get_image_id() ? wp_get_attachment_image_url($p->get_image_id(), 'thumbnail') : '';
    $items[] = ['name' => $item->get_name(), 'qty' => $item->get_quantity(), 'total' => html_entity_decode(wp_strip_all_tags(wc_price($order->get_line_total($item, true)))), 'image' => $img];
  }
  // Tracking number from the "จัดส่งสินค้าแล้ว / ขนส่ง / เลขพัสดุ" note (Dashboard writes it).
  $tracking = '';
  foreach (wc_get_order_notes(['order_id' => $order->get_id(), 'type' => 'customer']) as $n) {
    if (preg_match('/เลขพัสดุ:\s*([^\s<]+)/u', $n->content, $m)) { $tracking = $m[1]; break; }
  }
  $done = $order->get_date_completed();
  $name = trim($order->get_billing_first_name() . ' ' . $order->get_billing_last_name());
  $subject = 'ได้รับสินค้าคำสั่งซื้อ #' . $order->get_order_number() . ' แล้วหรือยังครับ? — ' . get_bloginfo('name');
  $html = prplus_dlv_ask_html([
    'subject' => $subject, 'shop' => get_bloginfo('name'), 'home' => home_url('/'),
    'logo' => 'https://proplusaudio.com/wp-content/uploads/2026/12/Logo-all-with-stroke-06-ProPlus-BLK.png',
    'name' => $name !== '' ? $name : 'ลูกค้า', 'number' => $order->get_order_number(),
    'url' => add_query_arg(['prplus_received' => $order->get_id(), 'k' => $order->get_order_key()], home_url('/')),
    'shipped' => $done ? wp_date('j M Y', $done->getTimestamp()) : '', 'carrier' => prplus_dlv_carrier($order), 'tracking' => $tracking,
    'items' => $items, 'total' => html_entity_decode(wp_strip_all_tags(wc_price($order->get_total()))),
  ]);
  return WC()->mailer()->send($to, $subject, $html, "Content-Type: text/html\r\n");
}

add_action('prplus_dlv_ask_cron', function () {
  if (!function_exists('wc_get_orders')) return;
  $since = (int) get_option('prplus_dlv_ask_since');
  $orders = wc_get_orders(['status' => 'completed', 'limit' => 100, 'date_completed' => '>' . max($since, time() - 14 * DAY_IN_SECONDS), 'orderby' => 'date', 'order' => 'DESC']);
  foreach ($orders as $order) {
    if ($order->get_meta(PRPLUS_DLV_ASKED) || prplus_dlv_state($order) !== 'waiting') continue;
    $done = $order->get_date_completed();
    if (!$done || time() - $done->getTimestamp() < prplus_dlv_ask_after_days($order) * DAY_IN_SECONDS) continue;
    $order->update_meta_data(PRPLUS_DLV_ASKED, gmdate('c')); // mark first: never mail twice, even if sending fails
    $order->save();
    $ok = prplus_dlv_ask_email($order);
    $order->add_order_note($ok ? 'ส่งอีเมลถามลูกค้าว่าได้รับสินค้าแล้วหรือยัง' : 'ส่งอีเมลถามการรับสินค้าไม่สำเร็จ', false, false);
  }
});

// 6) Admin test: open https://proplusaudio.com/?prplus_dlv_test=<order id> while logged in as a shop manager/admin.
//    Sends the "ได้รับสินค้าแล้วหรือยัง?" e-mail of that order to YOUR e-mail only — the customer gets nothing and
//    the order is not changed.
add_action('template_redirect', function () {
  if (!isset($_GET['prplus_dlv_test'])) return;
  if (!current_user_can('manage_woocommerce')) wp_die('ต้องเข้าสู่ระบบเป็นแอดมินร้านก่อน', 'ทดสอบอีเมล', ['response' => 403]);
  nocache_headers();
  $order = wc_get_order(absint($_GET['prplus_dlv_test']));
  if (!$order) wp_die('ไม่พบคำสั่งซื้อนี้', 'ทดสอบอีเมล', ['response' => 404]);
  $to = wp_get_current_user()->user_email;
  $ok = prplus_dlv_ask_email($order, $to);
  $state = prplus_dlv_state($order);
  $done = $order->get_date_completed();
  $info = '<p>สถานะการรับสินค้าของออเดอร์นี้: <strong>' . esc_html($state ?: 'ยังไม่ได้ส่งของ') . '</strong>'
    . ($done ? '<br>ส่งของเมื่อ ' . esc_html(wp_date('j M Y H:i', $done->getTimestamp())) . ' น. · อีเมลจริงจะออกหลังส่ง ' . prplus_dlv_ask_after_days($order) . ' วัน' : '')
    . '<br>ส่งอีเมลจริงให้ลูกค้าแล้วหรือยัง: ' . ($order->get_meta(PRPLUS_DLV_ASKED) ? 'ส่งแล้ว' : 'ยังไม่ได้ส่ง')
    . '<br>รอบเช็กอัตโนมัติครั้งถัดไป: ' . (wp_next_scheduled('prplus_dlv_ask_cron') ? esc_html(wp_date('j M Y H:i', wp_next_scheduled('prplus_dlv_ask_cron'))) . ' น.' : 'ยังไม่ได้ตั้ง') . '</p>';
  wp_die(($ok ? '<h2>✅ ส่งอีเมลทดสอบไปที่ ' . esc_html($to) . ' แล้ว</h2><p>ลูกค้าไม่ได้รับอีเมลนี้ และออเดอร์ไม่ถูกแก้ไข (ปุ่มในอีเมลทดสอบเป็นลิงก์จริงของออเดอร์ — ถ้ากดยืนยัน จะบันทึกว่าได้รับแล้วจริง)</p>'
    : '<h2>❌ ส่งอีเมลไม่สำเร็จ</h2><p>ตรวจการตั้งค่า WP Mail SMTP</p>') . $info, 'ทดสอบอีเมล', ['response' => 200]);
});
