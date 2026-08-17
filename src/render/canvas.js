(function () {
  var ColorTheme = window.ColorTheme;
  var IconImageCache = window.IconImageCache;
  var LayoutEngine = window.LayoutEngine;
  var renderGeneration = 0;

  /*
   * 空欄位在畫面上顯示的預覽假字。
   *
   * 「文字5字內」依規則剛好是 4.5 字（中文 4 + 數字 0.5），正好示範上限寬度不會超框。
   *
   * 【鐵律】假字只在畫面預覽出現，匯出時一定不能畫。
   * 匯出走的是同一個 render()，靠 isPreview 參數區分：畫面上的 stage 傳 true，
   * exportBatch 的離屏 stage 不傳（undefined → falsy），所以匯出的 PNG 永遠只有真實輸入的文字。
   */
  var PREVIEW_TEXT = "文字5字內";
  var PREVIEW_ICON_TEXT = "未選圖";
  var PREVIEW_OPACITY = 0.3;

  /*
   * 濾鏡快取的解析度倍率。
   *
   * Konva 要套濾鏡就必須先 node.cache() 把節點光柵化，濾鏡是跑在那張快取點陣圖上的。
   * 原本呼叫 cache() 沒帶參數，快取就等於 devicePixelRatio；在 100% 縮放的螢幕（DPR 1）
   * 上那是 1:1，但 icon 的擺放座標是 centerX - w/2 這種小數，快取邊界落在半個像素上，
   * 畫回畫布時被重新取樣——實測邊緣陡度掉 12%，而且只有走濾鏡的上傳圖與 LOGO 會掉，
   * 內建 currentColor 的 icon 走字串換色不經過快取，所以完全不受影響。
   * 這正是「只有上傳的看起來糊」的成因。
   *
   * 超取樣 3 倍量測回到與無濾鏡路徑打平（-1%~0%）。倍率還要再乘上目前的畫面縮放，
   * 否則放大檢視時看到的是被放大的快取點陣圖，等於白做。
   */
  var CACHE_SUPERSAMPLE = 3;
  var CACHE_RATIO_MAX = 12;
  var FILTERED_NAME = "filtered-icon";

  function filterCacheRatio(layer) {
    var stage = layer.getStage ? layer.getStage() : null;
    // 匯出用的離屏 stage 沒有縮放，這裡自然拿到 1
    var zoom = stage ? Math.abs(stage.scaleX() || 1) : 1;
    var dpr = window.devicePixelRatio || 1;
    return Math.min(CACHE_RATIO_MAX, Math.max(1, zoom) * dpr * CACHE_SUPERSAMPLE);
  }

  /*
   * 縮放後把已經存在的濾鏡快取用新倍率重做一次。
   * 不整層重繪是刻意的——重繪會重新觸發所有 icon 的非同步載入，滾輪縮放時會閃爍。
   */
  function recacheFilters(layer) {
    var ratio = filterCacheRatio(layer);
    layer.find("." + FILTERED_NAME).forEach(function (node) {
      node.cache({ pixelRatio: ratio });
    });
    layer.batchDraw();
  }

  function findLibraryIcon(library, iconId) {
    for (var i = 0; i < library.length; i++) {
      if (library[i].id === iconId) return library[i];
    }
    return null;
  }

  /*
   * 畫布範圍指示框。
   *
   * 可縮放之後 stage 不再等於 1200x150（它現在是整個檢視區），所以原本靠
   * #konva-container 的 CSS box-shadow 標出畫布邊界的做法失效了——那條線會框住整個檢視區。
   * 改成畫進場景裡，才會跟著縮放與平移一起動。
   *
   * 上方 20px 是透明區，底色與工作區同為 #848484，沒有這條線就看不出圖的實際範圍。
   * 只在預覽畫，匯出的 PNG 絕對不能有這條線。
   */
  function drawArtboard(layer) {
    var L = window.LAYOUT;
    layer.add(
      new Konva.Rect({
        x: 0,
        y: 0,
        width: L.canvasWidth,
        height: L.canvasHeight,
        fill: "#848484",
        stroke: "rgba(0,0,0,.45)",
        strokeWidth: 1,
        // 邊框粗細不隨縮放變化，放大到 800% 時才不會變成一條粗黑帶
        strokeScaleEnabled: false,
        listening: false,
      })
    );
  }

  function drawWhiteBlock(layer) {
    var L = window.LAYOUT;
    layer.add(
      new Konva.Rect({
        x: 0,
        y: LayoutEngine.whiteTop(),
        width: L.canvasWidth,
        height: L.whiteBlockHeight,
        fill: "#ffffff",
      })
    );
  }

  /*
   * 沒選 icon 時的虛線提示框。這整塊（含框線）都只在畫面預覽出現——
   * 匯出時若把虛線框畫進 PNG，交出去的就是一張帶著空框的廢圖。
   */
  function drawPlaceholderIcon(group, slotLayout, isActive, color, isPreview) {
    var L = window.LAYOUT;
    if (!isPreview) return;

    group.add(
      new Konva.Rect({
        x: slotLayout.iconX,
        y: slotLayout.iconY,
        width: slotLayout.iconBoxWidth,
        height: slotLayout.iconBoxHeight,
        fill: isActive ? color + "22" : "#eeeeee",
        stroke: isActive ? color : "#cccccc",
        strokeWidth: 1,
        dash: [4, 3],
        cornerRadius: 4,
      })
    );

    group.add(
      new Konva.Text({
        x: slotLayout.iconX,
        y: slotLayout.iconY,
        width: slotLayout.iconBoxWidth,
        height: slotLayout.iconBoxHeight,
        align: "center",
        verticalAlign: "middle",
        text: PREVIEW_ICON_TEXT,
        fontSize: 13,
        fontFamily: L.fontFamily,
        fill: isActive ? color : "#8f8f8f",
        opacity: 0.6,
        listening: false,
      })
    );
  }

  /*
   * 等比例縮放塞進 107x58 的框內（contain，不拉伸變形），再於框內置中。
   */
  function fitIntoBox(naturalWidth, naturalHeight, slotLayout) {
    var natW = naturalWidth || 1;
    var natH = naturalHeight || 1;
    var scale = Math.min(slotLayout.iconBoxWidth / natW, slotLayout.iconBoxHeight / natH);
    var w = natW * scale;
    var h = natH * scale;
    return {
      x: slotLayout.centerX - w / 2,
      y: slotLayout.iconY + (slotLayout.iconBoxHeight - h) / 2,
      width: w,
      height: h,
    };
  }

  function drawLibraryIcon(group, slotLayout, libraryIcon, color, isActive, layer, generation, isPreview, sharpen) {
    var dataUri = ColorTheme.getIconSourceUri(libraryIcon, color);

    IconImageCache.loadImage(dataUri, function (img) {
      // 圖片是非同步載入，載完時使用者可能已經切到別的模板/顆數，原本的 group 早就被銷毀。
      // （Konva 9 的 Node 沒有 isDestroyed()，只能靠自己的世代計數器判斷。）
      if (generation !== renderGeneration) return;

      // 圖檔載不進來（例如 SVG 少了 xmlns）。畫面上退回虛線框，讓人看得出這一格有問題；
      // 匯出那條路徑會在 exportBatch 直接擋下來，不會交出缺圖的成品。
      if (!img) {
        drawPlaceholderIcon(group, slotLayout, isActive, color, isPreview);
        layer.draw();
        return;
      }

      var box = fitIntoBox(img.naturalWidth || img.width, img.naturalHeight || img.height, slotLayout);
      var node = new Konva.Image({
        image: img,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      });
      group.add(node);

      var filters = [];
      if (libraryIcon.type === "logo") {
        /*
         * 廠商 LOGO 不套紅/橘。未選取時做單色調映射（不是標準灰階，也不是純色填滿）——
         * 主色調精確落在 #848484，同時保留明暗結構讓人看得出 LOGO 內容。
         * 詳見 colorTheme.js 的 createLogoGrayFilter()。
         */
        if (!isActive) filters.push(ColorTheme.createLogoGrayFilter());
      } else if (ColorTheme.needsTintFilter(libraryIcon)) {
        /*
         * 點陣圖 icon（或沒寫 currentColor 的 SVG）做單色覆蓋。
         * 不用 Konva.Filters.RGB——那個會乘上原圖亮度，染出來是帶明暗的橘而不是單色。
         */
        filters.push(ColorTheme.createSolidTintFilter(color));
      }

      var ratio = filterCacheRatio(layer);
      // 銳化一定要排在最後：單色覆蓋會把 RGB 抹平，先銳化等於白銳化
      if (sharpen) filters.push(ColorTheme.createSharpenFilter(null, ratio));

      if (filters.length) {
        node.name(FILTERED_NAME); // 縮放後 recacheFilters() 靠這個名字找回來重做快取
        node.cache({ pixelRatio: ratio });
        node.filters(filters);
      }

      layer.draw();
    });
  }

  // opts = { isPreview, sharpen, onDragEnd, generation }：整次繪製共用的旗標，
  // 不再一顆一顆往下傳參數（原本已經到 10 個位置參數，加一個就沒人記得住順序）
  function drawSlot(layer, slotState, slotLayout, isActive, accentColor, library, index, opts) {
    var isPreview = opts.isPreview;
    var onDragEnd = opts.onDragEnd;
    var generation = opts.generation;
    var L = window.LAYOUT;
    var offset = slotState.offset || { x: 0, y: 0 };
    var group = new Konva.Group({
      x: offset.x,
      y: offset.y,
      name: "slot-group",
      draggable: !!onDragEnd,
    });

    if (onDragEnd) {
      group.on("dragend", function () {
        var pos = group.position();
        onDragEnd(index, { x: pos.x, y: pos.y });
      });
    }

    var libraryIcon = slotState.iconId ? findLibraryIcon(library, slotState.iconId) : null;
    var color = ColorTheme.resolveSlotColor(slotState, accentColor, isActive);

    if (libraryIcon) {
      drawLibraryIcon(group, slotLayout, libraryIcon, color, isActive, layer, generation, isPreview, opts.sharpen);
    } else {
      drawPlaceholderIcon(group, slotLayout, isActive, color, isPreview);
    }

    // 有輸入就畫真實文字；沒輸入時只有預覽模式會畫半透明假字，匯出一律留空
    var hasText = !!slotState.text;
    var textToDraw = hasText ? slotState.text : isPreview ? PREVIEW_TEXT : "";

    /*
     * 超過 5 字不再截斷，所以文字有可能比這一格寬。這裡有兩個 Konva 的坑：
     *
     *  1. 預設 wrap:"word" 會換行，第二行會撐出這個垂直置中的固定高度框、往上撞到 icon。
     *  2. 改成 wrap:"none" 但仍給固定 width 的話，Konva 會把超出寬度的字「直接切掉」
     *     ——實測 14 字的文案只量到 176px（剛好塞進 180px 的框），字是被無聲砍掉的。
     *     那等於畫面上看起來沒超字，但實際上少了字，比換行更糟。
     *
     * 所以乾脆不給 width（Konva 視為 auto，不換行也不切字），自己算置中位置。
     * 文字會單行往左右溢出、逼近甚至碰到隔壁格——那正是「超字了」該有的樣子。
     */
    var textNode = new Konva.Text({
      y: slotLayout.textY,
      height: slotLayout.textHeight,
      verticalAlign: "middle",
      text: textToDraw,
      fontSize: L.fontSize,
      fontStyle: L.fontWeight,
      fontFamily: L.fontFamily,
      fill: color,
      opacity: hasText ? 1 : PREVIEW_OPACITY,
    });
    textNode.x(slotLayout.centerX - textNode.width() / 2);
    group.add(textNode);

    return group;
  }

  function render(layer, state, onSlotDragEnd, isPreview) {
    renderGeneration++;
    var opts = {
      generation: renderGeneration,
      onDragEnd: onSlotDragEnd,
      isPreview: isPreview,
      // 銳化是全域渲染偏好，預覽與匯出走同一個值，所見即所得
      sharpen: !!state.sharpen,
    };

    layer.destroyChildren();
    if (isPreview) drawArtboard(layer);
    drawWhiteBlock(layer);

    state.slots.forEach(function (slot, index) {
      var slotLayout = LayoutEngine.getSlotLayout(state.slots.length, index);
      if (!slotLayout) return;
      var isActive = index === state.activeSlotIndex;
      layer.add(
        drawSlot(layer, slot, slotLayout, isActive, state.accentColor, state.library, index, opts)
      );
    });

    layer.draw();
  }

  window.CanvasRenderer = {
    /*
     * 給批次匯出用：對任一 layer + 任一(可能是假想的) state 重畫一次，不依賴 store 訂閱。
     * 這裡刻意不傳 isPreview，匯出的圖才不會出現預覽假字與空 icon 虛線框。
     */
    renderToLayer: render,

    // 縮放之後用新倍率重做濾鏡快取（給 Viewport 呼叫）
    recacheFilters: function (stage) {
      stage.getLayers().forEach(recacheFilters);
    },

    mount: function (containerId, store, Actions, onScaleChange) {
      var container = document.getElementById(containerId);
      /*
       * stage 的尺寸是「檢視區」而不是「畫布」。
       * 可縮放之後兩者必須分開：stage 若還是 1200x150，放大後超出的部分會直接被裁掉。
       * 畫布本身的 1200x150 範圍改由 drawArtboard() 畫在場景裡。
       */
      var stage = new Konva.Stage({
        container: containerId,
        width: container.clientWidth,
        height: container.clientHeight,
      });
      var layer = new Konva.Layer();
      stage.add(layer);

      var viewport = window.Viewport.attach(stage, container, onScaleChange);

      function onSlotDragEnd(index, offset) {
        store.dispatch(Actions.setSlotOffset(index, offset));
      }

      // 畫面上畫的永遠是「目前分頁」那一條；render() 本身不知道分頁的存在
      function draw(state) {
        render(layer, window.Selectors.viewState(state), onSlotDragEnd, true);
      }

      // 畫面上的 stage 才是預覽模式（會畫假字）
      store.subscribe(draw);
      draw(store.getState());
      // 檢視區尺寸的後續同步由 Viewport 的 ResizeObserver 負責（面板排版完會再校正一次）
      viewport.fit();

      return { stage: stage, layer: layer, viewport: viewport };
    },
  };
})();
