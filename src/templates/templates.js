/*
 * 版位規格（依 PS 公版實際數值）。
 *
 * 畫布 1200x150：
 *   - 上方 20px 為透明像素（匯出的 PNG 這一段是透明的，不是白的）
 *   - 下方 1200x130 白底齊下擺放
 *   - icon 距白底上緣 10px，icon 框 107x58（等比例縮放塞進框內，不拉伸變形）
 *   - icon 下緣到文字 14px，文字下緣距白底下緣 20px → 文字帶剛好 28px 高
 *   - icon 與文字各自水平置中、視為一個整體
 *   - 每顆之間間距 > 60px，依顆數自動等距
 *
 * 故意用 .js（window.XXX = {...}）而不是純 .json，因為瀏覽器在 file:// 下用 fetch()
 * 讀本機 JSON 會被 CORS 擋掉，用 <script> 標籤載入則完全不受影響。內容本身仍是單純資料。
 */
window.LAYOUT = {
  canvasWidth: 1200,
  canvasHeight: 150,
  whiteBlockHeight: 130,

  iconBoxWidth: 107,
  iconBoxHeight: 58,
  iconTopFromWhiteTop: 10,
  iconToTextGap: 14,
  textBottomFromWhiteBottom: 20,

  minUnitGap: 60,
  maxTextWidth: 200,

  fontSize: 22,
  // Konva 會把 fontStyle 直接放進 canvas 的 font 字串，所以這裡放數字字重（medium = 500）。
  fontWeight: "500",
  // 專案指定字體，由 render/fontLoader.js 以 FontFace API 預載後才會開始繪製。
  // 這裡刻意不寫任何後備字體：依規範嚴禁用預設字體替代，缺字要看得出來而不是悄悄換字體。
  fontFamily: "ShopeeNotoSansContent",
};

/*
 * 各顆數的水平中心點：1200 寬等分，中心點 = 1200 * (i + 0.5) / N。
 * 最小的一組（5顆）中心點間距 240px、扣掉 icon 框 107px 後仍有 133px 淨間距，滿足 >60px。
 * 若之後 PS 公版要改成非等距，直接改這裡的數字即可。
 */
window.TEMPLATES = {
  2: { centers: [300, 900] },
  3: { centers: [200, 600, 1000] },
  4: { centers: [150, 450, 750, 1050] },
  5: { centers: [120, 360, 600, 840, 1080] },
};

(function () {
  var L = window.LAYOUT;

  // 白底區塊的上緣 y 座標（= 上方透明像素的高度）
  function whiteTop() {
    return L.canvasHeight - L.whiteBlockHeight;
  }

  function getSlotLayout(slotCount, index) {
    var template = window.TEMPLATES[String(slotCount)];
    if (!template) return null;
    var centerX = template.centers[index];
    if (centerX == null) return null;

    var iconY = whiteTop() + L.iconTopFromWhiteTop;
    var textTop = iconY + L.iconBoxHeight + L.iconToTextGap;
    var textBottom = L.canvasHeight - L.textBottomFromWhiteBottom;

    // 文字框寬度不能大到讓相鄰兩顆的間距小於 minUnitGap
    var textWidth = Math.min(L.canvasWidth / slotCount - L.minUnitGap, L.maxTextWidth);

    return {
      centerX: centerX,
      iconX: centerX - L.iconBoxWidth / 2,
      iconY: iconY,
      iconBoxWidth: L.iconBoxWidth,
      iconBoxHeight: L.iconBoxHeight,
      textX: centerX - textWidth / 2,
      textY: textTop,
      textWidth: textWidth,
      textHeight: textBottom - textTop,
    };
  }

  window.LayoutEngine = { getSlotLayout: getSlotLayout, whiteTop: whiteTop };
})();
