// The bank has one charge, while the budget uses its allocations. Older splits
// can have independently edited parts, so only group compatible movements.
export function splitPurchases(transactions, accountOf = row => row.account || ""){
  const groups = new Map();
  (transactions || []).forEach((tx, index) => {
    if(!tx?.splitGroup) return;
    if(!groups.has(tx.splitGroup)) groups.set(tx.splitGroup, []);
    groups.get(tx.splitGroup).push({tx,index});
  });
  const purchases = new Map();
  for(const [id, parts] of groups){
    if(parts.length < 2) continue;
    const first = parts[0].tx;
    const account = accountOf(first);
    const cents = parts.map(({tx}) => Math.round(Number(tx.amount) * 100));
    const sign = Math.sign(cents[0]);
    if(!first.date || !sign || cents.some(value => !Number.isSafeInteger(value) || Math.sign(value) !== sign) ||
      parts.some(({tx}) => tx.date !== first.date || accountOf(tx) !== account)) continue;
    const bankNames = new Set(parts.map(({tx}) => String(tx.bankWhat || "").trim()).filter(Boolean));
    const accountIds = new Set(parts.map(({tx}) => tx.accountId).filter(Boolean));
    if(bankNames.size > 1 || accountIds.size > 1) continue;
    const receipts = new Map();
    for(const {tx} of parts) for(const ref of tx.receipts || []) if(ref?.id) receipts.set(ref.id,ref);
    purchases.set(id, { id, parts, account,
      date:first.date, amount:cents.reduce((sum,value)=>sum+value,0)/100,
      what:parts.find(({tx}) => tx.splitWhat)?.tx.splitWhat || first.what || "",
      bankWhat:[...bankNames][0] || "", receipts:[...receipts.values()] });
  }
  return purchases;
}
