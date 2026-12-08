---
name: product-csv
description: Make a website product CSV (TH) for given models/prices — look up SML codes, write the Thai bullet description from Lim specs, render photos, convert them to WebP, upload to Drive and put #.webp links in the CSV. Use when the user says "ทำ csv", "ทำ csv ให้หน่อย", gives model names + prices, or Lim folders for a CSV.
---

# Website product CSV (ทำ csv)

Rules in `AGENTS.md` always apply (SML read-only, never print `.env`, CSV description rules). Reply in Thai.
Do the whole job in one go — photos and WebP included — the user should not have to ask twice.

## Checklist
```
- [ ] 1. Codes:   read-only SML lookup (ic_inventory code/name_1 ilike %MODEL%) — use the 9xx main code, not ฝ consignment codes
- [ ] 2. Specs:   Y:\Graphics\Lim first — catalogue JPEG pages "Illustrator Files\11_Catalogue 2026 Edit Ver\…\JPEG\*.jpg" (Read them), then manuals/brochures
- [ ] 3. CSV:     test-results/products-TH_<date>_<name>.csv  (new file, UTF-8 with BOM)
- [ ] 4. Photos:  product-images skill steps 2–5 (manifest → render.ps1 → copy to G: → drive-ids.mjs → apply.mjs --apply)
- [ ] 5. WebP:    convert + swap (below) — photos on the website must be WebP
- [ ] 6. Links:   fill the รูปภาพ column with the WebP ids, check no "#.jpg" is left
- [ ] 7. Report:  table code / name / category / price / photo count; list blank fields and why
```

## CSV format
Header (same as earlier exports):
`"รหัสสินค้า","ชื่อสินค้า","หมวดหมู่","แบรนด์","ราคาปกติ (บาท)","น้ำหนัก (กก.)","ยาว (ซม.)","กว้าง (ซม.)","สูง (ซม.)","รายละเอียดสินค้า","รูปภาพ"`
- ชื่อสินค้า = SML name_1. หมวดหมู่ = category of the most similar product already in the latest `test-results/products-TH_*.csv`.
- ราคา = the price the user gave (SML price_0 may differ — mention it, don't change it).
- รายละเอียดสินค้า = `<ul><li><strong>หัวข้อ</strong> ค่า</li>…</ul>`, Thai, only facts from the Lim source.
- รูปภาพ = `https://lh3.googleusercontent.com/d/<id>#.webp` joined by `, `.
- น้ำหนัก/ขนาด: only real values (catalogue, manual, box). `product-sheet/data/shipping-sizes.json` holds estimates — do not use unless the user agrees. Leave blank and say so.
- Write with PowerShell `[IO.File]::WriteAllLines(path, lines, (New-Object Text.UTF8Encoding $true))`; verify with `Import-Csv -Encoding utf8`.

## Bilingual (ทั้งสองภาษา)
The user wants **two separate files**: TH (above) + EN `test-results/products-EN_<date>_<name>.csv` with header
`"SKU","Product Name","Category","Brand","Regular Price (THB)","Weight (kg)","Length (cm)","Width (cm)","Height (cm)","Description","Images"`
(same as `products-EN_2026-12-03.csv`). A combined bilingual file is optional, only if asked:
File `test-results/products-bilingual_<date>_<name>.csv`, header as `products-bilingual-ALL_2026-12-03.csv`:
`"รหัสสินค้า / SKU","ชื่อสินค้า (TH)","Product Name (EN)","หมวดหมู่ (TH)","Category (EN)","แบรนด์ / Brand","ราคาปกติ (บาท) / Regular Price (THB)","น้ำหนัก (กก.) / Weight (kg)","ยาว (ซม.) / Length (cm)","กว้าง (ซม.) / Width (cm)","สูง (ซม.) / Height (cm)","รายละเอียดสินค้า (TH)","Product Description (EN)","รูปภาพ / Images"`
- EN name = brand first + model + short type. Category (EN) = the pair already used for that TH category in that file.
- EN description = same `<ul><li><strong>…</strong> …</li></ul>` bullets translated from the TH one — no extra specs.

## Photos → brand background → WebP
**Every photo must be on the brand podium background** (user rule) — never upload plain white photos for the website.
- Backgrounds `data/brand-bg/` (u1 MITSUMI, u2 NEW POWER, u3 PRO PLUS, u4 BEST); brand from SML.
- From the source PNG: `Add-Type -Path data\brand-bg\Comp6.cs -ReferencedAssemblies System.Drawing; [void][Comp6]::Run(src,bg,out.jpg,236)` (252 for white products). Name files `<code>-P<n>`. Build a contact sheet and look at every photo.
- Then ffmpeg → `.webp` in the Drive folder → drive-ids → apply (or `swap-webp.mjs <old-manifest> <new-manifest> --apply` to replace photos already on the product, same order).
- Photos that already have a designed background are never redone (see check-photos skill).
1. Manifest JSON must be **UTF-8 without BOM** (Out-File adds a BOM → node JSON.parse fails). Use `[IO.File]::WriteAllText(..., (New-Object Text.UTF8Encoding $false))`.
2. Prefer die-cut sets in `Y:\Graphics\Lim\PSD + PNG Die Cut Files\` (check file names: a "NEO-15" folder can hold NEO-12 files). Read the contact sheet before copying to Drive.
3. After `apply.mjs --apply`, convert each rendered JPG next to it in the Drive folder:
   `ffmpeg -loglevel error -y -i <out.jpg> -c:v libwebp -quality 85 <out.webp>` (ffmpeg is installed via winget; no cwebp/sharp).
   Write `test-results/<name>-webp-manifest.json` = `[{ code, src: <jpg out>, out: <webp out> }]`.
4. `node tools/product-images/drive-ids.mjs test-results/<name>-webp-manifest.json --save` — repeat (wait ~30 s) until 100 %.
5. `node tools/product-images/swap-webp.mjs <jpg-manifest> <webp-manifest>` then `--apply` — swaps the JPG ids for WebP ids in the dashboard + image-overrides.json (same order) and adds them to `product-sheet/data/webp-ids.json` (backs up all three to `data/backups/`).
6. Keep the JPG files on Drive (never delete). NAS backup (`backup.mjs`) is slow — offer it, don't run unasked.
