// ---------------- Sheet focus containment (roadmap items 306-308, findings A1-A3) ----------------
//
// The review-panel sheets are <div role="dialog"> panels, not native <dialog>s, so the browser
// does not contain Tab or make the background inert for them. One shared, stack-aware helper
// does both for every sheet that opts in:
//
//   trapSheetRoot(root) — inert the page behind the sheet and wrap Tab inside it; returns a
//                         release function. The root is the sheet's permanent mount point
//                         (its innerHTML is the sheet, so a layer survives re-renders).
//   sheetTrapOpen()     — true while any trapped sheet is open (the shortcuts guard).
//   focusFirstStop(root) — move focus to the sheet's first control, for openers that don't.
//
// Layers stack: a sheet over a sheet keeps the lower one inert too, and closing the top one
// restores exactly what it inerted. Elements that were already inert (the tour and the
// first-run flow do their own containment) are left alone and never restored by us, and the
// toast live region is never inerted, so announcements keep working. A native <dialog> open
// over or under a sheet is never inerted either — its own Tab handling owns it.
var FOCUS_SELECTOR = "a[href],button,input,select,textarea,summary,[tabindex]";
var layers = [];
var managedInert = new Set();
var tabHandlerInstalled = false;

// The same stop filter as the row modal (lib/rowmodal.js): focusable, enabled, visible,
// and not inside an inert subtree.
export function focusableStops(root){
  if(!root) return [];
  return Array.prototype.filter.call(root.querySelectorAll(FOCUS_SELECTOR), function(el){
    return el.tabIndex >= 0 && !el.disabled && !el.closest("[inert]") && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
  });
}

export function focusFirstStop(root){
  var stops = focusableStops(root);
  if(!stops.length) return false;
  stops[0].focus();
  return true;
}

export function sheetTrapOpen(){ return layers.length > 0; }

function isSkipped(el){
  if(!el || !el.tagName) return true;
  var tag = el.tagName;
  if(tag === "SCRIPT" || tag === "TEMPLATE" || tag === "STYLE" || tag === "LINK" || tag === "META") return true;
  if(el.id === "toastWrap") return true;
  return false;
}

function isOpenDialog(el){ return el.tagName === "DIALOG" && !!el.open; }

function containsOpenDialog(el){
  if(isOpenDialog(el)) return true;
  try{ return !!el.querySelector("dialog[open]"); }catch(e){ return false; }
}

// True when el is, or holds, any trapped sheet's root — those subtrees stay live.
function holdsLayerRoot(el){
  for(var i = 0; i < layers.length; i++){
    if(el === layers[i].root || el.contains(layers[i].root)) return true;
  }
  return false;
}

// Everything that must be inert while the current layers are open: for each layer, the
// siblings of the layer root and of each of its ancestors, up to (not including) <body>.
// A sheet mounted inside a page (the add-change sheet lives inside #page-scenario) gets
// its own page inerted the same way, level by level.
function desiredInert(){
  var desired = new Set();
  layers.forEach(function(layer){
    var node = layer.root;
    while(node && node !== document.body){
      var parent = node.parentElement;
      if(!parent) break;
      var siblings = parent.children;
      for(var i = 0; i < siblings.length; i++){
        var s = siblings[i];
        if(s === node) continue;
        if(isSkipped(s)) continue;
        if(holdsLayerRoot(s)) continue;
        if(containsOpenDialog(s)) continue;
        desired.add(s);
      }
      node = parent;
    }
  });
  return desired;
}

function syncInert(){
  var desired = desiredInert();
  managedInert.forEach(function(el){
    if(!desired.has(el)){ el.inert = false; managedInert.delete(el); }
  });
  desired.forEach(function(el){
    if(!managedInert.has(el) && !el.inert){ el.inert = true; managedInert.add(el); }
  });
}

function onTabKeydown(e){
  if(e.key !== "Tab" || !layers.length) return;
  var layer = layers[layers.length - 1];
  var root = layer.root;
  if(!root.isConnected || document.activeElement?.closest("dialog[open]")) return;
  var stops = focusableStops(root);
  if(!stops.length){ e.preventDefault(); return; }
  var active = document.activeElement;
  if(!root.contains(active)){
    // Focus escaped (or never entered the sheet): pull it back in.
    e.preventDefault();
    (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
    return;
  }
  var first = stops[0], last = stops[stops.length - 1];
  if(e.shiftKey && active === first){ e.preventDefault(); last.focus(); }
  else if(!e.shiftKey && active === last){ e.preventDefault(); first.focus(); }
}

function installTabHandler(){
  if(tabHandlerInstalled) return;
  tabHandlerInstalled = true;
  document.addEventListener("keydown", onTabKeydown, true);
}

function uninstallTabHandler(){
  if(!tabHandlerInstalled || layers.length) return;
  tabHandlerInstalled = false;
  document.removeEventListener("keydown", onTabKeydown, true);
}

export function trapSheetRoot(root){
  if(!root) return function(){};
  for(var i = 0; i < layers.length; i++){
    if(layers[i].root === root) return function(){};
  }
  var layer = { root: root };
  layers.push(layer);
  syncInert();
  installTabHandler();
  var released = false;
  return function(){
    if(released) return;
    released = true;
    var idx = layers.indexOf(layer);
    if(idx !== -1) layers.splice(idx, 1);
    syncInert();
    uninstallTabHandler();
  };
}
