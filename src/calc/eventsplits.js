import { fileProject } from "./projects.js";
import { link, linkedName } from "./accountlinks.js";

// One shared purchase can describe a bank transaction or an expense paid by a guest.
// Amounts in the split are integer cents. A bank transaction keeps its full amount.
export const HOUSEHOLD = "household";
export const cents = value => Math.round((Number(value) || 0) * 100);

export function sharingFor(st, eventId){
  return (st.eventSharing || []).find(group => group.id === eventId);
}

export function ensureSharing(st, eventId){
  const existing = sharingFor(st, eventId);
  if(existing) return existing;
  const group = { id: eventId, people: [], purchases: [] };
  if(!st.eventSharing) st.eventSharing = [];
  st.eventSharing.push(group);
  return group;
}

export function saveSharedPurchase(st, eventId, next, previous, tx, draft){
  const group = ensureSharing(st, eventId);
  if(previous) group.purchases.splice(group.purchases.indexOf(previous), 1, next);
  else group.purchases.push(next);
  const refile = tx && (tx.project || tx.trip) !== eventId;
  if(refile) fileProject(st, tx, eventId);
  if(draft) st.transactions.push(draft);
  return refile || draft ? ["eventSharing", "transactions"] : ["eventSharing"];
}

export function participants(group){
  return [{ id: HOUSEHOLD, name: "You" }].concat(group?.people || []);
}

export function normaliseEventSharing(value){
  if(!Array.isArray(value)) return [];
  const text = value => typeof value === "string" && value.trim() !== "";
  const distinct = rows => rows.filter((row, index) => rows.findIndex(x => x.id === row.id) === index);
  return distinct(value.filter(group => text(group?.id))).map(group => {
    const people = distinct((Array.isArray(group.people) ? group.people : [])
      .filter(person => text(person?.id) && person.id !== HOUSEHOLD && text(person.name)));
    const ids = new Set([HOUSEHOLD, ...people.map(person => person.id)]);
    const purchases = distinct((Array.isArray(group.purchases) ? group.purchases : []).filter(row => text(row?.id) &&
      ids.has(row.paidBy) && (text(row.transactionId) ? row.paidBy === HOUSEHOLD :
        row.paidBy !== HOUSEHOLD && cents(row.amount) > 0 && text(row.what) && text(row.date)))).flatMap(row => {
      const shares = (Array.isArray(row.shares) ? row.shares : []).filter(part => ids.has(part?.person) &&
        Number.isSafeInteger(part.cents) && part.cents > 0);
      const unique = shares.filter((part, i) => shares.findIndex(x => x.person === part.person) === i);
      return unique.length ? [{ ...row, shares: unique }] : [];
    });
    return { id: group.id, people, purchases };
  });
}

// Largest remainders get spare cents so even and custom splits always add up.
export function allocateShares(total, weights){
  const sum = weights.reduce((n, row) => n + row.cents, 0);
  if(!sum) return [];
  const absolute = Math.abs(total);
  const portions = weights.map(row => {
    const raw = absolute * row.cents / sum;
    const amount = Math.floor(raw);
    return { person: row.person, amount, remainder: raw - amount };
  });
  const remaining = absolute - portions.reduce((n, row) => n + row.amount, 0);
  portions.slice().sort((a, b) => b.remainder - a.remainder).slice(0, remaining).forEach(row => { row.amount++; });
  return portions.map(row => ({ person: row.person, cents: Math.sign(total) * row.amount }));
}

export function householdShare(amount, shares){
  return allocateShares(cents(amount), shares).find(row => row.person === HOUSEHOLD)?.cents || 0;
}

export function sharedPurchaseFor(st, tx){
  const eventId = tx.project || tx.trip;
  const id = cents(tx.amount) < 0 ? tx.refundOf : tx.id;
  if(!eventId || !id || (Number(tx.amount) <= 0 && !tx.refundOf)) return undefined;
  return sharingFor(st, eventId)?.purchases.find(row => row.transactionId === id);
}

export function purchaseLines(group, transactions){
  if(!group?.purchases.length) return [];
  const byId = new Map(transactions.map(tx => [tx.id, tx]));
  const refunds = new Map();
  transactions.forEach(tx => {
    if(tx.refundOf && cents(tx.amount) < 0 && (tx.trip || tx.project) === group.id){
      const entries = refunds.get(tx.refundOf) || [];
      entries.push(tx);
      refunds.set(tx.refundOf, entries);
    }
  });
  return group.purchases.flatMap(record => {
    if(!record.transactionId) return [{ record, title: record.what, date: record.date, amount: record.amount, refunds: [] }];
    const tx = byId.get(record.transactionId);
    if(!tx || (tx.trip || tx.project) !== group.id || !(cents(tx.amount) > 0)) return [];
    return [{ record, title: tx.what || "Shared purchase", date: tx.date, amount: tx.amount, refunds: refunds.get(tx.id) || [] }];
  });
}

// A view of the rows for event budgets and planned items. The spending and account ledgers
// retain the bank movements. Guest purchases contribute only the household's share.
export function eventBudgetTransactions(st, event){
  const group = sharingFor(st, event.id);
  if(!group?.purchases.length) return st.transactions;
  const active = purchaseLines(group, st.transactions);
  const linked = new Map(active.filter(row => row.record.transactionId).map(row => [row.record.transactionId, row.record]));
  const transactions = st.transactions.map(tx => {
    if((tx.project || tx.trip) !== event.id) return tx;
    const split = linked.get(cents(tx.amount) < 0 ? tx.refundOf : tx.id);
    return split ? { ...tx, amount: householdShare(tx.amount, split.shares) / 100 } : tx;
  });
  active.filter(row => !row.record.transactionId).forEach(row => {
    transactions.push({
      [(st.trips || []).some(trip => trip.id === event.id) ? "trip" : "project"]: event.id, linkedExpenseId: event.lineId || null,
      date: row.date, amount: householdShare(row.amount, row.record.shares) / 100
    });
  });
  return transactions;
}

export function sharingSummary(group, transactions, transfers){
  const people = participants(group);
  const balances = new Map(people.map(person => [person.id, 0]));
  const change = (person, amount) => {
    if(balances.has(person)) balances.set(person, balances.get(person) + amount);
  };
  const rows = purchaseLines(group, transactions);
  let total = 0, share = 0, paid = 0;
  rows.forEach(row => {
    [row.amount].concat(row.refunds.map(tx => tx.amount)).forEach(amount => {
      const cost = cents(amount);
      total += cost;
      change(row.record.paidBy, cost);
      if(row.record.paidBy === HOUSEHOLD) paid += cost;
      allocateShares(cost, row.record.shares).forEach(part => {
        change(part.person, -part.cents);
        if(part.person === HOUSEHOLD) share += part.cents;
      });
    });
  });
  const payments = transfers.filter(tx => tx.eventRepayment?.eventId === group?.id && !!group);
  let cash = paid;
  payments.forEach(tx => {
    const { from, to } = tx.eventRepayment;
    const amount = cents(tx.amount);
    change(from, amount);
    change(to, -amount);
    if(from === HOUSEHOLD) cash += amount;
    if(to === HOUSEHOLD) cash -= amount;
  });
  const debtors = [], creditors = [];
  balances.forEach((balance, id) => {
    if(balance < 0) debtors.push({ id, amount: -balance });
    if(balance > 0) creditors.push({ id, amount: balance });
  });
  const due = [];
  let debtor = 0, creditor = 0;
  while(debtor < debtors.length && creditor < creditors.length){
    const payer = debtors[debtor], payee = creditors[creditor];
    const amount = Math.min(payer.amount, payee.amount);
    due.push({ from: payer.id, to: payee.id, amount });
    payer.amount -= amount;
    payee.amount -= amount;
    if(!payer.amount) debtor++;
    if(!payee.amount) creditor++;
  }
  return { rows, total, share, paid, cash, payments, due, balance: balances.get(HOUSEHOLD) || 0 };
}

// A matched repayment uses the bank row's date, amount and account. Unlinking
// restores its former classification. Manual entries may be kept in the event only.
export function recordRepayment(st, eventId, payment, id, source, verified = false){
  const original = source?.row;
  const group = sharingFor(st, eventId);
  const due = !verified && sharingSummary(group, st.transactions, st.transfers).due.find(row => row.from === payment.from && row.to === payment.to);
  const amount = cents(original ? Math.abs(original.amount) : payment.amount);
  if(!(amount > 0) || (!verified && (!due || amount > due.amount))) return null;
  if(source && ((source.key !== "transactions" && source.key !== "incomeLog") || !st[source.key].includes(original))) return null;
  const account = original ? original.account || payment.account : payment.account;
  const transfer = {
    id, date: original?.date || payment.date, what: original?.what || payment.what || "Event repayment", amount: amount / 100,
    from: payment.from === HOUSEHOLD ? account || "" : "", to: payment.to === HOUSEHOLD ? account || "" : "",
    eventRepayment: { eventId, from: payment.from, to: payment.to }
  };
  if(source || payment.bankRow) transfer.eventRepayment.bankRow = true;
  if(source){
    transfer.eventRepayment.original = { key: source.key, row: original };
    st[source.key].splice(st[source.key].indexOf(original), 1);
  }
  st.transfers.push(transfer);
  return transfer;
}

export function removeRepayment(st, transfer){
  const index = st.transfers.indexOf(transfer);
  if(index === -1 || !transfer.eventRepayment) return [];
  st.transfers.splice(index, 1);
  const original = transfer.eventRepayment.original;
  if(original && (original.key === "transactions" || original.key === "incomeLog") &&
      !st[original.key].some(tx => tx.id === original.row.id)){
    const account = linkedName(transfer, transfer.from ? "from" : "to", st);
    if(account) link(original.row, "account", account, st);
    st[original.key].push(original.row);
    return ["transfers", original.key];
  }
  return ["transfers"];
}
