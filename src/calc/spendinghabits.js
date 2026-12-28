import { accountFor } from "./accountlinks.js";
import { autoPayLineIds } from "./autopay.js";
import { lineKind } from "./bills.js";
import { merchantKey } from "./import-rules.js";
import { cadenceOf, recurringBudgetTransactions } from "./recurring.js";
import { recurrenceDates } from "./recurringschedule.js";
import { addDays, mondayOf } from "./weekrecap.js";

const RHYTHMS = { Weekly: { days:7, grace:1 }, Fortnightly: { days:14, grace:2 }, Monthly: { days:31, grace:3 } };

export function habitSettings(value){
  if(!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, rule]) => {
    if(!/^(groceries$|merchant:)/.test(key) || !rule || typeof rule !== "object") return [];
    const clean = {};
    if(rule.status === "active" || rule.status === "paused") clean.status = rule.status;
    if(typeof rule.label === "string" && rule.label.trim()) clean.label = rule.label.trim().slice(0, 80);
    if(Number.isFinite(rule.amount) && rule.amount > 0) clean.amount = rule.amount;
    if(/^\d{4}-\d{2}-\d{2}$/.test(rule.skipped || "")) clean.skipped = rule.skipped;
    return Object.keys(clean).length ? [[key, clean]] : [];
  }));
}

export function spendingBillLines(items, transactions){
  const byLine = new Map();
  for(const row of transactions || []){
    if(!row?.linkedExpenseId) continue;
    if(!byLine.has(row.linkedExpenseId)) byLine.set(row.linkedExpenseId, []);
    byLine.get(row.linkedExpenseId).push(row);
  }
  return new Set(items.filter(line => line?.id && lineKind(line, byLine.get(line.id) || []) === "bill").map(line => line.id));
}

function habitGroups(st, today, items, billLines){
  const rows = st.transactions || [], first = addDays(today, -183);
  const lines = new Map(items.filter(Boolean).map(line => [line.id, line]));
  const knownBills = billLines || spendingBillLines(items, rows.filter(row => row?.date <= today));
  const automatic = autoPayLineIds(st);
  const refunded = new Set(rows.filter(row => row?.refundOf && Number(row.amount) < 0 && row.date <= today).map(row => row.refundOf));
  const groups = new Map();
  for(const row of recurringBudgetTransactions(st)){
    if(!row || !/^\d{4}-\d{2}-\d{2}$/.test(row.date || "") || row.date < first || !Number.isFinite(Number(row.amount)) ||
      Number(row.amount) <= 0 || row.billOccurrence || row.recurringRuleId || refunded.has(row.id) ||
      knownBills.has(row.linkedExpenseId) || automatic[row.linkedExpenseId]) continue;
    const line = lines.get(row.linkedExpenseId);
    const name = String(row.what || line?.what || "").trim();
    const category = String(row.category || line?.category || "").trim().toLowerCase();
    const groceries = category === "groceries" || String(line?.what || "").trim().toLowerCase() === "groceries";
    const weekday = new Date(row.date + "T00:00:00Z").getUTCDay();
    if(groceries && weekday !== 0 && weekday !== 6) continue;
    const merchant = merchantKey(name);
    if(!groceries && !merchant) continue;
    const key = groceries ? "groceries" : "merchant:" + merchant;
    if(!groups.has(key)) groups.set(key, { key, groceries, rows:[] });
    const date = groceries ? addDays(mondayOf(row.date), 5) : row.date;
    const account = accountFor(row, "account", st) || (!row.account && !row.accountId && accountFor(line, "account", st));
    groups.get(key).rows.push({ row, date, account, name });
  }
  return [...groups.values()];
}

function recentPattern(group, today){
  const byDate = new Map();
  const recent = group.rows.filter(entry => entry.row.date <= today)
    .sort((a,b) => a.row.date.localeCompare(b.row.date));
  for(const entry of recent) byDate.set(entry.date, (byDate.get(entry.date) || 0) + Number(entry.row.amount));
  const dates = [...byDate.keys()].slice(-6);
  const last = dates.at(-1);
  if(!last) return null;
  const saturday = addDays(mondayOf(today), 5);
  const frequency = group.groceries
    ? (dates.filter(date => date >= addDays(saturday, -42) && date < saturday).length >= 4 ? "Weekly" : null)
    : cadenceOf(dates);
  const rhythm = Object.hasOwn(RHYTHMS, frequency) ? RHYTHMS[frequency] : null;
  if(!rhythm || last < addDays(today, -Math.ceil(rhythm.days * 1.5))) return null;
  const amounts = dates.map(date => byDate.get(date)).sort((a,b) => a - b);
  const amount = (amounts[Math.floor((amounts.length - 1) / 2)] + amounts[Math.floor(amounts.length / 2)]) / 2;
  const start = recent.findIndex(entry => entry.date === dates[0]);
  const evidence = recent.slice(start);
  const account = evidence[0].account;
  const cashAccount = account && ["everyday", "savings", "offset"].includes(account.type) &&
    evidence.every(entry => entry.account?.id === account.id) ? account : null;
  return { ...group, frequency, anchor:last, grace:rhythm.grace, amount:Math.round(amount * 100) / 100,
    evidence, account:cashAccount, label:group.groceries ? "Weekend groceries" : recent.at(-1).name };
}

function occurrences(habit, today, end){
  const { anchor, frequency, grace, groceries, rows, settings } = habit;
  const dates = recurrenceDates({ startDate:anchor, frequency }, addDays(today, -grace), end);
  return dates.filter(date => {
    if(settings.skipped && settings.skipped >= addDays(date, -grace) && settings.skipped <= addDays(date, grace)) return false;
    const from = groceries ? date : addDays(date, -grace);
    const through = addDays(date, grace);
    return !rows.some(entry => entry.row.date >= from && entry.row.date <= through);
  });
}

function habitsFor(st, today, items, billLines){
  return habitGroups(st, today, items, billLines).map(group => {
    const pattern = recentPattern(group, today);
    if(!pattern) return null;
    const settings = st.spendingHabits?.[group.key] || {};
    return { ...pattern, settings, label:settings.label || pattern.label, amount:settings.amount || pattern.amount };
  }).filter(Boolean);
}

export function spendingHabitPrompt(st,today,items){
  return upcomingHabits(st,today,items)[0] || null;
}

export function upcomingHabits(st, today, items = st.shared || []){
  const soon = addDays(today, 3);
  const options = habitsFor(st, today, items).flatMap(habit => {
    if(habit.settings.status === "paused") return [];
    const due = occurrences(habit, today, soon)[0];
    return due ? [{ ...habit, due }] : [];
  });
  return options.sort((a,b) => a.due.localeCompare(b.due) ||
    Number(b.settings.status === "active") - Number(a.settings.status === "active") ||
    Number(!!b.account) - Number(!!a.account) || b.evidence.length - a.evidence.length);
}

export function savedSpendingHabits(st, today, items){
  const learned = new Map(habitsFor(st, today, items).map(habit => [habit.key, habit]));
  return Object.entries(st.spendingHabits || {}).filter(([, rule]) => rule.status).map(([key, settings]) =>
    learned.get(key) || { key, settings, label:settings.label || (key === "groceries" ? "Weekend groceries" : key.slice(9)) });
}

export function habitForecast(st, account, today, end, items, billLines, accountOf){
  const events = [];
  const replaced = new Set();
  if(!Object.values(st.spendingHabits || {}).some(rule => rule.status === "active")) return { events, replaced };
  for(const habit of habitsFor(st, today, items, billLines)){
    if(habit.settings.status !== "active" || habit.account?.id !== account.id) continue;
    // The dated amounts replace only the history that fed this account's daily average.
    // An inherited account may support a reminder even if this forecast's resolver cannot see it.
    if(habit.evidence.some(entry => accountOf(entry.row) !== account.name)) continue;
    const dates = occurrences(habit, today, end);
    for(const date of dates){
      events.push({ date:date < today ? today : date, amount:-habit.amount,
        what:habit.label + " (expected)", kind:"habit", includeToday:true });
    }
    for(const { row } of habit.rows){
      if(row.date <= today && accountOf(row) === account.name) replaced.add(row);
    }
  }
  return { events, replaced };
}

// A weekend estimate can combine several stores. Never turn that total into a receipt.
export function habitDraft(habit){
  const rows=habit.evidence;
  const agreed=read=>rows.every(entry=>read(entry)===read(rows[0])) ? read(rows[0]) : "";
  const onePerVisit=new Set(rows.map(entry=>entry.date)).size===rows.length;
  return {
    amount:onePerVisit ? habit.amount : "",
    note:agreed(entry=>entry.row.what?.trim() || ""),
    linkedId:agreed(entry=>entry.row.linkedExpenseId),
    accountId:agreed(entry=>entry.account?.id),
    category:agreed(entry=>entry.row.category) || (habit.groceries?"Groceries":"")
  };
}
