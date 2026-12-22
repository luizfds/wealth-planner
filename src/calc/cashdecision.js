import { addMonths } from "./savegoals.js";
import { cashStrategies } from "./loanstrategy.js";

export function projectedGoalMonth(left, pace, today){
  return left <= 0 ? today.slice(0, 7) : pace > 0 && left / pace < 1200 ? addMonths(today, left / pace) : null;
}

export function monthlyGoalScenario(goal, additional, today){
  if(!goal?.tracked || goal.missing.length || !(goal.left > 0) || !Number.isFinite(goal.pace) ||
    !Number.isFinite(additional) || additional <= 0) return null;
  return {
    baseline: projectedGoalMonth(goal.left, goal.pace, today),
    scenario: projectedGoalMonth(goal.left, goal.pace + additional, today),
    pace: goal.pace, additional
  };
}

/**
 * @typedef {object} CashDecisionRow
 * @property {string} kind
 * @property {?number} cash
 * @property {number} [amount]
 * @property {?string} [originalDate]
 * @property {?string} [goalDate]
 * @property {number} [remaining]
 * @property {number} [interest]
 * @property {{allocations:Array<{amount:number,target:object}>, avoided:number, forgone:number, net:?number}} [offset]
 */
export function cashDecision({ amount, minimum, reserve, today, goal, mortgage, offset }){
  /** @type {CashDecisionRow[]} */
  const rows = [{ kind: "reserve", cash: minimum }];
  if(goal && goal.left > 0){
    const allocation = Math.min(amount, goal.left);
    const remaining = goal.left - allocation;
    const pace = goal.monthly;
    rows.push({ kind: "goal", amount: allocation, cash: minimum == null ? null : minimum - allocation,
      originalDate: projectedGoalMonth(goal.left, pace, today), goalDate: projectedGoalMonth(remaining, pace, today), remaining });
  }
  if(mortgage && mortgage.rate > 0 && mortgage.balance > 0){
    const payment = Math.min(amount, mortgage.balance);
    const extra = cashStrategies(mortgage, { amount: payment, years: [1] }).strategies.find(s => s.kind === "extra");
    rows.push({ kind: "debt", amount: payment, cash: minimum == null ? null : minimum - payment, interest: extra.years[1].interestSaved });
  }
  if(offset) rows.push({ kind: "offset", cash: minimum, offset });
  return rows.map(row => ({
    ...row, reserveGap: row.cash == null || reserve == null ? null : Math.max(0, reserve - row.cash)
  }));
}
