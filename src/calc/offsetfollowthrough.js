import { accountFor } from "./accountlinks.js";
import { offsetRoom, priceOffsetAllocations } from "./offsetplanner.js";
import { addDays } from "./weekrecap.js";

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

// Check the saved allocations on the first date the whole transfer could be made.
// Use allocated dollars since an offset comparison may leave some of the requested cash unallocated.
export function checkPendingOffset({ source, legs, days, start, today, timingFor, taxDelta, earmarked }){
  const scheduled = [today, start, ...legs.map(leg => leg.target?.start)].filter(Boolean).sort().at(-1);
  const amount = legs.reduce((cents, leg) => cents + Math.round(leg.amount * 100), 0) / 100;
  if(!source) return { scheduled, amount, reason:"source" };
  if(!legs.length || legs.some(leg => !leg.target || !(leg.target.fraction > 0))) return { scheduled, amount, reason:"target" };
  if(earmarked) return { scheduled, amount, reason:"earmarked" };

  const timing = timingFor(amount, scheduled);
  if(timing && amount > timing.room) return { scheduled, amount, timing, reason:"buffer" };
  if(!timing && source.balance < amount) return { scheduled, amount, reason:"balance" };
  if(!timing) return { scheduled, amount, reason:"forecast" };

  const allocations = legs.map(({ amount, target }) => ({
    amount, target: { ...target, loan:{ ...target.loan, offsetBalance:target.currentOffset ?? target.loan.offsetBalance } }
  }));
  if(allocations.some(leg => offsetRoom(leg.target.loan, leg.target.fraction, scheduled) + 0.000001 < leg.amount)){
    return { scheduled, amount, reason:"capacity" };
  }
  if(!source.rateKnown || !Number.isInteger(days) || days < 1 || days > 365) return { scheduled, amount, reason:"estimate" };
  const price = priceOffsetAllocations({ source, allocations, start:scheduled, end:addDays(scheduled, days), taxDelta });
  const reason = price.net == null ? "estimate" : price.net <= 0 ? "savings" : null;
  return { scheduled, amount, price, reason };
}
