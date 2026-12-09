import { accountFor } from "./accountlinks.js";

function uniqueAccount(accounts, link){
  const matches = accounts.filter(account => account.link === link);
  return matches.length === 1 ? matches[0] : null;
}

export function matchOffsetTransfers(st, plans, today){
  const matches = new Map();
  const counts = new Map();
  const accounts = st.accounts || [];
  for(const [id, plan] of plans){
    if(!plan.start || !Array.isArray(plan.allocations) || !plan.allocations.length) continue;
    const source = uniqueAccount(accounts, "asset:" + plan.source) || uniqueAccount(accounts, "offset:" + plan.source);
    if(!source) continue;
    const start = [plan.start, plan.savedOn].filter(Boolean).sort().at(-1);
    const legs = plan.allocations.map(allocation => {
      const target = uniqueAccount(accounts, "offset:" + allocation.id);
      return target && (st.transfers || []).filter(transfer =>
        transfer.id && transfer.date >= start && transfer.date >= (allocation.start || "") && transfer.date <= today &&
        Math.round(Number(transfer.amount) * 100) === Math.round(allocation.amount * 100) &&
        accountFor(transfer, "from", st)?.id === source.id && accountFor(transfer, "to", st)?.id === target.id);
    });
    for(const candidates of legs){
      for(const transfer of candidates || []) counts.set(transfer.id, (counts.get(transfer.id) || 0) + 1);
    }
    matches.set(id, legs);
  }
  return new Map([...matches].flatMap(([id, legs]) =>
    legs.every(list => list?.length === 1 && counts.get(list[0].id) === 1)
      ? [[id, legs.map(list => list[0])]] : []));
}
