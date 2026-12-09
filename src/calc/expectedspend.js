import { localDateStr } from "../lib/format.js";

// An expectation is entered in the line's own frequency. The budget remains the
// full-spend case, including when a scenario sets a lower amount for that line.
export function supportsExpectedSpend(line){
  return !line.computed && !line.irregular && !["Savings", "N/A"].includes(line.classification) &&
    Number(line.amount) >= 0;
}

export function expectedSpendFor(line){
  return supportsExpectedSpend(line) && typeof line.expectedSpend === "number" &&
    Number.isFinite(line.expectedSpend) && line.expectedSpend >= 0
    ? Math.min(Number(line.amount), line.expectedSpend)
    : Number(line.amount) || 0;
}

export function payPerUsePrice(line){
  const cost = line.pipCost;
  return (cost?.kind === "visit" || cost?.kind === "pack") &&
    typeof cost.amount === "number" && Number.isFinite(cost.amount) && cost.amount > 0 ? cost.amount : null;
}

export function estimateFromUsage(line, quantity){
  const price = payPerUsePrice(line);
  if(!supportsExpectedSpend(line) || price == null || !Number.isFinite(quantity) || quantity < 0) return null;
  const estimate = Math.round(price * quantity * 100) / 100;
  return Number.isFinite(estimate) ? estimate : null;
}

export function validUsageBasis(plan, freq){
  return plan?.freq === freq && ["visit", "pack"].includes(plan?.kind) &&
    Number.isFinite(plan.price) && plan.price > 0 && Number.isFinite(plan.quantity) && plan.quantity >= 0 &&
    Number.isFinite(plan.price * plan.quantity);
}

export function usageBasisText(line, month = localDateStr().slice(0, 7)){
  const plans = [line.usageBasis, line.usageOnce?.month === month ? line.usageOnce : null];
  return plans.filter(plan => validUsageBasis(plan, line.freq)).map(plan => {
    const basis = plan.quantity + " × $" + plan.price.toFixed(2) + " per " + plan.kind + " = $" +
      (plan.quantity * plan.price).toFixed(2) + (plan.month ? " for one period this month" : " (" + plan.freq.toLowerCase() + ")");
    const current = payPerUsePrice(line);
    return basis + (current != null && (current !== plan.price || line.pipCost.kind !== plan.kind) ?
      ". Current price is $" + current.toFixed(2) + " per " + line.pipCost.kind + ". Review and apply to update." : ".");
  }).join(" ");
}
