// ---------------- "Why this number?" — the provenance sheet (V4 slice 2) ----------------
//
// One reusable sheet for every headline figure: the figure large, what it's as-of, the
// rows it's made of with their source tags, where else it's used, and Ask Pip. The model
// comes from calc/provenance.js; opening, closing and navigating is provenancewiring.js.
// The sheet is the understand layer (glance → understand → control): it is not marked
// advanced, so Simple mode keeps it — explaining a figure already on screen is not a
// part used now and then (0016).
import { escapeAttr } from "../lib/html.js";

// The quiet affordance beside a headline figure. 44px touch target (phone.css floors
// it; the class carries the size on desktop too), words rather than an icon so it is
// discoverable the first time.
export function whyButtonHtml(key, label, className){
  return '<button type="button" class="why-btn' + (className ? " " + className : "") + '" data-why="' + escapeAttr(key) +
    '" aria-haspopup="dialog" aria-label="' + escapeAttr("Why this number? " + label) + '">Why?<span aria-hidden="true"> ›</span></button>';
}

var SOURCE_LABEL = { logged: "logged", imported: "imported", estimated: "estimated", calculated: "calculated" };

export function provenanceSheetHtml(model){
  var rows = model.rows.map(function(r){
    return '<li class="prov-row' + (r.total ? " is-total" : "") + '">' +
      '<span class="prov-row-label">' + escapeAttr(r.label) +
        (r.note ? '<small>' + escapeAttr(r.note) + '</small>' : '') + '</span>' +
      '<span class="prov-row-value">' + escapeAttr(r.display) + '</span>' +
      '<span class="prov-tag prov-tag-' + escapeAttr(r.source) + '">' + escapeAttr(SOURCE_LABEL[r.source] || r.source) + '</span></li>';
  }).join("");
  var usedIn = model.usedIn && model.usedIn.length
    ? '<p class="prov-used-label" id="provUsedLabel">Used in</p><div class="prov-used" role="group" aria-labelledby="provUsedLabel">' +
      model.usedIn.map(function(u){
        return '<button type="button" class="prov-chip" data-prov-go="' + escapeAttr(u.go) + '">' +
          escapeAttr(u.label) + '<span aria-hidden="true"> ›</span></button>';
      }).join("") + '</div>'
    : "";
  return '<div class="review-backdrop" data-prov-backdrop>' +
    '<div class="review-panel prov-panel" role="dialog" aria-modal="true" aria-labelledby="provTitle">' +
      '<div class="review-head"><h2 id="provTitle">' + escapeAttr(model.title) + '</h2>' +
        '<button type="button" class="icon-btn" data-prov-close aria-label="Close">✕</button></div>' +
      '<p class="prov-value">' + escapeAttr(model.display) + '</p>' +
      '<p class="prov-asof">' + escapeAttr(model.asOf) + '</p>' +
      '<ul class="prov-rows">' + rows + '</ul>' +
      usedIn +
      (model.note ? '<p class="prov-note">' + escapeAttr(model.note) + '</p>' : '') +
      '<div class="prov-actions"><button type="button" class="btn btn-primary" data-prov-pip>Ask Pip about this</button></div>' +
    '</div></div>';
}
