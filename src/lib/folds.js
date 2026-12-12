var prefix = "wealthPlanner.fold.";
var phoneQuery = "(max-width:720px)";
export function restoreFolds(root, mobileOnly){
  var narrow = window.matchMedia(phoneQuery).matches;
  root.querySelectorAll(mobileOnly ? "details[data-mobile-fold]" : "details[data-remember-fold]").forEach(function(el){
    var alwaysOpen = el.hasAttribute("data-mobile-fold") && !narrow;
    try {
      var saved = localStorage.getItem(prefix + el.id);
      // A remembered choice wins. With none, the markup's own default stands —
      // except a mobile fold on a phone, whose open attribute is for the desktop
      // layout (where its summary is hidden) and starts folded here.
      el.open = alwaysOpen || saved === "open" ||
        (saved == null && !el.hasAttribute("data-mobile-fold") && el.hasAttribute("open"));
    } catch(e){ if(alwaysOpen) el.open = true; }
  });
}
export function wireFolds(){
  restoreFolds(document);
  var phone = window.matchMedia(phoneQuery);
  phone.addEventListener("change", function(){ restoreFolds(document, true); });
  document.addEventListener("toggle", function(e){
    var el = e.target;
    if(!el.matches || !el.matches("details[data-remember-fold]")) return;
    // The desktop layout exposes the contents without changing the phone's remembered choice.
    if(el.hasAttribute("data-mobile-fold") && !phone.matches) return;
    try { localStorage.setItem(prefix + el.id, el.open ? "open" : "closed"); } catch(err){}
  }, true);
}
