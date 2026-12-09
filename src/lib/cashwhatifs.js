const MAX_MONEY = 1e9;

export function validCashWhatIf(draft){
  return Number.isFinite(draft.rateRise) && draft.rateRise >= 0 && draft.rateRise <= 10 &&
    Number.isFinite(draft.incomeChange) && Math.abs(draft.incomeChange) <= MAX_MONEY &&
    Number.isFinite(draft.expense) && draft.expense >= 0 && draft.expense <= MAX_MONEY &&
    Number.isFinite(draft.monthlyImprovement) && draft.monthlyImprovement >= 0 && draft.monthlyImprovement <= MAX_MONEY &&
    [draft.incomeStart, draft.expenseMonth].every(month => Number.isInteger(month) && month >= 0 && month < 12);
}

export function validSavedCashWhatIf(row){
  return row && typeof row.id === "string" && row.id.length > 0 && typeof row.name === "string" &&
    row.name.trim().length > 0 && row.name.length <= 60 && validCashWhatIf(row);
}
