(function () {
  var cache = {};
  var failures = [];

  /*
   * 用 data: URI 載入圖片（而不是相對路徑檔案），這樣即使整個工具是用 file:// 雙擊開啟，
   * 畫到 canvas 上也不會被判定為 tainted，之後的批次匯出（stage.toDataURL）才能正常運作。
   *
   * onerror 一定要處理：載不進來的圖（最常見是 SVG 少了 xmlns，瀏覽器會直接拒絕）
   * 若只掛 onload，callback 永遠不會被呼叫——匯出那邊的 Promise.all 就會永久卡住，
   * 使用者看到的是一個轉不完的「匯出中…」，完全沒有錯誤訊息。
   * 失敗時一律用 null 回呼，讓上層自己決定要跳過還是報錯。
   */
  function loadImage(dataUri, callback) {
    var entry = cache[dataUri];
    if (entry) {
      if (entry.loaded) callback(entry.img);
      else entry.callbacks.push(callback);
      return;
    }

    entry = { loaded: false, img: null, callbacks: [callback] };
    cache[dataUri] = entry;

    function settle(img) {
      entry.loaded = true;
      entry.img = img;
      var callbacks = entry.callbacks;
      entry.callbacks = [];
      callbacks.forEach(function (cb) {
        cb(img);
      });
    }

    var img = new Image();
    img.onload = function () { settle(img); };
    img.onerror = function () {
      // 記下來（而不是靜靜跳過），匯出前才有辦法擋下「缺圖的成品」
      if (failures.indexOf(dataUri) < 0) failures.push(dataUri);
      settle(null);
    };
    img.src = dataUri;
  }

  function hasFailed(dataUri) {
    return failures.indexOf(dataUri) >= 0;
  }

  window.IconImageCache = {
    loadImage: loadImage,
    hasFailed: hasFailed,
    failureCount: function () { return failures.length; },
  };
})();
