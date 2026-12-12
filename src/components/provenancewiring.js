// ---------------- "Why this number?" — wired (V4 slice 2) ----------------
//
// One document listener for every [data-why] affordance. The model is built at tap time
// from the same calc functions the surface rendered with (0011): the net-worth list and
// headline, the report frame's own reconciliation inputs, the needs-target result, and
// Today's verdict inputs. The sheet rides the existing overlay stack — focus trap,
// Escape, Back and phone drag-to-close come with .review-backdrop/.review-panel.
import { state } from "../state.js";
import { localDateStr } from "../lib/format.js";
import { pushActiveOverlay, requestCloseActiveOverlay, overlayOpen } from "../lib/overlaystack.js";
import { netWorthProvenance, keptProvenance, essentialsProvenance, verdictProvenance, scenarioVerdictProvenance, borrowingPowerProvenance } from "../calc/provenance.js";
import { scenarioModeName, scenarioDeltas, scenarioVerdict } from "../calc/scenariomode.js";
import { netWorthList } from "../calc/networthlist.js";
import { toAudAmount, totalNetWorthValue, scenarioBudgetComposition, currentScenario } from "../calc/engine.js";
import { loggedSinceRecorded } from "../calc/accounts.js";
import { reconcileYear } from "../calc/reconcile.js";
import { reviewYear } from "../calc/yearreview.js";
import { needsTargetFor, needsTargetPct } from "../calc/needstarget.js";
import { todayVerdict } from "../calc/todayverdict.js";
import { provenanceSheetHtml } from "./provenance.js";
import { reportOpts, useReportFrame, renderReports } from "./reports.js";
import { verdictProvenanceInputs } from "./home.js";
import { openPipWithQuestion } from "./moneyquestionswiring.js";
import { borrowingModel } from "./calculators.js";
import { showPage, showExpensesSubpage, showTaxSubpage, showPlanSubpage, showAssetsSubpage,
  showAccountsSubpage, showDashboardSubpage } from "./nav.js";

// The last recorded date of each balance/value behind net worth, for its as-of line.
function recordedDates(){
  var out = [];
  var last = function(history){
    var best = null;
    (history || []).forEach(function(h){ if(h && h.date && (!best || h.date > best)) best = h.date; });
    if(best) out.push(best);
  };
  (state.assets || []).forEach(function(a){ if(a) last(a.history); });
  (state.debts || []).forEach(function(d){ if(d) last(d.history); });
  (state.properties || []).forEach(function(p){
    if(!p) return;
    last(p.history);
    (p.loans || []).forEach(function(l){ if(l){ last(l.balanceHistory); last(l.offsetHistory); } });
  });
  return out;
}

export function provenanceModel(key, today){
  today = today || localDateStr();
  if(key === "networth")
    return netWorthProvenance({ today: today, modeName: scenarioModeName(), total: totalNetWorthValue(),
      list: netWorthList(state, toAudAmount, loggedSinceRecorded(today).byRecord),
      recordedDates: recordedDates() });
  if(key === "kept"){
    // The report frame's own options, so the sheet reconciles the same year, with the
    // same classOf and budget lines, as the Year in review on screen.
    var opts = reportOpts(today);
    var yr = reviewYear(today, state.yearBasis, opts.yearWin);
    return keptProvenance({ window: yr.w, today: today, modeName: scenarioModeName(),
      reconcile: reconcileYear(yr.w, { today: today, classOf: opts.classOf, budgetLines: opts.budgetLines }) });
  }
  if(key === "essentials"){
    // In scenario mode the share explained is the what-if's, baseline alongside.
    var mode = scenarioModeName();
    return essentialsProvenance({ scenarioName: mode, baselineName: currentScenario(),
      result: needsTargetFor(scenarioBudgetComposition(mode || currentScenario()), needsTargetPct(state)),
      baselineResult: mode ? needsTargetFor(scenarioBudgetComposition(currentScenario()), needsTargetPct(state)) : null });
  }
  if(key === "borrowing") return borrowingPowerProvenance(borrowingModel());
  if(key === "verdict"){
    var deltas = scenarioDeltas(today);
    if(deltas) return scenarioVerdictProvenance({ deltas: deltas, verdict: scenarioVerdict(deltas) });
    var inputs = verdictProvenanceInputs(today);
    return verdictProvenance({ verdict: todayVerdict(inputs), inputs: inputs });
  }
  return null;
}

var opener = null, current = null;
function closeProvenance(){
  var root = document.getElementById("provenanceRoot");
  if(root) root.innerHTML = "";
  current = null;
  if(opener && opener.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}
export function openProvenance(key, from){
  if(overlayOpen()) return false;
  var root = document.getElementById("provenanceRoot");
  var model = provenanceModel(key);
  if(!root || !model) return false;
  opener = from || document.activeElement;
  current = model;
  root.innerHTML = provenanceSheetHtml(model);
  pushActiveOverlay(closeProvenance, false, root);
  var close = root.querySelector("[data-prov-close]");
  if(close) close.focus();
  return true;
}

// A "used in" chip: close the sheet first (Back history stays honest), then navigate
// the way data-go does elsewhere.
function goTo(go){
  var parts = String(go).split("/"), page = parts[0], sub = parts[1];
  if(page === "reports" && sub){ useReportFrame(sub, {}); showPage("reports"); renderReports(); return; }
  showPage(page);
  if(!sub) return;
  if(page === "expenses") showExpensesSubpage(sub, { replace: true });
  else if(page === "tax") showTaxSubpage(sub, { replace: true });
  else if(page === "plan") showPlanSubpage(sub, { replace: true });
  else if(page === "assets") showAssetsSubpage(sub, { replace: true });
  else if(page === "settings") showAccountsSubpage(sub, { replace: true });
  else if(page === "dashboard") showDashboardSubpage(sub, { replace: true });
}

export function wireProvenance(){
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && current) requestCloseActiveOverlay();
  });
  document.addEventListener("click", function(e){
    var why = e.target.closest && e.target.closest("[data-why]");
    if(why){ openProvenance(why.getAttribute("data-why"), why); return; }
    var root = document.getElementById("provenanceRoot");
    if(!root || !current || !root.contains(e.target)) return;
    if(e.target.closest("[data-prov-close]") || e.target.hasAttribute("data-prov-backdrop")){
      requestCloseActiveOverlay(); return;
    }
    var chip = e.target.closest("[data-prov-go]");
    if(chip){
      var go = chip.getAttribute("data-prov-go");
      requestCloseActiveOverlay().then(function(closed){ if(closed) goTo(go); });
      return;
    }
    if(e.target.closest("[data-prov-pip]")){
      // Pip refuses to open over another overlay, so the sheet closes first; the
      // question arrives pre-filled, unsent — Pip's actions are slice 3.
      var question = current.pipQuestion, from = opener;
      requestCloseActiveOverlay().then(function(closed){
        if(closed) openPipWithQuestion(from && from.isConnected ? from : document.getElementById("askPipBtn"), question);
      });
    }
  });
}
