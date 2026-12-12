// ---------------- Glance folds (V4 declutter) ----------------
//
// One collapsible-section pattern for every page (glance → understand → control):
// a header row stating the section and its headline count/figure, the detail one
// tap down. Native <details>/<summary>, so the expanded state is announced by
// assistive tech without script, and search/deep-link reveal (which opens every
// ancestor <details>) lands inside it. Whether a fold is open is remembered per
// device (lib/folds.js saves the toggle; the builder reads it back, because most
// bodies re-render by innerHTML and would otherwise snap shut on every redraw).
import { escapeAttr } from "../lib/html.js";

var PREFIX = "wealthPlanner.fold.";

// The remembered state wins; with none, the caller's default stands.
export function glanceFoldOpen(id, defaultOpen){
  try {
    var v = localStorage.getItem(PREFIX + id);
    if(v === "open") return true;
    if(v === "closed") return false;
  } catch(e){ /* no storage (tests, private mode): the default stands */ }
  return !!defaultOpen;
}

// glanceFoldHtml({ id, title, summary, body, open, className, level })
//   summary: the count/figure the header states while folded (plain text).
//   level:   heading level for the title (default 2).
export function glanceFoldHtml(opts){
  var level = opts.level || 2;
  return '<details class="ledger glance-fold' + (opts.className ? " " + opts.className : "") +
    '" id="' + escapeAttr(opts.id) + '" data-remember-fold data-glance-fold' +
    (opts.levelAttr ? ' data-level="' + escapeAttr(opts.levelAttr) + '"' : "") +
    (glanceFoldOpen(opts.id, opts.open) ? " open" : "") + '>' +
    '<summary><div class="ledger-title"><svg class="ledger-caret" width="9" height="9" viewBox="0 0 8 8" aria-hidden="true"><path d="M1 0l6 4-6 4z" fill="currentColor"/></svg>' +
    '<h' + level + ' class="section-title">' + escapeAttr(opts.title) + '</h' + level + '></div>' +
    (opts.summary || opts.summaryAttrs ? '<div class="ledger-total glance-fold-summary"' +
      (opts.summaryAttrs ? " " + opts.summaryAttrs : "") + '>' + escapeAttr(opts.summary || "") + '</div>' : "") +
    '</summary><div class="ledger-body glance-fold-body">' + opts.body + '</div></details>';
}

// "Show all (n)" for a long list whose biggest rows already show: the rest sit
// in a fold of their own, so a search result inside still auto-expands to it.
// The summary words swap with the state (CSS), so it always says what a tap does.
export function showAllFoldHtml(restHtml, total, shown){
  if(!restHtml) return "";
  return '<details class="show-all-fold"><summary>' +
    '<span class="show-all-more">Show all (' + total + ')</span>' +
    '<span class="show-all-less">Show fewer</span>' +
    '<span class="visually-hidden"> — ' + shown + ' of ' + total + ' shown</span></summary>' +
    restHtml + '</details>';
}
