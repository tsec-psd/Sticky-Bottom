/*
 * State 形狀：
 *   {
 *     banners: [ { id, activeSlotIndex, accentColor, slots: [...] } ],  ← 一個分頁一條吸底圖
 *     activeBannerIndex: 0,
 *     library: [...]   ← 素材庫跨分頁共用，不必每個分頁各存一份
 *   }
 *
 * 所有「欄位層級」的 action（文字/icon/反白/位移）都只作用在目前分頁，
 * 由 updateActive() 統一處理，個別 case 不用自己找分頁。
 */
(function () {
  var TYPES = window.Actions.types;
  var MIN_SLOTS = 2;
  var MAX_SLOTS = 5;

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function createSlot(index) {
    return {
      id: "slot-" + index,
      type: "icon",
      text: "",
      iconId: null,
      offset: { x: 0, y: 0 },
    };
  }

  function resizeSlots(slots, count) {
    var next = slots.slice(0, count);
    for (var i = next.length; i < count; i++) {
      next.push(createSlot(i));
    }
    return next;
  }

  var bannerSeq = 0;

  function createBanner(slotCount) {
    bannerSeq++;
    return {
      id: "banner-" + bannerSeq,
      activeSlotIndex: 0,
      accentColor: "orange",
      slots: resizeSlots([], clamp(slotCount || MAX_SLOTS, MIN_SLOTS, MAX_SLOTS)),
    };
  }

  function findIconType(library, iconId) {
    for (var i = 0; i < library.length; i++) {
      if (library[i].id === iconId) return library[i].type;
    }
    return "icon";
  }

  function updateSlotAt(slots, index, updater) {
    return slots.map(function (slot, i) {
      return i === index ? updater(slot) : slot;
    });
  }

  // 只改目前分頁，其餘分頁維持同一個物件參考（undo 的快照才不會多複製）
  function updateActive(state, updater) {
    return Object.assign({}, state, {
      banners: state.banners.map(function (banner, i) {
        return i === state.activeBannerIndex ? updater(banner) : banner;
      }),
    });
  }

  function updateActiveSlot(state, index, updater) {
    return updateActive(state, function (banner) {
      return Object.assign({}, banner, {
        slots: updateSlotAt(banner.slots, index, updater),
      });
    });
  }

  window.INITIAL_STATE = {
    banners: [createBanner(MAX_SLOTS)],
    activeBannerIndex: 0,
    library: [],
    // 降取樣後補銳化。預設關閉：銳化過頭會在 58px 的 icon 邊緣留下白色光暈，
    // 該不該開要看實際素材，交給使用者自己判斷比較誠實。
    sharpen: false,
  };

  window.rootReducer = function (state, action) {
    state = state || window.INITIAL_STATE;

    switch (action.type) {
      case TYPES.SET_SLOT_COUNT: {
        var count = clamp(action.count, MIN_SLOTS, MAX_SLOTS);
        return updateActive(state, function (banner) {
          return Object.assign({}, banner, {
            slots: resizeSlots(banner.slots, count),
            activeSlotIndex: clamp(banner.activeSlotIndex, 0, count - 1),
          });
        });
      }

      case TYPES.SET_SLOT_TEXT: {
        // 不截斷。5 字是軟性建議，超過仍然存得進去，由 UI 用紅框警告（見 textLimit.js）
        return updateActiveSlot(state, action.index, function (slot) {
          return Object.assign({}, slot, { text: action.text || "" });
        });
      }

      case TYPES.SET_SLOT_ICON: {
        var iconType = findIconType(state.library, action.iconId);
        return updateActiveSlot(state, action.index, function (slot) {
          return Object.assign({}, slot, { iconId: action.iconId, type: iconType });
        });
      }

      case TYPES.SET_ACTIVE_SLOT: {
        return updateActive(state, function (banner) {
          return Object.assign({}, banner, {
            activeSlotIndex: clamp(action.index, 0, banner.slots.length - 1),
          });
        });
      }

      case TYPES.SET_SLOT_OFFSET: {
        return updateActiveSlot(state, action.index, function (slot) {
          return Object.assign({}, slot, { offset: action.offset });
        });
      }

      case TYPES.SET_ACCENT_COLOR: {
        return updateActive(state, function (banner) {
          return Object.assign({}, banner, { accentColor: action.color });
        });
      }

      // 全域渲染偏好，不走 updateActive——它不屬於任何一條分頁
      case TYPES.SET_SHARPEN: {
        return Object.assign({}, state, { sharpen: action.on });
      }

      /* ── 素材庫（跨分頁共用） ── */

      case TYPES.SET_LIBRARY: {
        return Object.assign({}, state, { library: action.icons });
      }

      case TYPES.ADD_LIBRARY_ICON: {
        return Object.assign({}, state, {
          library: state.library.concat([action.icon]),
        });
      }

      /* ── 分頁 ── */

      case TYPES.ADD_BANNER: {
        var added = state.banners.concat([createBanner(MAX_SLOTS)]);
        return Object.assign({}, state, {
          banners: added,
          activeBannerIndex: added.length - 1,
        });
      }

      case TYPES.REMOVE_BANNER: {
        if (state.banners.length <= 1) return state; // 至少留一個分頁
        var remaining = state.banners.filter(function (_, i) {
          return i !== action.index;
        });
        return Object.assign({}, state, {
          banners: remaining,
          activeBannerIndex: clamp(state.activeBannerIndex, 0, remaining.length - 1),
        });
      }

      case TYPES.SET_ACTIVE_BANNER: {
        return Object.assign({}, state, {
          activeBannerIndex: clamp(action.index, 0, state.banners.length - 1),
        });
      }

      case TYPES.SET_BANNERS: {
        if (!action.banners || !action.banners.length) return state;
        return Object.assign({}, state, {
          banners: action.banners,
          activeBannerIndex: clamp(action.activeIndex, 0, action.banners.length - 1),
        });
      }

      default:
        return state;
    }
  };

  window.SLOT_LIMITS = { MIN_SLOTS: MIN_SLOTS, MAX_SLOTS: MAX_SLOTS };
  window.BannerFactory = { create: createBanner, createSlot: createSlot, resizeSlots: resizeSlots };
})();
