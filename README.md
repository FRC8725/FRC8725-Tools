# Team 8725 皮帶與齒輪工具

HTD-5M 時規皮帶與齒輪工具：找惰輪位置、算皮帶長度、齒輪比計算，以及實驗中的相機齒數計數器。
純前端、沒有後端與登入，遵守 [FRC8725-Website-Design-Docs](https://github.com/FRC8725/FRC8725-Website-Design-Docs) 的設計與前端規範。

## 結構

```text
index.html            HTML 外殼（skip link、側欄導覽、頁首、工作檯）
styles/fonts.css      共用：@font-face            ← 與 Design-Docs 逐字元相同
styles/tokens.css     共用：設計 token            ← 與 Design-Docs 逐字元相同
styles/base.css       共用：元件層                ← 與 Design-Docs 逐字元相同
styles/theme-light.css 白色主題（本工具專用，規範例外，說明見檔案開頭）
styles/app.css        產品層：只放本工具的領域元件，不寫色碼
src/app.js            計算、畫布、相機辨識與事件
src/i18n.js           中／英文字典
src/ui/               共用：dom / toast / dialog  ← 與 Design-Docs 逐字元相同
assets/               共用字型、圖示、Logo         ← 與 Design-Docs 逐字元相同
```

## 本機執行

`src/` 使用 ES modules，直接雙擊 `index.html`（file://）無法載入，請用任何靜態伺服器開啟，例如：

```bash
python3 -m http.server 8000
# 打開 http://localhost:8000
```

## 一致性檢查

```bash
DS=<path-to>/FRC8725-Website-Design-Docs/design-system
diff styles/tokens.css $DS/tokens/tokens.css
diff styles/base.css   $DS/base/base.css
diff styles/fonts.css  $DS/assets/fonts/fonts.css
diff -r assets/icons   $DS/assets/icons
grep -nE "#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(" styles/app.css   # 應無輸出
```

## 多輪皮帶系統（#/multi）

- `src/multi-core.js`：純計算（可在 Node 測試）。皮帶節線長 = 相鄰節圓公切線 + 各輪包覆弧長；
  光面惰輪壓齒面 Dp = D + 2(a + ht)，壓背面 Dp = D + 2(H − a − ht)（Autodesk Inventor）。
  HTD-5M：ht 2.06、a(PLD) 0.5715、H 3.8 mm（MISUMI）。嚙合齒數 ≥ 6（Gates）。
- `src/multi.js`：表單、畫布與結果。
