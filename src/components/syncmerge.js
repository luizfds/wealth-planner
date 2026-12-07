import { escapeAttr } from "../lib/html.js";
import { rowLabel, sectionLabel, fieldLabel, valueText } from "../calc/syncmerge.js";

// Sync keeps its default choices. Tab conflicts ask for an explicit choice on each field.
export function mergeDialogHtml(conflicts, where, savedAt, who, tabs = false){
  var ours = tabs ? "This tab" : "This device";
  var theirs = tabs ? "Saved copy" : who ? who + "'s device" : (where || "The other copy");
  var items = conflicts.map(function(c, i){
    var isRow = !c.field;
    var title = sectionLabel(c.top) + (c.row ? " · " + rowLabel(c.row) : "") + (c.field ? " · " + fieldLabel(c.field) : "");
    var opt = function(side, label, v){
      return '<label class="merge-opt"><input type="radio" name="merge-' + i + '" value="' + side + '" data-merge-id="' + escapeAttr(c.id) + '"' +
        (tabs ? ' form="mergeChoices" required="required"' : side === "ours" ? " checked" : "") + '>' +
        '<span><small>' + escapeAttr(label) + '</small>' + escapeAttr(valueText(v, isRow)) + '</span></label>';
    };
    return '<fieldset class="merge-item"><legend>' + escapeAttr(title) + '</legend>' + opt("ours", ours, c.ours) + opt("theirs", theirs, c.theirs) + '</fieldset>';
  }).join("");
  var help = tabs ? "Changes to different fields are combined. Choose a value for each field below."
    : "Everything else from the copy in " + escapeAttr(where || "the other copy") + (savedAt ? " (" + escapeAttr(savedAt) + ")" : "") +
      " and from this device is combined. Pick which to keep here:";
  return '<h2>' + (tabs ? 'Both tabs changed' : who ? 'You and ' + escapeAttr(who) + ' changed' : 'Both devices changed') + ' the same ' + (conflicts.length === 1 ? "thing" : conflicts.length + " things") + '</h2>' +
    '<p class="ledger-note" style="margin:0 0 10px">' + help + '</p>' +
    (conflicts.length > 1 ? '<div class="merge-bulk" role="group" aria-label="Choose for all ' + conflicts.length + '">' +
      '<button type="button" class="btn btn-sm" data-merge-all="ours">Keep all from ' + escapeAttr(ours.toLowerCase()) + '</button>' +
      '<button type="button" class="btn btn-sm" data-merge-all="theirs">Keep all from ' + escapeAttr(tabs ? "the saved copy" : who ? who + "'s device" : (where || "the other copy")) + '</button></div>' : '') +
    '<div class="merge-list">' + items + '</div>' +
    '<form method="dialog" class="merge-actions" id="mergeChoices"><button class="btn btn-sm btn-ghost" value="cancel" formnovalidate>Not now</button><button class="btn btn-sm btn-primary" value="ok" data-merge-ok>Combine</button></form>';
}

// The question itself: one choice per thing changed on both sides, and a way to keep one side for all of them.
// `onChoose(choices)` runs on Combine, with { id: "ours"|"theirs" }.
export function showMergeDialog(conflicts, { where, savedAt, who, tabs = false }, onChoose){
  var d = document.getElementById("mergeDialog");
  if(!d){
    d = document.createElement("dialog"); d.id = "mergeDialog"; d.className = "shortcuts-dialog merge-dialog"; d.setAttribute("aria-label", "Combine two copies"); document.body.appendChild(d);
    // Keep all from one side: ticks that side for every choice, which can still be changed one by one.
    d.addEventListener("click", function(e){
      var all = e.target.closest("[data-merge-all]");
      if(!all) return;
      var side = all.getAttribute("data-merge-all");
      d.querySelectorAll('input[data-merge-id][value="' + side + '"]').forEach(function(i){ i.checked = true; });
      d.querySelectorAll("[data-merge-all]").forEach(function(btn){ btn.setAttribute("aria-pressed", String(btn === all)); });
    });
  }
  if(d.open) return;
  d.returnValue = "";
  d.innerHTML = mergeDialogHtml(conflicts, where, savedAt, who, tabs);
  d.onclose = function(){
    if(d.returnValue !== "ok") return;
    var choices = {};
    d.querySelectorAll("input[data-merge-id]:checked").forEach(function(i){ choices[i.getAttribute("data-merge-id")] = i.value; });
    onChoose(choices);
  };
  d.showModal();
}
