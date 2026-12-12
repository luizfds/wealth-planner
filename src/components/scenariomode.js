// ---------------- Scenario mode, drawn (V4 slice 4) ----------------
//
// The bar, the violet frame and the delta cards. Out of mode none of this exists on
// screen: the bar is hidden, the placeholders are empty, and every surface is exactly
// as slices 1–3 left it. In mode the bar rides above every page ("Viewing: <name> —
// Exit", one tap back to the household), the frame turns violet in light and dark,
// and Money, Tax, Plan and Accounts each carry their baseline → scenario rows from
// calc/scenariomode.js. Today's verdict is home.js's, from the same deltas.
//
// Edits in mode edit the scenario (0005): the Money card's line editor writes an
// amount change on the scenario (calc/scenariochanges.js setAmountChange), and the
// bar's "Edit scenario" opens the existing scenario editor. Real-world actions
// (logging spend, confirming a bill) stay real and say so where they are offered —
// the queue on Today is labelled the real household, and Pip says whose figures its
// answers are.
import { state, commit, genId } from "../state.js";
import { scenarioModeName, enterScenarioMode, exitScenarioMode, scenarioDeltas,
  scenarioMoney, scenarioSigned, monthLabel } from "../calc/scenariomode.js";
import { setAmountChange, amountChangeFor } from "../calc/scenariochanges.js";
import { resolveSharedAmount } from "../calc/ledger.js";
import { fmtPercent1, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { showToast } from "../lib/toast.js";

export function scenarioModeBarHtml(){
  var name = scenarioModeName();
  if(!name) return "";
  return '<div class="scenario-mode-bar" role="region" aria-label="Scenario mode">' +
    '<span class="scenario-mode-dot" aria-hidden="true"></span>' +
    '<span class="scenario-mode-text">Viewing: <b>' + escapeAttr(name) + '</b> <small>what-if — ' +
      escapeAttr(state.baselineScenario || "") + ' is still your household</small></span>' +
    '<button type="button" class="scenario-mode-edit" data-edit-scenario="' + escapeAttr(name) + '">Edit scenario</button>' +
    '<button type="button" class="scenario-mode-exit" data-scenario-mode-exit aria-label="Exit scenario mode, back to ' +
      escapeAttr(state.baselineScenario || "the household") + '">✕ Exit</button></div>';
}

function deltaRow(label, base, scen, delta, note){
  return '<li class="scenario-delta-row"><span class="scenario-delta-label">' + escapeAttr(label) +
    (note ? '<small>' + escapeAttr(note) + '</small>' : '') + '</span>' +
    '<span class="scenario-delta-figures"><span class="scenario-delta-base">' + escapeAttr(base) + '</span>' +
    '<span aria-hidden="true">→</span><b>' + escapeAttr(scen) + '</b>' +
    '<span class="scenario-delta-diff">' + escapeAttr(delta) + '</span></span></li>';
}
function deltaCard(title, rows, foot){
  return '<section class="scenario-delta-card" aria-label="' + escapeAttr(title) + '">' +
    '<h2 class="scenario-delta-title">' + escapeAttr(title) + '</h2><ul class="scenario-delta-list">' +
    rows.join("") + '</ul>' + (foot || "") + '</section>';
}
var pctDelta = function(a, b){
  if(a == null || b == null) return "";
  var pts = Math.round((b - a) * 1000) / 10;
  return (pts > 0 ? "+" : pts < 0 ? "−" : "") + Math.abs(pts).toFixed(1) + " pts";
};

// The Money card's in-mode edit: one budget line's amount in this scenario. The
// household row is never touched — setAmountChange writes beside it (0005), and
// clearing the field takes the change back out.
function moneyEditHtml(d){
  var lines = (state.shared || []).filter(function(l){ return l && l.id && !l.computed; });
  if(!lines.length) return "";
  var options = lines.map(function(l){
    var changed = amountChangeFor(d.scenario, l.id, state);
    return '<option value="' + escapeAttr(l.id) + '">' + escapeAttr(l.what || "Budget line") +
      (changed != null ? " (in " + escapeAttr(d.scenario) + ": " + scenarioMoney(changed) + ")" : "") + '</option>';
  }).join("");
  return '<div class="scenario-delta-edit"><label for="scenarioDeltaLine">Change a line in ' + escapeAttr(d.scenario) + ' only</label>' +
    '<div class="scenario-delta-edit-row"><select id="scenarioDeltaLine" class="field-control" data-scenario-delta-line>' + options + '</select>' +
    '<input type="number" min="0" step="any" inputmode="decimal" class="field-control" data-scenario-delta-amount ' +
      'aria-label="Amount in ' + escapeAttr(d.scenario) + ', blank to clear" placeholder="Amount">' +
    '<button type="button" class="btn btn-sm" data-scenario-delta-apply>Apply</button></div>' +
    '<p class="scenario-delta-note">Edits here change ' + escapeAttr(d.scenario) + ', never ' + escapeAttr(d.baseline) +
    '. The budget below is still your household as it is.</p></div>';
}

export function scenarioDeltaHtml(surface, today){
  var d = scenarioDeltas(today || localDateStr());
  if(!d) return "";
  var head = d.baseline + " → " + d.scenario;
  if(surface === "money"){
    var rows = [
      deltaRow("Money plan a month", scenarioMoney(d.month.planBase), scenarioMoney(d.month.planScen),
        scenarioSigned(d.month.planDelta) + "/mo"),
      deltaRow("A month leaves", scenarioMoney(d.month.leavesBase), scenarioMoney(d.month.leavesScen),
        scenarioSigned(d.month.leavesDelta) + "/mo", "after tax, a normal month")
    ];
    if(d.essentials.shareBase != null && d.essentials.shareScen != null)
      rows.push(deltaRow("Essentials share", fmtPercent1.format(d.essentials.shareBase),
        fmtPercent1.format(d.essentials.shareScen),
        pctDelta(d.essentials.shareBase, d.essentials.shareScen),
        "of take-home · target " + d.essentials.target + "%"));
    return deltaCard("In " + d.scenario + " — " + head, rows, moneyEditHtml(d));
  }
  if(surface === "tax"){
    var refundLabel = function(total){ return total >= 0 ? scenarioMoney(total) + " refund" : scenarioMoney(-total) + " to pay"; };
    var taxRows = [deltaRow("At lodgement", refundLabel(d.tax.base.total), refundLabel(d.tax.scen.total),
      d.tax.scen.total === d.tax.base.total ? "no change" : scenarioSigned(d.tax.scen.total - d.tax.base.total),
      "refund or tax to pay, household total")];
    d.tax.base.people.forEach(function(p, i){
      var scen = d.tax.scen.people[i];
      taxRows.push(deltaRow(p.person, refundLabel(p.amount), refundLabel(scen ? scen.amount : p.amount),
        scen && scen.amount !== p.amount ? scenarioSigned(scen.amount - p.amount) : "no change"));
    });
    var foot = d.tax.scen.legTaxYearly
      ? '<p class="scenario-delta-note">Includes ' + scenarioMoney(Math.abs(d.tax.scen.legTaxYearly)) +
        (d.tax.scen.legTaxYearly > 0 ? " back" : " extra") + ' a year from this scenario\'s property changes, which lands at lodgement.</p>'
      : '<p class="scenario-delta-note">The tax below is your household as it is; this scenario doesn\'t change it.</p>';
    return deltaCard("In " + d.scenario + " — " + head, taxRows, foot);
  }
  if(surface === "plan"){
    var planRows = [];
    if(d.plan.deposit){
      var dep = d.plan.deposit;
      var sooner = dep.base && dep.scen
        ? (dep.scen.ym < dep.base.ym ? "sooner" : dep.scen.ym > dep.base.ym ? "later" : "same month") : "";
      planRows.push(deltaRow(dep.name + " ready", dep.base ? monthLabel(dep.base.ym) : "not at this surplus",
        dep.scen ? monthLabel(dep.scen.ym) : "not at this surplus", sooner,
        scenarioMoney(dep.left) + " to go, if the whole monthly surplus went to it"));
    }
    planRows.push(deltaRow("Cash lowest", scenarioMoney(d.plan.cashLowestBase), scenarioMoney(d.plan.cashLowestScen),
      scenarioSigned(d.plan.cashLowestDelta),
      d.plan.cashLowestScen < 0 ? "cash runs out on the projection" : "still fine on the projection"));
    planRows.push(deltaRow("A month leaves", scenarioMoney(d.month.leavesBase), scenarioMoney(d.month.leavesScen),
      scenarioSigned(d.month.leavesDelta) + "/mo", "after tax, a normal month"));
    return deltaCard("In " + d.scenario + " — " + head, planRows,
      '<p class="scenario-delta-note">The comparison and cards below keep working as they did; the bar above is the way out.</p>');
  }
  if(surface === "accounts"){
    return deltaCard("In " + d.scenario + " — " + head, [
      deltaRow("Net worth in 10 years", scenarioMoney(d.accounts.nw10Base), scenarioMoney(d.accounts.nw10Scen),
        scenarioSigned(d.accounts.nw10Delta), "projected, same assumptions both sides")
    ], '<p class="scenario-delta-note">Today\'s net worth below is recorded balances — the same in ' +
      escapeAttr(d.scenario) + ', because a what-if changes the future, not what you own today.</p>');
  }
  return "";
}

// Drawn on every page (redraw.js, pages: null): the bar, the frame, and whichever
// delta placeholders the page carries.
export function renderScenarioMode(){
  if(typeof document === "undefined") return;
  var name = scenarioModeName();
  document.documentElement.toggleAttribute("data-scenario-mode", !!name);
  var bar = document.getElementById("scenarioModeBar");
  if(bar){ bar.innerHTML = scenarioModeBarHtml(); bar.hidden = !name; }
  document.querySelectorAll("[data-scenario-delta]").forEach(function(el){
    el.innerHTML = name ? scenarioDeltaHtml(el.getAttribute("data-scenario-delta")) : "";
  });
}

export function setScenarioMode(name){
  var entered = name ? enterScenarioMode(name) : exitScenarioMode();
  if(name && !entered) return false;
  commit(["scenarioMode", "activeScenario"]);
  return true;
}

export function wireScenarioMode(){
  document.addEventListener("click", function(e){
    if(!e.target.closest) return;
    if(e.target.closest("[data-scenario-mode-exit]")){ setScenarioMode(null); return; }
    var toggle = e.target.closest("[data-scenario-mode-toggle]");
    if(toggle){
      var name = toggle.getAttribute("data-scenario-mode-toggle");
      setScenarioMode(scenarioModeName() === name ? null : name);
      return;
    }
    var apply = e.target.closest("[data-scenario-delta-apply]");
    if(apply){
      var mode = scenarioModeName();
      var card = apply.closest(".scenario-delta-card");
      var select = card && card.querySelector("[data-scenario-delta-line]");
      var input = card && card.querySelector("[data-scenario-delta-amount]");
      if(!mode || !select || !input) return;
      var line = (state.shared || []).find(function(l){ return l && l.id === select.value; });
      if(!line) return;
      var raw = input.value.trim();
      if(raw === ""){
        setAmountChange(mode, line.id, null, null, state);
        commit(["scenarioChanges"]);
        showToast("Cleared the " + mode + " amount for " + (line.what || "that line"));
        return;
      }
      var amount = Number(raw);
      if(!isFinite(amount) || amount < 0){ showToast("That amount won't save — use $0 or more, or blank to clear."); return; }
      setAmountChange(mode, line.id, amount, function(){ return genId("chg"); }, state);
      commit(["scenarioChanges"]);
      showToast((line.what || "That line") + " is " + scenarioMoney(amount) + " in " + mode + " — " +
        (state.baselineScenario || "the household") + " unchanged");
    }
  });
  // The amount field starts from what the line costs in the scenario being viewed.
  document.addEventListener("change", function(e){
    var select = e.target.closest && e.target.closest("[data-scenario-delta-line]");
    if(!select) return;
    var mode = scenarioModeName();
    var card = select.closest(".scenario-delta-card");
    var input = card && card.querySelector("[data-scenario-delta-amount]");
    var line = (state.shared || []).find(function(l){ return l && l.id === select.value; });
    if(input && line && mode) input.value = String(resolveSharedAmount(line, mode));
  });
}
