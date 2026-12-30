export function projectSpent(project, transactions){
  return (transactions || []).reduce(function(sum, tx){
    return sum + (tx.project === project.id ? Number(tx.amount) || 0 : 0);
  }, Number(project.spent) || 0);
}
export function projectRemaining(project, transactions){
  return Math.max(0, (Number(project.budget) || 0) - projectSpent(project, transactions));
}
// A refund inherits the history of its shared purchase. Look up the record even
// if an older edit left the transaction filed to the wrong event.
export function sharedEventForTransaction(st, tx){
  const id = Number(tx.amount) < 0 ? tx.refundOf : tx.id;
  return id && (st.eventSharing || []).find(group => group.purchases.some(row => row.transactionId === id));
}

export function canFileEvent(st, tx, id){
  if((tx.project || tx.trip || "") === id) return true;
  const group = sharedEventForTransaction(st, tx);
  if(group) return group.id === id && !!eventBudget(st, id);
  if(tx.forProperty) return false;
  return !id || !!eventBudget(st, id) && !eventBudget(st, id).archived;
}

export function fileProject(st, tx, id){
  if(!canFileEvent(st, tx, id)) return false;
  if((tx.project || tx.trip || "") === id) return true;
  if((tx.project || tx.trip) !== id) { delete tx.eventItemId; delete tx.eventGeneral; delete tx.autoEventItem; }
  if(tx.trip && !id) tx.tripNo = tx.trip;
  delete tx.project;
  delete tx.trip;
  var trip = (st.trips || []).find(function(t){ return t.id === id; });
  if(trip){ tx.trip = trip.id; tx.linkedExpenseId = trip.lineId; delete tx.tripNo; }
  else if((st.projects || []).some(function(p){ return p.id === id; })){
    tx.project = id;
    tx.linkedExpenseId = null;
  }
  return true;
}

export function eventBudget(st, id){
  return (st.projects || []).concat(st.trips || []).find(function(event){ return event.id === id; });
}

export function availableEventBudgets(st, selected){
  return (st.projects || []).concat(st.trips || []).filter(event => !event.archived || event.id === selected);
}

export function eventItem(event, id){
  return id && event && (event.items || []).find(function(item){ return item.id === id; });
}

export function itemSpending(event, transactions){
  var totals = new Map();
  (transactions || []).forEach(function(tx){
    if((tx.project || tx.trip) !== event.id || !tx.eventItemId) return;
    var amount = Math.round((Number(tx.amount) || 0) * 100);
    totals.set(tx.eventItemId, (totals.get(tx.eventItemId) || 0) + amount);
  });
  return totals;
}

export function eventBudgetItems(event, transactions, spent){
  const paidByItem = itemSpending(event, transactions);
  const rows = (event.items || []).map(item => {
    const paid = paidByItem.get(item.id) || 0;
    const estimate = Math.round((Number(item.budget) || 0) * 100);
    return { item, paid, estimate, remaining:Math.max(0, estimate - paid) };
  });
  const open = rows.filter(row => row.remaining > 0).sort((a,b) =>
    String(a.item.paymentDate || "9999").localeCompare(String(b.item.paymentDate || "9999")));
  const covered = rows.filter(row => row.remaining === 0);
  const planned = open.reduce((sum,row) => sum + (["wishlist","cancelled"].includes(row.item.stage) ? 0 : row.remaining), 0);
  return { open, covered, planned, unassigned:Math.round(spent * 100) - rows.reduce((sum,row) => sum + row.paid, 0) };
}

// Keep the original transaction IDs, receipt links and bank import evidence.
export function itemTransfer(st,from,to,item){
  if(!item || !from || !to || from===to || from.archived || to.archived ||
    !eventItem(from,item.id) || eventItem(to,item.id)) return null;
  const rows=st.transactions.filter(t=>(t.project || t.trip)===from.id && t.eventItemId===item.id);
  const ids=new Set(rows.map(t=>t.id));
  const linked=st.transactions.filter(t=>t.refundOf && ids.has(t.refundOf) && !rows.includes(t));
  const moves=rows.concat(linked);
  if(moves.some(t=>!t.id || t.forProperty || !canFileEvent(st,t,to.id) || sharedEventForTransaction(st,t) ||
    (t.eventItemId && t.eventItemId!==item.id) || ((t.project || t.trip) && (t.project || t.trip)!==from.id) ||
    (t.refundOf && !ids.has(t.refundOf)))) return null;
  const changes=new Map(moves.map(t=>{
    const copy={...t};
    fileProject(st,copy,to.id);
    copy.eventItemId=item.id;
    return [t,copy];
  }));
  return {transactions:st.transactions.map(t=>changes.get(t) || t),count:moves.length};
}
