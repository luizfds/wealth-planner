// Payment dates, instalments and deposit assets shared by purchase calculations and household migration.

/** @param {any} n */
function num(n){ var v = Number(n); return isFinite(v) ? v : 0; }

export function paymentDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
}

export function normalisePurchaseInstalments(rows){
  const seen = new Set();
  return (Array.isArray(rows) ? rows : []).flatMap(row => {
    const id = row?.id, dueDate = paymentDate(row?.dueDate), cents = Math.round(Number(row?.amount) * 100);
    if(typeof id !== "string" || !id || seen.has(id) || !dueDate || !Number.isSafeInteger(cents) || cents <= 0) return [];
    seen.add(id);
    return [{ id, dueDate, amount:cents / 100 }];
  }).sort((a,b) => a.dueDate.localeCompare(b.dueDate));
}

export function usesLinkedDeposit(p){
  return p.depositFromTransactions ?? !(num(p.deposit) > 0);
}
export function purchasePaymentTotal(transactions, id, cost, today){
  var cents = (transactions || []).reduce((sum, t) => t?.forProperty === id && t.forCost === cost && (!today || !t.date || t.date <= today) ?
    sum + Math.round(num(t.amount) * 100) : sum, 0);
  return Math.max(0, cents) / 100;
}
export function depositBalance(p, transactions, today){
  var linked = purchasePaymentTotal(transactions, p.id, "deposit", today);
  var manual = Math.max(0, num(p.deposit));
  var useLinked = usesLinkedDeposit(p);
  var paid = useLinked ? linked : manual;
  var target = Math.max(0, num(p.depositTarget));
  return { manual, linked, useLinked, paid, target, remaining:Math.max(0, Math.round((target - paid) * 100) / 100) };
}
// null means there is no instalment to offer. Zero opens a blank amount when the target is unknown.
export function nextDepositPayment(balance){
  if(balance.target > 0){
    var recorded = !balance.useLinked && balance.remaining > 0 ? Math.max(balance.manual, balance.linked) : balance.linked;
    return Math.max(0, Math.round((balance.target - recorded) * 100) / 100) || null;
  }
  if(balance.useLinked) return 0;
  return balance.linked > 0 ? null : balance.manual;
}

// The deposit is held from exchange to settlement as an on-ledger asset.
export function syncDepositAsset(st, p, genId, today){
  st.assets = st.assets || [];
  var i = p.depositAssetId ? st.assets.findIndex(function(a){ return a && a.id === p.depositAssetId; }) : -1;
  var amount = usesLinkedDeposit(p) ? purchasePaymentTotal(st.transactions, p.id, "deposit", today) : Math.max(0, num(p.deposit));
  if(!(amount > 0)){
    var changed = i !== -1 || !!p.depositAssetId;
    if(i !== -1) st.assets.splice(i, 1);
    delete p.depositAssetId;
    return changed;
  }
  var what = "Deposit held — " + (p.what || "a home");
  if(i === -1){
    p.depositAssetId = p.depositAssetId || genId("dep");
    st.assets.push({ id: p.depositAssetId, what: what, category: "Other", amount: amount, history: [], depositFor: p.id });
    return true;
  }
  var asset = st.assets[i];
  if(asset.what === what && asset.amount === amount) return false;
  asset.what = what;
  asset.amount = amount;
  return true;
}
export function syncLinkedPurchaseDeposits(st, genId, today){
  var changed = false;
  for(const p of st.purchases || []){
    if(p?.id && usesLinkedDeposit(p) && syncDepositAsset(st, p, genId, today)) changed = true;
  }
  return changed;
}
