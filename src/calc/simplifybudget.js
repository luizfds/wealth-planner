import { typicalMonthly } from "./adjustplan.js";
import { isActiveOn, periodsOf } from "./ledger.js";
import { addDays } from "./weekrecap.js";

const cents = value => Math.round(value * 100);
const keyOfAccount = line => line.accountId || line.account || "";

export function simplifiableLines(st, today){
  const start = today.slice(0,7) + "-01";
  const linked = new Set([...(st.trips || []), ...(st.projects || [])].map(event=>event?.lineId));
  for(const payment of st.autoPayments || []) linked.add(payment?.line);
  for(const changes of Object.values(st.scenarioChanges || {})) for(const change of changes || []) linked.add(change?.rowId);
  return (st.shared || []).filter(line=>line?.id && !linked.has(line.id) && !line.endDate && (!line.startDate || line.startDate < start) &&
    !line.irregular && !line.computed && !line.homeCost && !line.propertyId && !line.claimProperty && !line.deductible && !line.oneOff &&
    !line.dueDay && !line.dueMonth && line.billKind !== "bill" && !Object.keys(line.scenarioOverrides || {}).length &&
    ["Weekly","Fortnightly","Monthly"].includes(line.freq) && Number(line.amount) >= 0);
}

export function budgetSimplification(st, draft, today){
  const eligible = simplifiableLines(st,today);
  const start = today.slice(0,7) + "-01";
  const ids = [...new Set(draft.ids)];
  const lines = ids.map(id=>eligible.find(line=>line.id===id));
  const combine = draft.mode !== "retire";
  if(lines.some(line=>!line)) return { eligible, error:"A selected line changed. Remove it and review the remaining lines." };
  const rows = lines.map(line=>{
    const monthly = periodsOf(line.amount,line.freq).monthly;
    const typical = typicalMonthly(line,st.transactions,today,monthly);
    return { line, monthly, typical };
  });
  const base = { eligible, rows, start, combine };
  if(lines.length < (combine ? 2 : 1)) return { ...base, error:combine ? "Add at least two lines to combine." : "Add at least one line to retire." };
  const sample = lines[0];
  if(combine && lines.some(line=>(line.classification || "N/A") !== (sample.classification || "N/A") || keyOfAccount(line) !== keyOfAccount(sample))){
    return { ...base, error:"Choose lines with the same Essential or Lifestyle classification and paying account." };
  }
  const before = cents(rows.reduce((sum,row)=>sum+row.monthly,0))/100;
  const typical = rows.every(row=>row.typical.months>=3 && row.typical.monthsSpent>0 && row.typical.monthly>=0)
    ? cents(rows.reduce((sum,row)=>sum+row.typical.monthly,0))/100 : null;
  const name = (draft.name == null ? sample.what || "" : draft.name).trim();
  const entry = draft.amount == null ? before : draft.amount;
  const amount = combine ? Number(entry) : 0;
  const error = combine && (!name || String(entry).trim() === "" || !Number.isSafeInteger(cents(amount)) || amount<0)
    ? "Enter a name and a monthly amount of $0 or more." : "";
  const moved = combine ? (st.transactions || []).filter(row=>row?.date >= start && ids.includes(row.linkedExpenseId)) : [];
  return { ...base, before, typical, name, amount:cents(amount)/100, moved, error };
}

export function applyBudgetSimplification(st, plan, id){
  if(plan.error || (plan.combine && (!id || st.shared.some(line=>line?.id===id)))) return null;
  const lines = new Map(plan.rows.map(({line})=>[line.id,line]));
  const ended = new Map();
  const transactions = new Map();
  const target = plan.combine ? {
    id, what:plan.name, startDate:plan.start, freq:"Monthly", amount:plan.amount, billKind:"spending",
    classification:plan.rows[0].line.classification || "N/A", account:plan.rows[0].line.account || "",
    ...(plan.rows[0].line.accountId ? { accountId:plan.rows[0].line.accountId } : {}),
    category:plan.rows.every(({line})=>(line.category || "")===(plan.rows[0].line.category || "")) ? plan.rows[0].line.category || "" : ""
  } : null;
  st.shared = st.shared.map(line=>{
    if(!lines.has(line?.id)) return line;
    const next = { ...line, endDate:addDays(plan.start,-1), budgetReplacement:target?.id || "" };
    ended.set(line.id,next);
    return next;
  });
  if(target){
    st.shared.push(target);
    const moving = new Set(plan.moved);
    st.transactions = st.transactions.map(row=>{
      if(!moving.has(row)) return row;
      const source = lines.get(row.linkedExpenseId);
      const next = { ...row, linkedExpenseId:id, what:row.what || source.what || "", category:row.category || source.category || "" };
      transactions.set(next,row);
      return next;
    });
  }
  return function undo(){
    if([...ended.values()].some(line=>!st.shared.includes(line))) return false;
    if(target && (!st.shared.includes(target) || [...transactions.keys()].some(row=>!st.transactions.includes(row)) ||
      st.transactions.some(row=>row?.linkedExpenseId===id && !transactions.has(row)) ||
      (st.importRules || []).some(rule=>rule?.linkedExpenseId===id))) return false;
    st.shared = st.shared.filter(line=>line!==target).map(line=>ended.get(line?.id)===line ? lines.get(line.id) : line);
    if(target) st.transactions = st.transactions.map(row=>transactions.get(row) || row);
    return true;
  };
}

// A rule still names the line it was taught. Follow replacements only after that
// line ends, so importing old statements keeps the budget that was in effect.
export function routedBudgetLine(id, lines, date){
  const source = id && lines.find(line=>line?.id===id);
  if(!source || typeof source.budgetReplacement !== "string" || !date) return null;
  let line = source;
  const seen = new Set();
  while(line?.endDate && date > line.endDate && typeof line.budgetReplacement === "string"){
    if(seen.has(line.id)) return { source, line:null };
    seen.add(line.id);
    line = line.budgetReplacement ? lines.find(other=>other?.id===line.budgetReplacement) : null;
  }
  return { source, line:line && isActiveOn(line,date) ? line : null };
}
