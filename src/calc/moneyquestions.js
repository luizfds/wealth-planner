import { monthKindOfTx, monthSplit } from "./budgetsplit.js";
import { upcomingBills } from "./bills.js";
import { autoPaysBetween } from "./autopay.js";
import { budgetTransactions } from "./eventsplits.js";
import { daysUntil, isActiveOn, nextPayDate } from "./ledger.js";
import { MONTH_NAMES, monthBounds, monthLabel, shiftMonth } from "./monthreview.js";
import { spendingTransactions } from "./propertymoney.js";
import { spendByCategoryByMonth } from "./trends.js";
import { addDays } from "./weekrecap.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";

export const MONEY_QUESTIONS = ["How much did I spend this month?", "What changed in Lifestyle spending?",
  "How much is left for Lifestyle?", "What bills are due in the next 7 days?"];

const spendingWords = /\b(spend|spent|spending|purchases|outgoings)\b/;
const comparisonWords = /\b(compare|changed?|different|more|less|increase|decrease|higher|lower|why|vs|versus|up|down)\b/;
const money = value=>fmtCurrency2.format(value);
const tidyText = value=>String(value || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
const singular = word=>word.replace(/ies\b/g,"y").replace(/(?<=\p{L}{3})s\b/gu,"");
const sum = rows=>Math.round(rows.reduce((total,row)=>total + Math.round((Number(row.amount) || 0)*100),0))/100;
const fullDate = date=>fmtDate(date,{year:true});
const periodText = (from,to)=> from === to ? fullDate(from) : fmtDate(from) + " to " + fullDate(to);

function dateWords(raw, base, today){
  const months = [];
  let invalid = false;
  const rest = raw.replace(/\b(\d{4})-(\d{2})(?:-\d{2})?\b|\b(this|last|previous|next) month\b/gi,
    (text,year,month,relative)=>{
      if(year){
        if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(text) || Number(year)<1900) invalid = true;
        else months.push(year+"-"+month);
      }else months.push(shiftMonth(base,relative.toLowerCase()==="next" ? 1 : relative.toLowerCase()==="this" ? 0 : -1));
      return " ";
    }).replace(/\bin (january|february|march|april|may|june|july|august|september|october|november|december)(?: (\d{4}))?\b|\b(january|february|march|april|may|june|july|august|september|october|november|december) (\d{4})\b/gi,
    (text,month,year,fullMonth,fullYear)=>{
      const number = MONTH_NAMES.findIndex(name=>name.toLowerCase()===(month || fullMonth).toLowerCase())+1;
      let key = (year || fullYear || base.slice(0,4))+"-"+String(number).padStart(2,"0");
      if(!year && !fullYear && key > today.slice(0,7)) key = shiftMonth(key,-12);
      months.push(key);
      return " ";
    });
  if(/\b(yesterday|last week|this week|last year|this year|all time|year to date|on \d|since |between )\b/i.test(rest)) invalid = true;
  return { months:[...new Set(months)], rest:tidyText(rest), invalid };
}

function findScope(text, lines, categories, month){
  if(/\blifestyle\b/.test(text)) return { kind:"group", label:"Lifestyle", value:"lifestyle" };
  if(/\bessentials?\b/.test(text)) return { kind:"group", label:"Essentials", value:"essential" };
  const labels = new Map();
  for(const label of categories || []) if(label) labels.set(label,{ kind:"category", label, value:label });
  const lineChoices = new Map();
  for(const line of lines){
    if(!line?.id || !line.what) continue;
    if(!lineChoices.has(line.what)) lineChoices.set(line.what,[]);
    lineChoices.get(line.what).push(line);
  }
  for(const [label, matches] of lineChoices){
    const line = matches.find(item=>isActiveOn(item,month+"-15")) || matches[0];
    // A category of the same name is the ordinary spending view. Keep the plan link behind it.
    const category = labels.get(label);
    const ids = [...new Set(matches.map(item=>item.id))];
    labels.set(label,category ? { ...category, lineId:line.id, ids } : { kind:"line", label, value:line.id, lineId:line.id, ids });
  }
  const phrase = " " + singular(text) + " ";
  const matches = [...labels.values()].filter(scope=>{
    const label = singular(tidyText(scope.label));
    return label && phrase.includes(" "+label+" ");
  }).sort((a,b)=>b.label.length-a.label.length);
  const best = matches[0];
  return best && matches.some(item=>item!==best && !singular(tidyText(best.label)).includes(singular(tidyText(item.label)))) ? null : best;
}

const reply = (title, detail, rows = [], source = null, context = null)=>({ title, detail, rows, source, context });

function answerBills(text, household, lines, today){
  const byPayday = /\b(pay ?day|next pay)\b/.test(text);
  const overdue = /\boverdue\b/.test(text);
  const days = text.match(/\bnext (\d{1,3}) days?\b/);
  let through = overdue || /\btoday\b/.test(text) ? 0 : days ? Number(days[1]) : 7;
  let payday;
  if(byPayday){
    payday = (household.income || []).filter(line=>line && !line.oneOff && !line.irregular &&
      ["Weekly","Fortnightly","Monthly"].includes(line.freq) && Number(line.amount)>0 && isActiveOn(line,today))
      .map(line=>nextPayDate(line,household.transactions || [],today)).filter(Boolean).sort()[0];
    if(!payday) return reply("There’s no scheduled payday to use", "Set a pay schedule in Money → Income, or ask what’s due in the next 7 days.",[],{ kind:"income" });
    through = daysUntil(payday,today)-1;
  }
  if(through > 31 || through < -1) return reply("Choose a shorter bill window", "Ask about the next 1 to 31 days, or open the Bills calendar.",[],{ kind:"bills" });
  const rows = through < 0 ? [] : upcomingBills(lines,household.transactions || [],today,through,household)
    .filter(bill=>overdue ? bill.overdue : !bill.overdue);
  if(through>=0){
    const linked = new Set(lines.map(line=>line.id));
    const automatic = autoPaysBetween(household,overdue ? addDays(today,-7) : today,overdue ? addDays(today,-1) : addDays(today,through),today);
    for(const payment of automatic){
      if(!linked.has(payment.ap.line) || !["due","upcoming"].includes(payment.status) || rows.some(bill=>bill.id==="card:"+payment.to)) continue;
      rows.push({ id:payment.id, what:payment.what, due:payment.date, amount:payment.amount, estimated:false });
    }
    rows.sort((a,b)=>a.due.localeCompare(b.due) || b.amount-a.amount);
  }
  const window = overdue ? "in the last 7 days" : payday ? "before payday on " + fullDate(payday)
    : "from " + periodText(today,addDays(today,through));
  const shown = rows.slice(0,5).map(bill=>({label:bill.what + " · " + fullDate(bill.due), value:money(bill.amount) + (bill.estimated ? " est." : "")}));
  const total = rows.length ? money(sum(rows)) + (rows.length === 1 ? " across 1 bill" : " across " + rows.length + " bills") : "No bills found";
  return reply(total, "In your Bills calendar " + window + "." + (rows.length > 5 ? " Showing the first five." : ""),shown,{ kind:"bills" });
}

// The question chooses from a small set of read-only calculations. The answer describes
// the date range and the perspective (cash purchases or the household's budget share).
export function answerMoneyQuestion(raw, { household, lines, categories, today, baseMonth, monthlyOf }, prior = null){
  const dates = dateWords(raw,baseMonth,today);
  const text = dates.rest;
  const fallback = ()=>reply("Try a spending, budget or bills question", "Ask how much you spent, what changed from the previous month, how much is left on a budget line, or what bills are due.");
  if(!raw.trim() || /\b(set|move|delete|transfer|change my|update|create|add|should i)\b/.test(text)) return fallback();
  if(dates.invalid) return reply("Choose a month for spending questions", "Try this month, last month, or a month and year such as November 2026.");
  if(/\b(bills?|payday|pay day|next pay)\b/.test(text) && !spendingWords.test(text)){
    if(dates.months.length) return reply("Bills answers start from today", "Open the Bills calendar to review a specific month.",[],{kind:"bills"});
    if(/\b(on|every|tomorrow|weekend|next week|next year)\b/.test(text)){
      return reply("Choose a number of days for bills", "Try asking what bills are due in the next 7 days or before payday.",[],{kind:"bills"});
    }
    return answerBills(text,household,lines.filter(line=>!line.computed),today);
  }
  if(/\b(today|tomorrow|fortnight|week|payday|balance|salary|income|net worth|savings|saved|investments?|tax)\b/.test(text)) return fallback();
  const wantsBudget = /\b(left|remaining|under budget|over budget|vs budget|how much is budgeted)\b/.test(text);
  const compare = !wantsBudget && (comparisonWords.test(text) || /\bcompared\b/.test(text));
  const follow = !!prior && (!text || /^(and\b|what about\b|how about\b|only\b|just\b)/.test(text));
  const intent = wantsBudget ? "budget" : compare ? "compare" : spendingWords.test(text) ? "spending" : follow ? prior.intent : "";
  let month = dates.months[0] || (follow ? prior.month : baseMonth);
  let previous = dates.months[1] || shiftMonth(month,-1);
  if(previous > month) [month,previous] = [previous,month];
  if(dates.months.length > (intent === "compare" ? 2 : 1)) return fallback();
  if(month > today.slice(0,7)) return reply("That month hasn’t started", "Choose the selected month or an earlier month for spending and budget answers.");
  const named = findScope(text,lines,categories,month);
  if(named === null) return reply("Which budget line or category?", "Ask about one name at a time so the figures are clear.");
  const scope = named || (follow ? prior.scope : null);
  const action = compare && !scope && !spendingWords.test(text) && !follow ? "" : intent || (named && /\bhow much\b/.test(text) ? "spending" : "");
  if(!action) return fallback();
  if(!scope && /\b(property|apartment|settlement|house purchase|home purchase)\b/.test(text)) return fallback();
  if(!scope && /\b(?:spent|spend|spending|left) (?:on|for|at|using|with|from)\b|\bon (?!the budget\b)/.test(text)){
    return reply("Which budget line or category?", "Use its name from Money → Budget, or ask for total spending.");
  }
  const context = { intent:action, month, scope };
  const bounds = monthBounds(month);
  const end = today < bounds.end ? today : bounds.end;
  const lineMap = Object.fromEntries(lines.filter(line=>line.id).map(line=>[line.id,line]));
  const categoryOf = row=>row.category || lineMap[row.linkedExpenseId]?.category || "";
  const householdCosts = action === "budget" || scope?.kind === "group";
  const all = spendingTransactions(householdCosts ? { ...household, transactions:budgetTransactions(household) } : household);
  const inScope = row=>!scope || (scope.kind === "group" ? monthKindOfTx(row,lineMap) === scope.value :
    scope.kind === "line" ? scope.ids.includes(row.linkedExpenseId) : categoryOf(row) === scope.value);
  const fromRows = (start,stop)=>all.filter(row=>row.date>=start && row.date<=stop);
  const current = fromRows(bounds.start,end);
  const rows = current.filter(inScope);
  const source = householdCosts ? { kind:"budget", month } : { kind:"transactions", from:bounds.start, to:end,
    category:scope?.kind === "category" ? scope.value : "", line:scope?.kind === "line" && scope.ids.length === 1 ? scope.value : "" };

  if(action === "budget"){
    const selected = scope?.lineId ? lines.filter(line=>scope.ids.includes(line.id)) : lines;
    if(scope && scope.kind !== "group" && !scope.lineId){
      return reply("Choose a budget line to see what’s left", scope.label + " is a spending category. Ask how much you spent there, or name a budget line.",[],{kind:"budget", month});
    }
    if(scope?.lineId && selected.some(line=>isActiveOn(line,month+"-15") && line.irregular)){
      return reply(scope.label + " uses a set-aside pot", "Open Budget to see what’s in the pot and the purchases it covers.",[],source,context);
    }
    const monthRows = fromRows(bounds.start,bounds.end);
    const totals = monthSplit(selected,scope?.lineId ? monthRows.filter(row=>scope.ids.includes(row.linkedExpenseId)) : monthRows,month,{monthlyOf});
    const groups = scope?.kind === "group" ? [totals[scope.value]] : [totals.lifestyle,totals.essential,totals.other];
    const planned = groups.reduce((total,row)=>total+row.planned,0);
    const spent = groups.reduce((total,row)=>total+row.spent,0);
    if(!planned && !spent) return reply("No monthly budget found", "There’s no planned amount or spending on this selection for " + monthLabel(month) + ".",[],source,context);
    const difference = Math.round((planned-spent)*100)/100;
    const title = money(Math.abs(difference)) + (difference<0 ? " over budget" : " left") + (scope ? " · " + scope.label : "");
    return reply(title, monthLabel(month) + " monthly plan. Includes spending entered for the month, using your household’s share. Set-aside pots are tracked separately.",
      [{label:"Planned",value:money(planned)},{label:"Counted on the budget",value:money(spent)}],source,context);
  }

  if(action === "compare"){
    const priorBounds = monthBounds(previous);
    const priorEnd = end === bounds.end ? priorBounds.end : previous+"-"+String(Math.min(Number(end.slice(8)),Number(priorBounds.end.slice(8)))).padStart(2,"0");
    const past = fromRows(priorBounds.start,priorEnd);
    const detail = periodText(bounds.start,end) + " compared with " + periodText(priorBounds.start,priorEnd) + ". " +
      (householdCosts ? "Uses your household’s share and excludes set-aside pots." : "Uses logged spending after refunds.");
    if(!current.length || !past.length) return reply("There isn’t enough logged spending to compare", detail,[],source,context);
    const filteredPast = past.filter(inScope);
    const grouped = spendByCategoryByMonth(rows.concat(filteredPast),[month,previous],row=>lineMap[row.linkedExpenseId]?.what || categoryOf(row));
    const changes = grouped.map(row=>({ label:row.category, delta:Math.round((row.values[0]-row.values[1])*100)/100 }))
      .filter(row=>row.delta).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,4);
    const diff = Math.round((sum(rows)-sum(filteredPast))*100)/100;
    return reply(diff ? money(Math.abs(diff)) + (diff > 0 ? " more spent" : " less spent") + (scope ? " · " + scope.label : "") : "Spending was the same",
      detail,changes.map(row=>({label:row.label,value:(row.delta>0 ? "+" : "−")+money(Math.abs(row.delta))})),source,context);
  }

  const detail = periodText(bounds.start,end) + ". " + (householdCosts ? "Uses your household’s share and excludes set-aside pots." : "Uses logged spending after refunds.");
  return reply(rows.length ? money(sum(rows)) + " spent" + (scope ? " · " + scope.label : "") : "No spending logged" + (scope ? " · " + scope.label : ""),
    detail,[],source,context);
}
