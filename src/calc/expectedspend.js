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
