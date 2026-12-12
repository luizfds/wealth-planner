// ---------------- Goal effects, gathered (V4 slice 5) ----------------
//
// The deposit goal, the monthly surplus and the biggest levers, from the same objects
// the surfaces render: goalStatus for what's left, scenarioTotals().regularNetMonthly
// for what a normal month leaves (slice 4's surplus), householdSubscriptions for the
// subscriptions, and the mortgage-rate benchmark over the offset planner's own model
// and tax delta — so Plan, Bills and the rate review state one effect, not three.
// In scenario mode the surplus is the what-if's and the copy says so.

import { state } from "../state.js";
import { currentScenario, scenarioTotals } from "../calc/engine.js";
import { scenarioModeName } from "../calc/scenariomode.js";
import { goalStatus } from "../calc/savegoals.js";
import { goalEffectContext, goalEffect, goalEffectText, GOAL_EFFECT_ASSUMPTION } from "../calc/goaleffects.js";
import { householdSubscriptions } from "../calc/subscriptions.js";
import { mortgageRateInput, mortgageRateBenchmark } from "../calc/mortgagerates.js";
import { todayTaxFy } from "../calc/tax.js";
import { offsetPlanningModel } from "./offsetplanner.js";
import { fmtCurrency0, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";

export function goalEffectNow(today){
  today = today || localDateStr();
  var mode = scenarioModeName(), surplus;
  try { surplus = scenarioTotals(mode || currentScenario()).regularNetMonthly; }
  catch(e){ return null; }
  var statuses = (state.savingsGoals || []).map(function(g){ return goalStatus(g, today); });
  var context = goalEffectContext(statuses, surplus);
  return context ? Object.assign(context, { modeName: mode, today: today }) : null;
}
export function effectLine(context, monthlyChange, verb){
  var effect = goalEffect(context, monthlyChange);
  if(!effect) return "";
  var text = goalEffectText(effect);
  return verb + " " + context.goal.name + (verb === "Delays" ? " by " + text.replace(/ later$/, "") : " " + text) +
    " (" + GOAL_EFFECT_ASSUMPTION + (context.modeName ? " in " + context.modeName : "") + ")";
}
// A running subscription's delay: cancelling it frees its monthly cost. A paused
// one delays nothing while paused — its charges are already stopped — so it
// states no effect and leaves the levers until it resumes.
export function subscriptionEffectLine(sub, today){
  if(!sub || sub.stopped || sub.ignored || sub.paused) return "";
  var context = goalEffectNow(today);
  if(!context) return "";
  return effectLine(context, -(sub.yearly / 12), "Delays");
}
// The rate review's benchmark saving as a monthly lever (after tax, as that surface
// states it), or an entered offer's net over its months.
export function rateEffectLine(monthlySaving, today){
  var context = goalEffectNow(today);
  if(!context || !(monthlySaving > 0)) return "";
  return effectLine(context, monthlySaving, "Brings");
}
function rateLever(today){
  var data;
  try { data = offsetPlanningModel(today); } catch(e){ return null; }
  var best = null;
  (data.targets || []).forEach(function(target){
    var input = mortgageRateInput(target, today);
    if(!input) return;
    var tax = function(annualInterest){
      return data.taxDelta(todayTaxFy(today), new Map([[target, annualInterest]]));
    };
    var benchmark = mortgageRateBenchmark(input, tax);
    if(!benchmark || !(benchmark.end.net >= 1)) return;
    var monthly = benchmark.end.net / benchmark.months;
    if(!best || monthly > best.monthly)
      best = { label: "Rate review — ask about " + benchmark.rate.toFixed(2) + "%",
        monthly: monthly, detail: fmtCurrency0.format(benchmark.end.net) +
          (target.property.kind === "IP" && benchmark.afterTax ? " after tax" : "") +
          " over " + benchmark.months + " months" };
  });
  return best;
}
// Plan → Goals: the biggest levers on the goal, each with its honest effect. Empty
// when there is no tracked unfinished goal or no positive surplus to measure against.
export function goalLeversHtml(today){
  today = today || localDateStr();
  var context = goalEffectNow(today);
  if(!context) return "";
  var levers = householdSubscriptions(state, today)
    .filter(function(s){ return !s.stopped && !s.ignored && !s.paused && s.yearly > 0; })
    .map(function(s){ return { label: s.name || s.label, monthly: -(s.yearly / 12),
      detail: fmtCurrency0.format(s.yearly / 12) + "/mo", pauseKey: s.key }; });
  var rate = rateLever(today);
  if(rate) levers.push(rate);
  levers = levers.map(function(l){
    return Object.assign(l, { effect: goalEffect(context, l.monthly) });
  }).filter(function(l){ return l.effect; })
    .sort(function(a, b){ return Math.abs(b.effect.deltaMonths) - Math.abs(a.effect.deltaMonths); })
    .slice(0, 3);
  if(!levers.length) return "";
  return '<div class="sgl-levers"><h3>Biggest levers on ' + escapeAttr(context.goal.name) + '</h3><ul>' +
    levers.map(function(l){
      return '<li><span><b>' + escapeAttr(l.label) + '</b> <small>' + escapeAttr(l.detail) +
        '</small></span><span>' + escapeAttr(goalEffectText(l.effect)) +
        // V4 improvements: pausing is the lever's own action — it uses the real
        // pause (the subscription's note), so the lever, the yearly total and
        // the queue all move together, and the effect is recomputed from the
        // same surplus on the next render. The budget line itself is untouched:
        // pausing stops the charges, it does not rewrite the budget.
        (l.pauseKey ? '<button type="button" class="btn btn-sm btn-ghost sgl-pause" data-sub-pause="' + escapeAttr(l.pauseKey) + '" aria-label="Pause ' + escapeAttr(l.label) + '">Pause</button>' : '') +
        '</span></li>';
    }).join("") + '</ul><p class="sgl-levers-note">' +
    escapeAttr(fmtCurrency0.format(context.goal.left) + " to go; a normal month leaves " +
      fmtCurrency0.format(context.surplusMonthly) +
      (context.modeName ? " in " + context.modeName + " (what-if)" : "") +
      " — effects are " + GOAL_EFFECT_ASSUMPTION + ".") + '</p></div>';
}
