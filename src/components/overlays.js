// ---------------- Overlays: the stack Back closes, and sheets on a phone (v3.206.1, item 237) ----------------
//
// Which overlay Back and Escape close (pushActiveOverlay / requestCloseActiveOverlay), the header's height for
// sticky sections and dragging a sheet closed on a phone.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { requestCloseActiveOverlay, overlayOpen, handleModalHistory } from "../lib/overlaystack.js";

// ---------------- Page-header ⋯ menus ----------------
// One delegated handler for all four (Income, Expenses, Properties, Assets). The menu is a
// sibling of its own button inside .page-overflow, so "which menu?" is answered by walking up
// from the click rather than by an id per page.
function closeAllOverflowMenus(except, restoreFocus){
  document.querySelectorAll(".page-overflow").forEach(function(wrap){
    if(wrap === except) return;
    var menu = wrap.querySelector("[data-overflow-menu]");
    var btn = wrap.querySelector("[data-overflow-toggle]");
    var returnFocus = menu && !menu.hidden && (restoreFocus || menu.contains(document.activeElement));
    if(menu) menu.hidden = true;
    if(btn) btn.setAttribute("aria-expanded", "false");
    if(returnFocus && btn) btn.focus();
  });
}

// Some mobile browsers resize only the visual viewport for the keyboard. Their fixed sheets
// still use layout-viewport coordinates, so expose the visible height and the covered edges.
function wireSheetViewport(){
  const viewport = window.visualViewport;
  if(!viewport) return;
  const phone = window.matchMedia("(max-width: 880px)");
  const root = document.documentElement;
  let pending = false, wasClipped = false, lastTop = viewport.offsetTop, lastHeight = viewport.height;
  function fit(){
    pending = false;
    const height = viewport.height, top = viewport.offsetTop;
    const atPageScale = Math.abs(viewport.scale - 1) < .01;
    const clipped = phone.matches && atPageScale && root.clientHeight - height > 1;
    if(clipped){
      root.style.setProperty("--sheet-visible-height", height + "px");
      root.style.setProperty("--sheet-covered-top", Math.max(0, top) + "px");
      root.style.setProperty("--sheet-covered-bottom", Math.max(0, root.clientHeight - top - height) + "px");
    } else if(wasClipped){
      root.style.removeProperty("--sheet-visible-height");
      root.style.removeProperty("--sheet-covered-top");
      root.style.removeProperty("--sheet-covered-bottom");
    }
    const lessRoom = height < lastHeight || (clipped && top !== lastTop);
    lastHeight = height; lastTop = top; wasClipped = clipped;
    if(!lessRoom || !phone.matches || !atPageScale) return;
    const field = document.activeElement;
    const panel = field?.matches("input, textarea") &&
      field.closest(".review-panel, .m-row.open, .app-dialog, .add-flow, .scen-override-panel, .lock-card");
    if(!panel) return;
    // Measure the sheet where it settles. If the keyboard opens during the slide,
    // scrolling against the translated bounds can leave the field above the sheet.
    const entrance = panel.getAnimations?.().find(animation => animation.animationName === "sheetUp");
    if(entrance && entrance.playState !== "finished") entrance.finish();
    const box = panel.getBoundingClientRect(), rect = field.getBoundingClientRect();
    const header = panel.matches(".m-row.open") ? panel.querySelector(".m-row-summary") : null;
    const above = Math.max(box.top, top, header?.getBoundingClientRect().bottom || 0) + 4;
    const below = Math.min(box.bottom, top + height) - 4;
    if(rect.top < above) panel.scrollTop += rect.top - above;
    else if(rect.bottom > below) panel.scrollTop += rect.bottom - below;
  }
  function schedule(){
    if(pending) return;
    pending = true;
    requestAnimationFrame(fit);
  }
  viewport.addEventListener("resize", schedule, { passive:true });
  viewport.addEventListener("scroll", schedule, { passive:true });
  window.addEventListener("resize", schedule, { passive:true });
  schedule();
}

export function wirePhoneSheets(){
  wireSheetViewport();
  // v3.167.0 (item 197): an open section's header sticks under the page header on a phone, which
  // changes height as it goes slim — so its height is kept as --topbar-h.
  (function(){
    var bar = document.querySelector(".app-topbar");
    if(!bar || typeof ResizeObserver === "undefined") return;
    // The border box: going slim changes the header's padding as well as its content, and a content-box observer
    // misses the padding — it kept the height from partway through, leaving a strip where the page showed
    // through between the header and a section header pinned under it (Edit scenario's, an open ledger's).
    var set = function(){ document.documentElement.style.setProperty("--topbar-h", bar.offsetHeight + "px"); };
    new ResizeObserver(set).observe(bar, { box: "border-box" });
    bar.addEventListener("transitionend", set);
  })();  // v3.167.0 (item 197): on a phone, a sheet (a row's editor, any dialog) closes by dragging it down
  // by its top — past 110px, or a quick flick. It follows the finger while dragged and springs back
  // when let go short. Closing goes through the same path as ✕ and the back button.
  (function(){
    var phone = window.matchMedia("(max-width: 880px)"), drag = null;
    function closeSheet(sheet){
      if(overlayOpen()){ requestCloseActiveOverlay(); return; }
      var x = sheet.querySelector('.review-head [aria-label="Close"], .review-head .icon-btn');
      if(x) x.click();
    }
    document.addEventListener("touchstart", function(e){
      if(!phone.matches || e.touches.length !== 1) return;
      var head = e.target.closest(".review-backdrop > .review-panel > .review-head, .m-row.open > .m-row-summary");
      if(!head || e.target.closest("input, select, textarea")) return;
      var sheet = head.parentElement;
      drag = { sheet: sheet, y0: e.touches[0].clientY, t0: Date.now(), dy: 0 };
    }, { passive: true });
    document.addEventListener("touchmove", function(e){
      if(!drag) return;
      drag.dy = Math.max(0, e.touches[0].clientY - drag.y0);
      drag.sheet.style.transition = "none";
      drag.sheet.style.transform = "translateY(" + drag.dy + "px)";
    }, { passive: true });
    function end(){
      if(!drag) return;
      var d = drag, flick = d.dy > 40 && d.dy / Math.max(1, Date.now() - d.t0) > 0.6;
      drag = null;
      if(!d.dy){ d.sheet.style.transition = d.sheet.style.transform = ""; return; }
      d.sheet.style.transition = "transform .18s ease";
      if(d.dy > 110 || flick){
        d.sheet.style.transform = "translateY(100%)";
        setTimeout(function(){ d.sheet.style.transition = d.sheet.style.transform = ""; closeSheet(d.sheet); }, 170);
      } else {
        d.sheet.style.transform = "";
        setTimeout(function(){ d.sheet.style.transition = ""; }, 200);
      }
    }
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
  })();
}

// The avatar list can outgrow a short screen. Its actual anchor and visual viewport,
// rather than the document's height, define the space above the phone navigation.
function fitAvatarMenu(){
  var menu = document.querySelector(".avatar-menu:not([hidden])"), button = document.getElementById("avatarBtn");
  if(!menu || !button) return;
  var viewport = window.visualViewport, gap = 8;
  var left = viewport ? viewport.offsetLeft : 0, top = viewport ? viewport.offsetTop : 0;
  var width = viewport ? viewport.width : window.innerWidth, bottom = top + (viewport ? viewport.height : window.innerHeight);
  var nav = document.querySelector(".mobile-tabbar"), navBox = nav && nav.getBoundingClientRect();
  if(navBox && nav.getClientRects().length && navBox.top > top && navBox.top < bottom) bottom = navBox.top;
  var anchor = button.getBoundingClientRect();
  var menuTop = Math.max(top + gap, Math.min(anchor.bottom + 4, bottom - gap - 44));
  menu.style.maxWidth = Math.max(0, width - gap * 2) + "px";
  menu.style.maxHeight = Math.max(0, bottom - menuTop - gap) + "px";
  menu.style.top = menuTop + "px";
  menu.style.left = Math.max(left + gap, Math.min(anchor.right - menu.offsetWidth, left + width - menu.offsetWidth - gap)) + "px";
}

export function wireOverflowMenus(){
  var pending = false;
  function scheduleFit(){
    if(pending || !document.querySelector(".avatar-menu:not([hidden])")) return;
    pending = true;
    requestAnimationFrame(function(){ pending = false; fitAvatarMenu(); });
  }
  window.addEventListener("resize", scheduleFit, {passive:true});
  window.addEventListener("scroll", function(e){
    var menu = document.querySelector(".avatar-menu:not([hidden])");
    if(menu && e.target instanceof Node && menu.contains(e.target)) return;
    scheduleFit();
  }, {passive:true,capture:true});
  if(window.visualViewport){
    window.visualViewport.addEventListener("resize", scheduleFit, {passive:true});
    window.visualViewport.addEventListener("scroll", scheduleFit, {passive:true});
  }
  if(typeof ResizeObserver !== "undefined"){
    var observer = new ResizeObserver(scheduleFit);
    // The fit uses the bars' outer bounds, which can change when only safe-area padding changes.
    document.querySelectorAll(".app-topbar, .mobile-tabbar").forEach(function(el){observer.observe(el, { box:"border-box" });});
  }
  document.addEventListener("click", function(e){
    var toggle = e.target.closest("[data-overflow-toggle]");
    if(toggle){
      var wrap = toggle.closest(".page-overflow");
      var menu = wrap.querySelector("[data-overflow-menu]");
      var willOpen = menu.hidden;
      closeAllOverflowMenus(wrap);
      menu.hidden = !willOpen;
      toggle.setAttribute("aria-expanded", String(willOpen));
      if(willOpen && menu.classList.contains("avatar-menu")){ menu.scrollTop = 0; fitAvatarMenu(); }
      return;
    }
    // A click on an item inside the menu (Export CSV, Import…) closes it too — those handlers run
    // on their own ids and don't know this menu exists, so closing is this handler's job either
    // way, whether the click was inside or outside.
    closeAllOverflowMenus(null);
  });
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape") closeAllOverflowMenus(null, true);
  });
}

export { closeAllOverflowMenus };

// Wired explicitly before the page history listener, including on the standalone import page.
export function wireModalHistory(){ window.addEventListener("popstate", handleModalHistory, true); }
