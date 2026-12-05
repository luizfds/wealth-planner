// Opening a form on a touch device shouldn't open the on-screen keyboard.
// Explicit editing, validation and focus restoration still use normal focus.
export function focusOnOpen(field, touchTarget, { preventScroll = false, select = false } = {}){
  const target = matchMedia("(pointer: coarse)").matches ? touchTarget : field || touchTarget;
  target?.focus({ preventScroll });
  if(select && target === field) field?.select();
}

// A search field the user types in and then scrolls past: on a phone the keyboard
// stays up while the field has focus, even once it has scrolled out of view and
// the keyboard is covering the list (and the bottom tab bar) instead — the
// Transactions search is the one that did this. Blur it when it slides under the
// sticky header, so the keyboard goes away; tapping the field again brings it
// back, and the search text stays put. Only search fields: a form field someone
// is filling keeps its focus while they scroll. Registered once, at startup.
var searchBlurWatched = false;
export function watchSearchBlurOnScroll(){
  if(searchBlurWatched || !matchMedia("(pointer: coarse)").matches) return;
  searchBlurWatched = true;
  window.addEventListener("scroll", function(){
    var el = document.activeElement;
    if(!el || el.tagName !== "INPUT" || el.type !== "search") return;
    var top = document.querySelector(".app-topbar");
    var under = top ? top.getBoundingClientRect().bottom : 0;
    if(el.getBoundingClientRect().bottom <= under) el.blur();
  }, { passive: true });
}

export function showFormDialog(dialog, field, touchTarget, { select = false } = {}){
  const target = matchMedia("(pointer: coarse)").matches ? touchTarget : field || touchTarget;
  // Native dialogs focus a descendant as part of showModal(). Set the target
  // before opening so the browser never focuses a text field first on touch.
  const autofocus = target.autofocus;
  target.autofocus = true;
  try{ dialog.showModal(); }
  finally{ target.autofocus = autofocus; }
  if(select && target === field) field.select();
}
