// ---------------- Goal effects (V4 slice 5, docs/design/v4-vision.md Move 5) ----------------
//
// A lever's effect on a savings goal, from the same two figures every surface already
// shows: what's left on the goal (goalStatus) and what a normal month leaves
// (scenarioTotals().regularNetMonthly). The assumption is always said with the figure:
// if the whole monthly surplus went to the goal. Pure — callers gather the goal, the
// surplus and the lever's monthly amount; nothing is re-derived here.

function r2(n){ return Math.round((Number(n) || 0) * 100) / 100 || 0; }

// The goal a lever speaks about: the first tracked, unfinished one (the deposit goal
// slice 4's ready-date uses). Null when there is nothing honest to measure against.
export function goalEffectContext(statuses, surplusMonthly){
  var goal = (statuses || []).find(function(g){ return g && g.tracked && g.left > 0; });
  if(!goal || !(Number(surplusMonthly) > 0)) return null;
  return { goal: goal, surplusMonthly: r2(surplusMonthly),
    monthsNow: goal.left / r2(surplusMonthly) };
}

// What a monthly change does to the ready date: change > 0 frees money (cancelling a
// subscription, a rate cut), change < 0 takes it away. deltaMonths is signed the way
// the date moves: negative is sooner, positive is later. Null when the change would
// swallow the whole surplus (the goal never arrives — no honest date to state) or
// there is nothing to measure.
export function goalEffect(context, monthlyChange){
  if(!context || !context.goal || !(context.surplusMonthly > 0)) return null;
  var change = Number(monthlyChange) || 0;
  if(!change) return null;
  var withChange = context.surplusMonthly + change;
  if(!(withChange > 0)) return null;
  var months = context.goal.left / withChange;
  return { goalName: context.goal.name, left: r2(context.goal.left),
    surplusMonthly: context.surplusMonthly, monthlyChange: r2(change),
    monthsNow: context.monthsNow, monthsWith: months,
    deltaMonths: months - context.monthsNow };
}

// "~3 weeks sooner", "less than a week later", "~1.5 months sooner" — weeks while the
// effect is under about two months (the scale a subscription moves), months beyond.
// A tiny effect is said as tiny, never rounded up into a claim.
export function goalEffectText(effect){
  if(!effect) return "";
  var months = Math.abs(effect.deltaMonths);
  var direction = effect.deltaMonths < 0 ? "sooner" : "later";
  var weeks = months * 52 / 12;
  if(weeks < 0.5) return "less than a week " + direction;
  if(months < 2){
    var w = Math.max(1, Math.round(weeks));
    return "~" + w + " week" + (w === 1 ? "" : "s") + " " + direction;
  }
  var m = Math.round(months * 10) / 10;
  return "~" + (Number.isInteger(m) ? m : m.toFixed(1)) + " month" + (m === 1 ? "" : "s") + " " + direction;
}

export const GOAL_EFFECT_ASSUMPTION = "if the whole monthly surplus went to it";
