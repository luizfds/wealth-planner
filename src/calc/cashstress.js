import { liquidityForecast } from "./liquidity.js";

export function compareCashStress(inputs, changes){
  const baseline = liquidityForecast({ ...inputs, stressPct: 0 });
  const trial = stressForecast(inputs, changes);
  return {
    baseline,
    trial,
    monthlyCashAdjustments: trial.months.map((month, i) => Math.round((month.net - baseline.months[i].net) * 100) / 100),
    difference: baseline.startCash == null || !baseline.lowest || !trial.lowest ? null : trial.lowest.balance - baseline.lowest.balance
  };
}

function stressForecast(inputs, changes){
  const months = inputs.months.map((month, i) => {
    const income = i >= changes.incomeStart ? changes.incomeChange : 0;
    const expense = i === changes.expenseMonth ? changes.expense : 0;
    return { ...month, net: month.net + income - expense + (changes.monthlyImprovement ?? 0) };
  });
  return liquidityForecast({ ...inputs, months, stressPct: changes.rateRise });
}

export function cashStressResponses(inputs, changes, trial){
  const target = Math.max(0, trial.reserveTarget || 0);
  if(trial.startCash == null || trial.missing.length || !trial.months.some(month => month.balance < target)) return null;

  // A fixed monthly improvement accumulates every month. The tightest gap per
  // elapsed month sets the amount needed to protect every month-end balance.
  const monthlyExtra = Math.ceil(Math.max(...trial.months.map((month, i) => (target - month.balance) / (i + 1))));
  const monthlyImprovement = (changes.monthlyImprovement ?? 0) + monthlyExtra;
  const improvement = stressForecast(inputs, { ...changes, monthlyImprovement });
  const lowestMonthEnd = forecast => Math.min(...forecast.months.map(month => month.balance));
  const currentLow = lowestMonthEnd(trial);
  let delay = null;
  for(let month = changes.expenseMonth + 1; changes.expense > 0 && month < trial.months.length; month++){
    const forecast = stressForecast(inputs, { ...changes, expenseMonth: month });
    const lowest = lowestMonthEnd(forecast);
    if(lowest > (delay?.lowest ?? currentLow)){
      delay = { month, lowest, improvement: lowest - currentLow };
      if(lowest >= target) break;
    }
  }
  return { target, monthlyExtra, monthlyImprovement, improvedLow: lowestMonthEnd(improvement), delay,
    openingGap: Math.max(0, target - trial.startCash) };
}

export function savedCashStressRisks(inputs, rows, baseline = liquidityForecast({ ...inputs, stressPct: 0 })){
  if(baseline.startCash == null || baseline.missing.length || !baseline.months.length) return [];
  const reserve = Math.max(0, baseline.reserveTarget || 0);
  return rows.flatMap(row => {
    const trial = stressForecast(inputs, row);
    if(trial.missing.length) return [];
    const index = trial.months.findIndex((month, i) => month.balance < reserve && month.balance < baseline.months[i].balance);
    if(index < 0) return [];
    const month = trial.months[index];
    return [{ row, month, index, reserve, baselineBalance: baseline.months[index].balance }];
  }).sort((a, b) => a.index - b.index || a.month.balance - b.month.balance);
}
