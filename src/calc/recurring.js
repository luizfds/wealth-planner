import { merchantKey, suggestedLineName } from "./import-rules.js";
import { periodsOf } from "./ledger.js";
import { isPropertyMoney, propertyCache } from "./propertymoney.js";

// ---------------- Recurring payments and subscriptions (v3.66.0) ----------------
//
// Two things a statement shows that a budget doesn't:
//   unbudgeted — the same payee charging on a steady rhythm with no budget line behind it (a
//                streaming service signed up for and forgotten, a gym direct debit)
//   rising     — a budget line whose recent charges are clearly above what it's budgeted at (a
//                price rise nobody updated the plan for)
// Pure: transactions and lines come in as arguments.
var CADENCES = [
  { freq: "Weekly", days: 7 }, { freq: "Fortnightly", days: 14 }, { freq: "Monthly", days: 30.4 },
  { freq: "Quarterly", days: 91 }, { freq: "Half-yearly", days: 182 }, { freq: "Yearly", days: 365 }
];
function median(a){ var s = a.slice().sort(function(x, y){ return x - y; }); var m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function days(a, b){ return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
function round(n){ return Math.round(n * 100) / 100; }

// The cadence a list of dates keeps, or null: the median gap within 25% of a known rhythm, and
// most gaps agreeing with it.
// Calendar-month recurrence can move from the 31st to the 28th/29th and back.
// Check consecutive calendar months before comparing approximate day gaps.
function calendarMonthCadence(dates){
  var parsed = dates.map(function(iso){
    if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(iso)) return null;
    var y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)), day = Number(iso.slice(8, 10));
    var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if(m < 1 || m > 12 || day < 1 || day > last) return null;
    return { index: y * 12 + m, day: day, last: last };
  });
  if(parsed.some(function(p){ return !p; })) return null;
  var anchors = parsed.map(function(p){ return p.day === p.last ? 31 : p.day; });
  var endOfMonth = parsed.every(function(p){ return p.day === p.last; });
  var anchor = anchors[0];
  if(!endOfMonth && !parsed.every(function(p){ return p.day === Math.min(anchor, p.last); })) return null;
  var gaps = [];
  for(var i = 1; i < parsed.length; i++) gaps.push(parsed[i].index - parsed[i - 1].index);
  return gaps.every(function(g){ return g === 1; }) ? "Monthly" : null;
}
export function cadenceOf(dates){
  var d = dates.slice().sort();
  if(d.length < 3) return null;
  if(calendarMonthCadence(d)) return "Monthly";
  var gaps = [];
  for(var i = 1; i < d.length; i++) gaps.push(days(d[i - 1], d[i]));
  var g = median(gaps);
  var c = CADENCES.find(function(x){ return Math.abs(g - x.days) <= x.days * 0.25; });
  if(!c) return null;
  var agree = gaps.filter(function(x){ return Math.abs(x - c.days) <= c.days * 0.3; }).length;
  return agree >= Math.ceil(gaps.length * 0.7) ? c.freq : null;
}

// Keep positions aligned with the ledger. Review actions use them to link real charges.
export function recurringBudgetTransactions(st){
  const cache = propertyCache(st);
  return (st.transactions || []).map(t => t && !t.trip && !t.project && !t.splitGroup && !t.forProperty &&
    !isPropertyMoney(t, st, cache) ? t : null);
}

// A bill with three recent, comparable charges at its planned cadence has a per-payment estimate.
export function recentBillAmount(line, transactions, today){
  const cadence = CADENCES.find(c => c.freq === line.freq);
  if(!cadence) return null;
  const recent = transactions.filter(t => Number(t.amount) > 0).sort((a, b) => a.date.localeCompare(b.date)).slice(-3);
  if(recent.length < 3 || days(recent[2].date, today) > cadence.days * 1.4 ||
    cadenceOf(recent.map(t => t.date)) !== line.freq) return null;
  const amounts = recent.map(t => Number(t.amount));
  const amount = median(amounts);
  if(amounts.some(a => Math.abs(a - amount) > Math.max(1, amount * 0.15))) return null;
  if(transactions.some(t => Number(t.amount) < 0 && recent.some(r => r.id && t.refundOf === r.id))) return null;
  return { amount: round(amount), payments: recent.length };
}

// v3.179.0 (item 205): every payee that charges on a steady rhythm about the same each time, budgeted
// or not, with each charge in date order and whether it has stopped (nothing for more than two cycles
// and a bit). opts.includeLinked: count charges already filed to a budget line (the subscriptions list
// does; "unbudgeted" doesn't). The one detector both lists use.
export function repeatingPayees(transactions, today, opts){
  opts = opts || {};
  var groups = {};
  (transactions || []).forEach(function(t, i){
    if(!t || (!opts.includeLinked && t.linkedExpenseId) || !(Number(t.amount) > 0) || !t.date || (today && t.date > today)) return;
    var key = merchantKey(t.what || "");
    if(!key) return;
    var g = groups[key] = groups[key] || { key: key, keys: [key], label: t.what, items: [] };
    g.items.push({ date: t.date, amount: Number(t.amount), index: i, category: t.category || "", line: t.linkedExpenseId || "", key: key });
    if(!g.lastDate || t.date >= g.lastDate){ g.lastDate = t.date; g.label = t.what; }
  });
  if(opts.mergeByLine) groups = mergeFollowOns(groups);
  var out = [];
  Object.keys(groups).forEach(function(k){
    var g = groups[k];
    var freq = cadenceOf(g.items.map(function(x){ return x.date; }));
    if(!freq) return;
    var amounts = g.items.map(function(x){ return x.amount; });
    var med = median(amounts);
    // A steady payee charges about the same each time; groceries at one shop don't.
    var similar = amounts.filter(function(a){ return Math.abs(a - med) <= Math.max(2, med * 0.15); }).length;
    if(similar < Math.ceil(amounts.length * 0.7)) return;
    var charges = g.items.slice().sort(function(x, y){ return x.date < y.date ? -1 : x.date > y.date ? 1 : 0; });
    var last = charges[charges.length - 1].date;
    var cad = CADENCES.find(function(c){ return c.freq === freq; });
    var cats = g.items.map(function(x){ return x.category; }).filter(Boolean);
    out.push({ key: k, keys: g.keys || [k], name: suggestedLineName(k), label: g.label, freq: freq, amount: round(med), count: g.items.length, last: last,
      monthly: round(periodsOf(med, freq).monthly), category: cats.length ? cats[cats.length - 1] : "", indices: charges.map(function(x){ return x.index; }),
      charges: charges, cycleDays: cad.days, stopped: !!(today && days(last, today) > cad.days * 2.2) });
  });
  return out.sort(function(a, b){ return b.monthly - a.monthly; });
}

// Item 255: one bill, several descriptions — the bank's wording changed, it moved from a direct debit to a card, or
// someone renamed the transaction. Payee groups filed mostly to the same budget line are joined when one follows on
// from the other (it starts no more than a few weeks before the other's last charge); two that keep charging over the
// same months are two things filed to one line and stay apart. The joined group takes the newest name, and keeps
// every name it had (`keys`) so a note set under an old one still finds it.
var FOLLOW_ON_DAYS = 20;
function mainLine(g){
  var n = {}, best = "", most = 0;
  g.items.forEach(function(x){ if(x.line){ n[x.line] = (n[x.line] || 0) + 1; if(n[x.line] > most){ most = n[x.line]; best = x.line; } } });
  return most * 2 > g.items.length ? best : "";
}
function span(g){
  var d = g.items.map(function(x){ return x.date; }).sort();
  return { first: d[0], last: d[d.length - 1] };
}
function mergeFollowOns(groups){
  var byLine = {}, out = {};
  Object.keys(groups).forEach(function(k){
    var g = groups[k], line = mainLine(g);
    if(!line){ out[k] = g; return; }
    (byLine[line] = byLine[line] || []).push(g);
  });
  Object.keys(byLine).forEach(function(line){
    var list = byLine[line].map(function(g){ return { g: g, s: span(g) }; })
      .sort(function(a, b){ return a.s.first < b.s.first ? -1 : a.s.first > b.s.first ? 1 : 0; });
    var chains = [];
    list.forEach(function(x){
      // Joined onto the chain it follows: the latest-ending one it starts after (give or take a few weeks).
      var into = null;
      chains.forEach(function(c){ if(days(x.s.first, c.last) <= FOLLOW_ON_DAYS && (!into || c.last > into.last)) into = c; });
      if(into){ into.members.push(x.g); if(x.s.last > into.last) into.last = x.s.last; }
      else chains.push({ members: [x.g], last: x.s.last });
    });
    chains.forEach(function(c){
      if(c.members.length === 1){ out[c.members[0].key] = c.members[0]; return; }
      var newest = c.members.slice().sort(function(a, b){ return (a.lastDate || "") < (b.lastDate || "") ? 1 : -1; })[0];
      out[newest.key] = { key: newest.key, label: newest.label, lastDate: newest.lastDate,
        keys: [newest.key].concat(c.members.filter(function(m){ return m !== newest; }).map(function(m){ return m.key; })),
        items: c.members.reduce(function(a, m){ return a.concat(m.items); }, []) };
    });
  });
  return out;
}

export function unbudgetedRecurring(transactions, today){
  const linked = new Map();
  for(const t of transactions || []){
    if(!t?.linkedExpenseId || !t.date || (today && t.date > today) || !(Number(t.amount) > 0)) continue;
    const key = merchantKey(t.what || "");
    if(!linked.has(key)) linked.set(key, []);
    linked.get(key).push(t);
  }
  return repeatingPayees(transactions, today).filter(r => !r.stopped && !(linked.get(r.key) || []).some(t =>
    Math.abs(days(t.date, r.last)) <= r.cycleDays * 2 &&
    Math.abs(Number(t.amount) - r.amount) <= Math.max(2, r.amount * 0.15))).map(function(r){
    return { key: r.key, name: r.name, label: r.label, freq: r.freq, amount: r.amount, count: r.count, last: r.last, monthly: r.monthly, category: r.category, indices: r.indices };
  });
}

// Lines whose last three charges (median) run more than 5% and $2 above the budgeted amount.
export function risingLines(lines, transactions){
  var byLine = {};
  (transactions || []).forEach(function(t, i){ if(t && t.linkedExpenseId && Number(t.amount) > 0 && t.date) (byLine[t.linkedExpenseId] = byLine[t.linkedExpenseId] || []).push({ t: t, i: i }); });
  var out = [];
  (lines || []).forEach(function(l){
    if(!l.id || l.irregular || l.computed) return;
    var pairs = (byLine[l.id] || []).slice().sort(function(a, b){ return a.t.date < b.t.date ? -1 : 1; });
    var tx = pairs.map(function(p){ return p.t; });
    if(tx.length < 2) return;
    // A line paid in pieces (groceries, fuel) isn't a single charge to compare against its amount.
    if(!cadenceOf(tx.map(function(t){ return t.date; })) && tx.length >= 3) return;
    var recent = median(tx.slice(-3).map(function(t){ return Number(t.amount); }));
    var planned = Number(l.amount) || 0;
    // MO-4: a median above plan is only a price rise when the recent charges agree with each
    // other AND sit clear above the line's own history. Variable spending (fuel, electricity)
    // jitters ±20% per visit, so a 3-sample median routinely lands 10–17% off plan by noise —
    // calling that "charging more" was wrong, and three close draws prove nothing when the
    // history spans the same range (Fuel's last three are all ~$77, its history $58–$84).
    // The ±5% (or $2) steadiness test is the one budgetfromhistory.js already uses; a genuine
    // step rise (three charges all $45 after $40s) passes both gates, since every recent
    // charge is above every earlier one.
    var recentAmounts = tx.slice(-3).map(function(t){ return Number(t.amount); });
    var steady = recentAmounts.every(function(a){ return Math.abs(a - recent) <= Math.max(2, recent * 0.05); });
    if(!steady) return;
    if(tx.length > 3){
      var earlierMax = Math.max.apply(null, tx.slice(0, -3).map(function(t){ return Number(t.amount); }));
      if(Math.min.apply(null, recentAmounts) <= earlierMax) return;
    }
    if(planned > 0 && recent > planned * 1.05 && recent - planned >= 2){
      var earlier = tx.length > 3 ? median(tx.slice(0, -3).map(function(t){ return Number(t.amount); })) : null;
      out.push({ id: l.id, what: l.what || "Budget line", freq: l.freq, planned: round(planned), recent: round(recent), since: tx[tx.length - 1].date,
        earlier: earlier == null ? null : round(earlier), extraMonthly: round(periodsOf(recent - planned, l.freq).monthly),
        indices: pairs.map(function(p){ return p.i; }) });
    }
  });
  return out.sort(function(a, b){ return b.extraMonthly - a.extraMonthly; });
}

// ---------------- What's hiding in a catch-all line (v3.90.0) ----------------
//
// "Misc." and "Extras" end up holding a real share of spending, and a line that holds everything
// says nothing about any of it. The same payees come up again and again inside them — the hardware
// store, the bottle shop — and each of those is a line waiting to be named. Payees of one kind are
// grouped (three bottle shops are one "Alcohol" line, not three), and each group is offered as its
// own line, or as a move to a line that already exists with that name. Pure.
var CATCH_ALL = /\b(misc|miscellaneous|extras?|other|sundr(y|ies)|general|uncategori[sz]ed)\b/i;
export function isCatchAllLine(line){ return !!(line && CATCH_ALL.test(String(line.what || ""))); }
var KINDS = [
  { name: "Alcohol", category: "Eating out", re: /\b(bws|dan murphy|liquorland|first choice|vintage cellars|liquor|bottle ?shop|cellars?)\b/ },
  { name: "Home & garden", category: "Home", re: /\b(bunnings|ikea|mitre ?10|amart|fantastic furniture|freedom|harvey norman|temple ?& ?webster|officeworks)\b/ },
  { name: "Household", category: "Shopping", re: /\b(kmart|big w|target|daiso|spotlight|the reject shop|myer|david jones)\b/ },
  { name: "Pharmacy", category: "Health", re: /\b(chemist|cwh|priceline|pharmacy|terrywhite|amcal)\b/ },
  { name: "Kids & play", category: "Kids", re: /\b(timezone|kids|playground|toy|lego)\b/ }
];
function kindOf(key){ return KINDS.find(function(k){ return k.re.test(key); }) || null; }

export function catchAllSuggestions(lines, transactions, today, opts){
  opts = opts || {};
  var minCount = opts.minCount || 3, minTotal = opts.minTotal || 100;
  var since = String(Number(String(today).slice(0, 4)) - 1) + String(today).slice(4);
  var others = (lines || []).filter(function(l){ return l && l.id && !isCatchAllLine(l); });
  var out = [];
  (lines || []).filter(isCatchAllLine).forEach(function(line){
    var groups = {};
    (transactions || []).forEach(function(t, i){
      if(!t || t.linkedExpenseId !== line.id || !t.date || t.date <= since || t.date > today) return;
      var key = merchantKey(t.what || "");
      if(!key) return;
      var k = kindOf(key);
      var gk = k ? "kind:" + k.name : "m:" + key;
      var g = groups[gk] || (groups[gk] = { name: k ? k.name : suggestedLineName(key), category: k ? k.category : "", keys: [], indices: [], total: 0 });
      if(g.keys.indexOf(key) === -1) g.keys.push(key);
      g.indices.push(i);
      g.total += Number(t.amount) || 0;
    });
    Object.keys(groups).forEach(function(gk){
      var g = groups[gk];
      if(g.indices.length < minCount || g.total < minTotal) return;
      var lower = g.name.toLowerCase();
      var existing = others.find(function(l){ return String(l.what || "").trim().toLowerCase() === lower; }) || null;
      out.push({ id: line.id + "|" + gk, lineId: line.id, lineWhat: line.what || "", name: g.name, category: g.category, keys: g.keys,
        indices: g.indices, count: g.indices.length, total: round(g.total), monthly: round(g.total / 12),
        existingLineId: existing ? existing.id : null, existingWhat: existing ? existing.what : "" });
    });
  });
  return out.sort(function(a, b){ return b.total - a.total; });
}
