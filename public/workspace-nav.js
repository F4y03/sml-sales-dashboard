const workspace = document.createElement("aside");
const accessStyle = document.createElement("link");
accessStyle.rel = "stylesheet";
accessStyle.href = "/access-ui.css";
document.head.append(accessStyle);
const workspaceIcons = {
  overview:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="4" rx="1.5"/><rect x="14" y="11" width="7" height="10" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  customers:
    '<circle cx="8" cy="7" r="3"/><path d="M2 20v-3a6 6 0 0 1 10-4M15 20v-4m4 4v-7m4 7V9"/>',
  consignment:
    '<path d="m3 7 9-4 9 4-9 4-9-4Zm0 0v8l7 3m11-11v5M12 11v5m2 0h7m-3-3 3 3-3 3m-5 2h7m-4-3-3 3 3 3"/>',
  reports:
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M8 17v-3m4 3v-6m4 6v-4"/>',
  products:
    '<path d="m3 7 8-4 8 4-8 4-8-4Zm0 0v10l8 4m0-10v10m8-14v4m-4 6h7m-3-3 3 3-3 3"/>',
  executive:
    '<path d="M3 3h18M5 3v13h14V3M8 12l3-3 3 2 3-4M12 16v5m-4 0 4-3 4 3"/>',
  admin:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  images:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  marketplace:
    '<path d="M5 8h14l-1 12H6L5 8Zm4 0V6a3 3 0 0 1 6 0v2M9 15l2 2 4-4"/>',
  tiktok:
    '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.4 2.6 2.2 4.4 5 4.7"/>',
  upload:
    '<path d="M12 15V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  "customer-stock":
    '<circle cx="7" cy="7" r="3"/><path d="M2 19v-2a5 5 0 0 1 8-4"/><path d="m13 12 4-2 4 2-4 2-4-2Zm0 0v5l4 2 4-2v-5m-4 2v5"/>',
  orders:
    '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h5m1 4 2 2 4-4"/>',
  visitors:
    '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  website:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  catalog:
    '<path d="M12 6.5C10 5 7 4.5 3 5v13c4-.5 7 0 9 1.5 2-1.5 5-2 9-1.5V5c-4-.5-7 0-9 1.5Zm0 0v13"/>',
};
const workspaceIcon = (name) =>
  `<svg class="workspace-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${workspaceIcons[name]}</svg>`;
workspace.className = "workspace-sidebar";
workspace.setAttribute("aria-label", "เมนู Workspace");
workspace.innerHTML = `
  <a class="workspace-brand" href="index.html"><img src="assets/pr-plus-logo-red.png" alt="PR PLUS Professional Audio"></a>
  <button class="workspace-collapse" type="button" aria-expanded="true" aria-controls="workspace-links" aria-label="ย่อเมนู" title="ย่อเมนู"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-11-3 3 3 3"/></svg></button>
  <button class="workspace-toggle" type="button" aria-expanded="false" aria-controls="workspace-links">☰ เมนู Workspace</button>
  <nav id="workspace-links" class="workspace-links" aria-label="หน้าหลัก">
    <p class="workspace-label">WORKSPACE</p>
    <a href="index.html#overview" data-page="overview">${workspaceIcon("overview")}ภาพรวม</a>
    <a href="customers.html" data-page="customers" aria-label="วิเคราะห์ลูกค้าและสินค้า">${workspaceIcon("customers")}<span class="workspace-link-copy"><strong>วิเคราะห์</strong><small>ลูกค้าและสินค้า</small></span></a>
    <a href="marketplace.html" data-page="marketplace">${workspaceIcon("marketplace")}ยอดขายออนไลน์</a>
    <a href="online-orders.html" data-page="online-orders">${workspaceIcon("orders")}จัดการออเดอร์ออนไลน์</a>
    <a href="exec-sales.html" data-page="exec-sales">${workspaceIcon("website")}ยอดขายเว็บไซต์</a>
    <a href="web-analytics.html" data-page="web-analytics">${workspaceIcon("visitors")}ผู้เข้าชมเว็บไซต์</a>
    <a href="consignment.html" data-page="consignment">${workspaceIcon("consignment")}รับ–เบิกสินค้าฝาก</a>
    <a href="products.html" data-page="products">${workspaceIcon("products")}เช็คราคา/สต๊อก</a>
    <a href="customer-stock.html" data-page="customer-stock">${workspaceIcon("customer-stock")}ลูกค้า &amp; สต็อก</a>
    <a href="catalog.html" data-page="catalog">${workspaceIcon("catalog")}แคตตาล็อก</a>
    <a href="reports.html" data-page="reports">${workspaceIcon("reports")}รายงาน SML ทั้งหมด</a>
    <a href="executive.html" data-page="executive">${workspaceIcon("executive")}สรุปผู้บริหาร · 10 วินาที</a>
    <a href="marketplace-upload.html" data-page="marketplace-upload">${workspaceIcon("upload")}อัปโหลดไฟล์ยอดขาย</a>
    <a href="my-activity.html" data-page="my-activity">${workspaceIcon("reports")}บันทึกการใช้งานของฉัน</a>
    <a href="data-protection.html" data-page="data-protection">${workspaceIcon("admin")}Data Protection</a>
  </nav>
  <div class="workspace-bottom"><div class="workspace-source"><strong>SML Sales Dashboard</strong><small>PostgreSQL · SML</small></div><div class="workspace-profile"><span>DA</span><div><strong>Dashboard Admin</strong><small>Sales workspace</small></div></div></div>`;
document.body.classList.add("workspace-layout");
document.body.prepend(workspace);
workspace.querySelectorAll("nav a").forEach((link) => {
  link.hidden = true;
});

// The brand PNG is baked as red mark + black caption on an opaque white
// background — fine on a white page, illegible on the dark sidebar. Rather
// than a flat filter (which would also dull the red), recolor it once on a
// canvas: drop the white background to transparent and flip only the
// near-black/grayscale caption pixels to white, leaving the logo's own red
// untouched. Cached per theme so toggling light/dark doesn't redo the work.
const brandImg = workspace.querySelector(".workspace-brand img");
const brandLogoSrc = { light: brandImg.src, dark: null };
function recolorForDark(sourceSrc) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      let frame;
      try {
        frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
      } catch {
        resolve(null); // e.g. served cross-origin without CORS; keep the original
        return;
      }
      const data = frame.data;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i],
          g = data[i + 1],
          b = data[i + 2];
        const max = Math.max(r, g, b),
          min = Math.min(r, g, b);
        if (max - min >= 18) continue; // colored (the logo's red) — leave as-is
        if (max > 235) data[i + 3] = 0; // white background -> transparent
        else if (max < 140) {
          data[i] = data[i + 1] = data[i + 2] = 255; // black caption -> white
        }
      }
      ctx.putImageData(frame, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    image.onerror = () => resolve(null);
    image.src = sourceSrc;
  });
}
async function applyBrandLogoTheme() {
  const dark = document.documentElement.dataset.theme !== "light";
  if (!dark) {
    brandImg.src = brandLogoSrc.light;
    return;
  }
  if (!brandLogoSrc.dark)
    brandLogoSrc.dark = await recolorForDark(brandLogoSrc.light);
  brandImg.src = brandLogoSrc.dark || brandLogoSrc.light;
}
// workspace-nav.js runs before theme-mode.js sets html[data-theme] (script
// order), so the first check has to wait for that to land.
document.addEventListener("DOMContentLoaded", applyBrandLogoTheme);
window.addEventListener("dashboard-theme-change", applyBrandLogoTheme);

// Desktop collapse: shrink the sidebar to an icon rail. Remembered per
// browser; storage can throw in private mode, so it is best-effort only.
const collapseButton = workspace.querySelector(".workspace-collapse");
function setWorkspaceCollapsed(collapsed) {
  document.body.classList.toggle("workspace-collapsed", collapsed);
  collapseButton.setAttribute("aria-expanded", String(!collapsed));
  const label = collapsed ? "ขยายเมนู" : "ย่อเมนู";
  collapseButton.setAttribute("aria-label", label);
  collapseButton.title = label;
}
try {
  setWorkspaceCollapsed(localStorage.getItem("workspace-collapsed") === "1");
} catch {}
collapseButton.addEventListener("click", () => {
  const collapsed = !document.body.classList.contains("workspace-collapsed");
  setWorkspaceCollapsed(collapsed);
  try {
    localStorage.setItem("workspace-collapsed", collapsed ? "1" : "0");
  } catch {}
});
// Icon-only links need a hover tooltip when collapsed.
workspace.querySelectorAll("nav a").forEach((link) => {
  link.title = link.getAttribute("aria-label") || link.textContent.trim();
});

const toggle = workspace.querySelector(".workspace-toggle");
function collapseWorkspace() {
  toggle.setAttribute("aria-expanded", "false");
  workspace.classList.remove("workspace-expanded");
}
toggle.addEventListener("click", () => {
  const expanded = toggle.getAttribute("aria-expanded") !== "true";
  toggle.setAttribute("aria-expanded", String(expanded));
  workspace.classList.toggle("workspace-expanded", expanded);
});
workspace.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    toggle.getAttribute("aria-expanded") === "true"
  ) {
    collapseWorkspace();
    toggle.focus();
  }
});
workspace
  .querySelectorAll("nav a")
  .forEach((link) => link.addEventListener("click", collapseWorkspace));
function updateWorkspace() {
  const currentPath =
    location.pathname === "/" ? "/index.html" : location.pathname;
  workspace.querySelectorAll("nav a").forEach((link) => {
    const linkPath = new URL(link.getAttribute("href"), location.href)
      .pathname;
    const normalizedLinkPath =
      linkPath === "/" ? "/index.html" : linkPath;
    if (normalizedLinkPath === currentPath)
      link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}
window.addEventListener("hashchange", updateWorkspace);
updateWorkspace();

const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const response = await nativeFetch(...args);
  if (
    response.status === 401 &&
    new URL(response.url, location.origin).origin === location.origin
  ) {
    location.replace(
      `/login.html?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`,
    );
  }
  return response;
};
const logout = document.createElement("button");
logout.type = "button";
logout.textContent = "ออกจากระบบ ↗";
logout.className = "workspace-logout";
const changePassword = document.createElement("button");
changePassword.type = "button";
changePassword.textContent = "เปลี่ยนรหัสผ่าน";
changePassword.className = "workspace-password-button";
const passwordDialog = document.createElement("dialog");
passwordDialog.className = "workspace-password-dialog";
passwordDialog.setAttribute("aria-labelledby", "workspace-password-title");
passwordDialog.innerHTML = `<form method="dialog" class="workspace-password-form"><div class="workspace-password-heading"><div><small>บัญชีของฉัน</small><h2 id="workspace-password-title">เปลี่ยนรหัสผ่าน</h2></div><button type="button" class="workspace-password-close" aria-label="ปิด">×</button></div><label>รหัสผ่านเดิม<input name="currentPassword" type="password" autocomplete="current-password" required></label><label>รหัสผ่านใหม่<input name="newPassword" type="password" autocomplete="new-password" required></label><label>ยืนยันรหัสผ่านใหม่<input name="confirmPassword" type="password" autocomplete="new-password" required></label><label class="workspace-password-show"><input name="showPassword" type="checkbox"> แสดงรหัสผ่าน</label><p class="workspace-password-status" role="alert" aria-live="assertive"></p><div class="workspace-password-actions"><button type="button" class="workspace-password-cancel">ยกเลิก</button><button type="submit" class="workspace-password-submit">บันทึกรหัสผ่าน</button></div></form>`;
document.body.append(passwordDialog);
const logoutAll = document.createElement("button");
logoutAll.type = "button";
logoutAll.textContent = "ออกจากระบบทุกอุปกรณ์";
logoutAll.className = "workspace-password-button";
workspace.querySelector(".workspace-bottom").append(changePassword, logoutAll, logout);
const passwordForm = passwordDialog.querySelector("form"),
  passwordStatus = passwordDialog.querySelector(".workspace-password-status"),
  passwordSubmit = passwordDialog.querySelector(".workspace-password-submit");
const closePasswordDialog = () => {
  passwordDialog.close();
  passwordForm.reset();
  passwordStatus.textContent = "";
};
changePassword.addEventListener("click", () => passwordDialog.showModal());
passwordDialog
  .querySelector(".workspace-password-close")
  .addEventListener("click", closePasswordDialog);
passwordDialog
  .querySelector(".workspace-password-cancel")
  .addEventListener("click", closePasswordDialog);
passwordForm.elements.showPassword.addEventListener("change", () => {
  for (const input of passwordForm.querySelectorAll(
    "input[type=password],input[type=text]",
  ))
    input.type = passwordForm.elements.showPassword.checked
      ? "text"
      : "password";
});
passwordForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  passwordStatus.textContent = "";
  const currentPassword = passwordForm.elements.currentPassword.value,
    newPassword = passwordForm.elements.newPassword.value,
    confirmPassword = passwordForm.elements.confirmPassword.value;
  if (newPassword !== confirmPassword) {
    passwordStatus.textContent = "รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน";
    passwordForm.elements.confirmPassword.focus();
    return;
  }
  passwordSubmit.disabled = true;
  try {
    const response = await nativeFetch("/api/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PRPlus-Request": "1" },
      body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "เปลี่ยนรหัสผ่านไม่สำเร็จ");
    passwordStatus.dataset.success = "true";
    passwordStatus.textContent =
      "เปลี่ยนรหัสผ่านแล้ว กำลังกลับไปหน้าเข้าสู่ระบบ…";
    location.replace(data.redirect || "/login.html");
  } catch (error) {
    passwordStatus.dataset.success = "false";
    passwordStatus.textContent = error.message;
  } finally {
    passwordSubmit.disabled = false;
  }
});
logout.addEventListener("click", async () => {
  logout.disabled = true;
  try {
    const response = await nativeFetch("/api/auth/logout", {
      method: "POST",
      headers: { "X-PRPlus-Request": "1" },
    });
    if (!response.ok) throw new Error("Logout failed");
    location.replace("/login.html");
  } catch {
    logout.textContent = "ลองออกจากระบบอีกครั้ง";
    logout.disabled = false;
  }
});
logoutAll.addEventListener("click", async () => {
  if (!confirm("ออกจากระบบทุกอุปกรณ์และยกเลิกอุปกรณ์ที่เชื่อถือทั้งหมด?")) return;
  logoutAll.disabled = true;
  try {
    const response = await nativeFetch("/api/auth/logout-all", {
      method: "POST",
      headers: { "X-PRPlus-Request": "1" },
    });
    if (!response.ok) throw new Error("Logout failed");
    location.replace("/login.html");
  } catch {
    logoutAll.textContent = "ลองอีกครั้ง";
    logoutAll.disabled = false;
  }
});
window.prplusUser = fetch("/api/auth/me").then((response) =>
  response.ok ? response.json() : null,
);
window.prplusUser
  .then((user) => {
    if (!user) return;
    workspace.querySelector(".workspace-profile strong").textContent =
      user.username;
    workspace.querySelector(".workspace-profile > span").textContent =
      user.username.slice(0, 2).toUpperCase();
    // Keep compatibility with standalone fixture pages, while the backend remains authoritative.
    // Read-only reviewer (server: REVIEWER_PAGES in src/config/access.js): no implicit price_stock,
    // no password / 2FA / log-out-everywhere buttons.
    const reviewer = ["reviewer", "marketplace_reviewer"].includes(user.role);
    if (reviewer)
      workspace
        .querySelectorAll(".workspace-password-button")
        .forEach((button) => button.remove());
    const can = (p) =>
      (p === "price_stock" && !reviewer) ||
      user.role === "super_admin" ||
      user.permissions?.includes(p);
    const policy = {
      overview: ["dashboard"],
      executive: ["dashboard"],
      customers: ["customer_analysis", "product_analysis"],
      consignment: ["consignment"],
      products: ["price_stock", "product_info"],
      reports: ["reports"],
      marketplace: ["marketplace_view"],
      // จัดการออเดอร์ออนไลน์: Super Admin or users Super Admin granted (server: canViewOrders).
      "online-orders": ["orders_view", "orders_update"],
      "marketplace-upload": ["marketplace_upload"],
    };
    const everyone = ["my-activity", "data-protection", "catalog"];
    workspace.querySelectorAll("nav a").forEach((link) => {
      link.hidden = everyone.includes(link.dataset.page)
        ? false
        : Array.isArray(user.permissions)
          ? !policy[link.dataset.page]?.some(can)
          : false;
      if (
        ["reports", "marketplace"].includes(link.dataset.page) &&
        user.scope === "territory"
      )
        link.hidden = true;
      // หน้าเว็บไซต์: Super Admin or a per-user grant only (server: canViewExecSales ignores role grants).
      if (link.dataset.page === "exec-sales")
        link.hidden = !(
          ["super_admin", "executive"].includes(user.role) ||
          user.additionalPermissions?.includes("exec_sales_view")
        );
      if (link.dataset.page === "web-analytics")
        link.hidden = !(
          ["super_admin", "executive"].includes(user.role) ||
          user.additionalPermissions?.includes("web_analytics_view")
        );
      // Role-locked like the server (src/middleware/access.js CUSTOMER_STOCK_ROLES).
      if (link.dataset.page === "customer-stock")
        link.hidden = !(
          ["super_admin", "executive"].includes(user.role) &&
          user.scope !== "territory"
        );
      // Sales doesn't need these two in the menu (pages stay reachable by URL).
      if (
        user.role === "sales" &&
        ["my-activity", "data-protection"].includes(link.dataset.page)
      )
        link.hidden = true;
      // Admin and executive don't need these three in the menu (access rights are unchanged).
      if (
        ["admin", "executive"].includes(user.role) &&
        ["marketplace-upload", "my-activity", "data-protection"].includes(
          link.dataset.page,
        )
      )
        link.hidden = true;
    });
    workspace.querySelector(".workspace-brand").href = user.landing || "/";
    workspace.querySelector(".workspace-profile small").textContent =
      user.role || "Sales workspace";
    if (
      [
        "users_manage",
        "roles_manage",
        "territories_manage",
        "system_settings",
        "environment_settings",
        "activity_logs",
      ].some(can)
    ) {
      const link = document.createElement("a");
      link.href = "/system-admin.html";
      link.innerHTML = `${workspaceIcon("admin")}System Admin`;
      link.title = "System Admin";
      workspace.querySelector("nav").append(link);
    }
    if (user.role === "super_admin") {
      const link = document.createElement("a");
      link.href = "/order-permissions.html";
      link.innerHTML = `${workspaceIcon("admin")}จัดการสิทธิ์`;
      link.title = "จัดการสิทธิ์ออเดอร์ / เว็บไซต์";
      workspace.querySelector("nav").append(link);
    }
    if (user.role === "super_admin") {
      const link = document.createElement("a");
      link.href = "/pending-product-images.html";
      const stock = document.createElement("a");
      stock.href = "/woo-stock-sync.html";
      stock.innerHTML = `${workspaceIcon("admin")}เช็กสต็อกเว็บ`;
      stock.title = "เทียบสต็อกเว็บไซต์กับ SML";
      workspace.querySelector("nav").append(stock);
      link.innerHTML = `${workspaceIcon("images")}รูปสินค้ารอเพิ่มใน SML`;
      link.title = "รูปสินค้ารอเพิ่มใน SML";
      workspace.querySelector("nav").append(link);
    }
    updateWorkspace();
    const sourceBadge = document.querySelector(".source-badge");
    const updateSourceBadge = (text, selected = false) => {
      if (!sourceBadge) return;
      const dot = document.createElement("span");
      dot.setAttribute("aria-hidden", "true");
      sourceBadge.replaceChildren(dot, document.createTextNode(text));
      sourceBadge.classList.toggle("territory-selected", selected);
      sourceBadge.setAttribute("aria-label", "ขอบเขตข้อมูล " + text);
    };
    if (
      user.scope === "territory" &&
      !["/select-territory.html", "/products.html"].includes(
        location.pathname,
      )
    ) {
      const bar = document.createElement("div");
      bar.className = "territory-bar";
      const label = document.createElement("label");
      label.textContent = "เขตปัจจุบัน: ";
      const select = document.createElement("select");
      select.setAttribute("aria-label", "เขตปัจจุบัน");
      const blank = document.createElement("option");
      blank.value = "";
      blank.textContent = "เลือกเขต";
      select.append(blank);
      for (const t of user.territories) {
        const o = document.createElement("option");
        o.value = t.id;
        o.textContent = t.name;
        select.append(o);
      }
      select.value = user.territoryId || "";
      label.append(select);
      bar.append(label);
      const selectedTerritory = user.territories.find(
        (t) => Number(t.id) === Number(user.territoryId),
      );
      updateSourceBadge(
        selectedTerritory?.name || "ยังไม่ได้เลือกเขต",
        Boolean(selectedTerritory),
      );
      if (sourceBadge) bar.append(sourceBadge);
      // Customer Insights and Consignment keep the territory switcher beside their page heading.
      // Other workspace pages retain the full-width selector below the sidebar.
      const headingSelector = {
        "/customers.html": "main > .page-heading",
        "/consignment.html": "main > .consignment-heading",
      }[location.pathname];
      const territoryHost = headingSelector
        ? document.querySelector(headingSelector)
        : null;
      if (territoryHost) territoryHost.append(bar);
      else document.body.insertBefore(bar, workspace.nextSibling);
      select.onchange = async () => {
        if (!select.value) return;
        select.disabled = true;
        try {
          const r = await nativeFetch("/api/auth/territory", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-PRPlus-Request": "1",
            },
            body: JSON.stringify({ territoryId: Number(select.value) }),
          });
          const data = await r.json();
          if (!r.ok) throw new Error(data.error);
          // Stay on the current page after switching territory instead of jumping to the role's landing page.
          location.reload();
        } catch (e) {
          select.value = user.territoryId || "";
          select.disabled = false;
          let error = bar.querySelector("[role=alert]");
          if (!error) {
            error = document.createElement("span");
            error.setAttribute("role", "alert");
            bar.append(error);
          }
          error.textContent = e.message;
        }
      };
    } else updateSourceBadge("ทุกเขตการขาย");
    window.dispatchEvent(new CustomEvent("prplus-access", { detail: user }));
  })
  .catch(() => {});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    // Bfcache restores the old DOM (with its stale aria-current baked in) for
    // one frame before reload takes effect — resync immediately to avoid the
    // flash of the wrong link being highlighted.
    updateWorkspace();
    location.reload();
  }
});

const connection = document.createElement("div");
connection.className = "workspace-connection";
connection.innerHTML =
  '<strong role="status" data-state="checking">กำลังตรวจการเชื่อมต่อ…</strong><small class="connection-checked">ยังไม่ได้ตรวจสอบ</small>';
workspace.querySelector(".workspace-source").replaceChildren(connection);
let checkingConnection = false;
async function checkConnection() {
  if (checkingConnection) return;
  checkingConnection = true;
  const state = connection.querySelector('[role="status"]');
  try {
    const response = await fetch("/api/connection-status", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok || !(await response.json()).connected)
      throw new Error("Disconnected");
    state.dataset.state = "connected";
    state.textContent = "เชื่อมต่อ SML แล้ว";
  } catch {
    state.dataset.state = "offline";
    state.textContent = "เชื่อมต่อ SML ไม่สำเร็จ";
  } finally {
    connection.querySelector(".connection-checked").textContent =
      "ตรวจล่าสุด " + new Date().toLocaleTimeString("th-TH");
    checkingConnection = false;
  }
}
checkConnection();
setInterval(() => {
  if (!document.hidden) checkConnection();
}, 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkConnection();
});
