import { liquidityForecast } from "./liquidity.js";

export function compareCashStress(inputs, changes){
  const baseline = liquidityForecast({ ...inputs, stressPct: 0 });
  const months = inputs.months.map((month, i) => {
    const income = i >= changes.incomeStart ? changes.incomeChange : 0;
    const expense = i === changes.expenseMonth ? changes.expense : 0;
    return { ...month, net: month.net + income - expense };
  });
  const trial = liquidityForecast({ ...inputs, months, stressPct: changes.rateRise });
  return {
    baseline,
    trial,
    monthlyCashAdjustments: trial.months.map((month, i) => Math.round((month.net - baseline.months[i].net) * 100) / 100),
    difference: baseline.startCash == null || !baseline.lowest || !trial.lowest ? null : trial.lowest.balance - baseline.lowest.balance
  };
}
