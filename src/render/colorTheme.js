(function () {
  // 指定色號
  var ACCENT_COLORS = { orange: "#ee4d2d", red: "#d0011b" };
  var GRAY = "#848484";

  /*
   * 配色規則：
   *  - type "icon"：選取 → 橘/紅；未選取 → 灰 (#848484)。
   *  - type "logo"（廠商 LOGO）：不以紅/橘色覆蓋。選取 → 維持原始品牌色；
   *    未選取 → 整顆轉灰階（用 Konva 的 Grayscale 濾鏡，保留原本明暗層次，
   *    而不是塗成單一灰色）。下方文字則和一般 icon 一樣跟著切換橘/紅/灰。
   */
  function resolveSlotColor(slot, accentColor, isActive) {
    var activeHex = ACCENT_COLORS[accentColor] || ACCENT_COLORS.orange;
    return isActive ? activeHex : GRAY;
  }

  function recolorSvg(svgString, colorHex) {
    return svgString.split("currentColor").join(colorHex);
  }

  /*
   * 沒有寫 width/height、只有 viewBox 的 SVG，被當成 <img> 載入時在部分瀏覽器會拿不到
   * 正確的原始尺寸（變成 0 或預設 300x150），導致等比例縮放算錯。這裡依 viewBox 補上尺寸。
   */
  function ensureSvgSize(svgString) {
    if (/<svg[^>]*\swidth\s*=/.test(svgString)) return svgString;
    var m = svgString.match(
      /viewBox\s*=\s*["']\s*[\d.+-]+[\s,]+[\d.+-]+[\s,]+([\d.+-]+)[\s,]+([\d.+-]+)/
    );
    if (!m) return svgString;
    return svgString.replace(/<svg/, '<svg width="' + m[1] + '" height="' + m[2] + '"');
  }

  function svgToDataUri(svgString) {
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
  }

  // 向量 icon 若有寫 currentColor，就能直接用字串換色（品質最好、不需要濾鏡）
  function canRecolorViaSvg(icon) {
    return !!(icon.svg && icon.svg.indexOf("currentColor") >= 0);
  }

  // 上傳的點陣圖、或沒寫 currentColor 的 SVG，改用 Konva 的 RGB 濾鏡整片染色
  function needsTintFilter(icon) {
    return icon.type !== "logo" && !canRecolorViaSvg(icon);
  }

  function getIconSourceUri(icon, color) {
    if (icon.src) return icon.src; // 上傳的點陣圖（已經是 data URI）
    var svg = icon.svg;
    if (icon.type !== "logo" && canRecolorViaSvg(icon)) svg = recolorSvg(svg, color || GRAY);
    return svgToDataUri(ensureSvgSize(svg));
  }

  /*
   * 一般 icon（上傳的點陣圖、或沒寫 currentColor 的 SVG）的單色覆蓋。
   *
   * 為什麼不用 Konva 內建的 Konva.Filters.RGB：它的實作是
   *     data[i] = brightness * red
   * 會把目標色乘上原圖亮度，所以原圖深的地方變成深橘、亮的地方變成亮橘——
   * 結果是「一層帶明暗的橘」而不是單色，這正是先前上傳 icon 看起來不對的原因。
   *
   * 這裡直接把每個不透明像素的 RGB 設成目標色本身，只保留 alpha，
   * 得到乾淨的單色剪影。邊緣的半透明像素同樣只換顏色不動 alpha，所以不會有鋸齒。
   *
   * 注意：既然是單色覆蓋，上傳的圖若把鏤空處畫成「不透明的白色」，那些白色也會一起被染色。
   * 要保留鏤空效果，鏤空處必須是真正的透明像素。
   */
  function createSolidTintFilter(hex) {
    var c = hexToRgb(hex || GRAY);
    return function solidTintFilter(imageData) {
      var d = imageData.data;
      for (var i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        d[i] = c.r;
        d[i + 1] = c.g;
        d[i + 2] = c.b;
      }
    };
  }

  var LOGO_GRAY_SPREAD = 0.4;
  var LOGO_WHITE_TOLERANCE = 16; // 離純白多近算「背景白」（0 = 只有純白）

  // 離純白多遠：純白 = 0。用 min 通道而不是亮度，只要任一通道明顯低於 255 就不算白。
  function whiteDistance(r, g, b) {
    var m = r < g ? r : g;
    if (b < m) m = b;
    return 255 - m;
  }

  function luminance(r, g, b) {
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  /*
   * 廠商 LOGO 未選取時的置灰處理。
   *
   * 【錨點在最深處，不是中間】
   * 之前是「以 #848484 為中間調」，所以只要 LOGO 有明暗差異，最深的地方必然比 #848484
   * 更深（實測 #4f4f4f），黑色 LOGO 看起來就比旁邊的灰 icon 重。
   * 改成把最深的像素錨在精確的 #848484，其餘明暗一律往「亮」的方向展開
   *（預設 +40% → 最亮 #b9b9b9）。這樣整顆 LOGO 永遠不會有比規範灰更深的像素。
   *
   * 【白色不參與，也不著色】
   * 沒去背的 LOGO 帶著一整片白底。白色若一起計入量測，會把亮度範圍撐到滿，
   * LOGO 真正的內容被壓縮在一小段裡——這才是黑色 LOGO 顯得又深又平的主因。
   * 所以夠白的像素：(1) 不列入 min/max 量測，(2) 直接維持純白不著色。
   * 公版底本來就是白的，維持白等同隱形，效果跟去背過一樣。
   *
   * 例外：整顆 LOGO 都是白的（沒有任何非白內容）就不能跳過白色，
   * 否則整張圖會消失。這種情況退回「全部像素都算內容」。
   */
  function createLogoGrayFilter(baseHex, spread) {
    var base = hexToRgb(baseHex || GRAY);
    var amount = typeof spread === "number" ? spread : LOGO_GRAY_SPREAD;

    return function logoGrayFilter(imageData) {
      var d = imageData.data;
      var i, lum;
      var minL = 1;
      var maxL = 0;
      var contentCount = 0;

      // 第一遍：只量「不透明且非白」的像素，找出 LOGO 內容實際用到的亮度範圍
      for (i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 8) continue;
        if (whiteDistance(d[i], d[i + 1], d[i + 2]) <= LOGO_WHITE_TOLERANCE) continue;
        lum = luminance(d[i], d[i + 1], d[i + 2]);
        if (lum < minL) minL = lum;
        if (lum > maxL) maxL = lum;
        contentCount++;
      }

      // 全白 LOGO：沒有非白內容可量，退回把白色也當內容，否則整張會被抹成白的
      var skipWhite = contentCount > 0;
      if (!skipWhite) {
        minL = 1;
        maxL = 0;
        for (i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 8) continue;
          lum = luminance(d[i], d[i + 1], d[i + 2]);
          if (lum < minL) minL = lum;
          if (lum > maxL) maxL = lum;
        }
      }

      var range = maxL - minL;

      // 第二遍：最深 → 精確的 base，往亮的方向展開到 base * (1 + amount)
      for (i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 8) continue;

        if (skipWhite && whiteDistance(d[i], d[i + 1], d[i + 2]) <= LOGO_WHITE_TOLERANCE) {
          d[i] = 255;
          d[i + 1] = 255;
          d[i + 2] = 255;
          continue;
        }

        lum = luminance(d[i], d[i + 1], d[i + 2]);
        // 單色 LOGO（整張亮度一樣）沒有範圍可攤開，t = 0 → 精確落在 #848484
        var t = range > 0.004 ? (lum - minL) / range : 0;
        var f = 1 + t * amount;
        d[i] = Math.max(0, Math.min(255, Math.round(base.r * f)));
        d[i + 1] = Math.max(0, Math.min(255, Math.round(base.g * f)));
        d[i + 2] = Math.max(0, Math.min(255, Math.round(base.b * f)));
      }
    };
  }

  /*
   * 降取樣後補銳化（unsharp mask）——就是 PS「環迴增值法（更銳利）」在做的事。
   *
   * 兩個實作上的關鍵，寫錯任何一個都會讓這個濾鏡完全無效：
   *
   * 1. 半徑必須跟著快取倍率放大。濾鏡是在超取樣的快取上跑的（見 canvas.js 的
   *    filterCacheRatio），在 3 倍快取上用半徑 1，等於在輸出解析度上用半徑 1/3，
   *    縮回 1200x150 時整個被平均掉——量起來會像什麼都沒做。
   * 2. alpha 也要銳化。單色覆蓋過的 icon 每個不透明像素 RGB 完全相同，
   *    形狀全部存在 alpha 通道；只銳化 RGB 對它一點作用都沒有。
   *
   * amount 是 0 = 不變、1 = 標準強度。過大會在邊緣產生白色光暈（halo），
   * 在 58px 的 icon 上非常明顯，所以預設值取得保守。
   */
  var SHARPEN_AMOUNT = 0.55;

  function clampIndex(v, max) {
    return v < 0 ? 0 : v > max ? max : v;
  }

  // 可分離盒狀模糊：水平一趟 + 垂直一趟，用移動總和，成本與半徑無關
  function boxBlur(src, out, w, h, r) {
    var win = r * 2 + 1;
    var mid = new Float32Array(src.length);
    var x, y, c, k, i, sum;

    for (y = 0; y < h; y++) {
      for (c = 0; c < 4; c++) {
        sum = 0;
        for (k = -r; k <= r; k++) sum += src[(y * w + clampIndex(k, w - 1)) * 4 + c];
        for (x = 0; x < w; x++) {
          mid[(y * w + x) * 4 + c] = sum / win;
          sum += src[(y * w + clampIndex(x + r + 1, w - 1)) * 4 + c]
               - src[(y * w + clampIndex(x - r, w - 1)) * 4 + c];
        }
      }
    }
    for (x = 0; x < w; x++) {
      for (c = 0; c < 4; c++) {
        sum = 0;
        for (k = -r; k <= r; k++) sum += mid[(clampIndex(k, h - 1) * w + x) * 4 + c];
        for (y = 0; y < h; y++) {
          out[(y * w + x) * 4 + c] = sum / win;
          sum += mid[(clampIndex(y + r + 1, h - 1) * w + x) * 4 + c]
               - mid[(clampIndex(y - r, h - 1) * w + x) * 4 + c];
        }
      }
    }
  }

  function createSharpenFilter(amount, cacheRatio) {
    var amt = amount == null ? SHARPEN_AMOUNT : amount;
    var radius = Math.max(1, Math.round(cacheRatio || 1));
    return function sharpenFilter(imageData) {
      var w = imageData.width;
      var h = imageData.height;
      if (w < 3 || h < 3) return;
      var d = imageData.data;
      var orig = new Float32Array(d);
      var blur = new Float32Array(d.length);
      boxBlur(orig, blur, w, h, radius);
      for (var i = 0; i < d.length; i++) {
        var v = orig[i] + amt * (orig[i] - blur[i]);
        d[i] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    };
  }

  function hexToRgb(hex) {
    var h = (hex || "#000000").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return {
      r: parseInt(h.substring(0, 2), 16),
      g: parseInt(h.substring(2, 4), 16),
      b: parseInt(h.substring(4, 6), 16),
    };
  }

  window.ColorTheme = {
    ACCENT_COLORS: ACCENT_COLORS,
    GRAY: GRAY,
    LOGO_GRAY_SPREAD: LOGO_GRAY_SPREAD,
    LOGO_WHITE_TOLERANCE: LOGO_WHITE_TOLERANCE,
    SHARPEN_AMOUNT: SHARPEN_AMOUNT,
    createLogoGrayFilter: createLogoGrayFilter,
    createSolidTintFilter: createSolidTintFilter,
    createSharpenFilter: createSharpenFilter,
    resolveSlotColor: resolveSlotColor,
    recolorSvg: recolorSvg,
    ensureSvgSize: ensureSvgSize,
    svgToDataUri: svgToDataUri,
    canRecolorViaSvg: canRecolorViaSvg,
    needsTintFilter: needsTintFilter,
    getIconSourceUri: getIconSourceUri,
    hexToRgb: hexToRgb,
  };
})();
