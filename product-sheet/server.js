import express from "express";
import ExcelJS from "exceljs";
import pg from "pg";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";

const workbook = new ExcelJS.Workbook();
const sheet = await workbook.csv.readFile(
  fileURLToPath(new URL("./data/products.csv", import.meta.url)),
  { map: (value) => value.replace(/\r\n?/g, "\n") },
);
sheet.name = "สินค้า";
sheet.views = [{ state: "frozen", xSplit: 0, ySplit: 1 }];
sheet.autoFilter = {
  from: { row: 1, column: 1 },
  to: { row: sheet.rowCount, column: sheet.columnCount },
};
sheet.columns.forEach((column, index) => {
  column.width = index === 4 ? 48 : [8, 9, 30].includes(index) ? 60 : 24;
});
sheet.eachRow((row, rowNumber) => {
  row.height = rowNumber === 1 ? 44 : 36;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.numFmt = "@";
    cell.font = {
      name: "Tahoma",
      size: 11,
      color: { argb: rowNumber === 1 ? "FFFFFFFF" : "FF24332D" },
      bold: rowNumber === 1,
    };
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: {
        argb:
          rowNumber === 1
            ? "FF217346"
            : rowNumber % 2 === 0
              ? "FFFFFFFF"
              : "FFF3F8F5",
      },
    };
    cell.border = {
      bottom: { style: "thin", color: { argb: "FFDFE8E2" } },
      right: { style: "thin", color: { argb: "FFDFE8E2" } },
    };
  });
});
const rows = Array.from({ length: sheet.rowCount }, (_, row) =>
  Array.from({ length: sheet.columnCount }, (_, column) =>
    String(sheet.getCell(row + 1, column + 1).value ?? ""),
  ),
);
const file = await workbook.xlsx.writeBuffer();
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));
const driveWorkbookPath = fileURLToPath(
  new URL(
    "../product-image-drive-output/products-with-individual-drive-links.xlsx",
    import.meta.url,
  ),
);
const smlPool = new pg.Pool({
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
  max: 2,
  options: "-c default_transaction_read_only=on",
});
smlPool.on("error", (error) =>
  console.error("Idle SML connection:", error.code),
);
const missingProductStart = "2025-01-01";

async function readDriveWorkbook() {
  const updated = new ExcelJS.Workbook();
  await updated.xlsx.readFile(driveWorkbookPath);
  return updated;
}

function workbookSkus(tab) {
  const headers = Array.from({ length: tab.columnCount }, (_, column) =>
    tab.getCell(1, column + 1).text.trim(),
  );
  const skuColumn = headers.indexOf("รหัสสินค้า") + 1;
  if (!skuColumn) throw new Error("SKU_COLUMN_NOT_FOUND");
  const skus = new Set();
  for (let row = 2; row <= tab.rowCount; row++) {
    const sku = tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase();
    if (sku) skus.add(sku);
  }
  return skus;
}

function workbookHeaders(tab) {
  return Array.from({ length: tab.columnCount }, (_, column) =>
    tab.getCell(1, column + 1).text.trim(),
  );
}

app.get("/api/missing-products", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (!existsSync(driveWorkbookPath))
    return res.status(503).json({ error: "ไม่พบไฟล์ Excel สำหรับเปรียบเทียบ" });
  let client;
  try {
    const tab = (await readDriveWorkbook()).worksheets[0];
    const excelSkus = workbookSkus(tab);
    client = await smlPool.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await client.query({
      text: `SELECT i.code, i.name_1 AS name, i.unit_standard AS unit,
                    COALESCE((SELECT MAX(g.name_1) FROM ic_group g WHERE g.code = i.group_main), i.group_main) AS product_group,
                    i.description, i.remark, i.item_brand AS brand, i.item_model AS model,
                    i.balance_qty AS stock_quantity, i.tax_type,
                    (SELECT NULLIF(TRIM(p.price_0), '')
                     FROM ic_inventory_price_formula p
                     WHERE p.ic_code = i.code AND p.unit_code = i.unit_standard AND p.sale_type = 0
                     ORDER BY p.roworder DESC LIMIT 1) AS regular_price,
                    i.create_datetime::date AS created_date
             FROM ic_inventory i
             WHERE i.create_datetime >= $1::date
               AND i.create_datetime < CURRENT_DATE + INTERVAL '1 day'
               AND COALESCE(BTRIM(i.code), '') NOT IN ('', 'หมายเหตุ')
               AND LEFT(BTRIM(i.code), 1) <> 'ฝ'
             ORDER BY i.create_datetime DESC, i.code, i.roworder DESC`,
      values: [missingProductStart],
    });
    await client.query("COMMIT");
    const unique = new Map();
    for (const product of result.rows) {
      const key = String(product.code).trim().toLocaleLowerCase();
      if (!excelSkus.has(key) && !unique.has(key)) unique.set(key, product);
    }
    res.json({
      start: missingProductStart,
      end: new Date().toISOString().slice(0, 10),
      count: unique.size,
      rows: [...unique.values()],
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("Missing product query failed:", error.code || error.message);
    res
      .status(503)
      .json({ error: "ตรวจสอบสินค้าใหม่จาก SML ไม่สำเร็จ กรุณาลองใหม่" });
  } finally {
    client?.release();
  }
});

let savingProduct = false;
app.post("/api/missing-products", async (req, res) => {
  if (savingProduct)
    return res
      .status(429)
      .json({ error: "กำลังบันทึกสินค้า กรุณาลองใหม่อีกครั้ง" });
  const sourceCode =
    typeof req.body?.sourceCode === "string" ? req.body.sourceCode.trim() : "";
  const values = Array.isArray(req.body?.values) ? req.body.values : null;
  if (
    !sourceCode ||
    !values ||
    values.some((value) => typeof value !== "string") ||
    values.reduce((sum, value) => sum + value.length, 0) > 200000
  ) {
    return res.status(400).json({ error: "ข้อมูลสินค้าที่ส่งมาไม่ถูกต้อง" });
  }
  let temporaryPath;
  savingProduct = true;
  try {
    const source = await smlPool.query({
      text: `SELECT 1 FROM ic_inventory
             WHERE BTRIM(code) = $1 AND create_datetime >= $2::date
               AND create_datetime < CURRENT_DATE + INTERVAL '1 day'
               AND LEFT(BTRIM(code), 1) <> 'ฝ'
             LIMIT 1`,
      values: [sourceCode, missingProductStart],
    });
    if (!source.rowCount)
      return res
        .status(400)
        .json({ error: "ไม่พบรหัสสินค้านี้ในช่วงวันที่ที่กำหนด" });
    const workbook = await readDriveWorkbook();
    const tab = workbook.worksheets[0];
    const headers = workbookHeaders(tab);
    if (values.length !== headers.length)
      return res
        .status(400)
        .json({ error: "จำนวนคอลัมน์สินค้าไม่ตรงกับไฟล์ Excel" });
    const skuColumn = headers.indexOf("รหัสสินค้า");
    if (skuColumn < 0) throw new Error("SKU_COLUMN_NOT_FOUND");
    if (
      values[skuColumn].trim().toLocaleLowerCase() !==
      sourceCode.toLocaleLowerCase()
    )
      return res
        .status(400)
        .json({ error: "รหัสสินค้าไม่ตรงกับข้อมูลจาก SML" });
    if (workbookSkus(tab).has(sourceCode.toLocaleLowerCase()))
      return res
        .status(409)
        .json({ error: "รหัสสินค้านี้มีอยู่ใน Excel แล้ว" });
    const row = tab.addRow(values);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.numFmt = "@";
      cell.alignment = { vertical: "top", wrapText: true };
    });
    temporaryPath = `${driveWorkbookPath}.${process.pid}.${Date.now()}.tmp`;
    await workbook.xlsx.writeFile(temporaryPath);
    await rename(temporaryPath, driveWorkbookPath);
    temporaryPath = null;
    res.status(201).json({ saved: true, code: sourceCode, row: row.number });
  } catch (error) {
    console.error("Save missing product failed:", error.code || error.message);
    res
      .status(500)
      .json({ error: "เพิ่มสินค้าลง Excel ไม่สำเร็จ กรุณาลองใหม่" });
  } finally {
    if (temporaryPath) await unlink(temporaryPath).catch(() => {});
    savingProduct = false;
  }
});

app.get("/api/sheet", async (req, res, next) => {
  if (!existsSync(driveWorkbookPath)) return next();
  try {
    const tab = (await readDriveWorkbook()).worksheets[0];
    applyWebFixes(tab);
    appendExtraProducts(tab);
    applyDescriptionOverrides(tab);
    applySpecFixes(tab);
    applyPriceOverrides(tab);
    applyCategoryOverrides(tab);
    applyShippingSizes(tab);
    const values = Array.from({ length: tab.rowCount }, (_, row) =>
      Array.from(
        { length: tab.columnCount },
        (_, column) => tab.getCell(row + 1, column + 1).text,
      ),
    );
    res.json({
      title: "WooCommerce",
      headers: values[0],
      rows: values.slice(1),
    });
  } catch (error) {
    next(error);
  }
});
app.get("/download.xlsx", (req, res, next) => {
  if (!existsSync(driveWorkbookPath)) return next();
  res.download(driveWorkbookPath, "products-with-individual-drive-links.xlsx");
});
// ---------- สินค้าเพิ่มจากไฟล์ร่าง (data/extra-products.json) ----------
// ต่อท้ายข้อมูลเฉพาะตอนแสดง/ส่งออก (หน้าแดชบอร์ด, CSV, ตัวอย่างเว็บ) — ไม่เขียนลง Excel ต้นฉบับ
// ห้ามเรียกในเส้นทางที่บันทึก workbook กลับลงไฟล์ (missing-products POST, update-sku)
function appendExtraProducts(tab) {
  let extra;
  try {
    extra = JSON.parse(readFileSync(new URL("./data/extra-products.json", import.meta.url), "utf8")).rows || [];
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read extra-products failed:", error.message);
    return 0;
  }
  const headers = workbookHeaders(tab);
  const existing = new Set();
  const skuColumn = headers.indexOf("รหัสสินค้า") + 1;
  for (let row = 2; row <= tab.rowCount; row++) existing.add(tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase());
  let added = 0;
  for (const product of extra) {
    // ถ้าภายหลังรหัสนี้ถูกเพิ่มเข้า Excel แล้ว ใช้ของ Excel
    if (existing.has(String(product["รหัสสินค้า"] || "").toLocaleLowerCase())) continue;
    tab.addRow(headers.map((header) => product[header] ?? ""));
    added++;
  }
  return added;
}

// ---------- แก้รหัสในไฟล์เว็บให้ตรง SML (data/web-fixes.json) ----------
// ใช้ตอนแสดง/ส่งออกเท่านั้น ไม่เขียนลง Excel ต้นฉบับ — ต้องเรียกก่อน appendExtraProducts
// renames: { รหัสเดิม: รหัส SML } · splits: { รหัสสินค้าเดี่ยว: [{ code: รหัส SML, color }] }
// split = SML แยกรหัสตามสี แต่ไฟล์เว็บรวมเป็นสินค้าเดียว → แปลงเป็นสินค้าแม่ + ตัวเลือกสี (ดึงคลังรายสีได้)
function applyWebFixes(tab) {
  let fixes;
  try {
    fixes = JSON.parse(readFileSync(new URL("./data/web-fixes.json", import.meta.url), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read web-fixes failed:", error.message);
    return { renamed: 0, split: 0, blankRemoved: 0 };
  }
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const skuColumn = col("รหัสสินค้า");
  if (!skuColumn) return { renamed: 0, split: 0, blankRemoved: 0 };
  const lower = (value) => String(value || "").trim().toLocaleLowerCase();
  const renames = new Map(Object.entries(fixes.renames || {}).map(([from, to]) => [lower(from), to]));
  const splits = new Map(Object.entries(fixes.splits || {}).map(([from, kids]) => [lower(from), kids]));
  const existing = new Set();
  for (let row = 2; row <= tab.rowCount; row++) existing.add(lower(tab.getCell(row, skuColumn).text));
  let extraByCode = new Map();
  try {
    const extra = JSON.parse(readFileSync(new URL("./data/extra-products.json", import.meta.url), "utf8")).rows || [];
    extraByCode = new Map(extra.map((product) => [lower(product["รหัสสินค้า"]), product]));
  } catch {}
  const summary = { renamed: 0, split: 0, blankRemoved: 0 };
  const newRows = [];
  for (let row = 2; row <= tab.rowCount; row++) {
    const cell = tab.getCell(row, skuColumn);
    const key = lower(cell.text);
    const target = renames.get(key);
    // รหัสใหม่มีในไฟล์อยู่แล้ว = แก้ไม่ได้ (รหัสซ้ำ) ปล่อยไว้
    if (target && !existing.has(lower(target))) {
      cell.value = target;
      existing.add(lower(target));
      summary.renamed++;
      continue;
    }
    const kids = splits.get(key);
    if (!kids?.length || tab.getCell(row, col("ชนิด")).text.trim() !== "simple") continue;
    if (kids.some((kid) => existing.has(lower(kid.code)))) continue;
    const parent = Object.fromEntries(headers.map((header, index) => [header, tab.getCell(row, index + 1).text]));
    tab.getCell(row, col("ชนิด")).value = "variable";
    if (col("ราคาปกติ")) tab.getCell(row, col("ราคาปกติ")).value = "";
    if (col("ราคาที่ลด")) tab.getCell(row, col("ราคาที่ลด")).value = "";
    tab.getCell(row, col("ชื่อคุณสมบัติ 1")).value = "สี";
    tab.getCell(row, col("ค่าคุณสมบัติ 1")).value = kids.map((kid) => kid.color).join(", ");
    tab.getCell(row, col("คุณสมบัติภายนอกที่เห็นได้ 1")).value = "1";
    tab.getCell(row, col("คุณสมบัติทั่วไป 1")).value = "1";
    // รูปเดิมของสินค้าแม่ + รูปรายสีที่ยังไม่มี (ใช้ชุดเดิมเป็นหลัก แล้วเพิ่มรูปใหม่)
    const imageColumn = col("ไฟล์รูปภาพ");
    if (imageColumn) {
      const images = [parent["ไฟล์รูปภาพ"], ...kids.map((kid) => kid.images || extraByCode.get(lower(kid.code))?.["ไฟล์รูปภาพ"])]
        .flatMap((value) => String(value || "").split(/,\s*/))
        .filter(Boolean);
      tab.getCell(row, imageColumn).value = [...new Set(images)].join(", ");
    }
    for (const kid of kids) {
      const extra = extraByCode.get(lower(kid.code));
      newRows.push({
        ...parent,
        ID: "",
        "ชนิด": "variation",
        "รหัสสินค้า": kid.code,
        "ชื่อ": `${parent["ชื่อ"]} - ${kid.color}`,
        "หลัก": parent["รหัสสินค้า"],
        "หมวดหมู่": "",
        "แบรนด์": "",
        "คำอธิบาย": "",
        "คำอธิบายสั้น": "",
        "ไฟล์รูปภาพ": kid.images || extra?.["ไฟล์รูปภาพ"] || "",
        "ราคาปกติ": parent["ราคาปกติ"] || extra?.["ราคาปกติ"] || "",
        "ชื่อคุณสมบัติ 1": "สี",
        "ค่าคุณสมบัติ 1": kid.color,
        "คุณสมบัติภายนอกที่เห็นได้ 1": "",
        "คุณสมบัติทั่วไป 1": "1",
      });
      existing.add(lower(kid.code));
    }
    summary.split++;
  }
  for (const product of newRows) tab.addRow(headers.map((header) => product[header] ?? ""));
  // แถวว่าง (ไม่มีทั้งรหัสและชื่อ) ในไฟล์เว็บ ไม่ส่งออก
  const nameColumn = col("ชื่อ");
  for (let row = tab.rowCount; row >= 2; row--)
    if (nameColumn && !tab.getCell(row, skuColumn).text.trim() && !tab.getCell(row, nameColumn).text.trim()) {
      tab.spliceRows(row, 1);
      summary.blankRemoved++;
    }
  return summary;
}

// ราคาจาก Google Sheet (data/price-overrides.json) — เจ้าของร้านให้ใช้ราคาในชีตบนเว็บ
// ใช้ตอนแสดง/ส่งออกเท่านั้น สินค้าแม่ (variable) ไม่มีราคาของตัวเอง
function applyPriceOverrides(tab) {
  let items;
  try {
    items = JSON.parse(readFileSync(new URL("./data/price-overrides.json", import.meta.url), "utf8")).items || {};
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read price-overrides failed:", error.message);
    return 0;
  }
  const headers = workbookHeaders(tab);
  const [skuColumn, typeColumn, priceColumn] = ["รหัสสินค้า", "ชนิด", "ราคาปกติ"].map((name) => headers.indexOf(name) + 1);
  if (!skuColumn || !typeColumn || !priceColumn) return 0;
  let applied = 0;
  for (let row = 2; row <= tab.rowCount; row++) {
    if (tab.getCell(row, typeColumn).text.trim() === "variable") continue;
    const entry = items[tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase()];
    if (!entry?.price) continue;
    tab.getCell(row, priceColumn).value = entry.price;
    applied++;
  }
  return applied;
}

// หมวดหมู่สำหรับสินค้าที่ยังไม่มีหมวด (data/category-overrides.json) — ใช้หมวดของสินค้ารหัสใกล้เคียง
// ใช้เฉพาะแถวที่หมวดว่าง ถ้าภายหลังใส่หมวดใน Excel/ไฟล์ร่างแล้วจะใช้ของเดิม
function applyCategoryOverrides(tab) {
  let items;
  try {
    items = JSON.parse(readFileSync(new URL("./data/category-overrides.json", import.meta.url), "utf8")).items || {};
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read category-overrides failed:", error.message);
    return 0;
  }
  const headers = workbookHeaders(tab);
  const [skuColumn, typeColumn, categoryColumn] = ["รหัสสินค้า", "ชนิด", "หมวดหมู่"].map((name) => headers.indexOf(name) + 1);
  if (!skuColumn || !typeColumn || !categoryColumn) return 0;
  let applied = 0;
  for (let row = 2; row <= tab.rowCount; row++) {
    if (tab.getCell(row, typeColumn).text.trim() === "variation" || tab.getCell(row, categoryColumn).text.trim()) continue;
    const category = items[tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase()];
    if (!category) continue;
    tab.getCell(row, categoryColumn).value = category;
    applied++;
  }
  return applied;
}

// น้ำหนัก/ขนาดกล่องสำหรับคิดค่าส่ง (data/shipping-sizes.json)
// items: ค่าประมาณจากรุ่นใกล้เคียง ใช้เฉพาะช่องที่ว่าง · fixes: แก้ค่าเดิมที่พิมพ์ผิด (ทับค่าเดิม)
function applyShippingSizes(tab) {
  let data;
  try {
    data = JSON.parse(readFileSync(new URL("./data/shipping-sizes.json", import.meta.url), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read shipping-sizes failed:", error.message);
    return 0;
  }
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const skuColumn = col("รหัสสินค้า");
  const idColumn = col("ID");
  const fields = { kg: col("น้ำหนัก (กก.)"), l: col("ยาว (เซนติเมตร)"), w: col("กว้าง (เซนติเมตร)"), h: col("สูง (เซนติเมตร)") };
  if (!skuColumn || Object.values(fields).some((column) => !column)) return 0;
  let applied = 0;
  for (let row = 2; row <= tab.rowCount; row++) {
    // ตัวเลือกที่ไม่มีรหัสสินค้า อ้างด้วย "id:<ID>"
    const key = tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase() || (idColumn && tab.getCell(row, idColumn).text.trim() ? `id:${tab.getCell(row, idColumn).text.trim()}` : "");
    const fix = data.fixes?.[key], item = data.items?.[key];
    if (!fix && !item) continue;
    for (const [field, column] of Object.entries(fields)) {
      const cell = tab.getCell(row, column);
      if (fix?.[field] != null) cell.value = String(fix[field]);
      else if (item?.[field] != null && !cell.text.trim()) cell.value = String(item[field]);
    }
    applied++;
  }
  return applied;
}

// รายละเอียดที่ถอดจากข้อความบนรูปสินค้า (data/description-overrides.json)
// ใช้เฉพาะแถวที่ยังไม่มีคำอธิบาย — ถ้าภายหลังมีคำอธิบายใน Excel แล้วจะใช้ของ Excel
// แก้สเปคในคำอธิบายให้ตรงแค็ตตาล็อก PDF (data/spec-fixes.json) — แทนข้อความตรงตัว ใช้ตอนแสดง/ส่งออกเท่านั้น
// replace = คำอธิบาย, nameReplace = ชื่อสินค้า (ยึด PDF ตามที่เจ้าของร้านสั่ง)
function applySpecFixes(tab) {
  let items;
  try {
    items = JSON.parse(readFileSync(new URL("./data/spec-fixes.json", import.meta.url), "utf8")).items || {};
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read spec-fixes failed:", error.message);
    return 0;
  }
  const headers = workbookHeaders(tab);
  const skuColumn = headers.indexOf("รหัสสินค้า") + 1;
  const descriptionColumn = headers.indexOf("คำอธิบาย") + 1;
  const nameColumn = headers.indexOf("ชื่อ") + 1;
  if (!skuColumn || !descriptionColumn || !nameColumn) return 0;
  const fix = (cell, pairs) => {
    if (!pairs?.length) return;
    const fixed = pairs.reduce((text, [from, to]) => text.split(from).join(to), cell.text);
    if (fixed !== cell.text) cell.value = fixed;
  };
  let applied = 0;
  for (let row = 2; row <= tab.rowCount; row++) {
    const entry = items[tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase()];
    if (!entry) continue;
    fix(tab.getCell(row, descriptionColumn), entry.replace);
    fix(tab.getCell(row, nameColumn), entry.nameReplace);
    applied++;
  }
  return applied;
}

function applyDescriptionOverrides(tab) {
  let items;
  try {
    items = JSON.parse(readFileSync(new URL("./data/description-overrides.json", import.meta.url), "utf8")).items || {};
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read description-overrides failed:", error.message);
    return 0;
  }
  const headers = workbookHeaders(tab);
  const skuColumn = headers.indexOf("รหัสสินค้า") + 1;
  const descriptionColumn = headers.indexOf("คำอธิบาย") + 1;
  if (!skuColumn || !descriptionColumn) return 0;
  let applied = 0;
  for (let row = 2; row <= tab.rowCount; row++) {
    const entry = items[tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase()];
    if (!entry?.description || tab.getCell(row, descriptionColumn).text.trim()) continue;
    tab.getCell(row, descriptionColumn).value = entry.description;
    applied++;
  }
  return applied;
}

// ---------- รูป/แบรนด์ที่จับคู่จากโฟลเดอร์ Drive ----------
// data/image-overrides.json: key = รหัสตัวเล็ก → { code, images: [Drive file id], brand? }
// brand มาจากโฟลเดอร์ "Logo Change" (เจ้าของร้านให้ใช้รูปชุดนั้นแทน และเปลี่ยนแบรนด์ตาม)
function readImageOverrides() {
  try {
    return JSON.parse(readFileSync(new URL("./data/image-overrides.json", import.meta.url), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read image-overrides failed:", error.message);
    return {};
  }
}

// ---------- รหัสที่ซ่อน (ไม่ลงเว็บ) ----------
// เก็บใน data/hidden-codes.json: key = รหัสตัวเล็ก → { code, hiddenAt }
// ไม่แก้ SML / Excel แค่ไม่แสดงในตารางหลักและไม่ส่งออกไป CSV
const hiddenCodesPath = fileURLToPath(new URL("./data/hidden-codes.json", import.meta.url));
let hiddenQueue = Promise.resolve();
async function readHiddenCodes() {
  try {
    return JSON.parse(await readFile(hiddenCodesPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

app.get("/api/hidden-codes", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    res.json({ items: await readHiddenCodes() });
  } catch (error) {
    console.error("Read hidden codes failed:", error.code || error.message);
    res.status(500).json({ error: "โหลดรายการที่ซ่อนไม่สำเร็จ" });
  }
});

app.post("/api/hidden-codes", (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  const hidden = req.body?.hidden;
  if (!code || code.length > 100 || typeof hidden !== "boolean")
    return res.status(400).json({ error: "ข้อมูลไม่ถูกต้อง" });
  hiddenQueue = hiddenQueue.then(async () => {
    let temporaryPath;
    try {
      const items = await readHiddenCodes();
      const key = code.toLocaleLowerCase();
      if (hidden) items[key] = { code, hiddenAt: new Date().toISOString() };
      else delete items[key];
      temporaryPath = `${hiddenCodesPath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temporaryPath, JSON.stringify(items, null, 2), "utf8");
      await rename(temporaryPath, hiddenCodesPath);
      temporaryPath = null;
      res.json({ saved: true, item: items[key] || null });
    } catch (error) {
      console.error("Save hidden codes failed:", error.code || error.message);
      res.status(500).json({ error: "บันทึกไม่สำเร็จ" });
    } finally {
      if (temporaryPath) await unlink(temporaryPath).catch(() => {});
    }
  });
});

// ลบแถวที่ซ่อนออกจาก worksheet (สินค้าแม่ที่ซ่อน → ตัวเลือกย่อยออกด้วย)
// ลิงก์ Drive แบบ /view เปิดเป็นหน้าเว็บ WooCommerce ดึงเป็นรูปไม่ได้
// แปลงเป็นลิงก์รูปตรงเฉพาะใน CSV (ไฟล์ Excel ต้นฉบับไม่แก้)
// WooCommerce เอาชื่อไฟล์จาก path ของ URL ต้องลงท้าย .jpg ไม่งั้นขึ้น "not allowed to upload this file type"
// (#.jpg ไม่ถูกส่งไปที่ server ของ Google และ WordPress แก้นามสกุลให้ตรงชนิดรูปจริงเอง)
function applyImageLinks(tab) {
  const imageColumn = workbookHeaders(tab).indexOf("ไฟล์รูปภาพ") + 1;
  // รูปจากโฟลเดอร์ Drive (SHP) ที่จับคู่รหัสแล้ว: แทน/เติมรูปของรหัสนั้น (data/image-overrides.json)
  const overrides = readImageOverrides();
  const skuColumn = workbookHeaders(tab).indexOf("รหัสสินค้า") + 1;
  if (imageColumn && skuColumn)
    for (let row = 2; row <= tab.rowCount; row++) {
      const override = overrides[tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase()];
      if (override?.images?.length)
        tab.getCell(row, imageColumn).value = override.images.map((id) => `https://drive.google.com/file/d/${id}/view`).join(", ");
      // removeAll: รูปเดิมใน Excel ผิดสินค้า และยังไม่มีรูปที่ถูก → ไม่ใส่รูปเลย
      else if (override?.removeAll) tab.getCell(row, imageColumn).value = "";
    }
  // รูปที่เป็นไฟล์ .webp (data/webp-ids.json) ต่อท้าย #.webp แทน #.jpg
  let webpIds = new Set();
  try { webpIds = new Set(JSON.parse(readFileSync(new URL("./data/webp-ids.json", import.meta.url), "utf8"))); } catch {}
  if (imageColumn)
    for (let row = 2; row <= tab.rowCount; row++) {
      const cell = tab.getCell(row, imageColumn);
      const direct = cell.text.replace(
        /https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view[^,\s]*/g,
        (_, id) => `https://lh3.googleusercontent.com/d/${id}#.${webpIds.has(id) ? "webp" : "jpg"}`,
      );
      if (direct !== cell.text) cell.value = direct;
    }
}

// รูปทั้งหมดของแต่ละรหัส (ตัวเลือกย่อยที่ไม่มีรูปใช้รูปสินค้าแม่) สำหรับป็อปอัปรายละเอียดสินค้าในแดชบอร์ด
let productImagesCache = { at: 0, images: null };
async function productImages() {
  if (productImagesCache.images && Date.now() - productImagesCache.at < 10 * 60 * 1000) return productImagesCache.images;
  const tab = (await readDriveWorkbook()).worksheets[0];
  applyWebFixes(tab);
  appendExtraProducts(tab);
  applyImageLinks(tab);
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const [typeColumn, skuColumn, parentColumn, imageColumn] = ["ชนิด", "รหัสสินค้า", "หลัก", "ไฟล์รูปภาพ"].map(col);
  const text = (row, column) => (column ? tab.getCell(row, column).text.trim() : "");
  const list = (row) => text(row, imageColumn).split(",").map((link) => link.trim().replace(/#\.jpg$/, "")).filter(Boolean);
  const images = {};
  for (let row = 2; row <= tab.rowCount; row++) {
    const sku = text(row, skuColumn).toLocaleUpperCase();
    if (sku && list(row).length) images[sku] = list(row);
  }
  for (let row = 2; row <= tab.rowCount; row++) {
    const sku = text(row, skuColumn).toLocaleUpperCase();
    const parent = images[text(row, parentColumn).toLocaleUpperCase()];
    if (sku && !images[sku] && text(row, typeColumn) === "variation" && parent) images[sku] = parent;
  }
  productImagesCache = { at: Date.now(), images };
  return images;
}
app.get("/api/product-images", async (req, res) => {
  if (!existsSync(driveWorkbookPath)) return res.status(503).json({ error: "ไม่พบไฟล์ Excel" });
  try {
    res.json({ images: await productImages() });
  } catch (error) {
    console.error("Product images failed:", error.message);
    res.status(500).json({ error: "อ่านรูปสินค้าไม่สำเร็จ" });
  }
});

// กรองตามรูปตอนดาวน์โหลด CSV ("with" = เฉพาะหน้าที่มีรูป, "without" = เฉพาะหน้าที่ไม่มีรูป)
// นับเป็นหน้า: สินค้าหลายตัวเลือกมีรูปถ้าสินค้าแม่หรือตัวเลือกใดมีรูป และตัวเลือกย่อยไปกับสินค้าแม่เสมอ
function filterRowsByImages(tab, mode) {
  if (mode !== "with" && mode !== "without") return 0;
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const [typeColumn, skuColumn, idColumn, parentColumn, imageColumn] = ["ชนิด", "รหัสสินค้า", "ID", "หลัก", "ไฟล์รูปภาพ"].map(col);
  if (!imageColumn) return 0;
  const text = (row, column) => (column ? tab.getCell(row, column).text.trim() : "");
  const pageOf = (row) =>
    text(row, typeColumn) === "variation"
      ? text(row, parentColumn).toLocaleLowerCase()
      : text(row, skuColumn).toLocaleLowerCase() || (text(row, idColumn) ? `id:${text(row, idColumn)}` : `row:${row}`);
  const withImages = new Set();
  for (let row = 2; row <= tab.rowCount; row++) if (text(row, imageColumn)) withImages.add(pageOf(row));
  // ตัวเลือกย่อยอ้างสินค้าแม่ด้วยรหัสหรือ id:ID → ให้ทั้งสองแบบชี้หน้าเดียวกัน
  for (let row = 2; row <= tab.rowCount; row++)
    if (text(row, typeColumn) === "variable" && idColumn) {
      const sku = text(row, skuColumn).toLocaleLowerCase();
      // สินค้าเพิ่มใหม่ไม่มี ID → ไม่ใช้ "id:" ว่าง (ไม่งั้นทุกหน้าที่ไม่มี ID จะนับว่ามีรูป)
      const id = text(row, idColumn) ? `id:${text(row, idColumn)}` : "";
      if (withImages.has(sku) || (id && withImages.has(id))) [sku, id].forEach((key) => key && withImages.add(key));
    }
  let removed = 0;
  for (let row = tab.rowCount; row >= 2; row--) {
    if (withImages.has(pageOf(row)) === (mode === "with")) continue;
    tab.spliceRows(row, 1);
    removed++;
  }
  return removed;
}

async function removeHiddenRows(tab) {
  const hidden = await readHiddenCodes();
  if (!Object.keys(hidden).length) return 0;
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const [skuColumn, idColumn, parentColumn] = ["รหัสสินค้า", "ID", "หลัก"].map(col);
  const hiddenParents = new Set();
  for (let row = 2; row <= tab.rowCount; row++) {
    const sku = tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase();
    if (sku && hidden[sku]) {
      hiddenParents.add(sku);
      if (idColumn) hiddenParents.add(`id:${tab.getCell(row, idColumn).text.trim()}`);
    }
  }
  let removed = 0;
  for (let row = tab.rowCount; row >= 2; row--) {
    const sku = tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase();
    const parent = parentColumn ? tab.getCell(row, parentColumn).text.trim().toLocaleLowerCase() : "";
    if ((sku && hidden[sku]) || (parent && hiddenParents.has(parent))) {
      tab.spliceRows(row, 1);
      removed++;
    }
  }
  return removed;
}

// ---------- แปลงคำอธิบายสำหรับเว็บไซต์ (เฉพาะ CSV) ----------
// บรรทัด "• หัวข้อ : ค่า" → คุณสมบัติในแท็บ "ข้อมูลทางเทคนิค" และคำอธิบายเป็น <ul><li>
// รวมเฉพาะชื่อหัวข้อที่สะกดผิด/สะกดต่าง ไม่รวมคำที่ความหมายอาจต่างกัน
const specKeyAliases = {
  "อิมพิแดนซ์": "อิมพีแดนซ์",
  "อิมพีเเดนซ์": "อิมพีแดนซ์",
  "ความถึ่ตอบสนอง": "ความถี่ตอบสนอง",
  "ความถี่ตอบสนอ": "ความถี่ตอบสนอง",
  "ทวีทเตอร์": "ทวีตเตอร์",
  "วอยซคอยล์ขนาด": "วอยซ์คอยล์ขนาด",
  "เชื่อมต่อบลทูธ": "เชื่อมต่อบลูทูธ",
  "ระยะรับสัญญาน": "ระยะรับสัญญาณ",
  "พาเวอร์มิกเซอร์": "เพาเวอร์มิกเซอร์",
  "อัตตราส่วนสัญญาณรบกวน": "อัตราส่วนสัญญาณรบกวน",
  "ฟังก์ชั่นบันมึกเสียง": "ฟังก์ชั่นบันทึกเสียง",
  "อิมพุทไวลท์": "อินพุทโวลท์",
  "วัสดุ / สี": "วัสดุ/สี",
  "POWER SUPPLY": "Power Supply",
  "lmage rejection": "Image rejection",
  "การตอบสนองความถี่ (Frequency response)": "การตอบสนองความถี่ (Frequency Response)",
  "ช่วงความถี่ (Frequency range)": "ช่วงความถี่ (Frequency Range)",
};
const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// หัวข้อย่อยในคำอธิบายใช้ได้ทั้ง "•", "●" และ "- "
const bulletPattern = /^(?:[•●]|-(?=\s))\s*/;
const isBullet = (line) => bulletPattern.test(line);
const stripBullet = (line) => line.replace(bulletPattern, "");

function parseSpecLine(line) {
  if (!isBullet(line)) return null;
  // "หัวข้อ : ค่า" หรือ "หัวข้อ = ค่า" (= ต้องมีเว้นวรรค ไม่งั้นชนสูตรอย่าง THD+N=1%)
  const match = stripBullet(line).match(/^([^:：]{1,40}?)\s*(?:[:：]|\s=\s)\s*(.+)$/);
  // "อัตราส่วนการหด 2:1", "MX60 : ..." ไม่ใช่หัวข้อ:ค่า
  if (!match || /\d$/.test(match[1])) return null;
  const key = match[1].replace(/^\((.*)\)$/, "$1").trim();
  return { key: specKeyAliases[key] || key, value: match[2].trim(), rawKey: key };
}

// บรรทัดที่ไม่มี ":" แต่เป็นสเปกชัดเจน เช่น "รองรับน้ำหนักได้สูงสุด 50 กิโลกรัม"
const looseSpecRules = [
  ["รองรับน้ำหนัก", /(?:รองรับ|รับ)น้ำหนัก(?:ได้)?(?:สูงสุด|ถึง)?\s*([\d.,]+\s*(?:กก\.?|กิโลกรัม|kg))/i],
  ["ขนาดทีวีที่รองรับ", /ทีวี(?:ขนาด)?(?:ตั้งแต่)?\s*(\d+(?:\s*(?:นิ้ว)?\s*[-–]\s*\d+)?\s*นิ้ว)/],
  ["VESA", /VESA\s*(\d+\s*[x×]\s*\d+(?:\s*มม\.?)?)/i],
  ["เส้นผ่านศูนย์กลาง", /เส้นผ่าน(?:ศูนย์กลาง)?\s*([\d.,]+\s*(?:ซม|cm|มม|mm|นิ้ว|")\.?(?:\s*\/\s*[\d.,]+\s*(?:นิ้ว|ซม|")\.?)?)/i],
  ["ย่านความถี่", /((?:\d[\d.]*\s*[-–]\s*\d[\d.]*\s*(?:MHz)?\s*(?:\/|และ|,)\s*)*\d[\d.]*\s*[-–]\s*\d[\d.]*\s*MHz)/i],
  ["ปรับมุม", /^ปรับ(?:มุม)?(?:มอง)?\s*((?:ก้ม|เงย|หมุน|ซ้าย|ขวา).*?\d+\s*(?:องศา|°).*)$/],
];
function parseLooseSpec(line, knownKeys) {
  if (!isBullet(line)) return null;
  const text = stripBullet(line).trim();
  for (const [key, pattern] of looseSpecRules) {
    const match = text.match(pattern);
    if (match) return { key, value: match[1].replace(/\s+/g, " ").trim() };
  }
  const size = text.match(/^(?:ความ)?(กว้าง|ยาว|สูง|ลึก|หนา)\s+([\d.,]+(?:\s*[-–]\s*[\d.,]+)?\s*(?:ซม|cm|มม|mm|เมตร|ม|นิ้ว)\.?)$/i);
  if (size) return { key: `ความ${size[1]}`, value: size[2] };
  // ขึ้นต้นด้วยหัวข้อที่เคยเจอแบบ "หัวข้อ : ค่า" และมีตัวเลขตามมา เช่น "กำลังขับ 3000 วัตต์"
  const key = knownKeys.find((known) => text.startsWith(`${known} `) && /\d/.test(text.slice(known.length)));
  if (key) return { key: specKeyAliases[key] || key, value: text.slice(key.length).trim() };
  return null;
}

// แยกหัวข้อย่อยที่พิมพ์ติดกันในบรรทัดเดียว ("รายละเอียดสินค้า• สินค้าดี", "...20kHz• เนื่องจาก...")
// และตัดบรรทัดที่ซ้ำกันในสินค้าเดียวกัน
function descriptionLines(text) {
  const seen = new Set();
  return text
    .split("\n")
    .flatMap((line) => line.replace(/(\S)\s*([•●])\s*/g, "$1\n$2 ").split("\n"))
    .map((line) => line.trim())
    .filter((line) => {
      const key = stripBullet(line).replace(/\s+/g, " ").toLocaleLowerCase();
      if (!key || (key.length > 8 && seen.has(key))) return false;
      seen.add(key);
      return true;
    });
}

function descriptionToHtml(text) {
  const lines = descriptionLines(text);
  if (lines[0] === "รายละเอียดสินค้า") lines.shift();
  const html = [];
  let list = [];
  const flush = () => {
    if (list.length) html.push(`<ul>\n${list.join("\n")}\n</ul>`);
    list = [];
  };
  for (const line of lines) {
    if (!isBullet(line)) {
      flush();
      html.push(`<p>${escapeHtml(line)}</p>`);
      continue;
    }
    const spec = parseSpecLine(line);
    list.push(
      spec
        ? `<li><strong>${escapeHtml(spec.key)}</strong> ${escapeHtml(spec.value)}</li>`
        : `<li>${escapeHtml(stripBullet(line))}</li>`,
    );
  }
  flush();
  return html.join("\n");
}

// อ่านขนาดจริงที่ทีมกรอก: รหัสสินค้า → { size: "กว้าง x ซม. ยาว y ซม. สูง z ซม.", weight: "w กก." }
const productSizesPath = fileURLToPath(new URL("./data/product-sizes.xlsx", import.meta.url));
async function readRealSizesExcel() {
  const sizes = new Map();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(productSizesPath);
  const tab = book.getWorksheet("ขนาดจริง") || book.worksheets[0];
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const number = (row, name) => {
    const text = col(name) ? tab.getCell(row, col(name)).text.trim().replace(/,/g, "") : "";
    return /^\d+(\.\d+)?$/.test(text) && Number(text) > 0 ? text : "";
  };
  for (let row = 2; row <= tab.rowCount; row++) {
    const code = col("รหัสสินค้า") ? tab.getCell(row, col("รหัสสินค้า")).text.trim() : "";
    if (!code) continue;
    const [w, l, h, kg] = ["กว้าง (ซม.)", "ยาว (ซม.)", "สูง (ซม.)", "น้ำหนัก (กก.)"].map((name) => number(row, name));
    if (w || l || h || kg) sizes.set(code.toLocaleLowerCase(), { code, w, l, h, kg, source: "excel" });
  }
  return sizes;
}

// ค่าที่กรอกจากหน้าเว็บ (data/real-sizes.json) ทับค่าจาก Excel
const realSizesJsonPath = fileURLToPath(new URL("./data/real-sizes.json", import.meta.url));
let realSizesQueue = Promise.resolve();
async function readRealSizesJson() {
  try {
    return JSON.parse(await readFile(realSizesJsonPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}
async function readAllRealSizes() {
  const sizes = existsSync(productSizesPath) ? await readRealSizesExcel() : new Map();
  for (const [key, entry] of Object.entries(await readRealSizesJson()))
    sizes.set(key, { ...entry, source: "web" });
  return sizes;
}
async function readRealSizes() {
  const display = new Map();
  for (const [key, { w, l, h, kg }] of await readAllRealSizes()) {
    const entry = {
      size: w && l && h ? `กว้าง ${w} ซม. · ยาว ${l} ซม. · สูง ${h} ซม.` : "",
      weight: kg ? `${kg} กก.` : "",
    };
    if (entry.size || entry.weight) display.set(key, entry);
  }
  return display;
}

app.get("/api/real-sizes", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    res.json({ items: Object.fromEntries(await readAllRealSizes()) });
  } catch (error) {
    console.error("Read real sizes failed:", error.code || error.message);
    res.status(500).json({ error: "โหลดขนาดจริงไม่สำเร็จ" });
  }
});

app.post("/api/real-sizes", (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  const fields = ["w", "l", "h", "kg"].map((key) => {
    const value = req.body?.[key];
    return typeof value === "string" ? value.trim().replace(/,/g, "") : "";
  });
  if (
    !code ||
    code.length > 100 ||
    fields.some((value) => value && (!/^\d+(\.\d+)?$/.test(value) || !(Number(value) > 0) || Number(value) > 10000))
  )
    return res.status(400).json({ error: "ขนาดต้องเป็นตัวเลขมากกว่า 0" });
  const [w, l, h, kg] = fields;
  if ((w || l || h) && !(w && l && h))
    return res.status(400).json({ error: "กรอกกว้าง ยาว สูง ให้ครบทั้ง 3 ช่อง" });
  realSizesQueue = realSizesQueue.then(async () => {
    let temporaryPath;
    try {
      const items = await readRealSizesJson();
      const key = code.toLocaleLowerCase();
      if (w || kg) items[key] = { code, w, l, h, kg, updatedAt: new Date().toISOString() };
      else delete items[key];
      temporaryPath = `${realSizesJsonPath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temporaryPath, JSON.stringify(items, null, 2), "utf8");
      await rename(temporaryPath, realSizesJsonPath);
      temporaryPath = null;
      // ล้างค่าในหน้าเว็บแล้ว อาจยังมีค่าจาก Excel อยู่
      const effective = (await readAllRealSizes()).get(key) || null;
      res.json({ saved: true, item: effective });
    } catch (error) {
      console.error("Save real sizes failed:", error.code || error.message);
      res.status(500).json({ error: "บันทึกขนาดจริงไม่สำเร็จ" });
    } finally {
      if (temporaryPath) await unlink(temporaryPath).catch(() => {});
    }
  });
});

function addSpecAttributes(tab, realSizes = new Map()) {
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const descriptionColumn = col("คำอธิบาย");
  const typeColumn = col("ชนิด");
  if (!descriptionColumn || !typeColumn) return;
  const attributeColumns = (n) => ({
    name: col(`ชื่อคุณสมบัติ ${n}`),
    value: col(`ค่าคุณสมบัติ ${n}`),
    visible: col(`คุณสมบัติภายนอกที่เห็นได้ ${n}`),
    global: col(`คุณสมบัติทั่วไป ${n}`),
  });
  const ensureAttribute = (n) => {
    if (attributeColumns(n).name) return attributeColumns(n);
    for (const label of ["ชื่อคุณสมบัติ", "ค่าคุณสมบัติ", "คุณสมบัติภายนอกที่เห็นได้", "คุณสมบัติทั่วไป"]) {
      headers.push(`${label} ${n}`);
      tab.getCell(1, headers.length).value = `${label} ${n}`;
    }
    return attributeColumns(n);
  };
  const nameColumn = col("ชื่อ");
  const skuColumn = col("รหัสสินค้า");
  const brandOverrides = Object.fromEntries(
    Object.entries(readImageOverrides()).filter(([, entry]) => entry.brand).map(([key, entry]) => [key, entry.brand]),
  );
  let imageBrands = {};
  try {
    imageBrands = JSON.parse(readFileSync(new URL("./data/brand-from-images.json", import.meta.url), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Read brand-from-images failed:", error.message);
  }
  const brandColumn = col("แบรนด์");
  const productBrandsColumn = col("Product Brands");
  const dimensionColumns = ["กว้าง", "ยาว", "สูง"].map((label) => [label, col(`${label} (เซนติเมตร)`)]);
  // คอมมาเป็นตัวคั่นหลายค่าใน CSV ของ WooCommerce ต้อง escape (ยกเว้นค่าตัวเลือกเดิมที่ตั้งใจคั่นหลายค่า)
  const escapeValue = (value) => value.replace(/,/g, "\\,");
  // หัวข้อที่เคยเขียนแบบ "หัวข้อ : ค่า" ในไฟล์ ใช้จับบรรทัดที่เขียนแบบไม่มี ":" (ยาวก่อน เพื่อจับหัวข้อที่เจาะจงที่สุด)
  const known = new Set();
  for (let row = 2; row <= tab.rowCount; row++)
    for (const line of descriptionLines(tab.getCell(row, descriptionColumn).text)) {
      const spec = parseSpecLine(line.trim());
      if (spec && spec.rawKey.length >= 3) known.add(spec.rawKey);
    }
  const knownKeys = [...known].sort((a, b) => b.length - a.length);
  for (let row = 2; row <= tab.rowCount; row++) {
    const text = (column) => (column ? tab.getCell(row, column).text.trim() : "");
    const isVariation = text(typeColumn) === "variation";
    const description = tab.getCell(row, descriptionColumn).text;
    if (description.trim())
      tab.getCell(row, descriptionColumn).value = descriptionToHtml(description);

    // คุณสมบัติเดิมในไฟล์ (เช่น Color ของสินค้าหลายสี) เก็บไว้ทั้งหมด
    const existing = [];
    for (let n = 1; attributeColumns(n).name; n++) {
      const columns = attributeColumns(n);
      const name = text(columns.name);
      if (name)
        existing.push({ name, value: text(columns.value), visible: text(columns.visible), global: text(columns.global) });
      for (const column of Object.values(columns)) tab.getCell(row, column).value = null;
    }
    // เว็บใหม่ใช้คุณสมบัติ "สี" แบบ Global และค่าไม่มีคำว่า "สี" นำหน้า (สีดำ → ดำ)
    const toColorValue = (value) =>
      value.split(",").map((part) => part.trim().replace(/^สี(?=\S)/, "")).join(", ");
    for (const attribute of existing)
      if (/^(color|สี)$/i.test(attribute.name)) {
        attribute.name = "สี";
        attribute.value = toColorValue(attribute.value);
        attribute.global = "1";
      }

    const attributes = [];
    if (!isVariation) {
      const parsed = brandAndModel(text(nameColumn));
      const model = parsed.model;
      // ชื่อไม่มีแบรนด์ → ใช้แบรนด์จากโลโก้มุมรูปสินค้า (อ่านจากรูปแล้วบันทึกไว้)
      // ลำดับ: Logo Change > แบรนด์ที่ใส่มาในแถวแล้ว (เช่นสินค้าเพิ่มจากโฟลเดอร์รูป) > ชื่อสินค้า > โลโก้ในรูป
      const brand =
        brandOverrides[text(skuColumn).toLocaleLowerCase()] || text(brandColumn) || parsed.brand || imageBrands[text(skuColumn)] || "";
      if (model) attributes.push({ name: "รุ่น", value: escapeValue(model) });
      if (brand) {
        attributes.push({ name: "แบรนด์", value: brand });
        if (brandColumn) tab.getCell(row, brandColumn).value = brand;
        // ปลั๊กอินแบรนด์ของเว็บใหม่ใช้คอลัมน์ "Product Brands"
        if (productBrandsColumn) tab.getCell(row, productBrandsColumn).value = brand;
      }
      const dimensions = dimensionColumns.map(([label, column]) => [label, text(column)]);
      if (dimensions.every(([, value]) => value))
        attributes.push({
          name: "ขนาด",
          value: `${dimensions.map(([label, value]) => `${label} ${value} ซม.`).join(" · ")} (ขนาดกล่อง)`,
        });
    }
    const color = existing.find((attribute) => attribute.name === "สี");
    if (color) attributes.push(color);
    attributes.push(...existing.filter((attribute) => attribute !== color));

    // ตัวเลือกย่อย (variation) ใช้คุณสมบัติของสินค้าแม่ ไม่ใส่สเปกซ้ำ
    if (!isVariation) {
      const specs = new Map();
      for (const line of descriptionLines(description)) {
        const spec = parseSpecLine(line.trim()) || parseLooseSpec(line.trim(), knownKeys);
        if (!spec) continue;
        if (spec.key === "Color") spec.key = "สี";
        // ชื่อซ้ำกับคุณสมบัติที่มีอยู่แล้ว (เช่น สี ของสินค้าหลายสี) ไม่ใส่ทับ
        if (attributes.some((attribute) => attribute.name.toLocaleLowerCase() === spec.key.toLocaleLowerCase())) continue;
        const values = specs.get(spec.key) || [];
        if (!values.includes(spec.value)) values.push(spec.value);
        specs.set(spec.key, values);
      }
      // คำอธิบายมี กว้าง/ยาว/สูง ครบ (ตัวเลขละเอียดกว่าช่องการจัดส่ง) ใช้เป็น "ขนาด" แทน
      const sides = ["กว้าง", "ยาว", "สูง"].map((label) =>
        [`ความ${label}`, label].find((key) => specs.get(key)?.length === 1),
      );
      const size = attributes.find((attribute) => attribute.name === "ขนาด");
      // (แบบเดียวกับหน้า STS-03 บนเว็บใหม่ที่ระบุว่าเป็นขนาดกล่อง)
      const describedBox = Boolean(size && sides.every(Boolean));
      if (describedBox) {
        size.value = sides.map((key) => `${key.replace(/^ความ/, "")} ${specs.get(key)[0]}`).join(" · ");
        sides.forEach((key) => specs.delete(key));
      }
      // ขนาดจริงที่ทีมกรอก (data/product-sizes.xlsx) แทน "ขนาด" และย้ายขนาดกล่องไปหัวข้อ "ขนาดกล่อง"
      const real = realSizes.get(text(skuColumn).toLocaleLowerCase());
      // ยังไม่มีขนาดจริง: ใช้ขนาดที่เขียนในรายละเอียดสินค้าเท่านั้น (เจ้าของร้านกำหนด
      // ไม่ใช้นิ้วในชื่อสินค้า และไม่ใช้ขนาดกล่อง) ไม่มีให้เป็น "-"
      if (!real?.size && !describedBox) {
        const sizeKeys = ["เส้นผ่านศูนย์กลาง", "ความกว้าง", "กว้าง", "ความยาว", "ยาว", "ความสูง", "สูง", "ความลึก", "ลึก", "ความหนา", "หนา"];
        const found = sizeKeys.filter((key) => specs.get(key)?.length === 1);
        const value = escapeValue(found.map((key) => `${key.replace(/^ความ/, "")} ${specs.get(key)[0]}`).join(" · "));
        if (value && size) {
          attributes.splice(attributes.indexOf(size) + 1, 0, {
            name: "ขนาดกล่อง",
            value: size.value.replace(/\s*\(ขนาดกล่อง\)$/, ""),
          });
          size.value = value;
        } else if (value) {
          const after = attributes.findLastIndex((attribute) => attribute.name === "แบรนด์" || attribute.name === "รุ่น");
          attributes.splice(after + 1, 0, { name: "ขนาด", value });
        }
        found.forEach((key) => specs.delete(key));
      }
      if (real?.size) {
        if (size) {
          const box = { name: "ขนาดกล่อง", value: size.value.replace(/\s*\(ขนาดกล่อง\)$/, "") };
          attributes.splice(attributes.indexOf(size) + 1, 0, box);
          size.value = real.size;
        } else attributes.splice(Math.min(2, attributes.length), 0, { name: "ขนาด", value: real.size });
      }
      if (real?.weight) {
        specs.delete("น้ำหนัก");
        const at = attributes.findIndex((attribute) => attribute.name === "ขนาด");
        attributes.splice(at < 0 ? attributes.length : at + 1, 0, { name: "น้ำหนัก", value: real.weight });
      }
      for (const [key, list] of specs) {
        const value = list.join(" / ");
        attributes.push(
          key === "สี"
            ? { name: "สี", value: escapeValue(toColorValue(value)), global: "1" }
            : { name: key, value: escapeValue(value) },
        );
      }
    }

    // แท็บ "ข้อมูลทางเทคนิค" ของเว็บใหม่มีหัวข้อตายตัว 5 ข้อ เรียงตามนี้ ห้ามเพิ่ม/เปลี่ยน ไม่มีข้อมูลใส่ "-"
    // สเปกอื่นยังอยู่ในรายละเอียดสินค้า, คุณสมบัติเดิมที่ใช้แยกตัวเลือก (เช่น Series) ต้องคงไว้ไม่งั้นตัวเลือกพัง
    if (!isVariation) {
      // ประเภท: เอาเฉพาะที่เขียนไว้ในรายละเอียด ("ประเภท/ชนิด/ระบบ : ..." หรือบรรทัดแรกแบบ "BEST LCD-22 ขาแขวนทีวีติดผนัง")
      // ไม่เดาจากชื่อหรือหมวดหมู่ ถ้าไม่มีให้เป็น "-"
      const typeAttribute = attributes.find((attribute) => /^(ประเภท|ชนิด|ระบบ|Type)$/i.test(attribute.name));
      const lines = descriptionLines(description).filter((line) => line !== "รายละเอียดสินค้า");
      // 1) บรรทัดหัวเรื่องแรก (ไม่ใช่รายการ) ตัดแบรนด์/รหัสรุ่นออก เช่น
      //    "BEST LCD-22 ขาแขวนทีวีติดผนัง" → ขาแขวนทีวีติดผนัง, "มิเตอร์ไฟแบบเข็ม MITSUMI YX-360TR พร้อมสายวัด" → มิเตอร์ไฟแบบเข็ม พร้อมสายวัด
      const firstLine = lines[0] || "";
      const headline =
        !isBullet(firstLine) && firstLine.length <= 60
          ? firstLine
              .split(/\s+/)
              .filter(
                (token) =>
                  !knownBrands.some(([, pattern]) => pattern.test(token)) &&
                  !/^(PRO|PLUS)$/i.test(token) &&
                  !isModelCode(token) &&
                  !/^[A-Z](?:-[A-Z])+$/.test(token), // ชิ้นส่วนรหัสรุ่น เช่น E-B-S
              )
              .join(" ")
          : "";
      // 2) ประโยค "เป็น..." ที่บอกว่าสินค้าคืออะไร เช่น "เป็นเครื่องแยกสัญญาณเสียง สูง ต่ำ (High Low) ในระบบ..."
      //    (ไม่ใช้ "เป็นได้ทั้ง...", "เป็นเวลา..." และบรรทัดบอกการใช้งาน เช่น "เหมาะสำหรับ...")
      const isLine = lines
        .map(stripBullet)
        .find((line) => /^เป็น(?!ได้|เวลา|การ|ต้น|พิเศษ)\S/.test(line));
      // เอาแค่วลีแรก (ภาษาไทยเว้นวรรคระหว่างวลี) และตัดส่วนขยาย เช่น "ที่ทำจาก...", "หรือ" ท้ายวลี
      const tidyType = (value) =>
        value
          .replace(/[​‌‍﻿]/g, "")
          .replace(/(?:ที่(?:ทำ|มี|ใช้|ผลิต|ช่วย|ให้)|ซึ่ง).*$/, "")
          .replace(/\s*(?:ยี่ห้อ|รุ่น|หรือ|และ)\s*$/g, "")
          .replace(/\s+(?:ยี่ห้อ|รุ่น)(?=\s|$)/g, "")
          .replace(/\s+/g, " ")
          .trim();
      const fromIs = isLine
        ? tidyType(
            isLine
              .replace(/^เป็น\s*/, "")
              .replace(/[​‌‍﻿]/g, "")
              .split(/\s+/)
              .reduce((phrase, word) => (phrase.length < 6 ? `${phrase} ${word}`.trim() : phrase), ""),
          ).slice(0, 50)
        : "";
      const headlineType = headline ? tidyType(headline) : "";
      // 3) คำนามที่ขึ้นต้นรายการซ้ำ ≥2 บรรทัด และอยู่ในชื่อสินค้าด้วย
      //    เช่น "เพาเวอร์มิกซ์ มีหน่วยประมวลผล...", "เพาเวอร์มิกซ์ มีช่อง..." → เพาเวอร์มิกซ์
      const leadCounts = new Map();
      for (const line of lines.filter(isBullet).map(stripBullet)) {
        const word = line.split(/\s+/)[0];
        if (/^[฀-๿]{4,}$/.test(word)) leadCounts.set(word, (leadCounts.get(word) || 0) + 1);
      }
      const productName = text(nameColumn);
      const repeatedLead =
        [...leadCounts].filter(([word, count]) => count >= 2 && productName.includes(word)).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      // หัวข้อทั่วไปที่ไม่ได้บอกว่าสินค้าคืออะไร
      const generic = /^(System parameters|Features?|Specifications?|คุณสมบัติ|คุณสมบัติเด่น|รายละเอียด|ข้อมูลจำเพาะ|สเปค|สินค้าดีมีคุณภาพ)/i;
      // คำชมคุณสมบัติ (เช่น "ฉนวนไฟฟ้าอย่างดี") ไม่ใช่ประเภทสินค้า
      const praise = /อย่างดี|คุณภาพ|แข็งแรง|ทนทาน|สวยงาม|เสียงดี/;
      const pick = (value) => (!generic.test(value) && !praise.test(value) && /[฀-๿]{3}/.test(value) ? value : "");
      const typeValue = typeAttribute?.value || escapeValue(pick(headlineType) || pick(fromIs) || pick(repeatedLead));
      if (typeValue) attributes.push({ name: "ประเภท", value: typeValue });
      const fixed = ["รุ่น", "แบรนด์", "ขนาด", "สี", "ประเภท"].map(
        (name) =>
          attributes.find((attribute) => attribute.name === name) ||
          // "-" ของสีเป็นแบบไม่ Global จะได้ไม่สร้างค่าสี "-" ในระบบสีของเว็บ
          { name, value: "-", global: "0" },
      );
      const variationAttributes = existing.filter((attribute) => attribute.name !== "สี");
      // ชื่อหัวข้อบนเว็บคือ "ขนาด / สัดส่วน" (เจ้าของร้านเลือก) และขึ้นต้นค่าด้วย "ขนาดกล่อง" ถ้าเป็นขนาดกล่อง
      const size = fixed[2];
      fixed[2] = {
        ...size,
        name: "ขนาด / สัดส่วน",
        // ขนาดกล่องจากช่องการจัดส่งไม่แสดงในข้อมูลทางเทคนิค (ยังใช้คำนวณค่าส่งตามเดิม)
        value: size.value.endsWith("(ขนาดกล่อง)") ? "-" : size.value,
      };
      // หัวข้อตายตัว 5 ข้อย้ายไปบนสุดของ "รายละเอียดสินค้า" (เจ้าของร้านกำหนด) ไม่มีข้อมูลไม่แสดง
      // บรรทัดเดิมในรายละเอียดที่หัวข้อซ้ำกันตัดออก จะได้ไม่แสดงสองที่
      const shown = fixed
        .map((attribute) => ({ name: attribute.name.replace(" / สัดส่วน", ""), value: attribute.value.replace(/\\,/g, ",") }))
        .filter((attribute) => attribute.value && attribute.value !== "-");
      const shownNames = new Set(shown.map((attribute) => attribute.name));
      // แสดง "ขนาด" แล้ว ไม่ต้องมีบรรทัด กว้าง/ยาว/สูง ซ้ำ
      const sizeLine = /^(ความ)?(กว้าง|ยาว|สูง|ลึก|หนา)$|^เส้นผ่านศูนย์กลาง$/;
      const rest = descriptionLines(description).filter((line) => {
        const key = parseSpecLine(line)?.key;
        return !shownNames.has(key) && !(shownNames.has("ขนาด") && key && sizeLine.test(key));
      });
      const topItems = shown.map((attribute) => `<li><strong>${escapeHtml(attribute.name)}</strong> ${escapeHtml(attribute.value)}</li>`).join("\n");
      let restHtml = rest.length ? descriptionToHtml(rest.join("\n")) : "";
      // รายการแรกของรายละเอียดเดิมเป็น list อยู่แล้ว ต่อเป็น list เดียวกัน
      if (topItems && restHtml.startsWith("<ul>\n")) restHtml = `<ul>\n${topItems}\n${restHtml.slice(5)}`;
      else if (topItems) restHtml = [`<ul>\n${topItems}\n</ul>`, restHtml].filter(Boolean).join("\n");
      tab.getCell(row, descriptionColumn).value = restHtml || null;
      // สินค้าหลายสีต้องคงคุณสมบัติ "สี" ไว้ ไม่งั้นตัวเลือกสีพัง
      const variationColor = text(typeColumn) === "variable" ? existing.find((attribute) => attribute.name === "สี") : null;
      // ธีมเว็บแสดง MODEL / BRAND ข้างราคาจากคุณสมบัติ "รุ่น" / "แบรนด์" → คงไว้ (ไม่แสดงในแท็บ เพราะ visible = 0 ด้านล่าง)
      const header = fixed.filter((attribute) => ["รุ่น", "แบรนด์"].includes(attribute.name) && attribute.value !== "-");
      attributes.splice(0, attributes.length, ...header, ...(variationColor ? [variationColor] : []), ...variationAttributes);
    }
    attributes.forEach((attribute, index) => {
      const columns = ensureAttribute(index + 1);
      tab.getCell(row, columns.name).value = attribute.name;
      tab.getCell(row, columns.value).value = attribute.value;
      // variation ไม่ต้องกำหนด "เห็นได้" (ใช้ของสินค้าแม่)
      // แท็บ "ข้อมูลทางเทคนิค" ตัดออก (เจ้าของร้านกำหนด): เหลือแค่คุณสมบัติที่ใช้แยกตัวเลือก และไม่แสดงบนหน้า
      tab.getCell(row, columns.visible).value = isVariation ? null : "0";
      tab.getCell(row, columns.global).value = attribute.global || "0";
    });
  }
}

// แบรนด์ของร้าน (ยืนยันโดยเจ้าของร้าน) ที่พบในชื่อสินค้า
// WOER = ท่อหด (รูปมีโลโก้ PRO PLUS ด้วย แต่เจ้าของร้านยืนยันว่าแบรนด์คือ WOER)
// LG / SAMSUNG ในชื่อคือ "ใช้ได้กับ" ไม่ใช่ยี่ห้อสินค้า
const knownBrands = [
  ["PRO PLUS", /\bPRO\s?PLUS\b/i],
  ["BEST", /\bBEST\b/],
  ["MITSUMI", /\bMITSUMI\b/],
  ["PERFECTS", /\bPERFECTS\b/],
  ["WOER", /\bWOER\b/],
  ["NEW POWER", /\bNEW POWER\b/],
  ["LEGACY", /\bLEGACY\b/],
];
const isModelCode = (token) =>
  token.length >= 3 &&
  /^[A-Z0-9][A-Z0-9./-]*$/.test(token) &&
  /\d/.test(token) &&
  /[A-Z]/.test(token) &&
  (token.includes("-") || (token.match(/[A-Z]/g) || []).length >= 2) &&
  // หน่วย เช่น 500W 12V 21AH 2CH ไม่ใช่รุ่น
  !/^\d+(\.\d+)?(W|V|VAC|VDC|AH|MM|CM|HZ|KHZ|CH|U|MAH|OHM)$/.test(token);

function brandAndModel(name) {
  const tokens = name.split(/\s+/).map((token) => token.replace(/^[(\[]+|[)\],;]+$/g, ""));
  const found = knownBrands.find(([, pattern]) => pattern.test(name));
  const labelled = name.match(/รุ่น\s+(\S+)/);
  let model = labelled && isModelCode(labelled[1]) ? labelled[1] : "";
  if (!model && found) {
    // รุ่นมักต่อท้ายชื่อแบรนด์ เช่น "PRO PLUS EQ-9", "MITSUMI EXTRA S05-EX"
    const brandEnd = name.search(found[1]) + name.match(found[1])[0].length;
    model = name.slice(brandEnd).split(/\s+/).map((token) => token.replace(/^[(\[]+|[)\],;]+$/g, "")).find(isModelCode) || "";
  }
  if (!model) model = (found ? tokens.find(isModelCode) : [...tokens].reverse().slice(0, 1).find(isModelCode)) || "";
  return { brand: found ? found[0] : "", model };
}

// ยอดคงเหลือจาก SML (อ่านอย่างเดียว) ใส่ลง CSV ตามกติกาที่เจ้าของร้านตกลง
//   > 0 → มีสินค้า + จำนวน (ปัดลงเป็นจำนวนเต็ม) · 0 หรือติดลบ → หมด (จำนวน 0)
//   SML ไม่มีข้อมูล (balance_qty เป็น NULL) หรือไม่พบรหัส → คงค่าเดิมจาก Excel (NULL ไม่ใช่ 0)
async function applySmlStock(tab) {
  const headers = workbookHeaders(tab);
  const col = (name) => headers.indexOf(name) + 1;
  const [skuColumn, inStockColumn, quantityColumn] = ["รหัสสินค้า", "มีสินค้าในคลังสินค้า?", "คลังสินค้า"].map(col);
  if (!skuColumn || !inStockColumn || !quantityColumn) throw new Error("STOCK_COLUMNS_NOT_FOUND");
  const codes = [];
  for (let row = 2; row <= tab.rowCount; row++) {
    const code = tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase();
    if (code) codes.push(code);
  }
  const result = await smlPool.query({
    text: `SELECT DISTINCT ON (lower(BTRIM(i.code))) lower(BTRIM(i.code)) AS code, i.balance_qty
           FROM ic_inventory i
           WHERE lower(BTRIM(i.code)) = ANY($1::text[])
           ORDER BY lower(BTRIM(i.code)), i.roworder DESC`,
    values: [[...new Set(codes)]],
  });
  const stock = new Map(result.rows.map((row) => [row.code, row.balance_qty]));
  const summary = { inStock: 0, outOfStock: 0, kept: 0 };
  for (let row = 2; row <= tab.rowCount; row++) {
    const code = tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase();
    const qty = code && stock.has(code) && stock.get(code) !== null ? Number(stock.get(code)) : NaN;
    if (!Number.isFinite(qty)) {
      summary.kept++;
      continue;
    }
    const quantity = qty > 0 ? Math.floor(qty) : 0;
    tab.getCell(row, inStockColumn).value = quantity > 0 ? "1" : "0";
    tab.getCell(row, quantityColumn).value = String(quantity);
    summary[quantity > 0 ? "inStock" : "outOfStock"]++;
  }
  return summary;
}

app.get("/download.csv", async (req, res, next) => {
  if (!existsSync(driveWorkbookPath)) return next();
  try {
    const workbook = await readDriveWorkbook();
    const tab = workbook.worksheets[0];
    const webFixes = applyWebFixes(tab);
    if (webFixes.renamed || webFixes.split || webFixes.blankRemoved) console.log("CSV web fixes:", JSON.stringify(webFixes));
    const extraAdded = appendExtraProducts(tab);
    applyDescriptionOverrides(tab);
    applySpecFixes(tab);
    applyPriceOverrides(tab);
    applyCategoryOverrides(tab);
    applyShippingSizes(tab);
    if (extraAdded) console.log("CSV extra products appended:", extraAdded);
    applyImageLinks(tab);
    const hiddenRemoved = await removeHiddenRows(tab);
    if (hiddenRemoved) console.log("CSV hidden rows removed:", hiddenRemoved);
    // ?images=with | without (ไม่ระบุ = ทั้งหมด)
    const imageMode = ["with", "without"].includes(req.query.images) ? req.query.images : "";
    const imageFiltered = filterRowsByImages(tab, imageMode);
    if (imageFiltered) console.log(`CSV images=${imageMode} rows removed:`, imageFiltered);
    addSpecAttributes(tab, await readRealSizes());
    // ดึงคลังไม่ได้ = ไม่ส่งไฟล์ (ไม่ปล่อยยอดเก่าจาก Excel ไปแทนโดยไม่รู้ตัว)
    let stockSummary;
    try {
      stockSummary = await applySmlStock(tab);
    } catch (error) {
      console.error("CSV stock from SML failed:", error.code || error.message);
      return res
        .status(503)
        .type("text/plain; charset=utf-8")
        .send("ดาวน์โหลด CSV ไม่สำเร็จ: ดึงยอดคงคลังจาก SML ไม่ได้ กรุณาตรวจสอบการเชื่อมต่อ SML แล้วลองใหม่");
    }
    console.log("CSV stock:", JSON.stringify(stockSummary));
    const fileName = `woocommerce-products${imageMode ? `-${imageMode}-images` : ""}`;
    // ?format=xlsx = ข้อมูลชุดเดียวกับ CSV แต่เป็นชีต Excel (ไว้เปิดดู/ตรวจ)
    if (req.query.format === "xlsx") {
      const xlsx = await workbook.xlsx.writeBuffer();
      res.attachment(`${fileName}.xlsx`);
      return res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(Buffer.from(xlsx));
    }
    const csv = await workbook.csv.writeBuffer();
    res.attachment(`${fileName}.csv`);
    res.type("text/csv; charset=utf-8").send(Buffer.from(csv));
  } catch (error) {
    next(error);
  }
});
// ตัวอย่างสิ่งที่จะขึ้นบนเว็บ (ใช้การแปลงชุดเดียวกับ CSV) สำหรับป็อปอัปในหน้าสินค้า
app.get("/api/web-preview", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const code = typeof req.query.code === "string" ? req.query.code.trim().toLocaleLowerCase() : "";
  if (!code || code.length > 100) return res.status(400).json({ error: "รหัสสินค้าไม่ถูกต้อง" });
  if (!existsSync(driveWorkbookPath)) return res.status(503).json({ error: "ไม่พบไฟล์ Excel" });
  try {
    const tab = (await readDriveWorkbook()).worksheets[0];
    applyWebFixes(tab);
    appendExtraProducts(tab);
    applyDescriptionOverrides(tab);
    applySpecFixes(tab);
    applyPriceOverrides(tab);
    applyCategoryOverrides(tab);
    applyShippingSizes(tab);
    addSpecAttributes(tab, await readRealSizes());
    const headers = workbookHeaders(tab);
    const col = (name) => headers.indexOf(name) + 1;
    for (let row = 2; row <= tab.rowCount; row++) {
      if (tab.getCell(row, col("รหัสสินค้า")).text.trim().toLocaleLowerCase() !== code) continue;
      const attributes = [];
      for (let n = 1; col(`ชื่อคุณสมบัติ ${n}`); n++) {
        const name = tab.getCell(row, col(`ชื่อคุณสมบัติ ${n}`)).text.trim();
        if (name)
          attributes.push({
            name,
            value: tab.getCell(row, col(`ค่าคุณสมบัติ ${n}`)).text.replace(/\\,/g, ","),
          });
      }
      return res.json({
        attributes,
        brand: tab.getCell(row, col("แบรนด์")).text,
        description: tab.getCell(row, col("คำอธิบาย")).text,
      });
    }
    res.status(404).json({ error: "ไม่พบรหัสสินค้านี้ในไฟล์" });
  } catch (error) {
    console.error("Web preview failed:", error.code || error.message);
    res.status(500).json({ error: "สร้างตัวอย่างไม่สำเร็จ" });
  }
});

app.get("/api/sheet", (req, res) =>
  res.json({
    title: "รายการสินค้า WooCommerce",
    headers: rows[0],
    rows: rows.slice(1),
  }),
);
app.get("/download.xlsx", (req, res) => {
  res.set({
    "Content-Type":
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": 'attachment; filename="woocommerce-products.xlsx"',
  });
  res.send(Buffer.from(file));
});
app.post("/api/sml-stock", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const codes = Array.isArray(req.body?.codes) ? req.body.codes : null;
  if (
    !codes ||
    codes.length > 5000 ||
    codes.some((code) => typeof code !== "string" || code.length > 100)
  )
    return res.status(400).json({ error: "รายการรหัสสินค้าไม่ถูกต้อง" });
  try {
    const result = await smlPool.query({
      text: `SELECT DISTINCT ON (lower(BTRIM(i.code))) lower(BTRIM(i.code)) AS code,
                    i.balance_qty, i.unit_standard AS unit
             FROM ic_inventory i
             WHERE lower(BTRIM(i.code)) = ANY($1::text[])
             ORDER BY lower(BTRIM(i.code)), i.roworder DESC`,
      values: [codes.map((code) => code.trim().toLocaleLowerCase())],
    });
    const stock = {};
    for (const row of result.rows)
      stock[row.code] = { qty: row.balance_qty, unit: row.unit };
    res.json({ stock, updatedAt: new Date().toISOString() });
  } catch (error) {
    console.error("SML stock query failed:", error.code || error.message);
    res.status(503).json({ error: "ดึงคลังจาก SML ไม่สำเร็จ" });
  }
});

app.get("/api/sml-suggest", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
  if (!code || code.length > 100)
    return res.status(400).json({ error: "รหัสสินค้าไม่ถูกต้อง" });
  // หารหัสใน SML ที่ขึ้นต้นเหมือนกัน ตัดท้ายทีละตัวจนเจอ (ขั้นต่ำ 4 ตัวอักษร)
  try {
    for (let length = code.length; length >= Math.min(4, code.length); length--) {
      const prefix = code.slice(0, length).toLocaleLowerCase();
      const result = await smlPool.query({
        text: `SELECT DISTINCT ON (lower(BTRIM(code))) BTRIM(code) AS code, name_1 AS name,
                      balance_qty, unit_standard AS unit
               FROM ic_inventory
               WHERE lower(BTRIM(code)) LIKE $1 || '%' ESCAPE '\\'
               ORDER BY lower(BTRIM(code)), roworder DESC
               LIMIT 30`,
        values: [prefix.replace(/[\\%_]/g, "\\$&")],
      });
      if (result.rowCount) return res.json({ prefix, rows: result.rows });
    }
    res.json({ prefix: "", rows: [] });
  } catch (error) {
    console.error("SML suggest failed:", error.code || error.message);
    res.status(503).json({ error: "ค้นหารหัสใน SML ไม่สำเร็จ" });
  }
});

app.post("/api/update-sku", async (req, res) => {
  const oldCode =
    typeof req.body?.oldCode === "string" ? req.body.oldCode.trim() : "";
  const newCode =
    typeof req.body?.newCode === "string" ? req.body.newCode.trim() : "";
  if (!oldCode || !newCode || newCode.length > 100)
    return res.status(400).json({ error: "รหัสสินค้าไม่ถูกต้อง" });
  if (!existsSync(driveWorkbookPath))
    return res.status(503).json({ error: "ไม่พบไฟล์ Excel สำหรับแก้ไข" });
  if (savingProduct)
    return res.status(429).json({ error: "กำลังบันทึกอยู่ กรุณาลองใหม่" });
  let temporaryPath;
  savingProduct = true;
  try {
    const exists = await smlPool.query({
      text: `SELECT BTRIM(code) AS code FROM ic_inventory
             WHERE lower(BTRIM(code)) = lower($1) LIMIT 1`,
      values: [newCode],
    });
    if (!exists.rowCount)
      return res.status(400).json({ error: "ไม่พบรหัสใหม่นี้ใน SML" });
    const smlCode = exists.rows[0].code;
    const workbook = await readDriveWorkbook();
    const tab = workbook.worksheets[0];
    const headers = workbookHeaders(tab);
    const skuColumn = headers.indexOf("รหัสสินค้า") + 1;
    const parentColumn = headers.indexOf("หลัก") + 1;
    if (!skuColumn) throw new Error("SKU_COLUMN_NOT_FOUND");
    const oldKey = oldCode.toLocaleLowerCase();
    const newKey = smlCode.toLocaleLowerCase();
    let target = 0;
    for (let row = 2; row <= tab.rowCount; row++) {
      const sku = tab.getCell(row, skuColumn).text.trim().toLocaleLowerCase();
      if (sku === newKey && newKey !== oldKey)
        return res
          .status(409)
          .json({ error: `รหัส ${smlCode} มีอยู่ในไฟล์แล้ว (แถว ${row})` });
      if (sku === oldKey) target = row;
    }
    if (!target)
      return res.status(404).json({ error: "ไม่พบรหัสเดิมในไฟล์ Excel" });
    tab.getCell(target, skuColumn).value = smlCode;
    // ตัวเลือกสินค้าที่อ้างรหัสแม่เดิมในคอลัมน์ "หลัก" ต้องเปลี่ยนตาม
    let children = 0;
    if (parentColumn)
      for (let row = 2; row <= tab.rowCount; row++) {
        const cell = tab.getCell(row, parentColumn);
        if (cell.text.trim().toLocaleLowerCase() === oldKey) {
          cell.value = smlCode;
          children++;
        }
      }
    temporaryPath = `${driveWorkbookPath}.${process.pid}.${Date.now()}.tmp`;
    await workbook.xlsx.writeFile(temporaryPath);
    await rename(temporaryPath, driveWorkbookPath);
    temporaryPath = null;
    console.log(`SKU updated: ${oldCode} -> ${smlCode} (row ${target}, ${children} children)`);
    res.json({ saved: true, oldCode, newCode: smlCode, row: target, children });
  } catch (error) {
    console.error("Update SKU failed:", error.code || error.message);
    res.status(500).json({ error: "แก้ไขรหัสใน Excel ไม่สำเร็จ" });
  } finally {
    if (temporaryPath) await unlink(temporaryPath).catch(() => {});
    savingProduct = false;
  }
});

// สถานะ "ลงเว็บไซต์แล้ว" เก็บแยกในไฟล์ JSON (ไม่แก้ SML และไม่แก้ Excel)
// key = รหัสสินค้าตัวเล็ก, hash = ลายนิ้วมือข้อมูลสินค้าตอนลงเว็บ ใช้เตือนเมื่อข้อมูลเปลี่ยนภายหลัง
const webPostedPath = fileURLToPath(
  new URL("./data/web-posted.json", import.meta.url),
);
let webPosted = null;
let webPostedQueue = Promise.resolve();

async function loadWebPosted() {
  if (webPosted) return webPosted;
  try {
    webPosted = JSON.parse(await readFile(webPostedPath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    webPosted = {};
  }
  return webPosted;
}

app.get("/api/web-posted", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    res.json({ items: await loadWebPosted() });
  } catch (error) {
    console.error("Read web-posted failed:", error.code || error.message);
    res.status(500).json({ error: "โหลดสถานะลงเว็บไม่สำเร็จ" });
  }
});

app.post("/api/web-posted", (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  const posted = req.body?.posted;
  const hash = typeof req.body?.hash === "string" ? req.body.hash : "";
  if (
    !code ||
    code.length > 100 ||
    typeof posted !== "boolean" ||
    (posted && !/^[0-9a-f]{1,16}$/.test(hash))
  )
    return res.status(400).json({ error: "ข้อมูลสถานะลงเว็บไม่ถูกต้อง" });
  // เขียนทีละคำขอ กันไฟล์ทับกันเมื่อกดหลายแถวพร้อมกัน
  webPostedQueue = webPostedQueue.then(async () => {
    let temporaryPath;
    try {
      const items = { ...(await loadWebPosted()) };
      const key = code.toLocaleLowerCase();
      if (posted) items[key] = { code, postedAt: new Date().toISOString(), hash };
      else delete items[key];
      temporaryPath = `${webPostedPath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temporaryPath, JSON.stringify(items, null, 2), "utf8");
      await rename(temporaryPath, webPostedPath);
      temporaryPath = null;
      webPosted = items;
      res.json({ saved: true, item: items[key] || null });
    } catch (error) {
      console.error("Save web-posted failed:", error.code || error.message);
      res.status(500).json({ error: "บันทึกสถานะลงเว็บไม่สำเร็จ" });
    } finally {
      if (temporaryPath) await unlink(temporaryPath).catch(() => {});
    }
  });
});

app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));
const server = app.listen(3002, "127.0.0.1", () =>
  console.log("Product sheet: http://localhost:3002"),
);
// รันเป็นเบื้องหลัง (scripts/start-product-sheet.cmd ตั้ง PRODUCT_SHEET_BACKGROUND=1):
// Ctrl+C ที่ส่งมาจากหน้าต่าง terminal อื่นในเครื่องต้องไม่ทำให้เซิร์ฟเวอร์ปิด — หยุดด้วย taskkill แทน
process.on("SIGINT", () => {
  if (process.env.PRODUCT_SHEET_BACKGROUND === "1") {
    console.log("Ignored Ctrl+C (background mode)");
    return;
  }
  server.close(async () => {
    await smlPool.end();
    process.exit(0);
  });
});
