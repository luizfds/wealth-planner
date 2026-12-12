// ---------------- Pip with hands: instructions → proposals (V4 slice 3) ----------------
//
// Pip's deterministic path answers questions exactly and never invents a figure. This is
// the same discipline pointed at instructions: "Log $42.50 groceries" is parsed into a
// proposal that shows amount, line, date and account exactly as resolved, and nothing is
// written until the person taps Confirm on that card (components/moneyquestionswiring.js
// runs the write through the same paths the sheets use). An instruction that can't be
// read cleanly — no amount, two amounts, a name that matches two lines, a bill that
// isn't waiting — declines or asks, in words. It never guesses silently: every default
// (today's date, the line's account) is printed on the proposal before it can fire.
//
// Pure: the wiring hands in the household's lines, categories, accounts, income targets,
// waiting bills and merchant history; this returns an answer-shaped object —
//   { title, detail, rows, source?, proposal? }
// proposal: { id, kind: "spend"|"income"|"bill"|"autopay"|"needsTarget"|"scenario", status:"pending",
//             confirmLabel, doneLabel, source, …the exact fields the write needs }
// or null when the text isn't an instruction at all (a question keeps its old path).
import { fmtCurrency2, fmtDate } from "../lib/format.js";

function fold(s){
  var v = String(s == null ? "" : s);
  if(v.normalize) v = v.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return v.toLowerCase().replace(/(\d),(\d)/g, "$1$2").replace(/[\u2019']/g, "").replace(/[^a-z0-9$%.]+/g, " ").replace(/\s+/g, " ").trim();
}
function money(n){ return fmtCurrency2.format(Number(n) || 0); }
function r2(n){ return Math.round(n * 100) / 100; }
function addDays(iso, n){
  var d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function validDate(iso){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  var d = new Date(iso + "T00:00:00Z");
  return !isNaN(Number(d)) && d.toISOString().slice(0, 10) === iso;
}
var MONTHS = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, sept:9, oct:10, nov:11, dec:12,
  january:1, february:2, march:3, april:4, june:6, july:7, august:8, september:9, october:10, november:11, december:12 };
var WEEKDAYS = { sunday:0, monday:1, tuesday:2, wednesday:3, thursday:4, friday:5, saturday:6 };

// The date an instruction names, taken out of the text. { date, text } | { error } | null
// (no date named — the caller defaults to today and prints it on the proposal).
function takeDate(text, today){
  var m;
  if((m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text))){
    var iso = m[1] + "-" + m[2] + "-" + m[3];
    return validDate(iso) ? { date: iso, text: text.replace(m[0], " ") } : { error: "That date doesn't exist — say it as a day, month and year." };
  }
  if((m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(text))){
    var y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
    if(y < 100) y += 2000;
    var dmy = y + "-" + String(Number(m[2])).padStart(2, "0") + "-" + String(Number(m[1])).padStart(2, "0");
    return validDate(dmy) ? { date: dmy, text: text.replace(m[0], " ") } : { error: "That date doesn't exist — say it as a day, month and year." };
  }
  if((m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)(?:\s+(\d{4}))?\b/.exec(text)) ||
     (m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?\b/.exec(text))){
    var day = Number(m[1]) || Number(m[2]), mon = MONTHS[m[1]] || MONTHS[m[2]];
    var yr = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
    var named = yr + "-" + String(mon).padStart(2, "0") + "-" + String(day).padStart(2, "0");
    return validDate(named) ? { date: named, text: text.replace(m[0], " ") } : { error: "That date doesn't exist — say it as a day, month and year." };
  }
  if(/\byesterday\b/.test(text)) return { date: addDays(today, -1), text: text.replace(/\byesterday\b/, " ") };
  if(/\btomorrow\b/.test(text)) return { date: addDays(today, 1), text: text.replace(/\btomorrow\b/, " ") };
  if(/\btoday\b/.test(text)) return { date: today, text: text.replace(/\btoday\b/, " ") };
  if((m = /\blast\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(text))){
    var dow = new Date(today + "T00:00:00Z").getUTCDay();
    var back = (dow - WEEKDAYS[m[1]] + 7) % 7 || 7;
    return { date: addDays(today, -back), text: text.replace(m[0], " ") };
  }
  if(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.test(text))
    return { error: "Which day do you mean? Say “last Friday”, “yesterday”, or a date — I won't guess a date." };
  return null;
}

// Every amount named: $42.50, 42.50 dollars, or a bare number after the verb. A bare
// number that is part of a date was already taken out. Returns [{ amount, text }].
function takeAmounts(text){
  var out = [], rest = text, m;
  var re = /\$\s*(\d[\d,]*(?:\.\d{1,2})?)|\b(\d[\d,]*(?:\.\d{1,2})?)\s*(?:dollars?|aud)\b/g;
  while((m = re.exec(rest))){
    out.push(r2(Number((m[1] || m[2]).replace(/,/g, ""))));
    rest = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length);
    re.lastIndex = 0;
  }
  if(!out.length){
    var bare = /\b(\d[\d,]*(?:\.\d{1,2})?)\b/g;
    while((m = bare.exec(rest))){
      out.push(r2(Number(m[1].replace(/,/g, ""))));
      rest = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length);
      bare.lastIndex = 0;
    }
  }
  return { amounts: out, text: rest };
}

function decline(title, detail, rows, source){
  var out = { title: title, detail: detail };
  if(rows && rows.length) out.rows = rows;
  if(source) out.source = source;
  return out;
}
function proposalAnswer(title, detail, rows, proposal){
  return { title: title, detail: detail, rows: rows, proposal: proposal };
}
var proposalSeq = 0;
function nextId(){ return "pip-action-" + (++proposalSeq) + "-" + Date.now().toString(36); }

// Words that carry no identity once the amount, date and account are out.
var FILLER = { log:1, add:1, record:1, note:1, spent:1, spend:1, paid:1, pay:1, bought:1, received:1, receive:1,
  got:1, i:1, we:1, the:1, a:1, an:1, on:1, for:1, at:1, to:1, from:1, into:1, in:1, of:1, my:1, our:1,
  please:1, pip:1, money:1, amount:1, expense:1, expenses:1, purchase:1, transaction:1, this:1, that:1, it:1 };
function descriptorWords(text){
  return fold(text).split(" ").filter(function(w){ return w && !FILLER[w]; });
}
// A name matches when every word of it is among the descriptor's words (so "water"
// finds "Water", "credit card" finds "Credit Card"), or the descriptor is one word of it.
function nameMatches(name, words){
  var nameWords = fold(name).split(" ").filter(Boolean);
  if(!nameWords.length || !words.length) return false;
  if(nameWords.every(function(w){ return words.indexOf(w) !== -1; })) return true;
  return words.length === 1 && nameWords.indexOf(words[0]) !== -1;
}
function matchScore(name, words){
  var nameWords = fold(name).split(" ").filter(Boolean);
  return nameWords.filter(function(w){ return words.indexOf(w) !== -1; }).length;
}

// The account an instruction names ("from Everyday Account", "into Savings"), taken out
// of the text. { account, text } | { error } | null. Only a named account counts — the
// line's own account is the default, printed on the proposal either way.
function takeAccount(text, accounts){
  var m = /\b(?:from|into|in|on|using|via)\s+(?:the\s+|my\s+)?(.+)$/.exec(fold(text));
  if(!m) return null;
  var tail = m[1].split(" ").filter(function(w){ return w && !FILLER[w]; });
  if(!tail.length) return null;
  var hits = (accounts || []).filter(function(a){ return a && a.name && nameMatches(a.name, tail); })
    .sort(function(a, b){ return matchScore(b.name, tail) - matchScore(a.name, tail); });
  if(!hits.length) return null; // "at Fern Grocer" — a place, not an account
  var top = matchScore(hits[0].name, tail);
  var tied = hits.filter(function(a){ return matchScore(a.name, tail) === top; });
  if(tied.length > 1) return { error: "Which account — " + tied.map(function(a){ return a.name; }).join(" or ") + "? Name it in full and I'll set it up." };
  var nameWords = fold(hits[0].name).split(" ");
  var rest = fold(text).split(" ").filter(function(w){ return nameWords.indexOf(w) === -1; }).join(" ");
  return { account: hits[0].name, text: rest };
}

// Everyday words for a category, used only when that category (or a line of that name)
// exists in this household, and only ever shown on the proposal for checking.
var SYNONYMS = [
  { words: ["dinner", "lunch", "breakfast", "brunch", "takeaway", "takeout", "restaurant", "cafe", "coffee"], category: "Eating out" },
  { words: ["grocery", "groceries", "supermarket"], category: "Groceries" },
  { words: ["petrol", "diesel", "fuel"], category: "Fuel" },
  { words: ["rent"], category: "Housing" }
];

function spendProposal(text, ctx){
  var dated = takeDate(text, ctx.today);
  if(dated && dated.error) return decline("I need the exact date", dated.error);
  var body = dated ? dated.text : text;
  var date = dated ? dated.date : ctx.today;
  var acct = takeAccount(body, ctx.accounts);
  if(acct && acct.error) return decline("Which account?", acct.error);
  if(acct) body = acct.text;
  var taken = takeAmounts(body);
  if(!taken.amounts.length)
    return decline("How much was it?", "Tell me the amount and what it was for — “Log $42.50 groceries” — and I'll set it up for you to confirm.");
  if(taken.amounts.length > 1)
    return decline("That's more than one amount", "I can log one spend at a time. Say it again with a single amount and I'll set it up.");
  var amount = taken.amounts[0];
  if(!(amount > 0)) return decline("That amount won't log", "A spend needs an amount above $0. Say it again with the amount and what it was for.");
  var words = descriptorWords(taken.text);
  if(!words.length)
    return decline("What was it for?", "Tell me the budget line or what you bought — “Log " + money(amount) + " groceries” — and I'll set it up for you to confirm.");

  var lines = (ctx.lines || []).filter(function(l){ return l && l.id && !l.computed; });
  var categories = ctx.categories || [];
  // A known place: its own history says which line it usually goes to.
  var merchantHits = (ctx.merchants || []).filter(function(entry){
    return entry && entry.name && nameMatches(entry.name, words);
  }).sort(function(a, b){ return matchScore(b.name, words) - matchScore(a.name, words); });
  var merchant = merchantHits.length &&
    (merchantHits.length === 1 || matchScore(merchantHits[0].name, words) > matchScore(merchantHits[1].name, words))
    ? merchantHits[0] : null;
  var merchantWords = merchant ? fold(merchant.name).split(" ") : [];
  var ownWords = words.filter(function(w){ return merchantWords.indexOf(w) === -1; });

  var lineHits = lines.filter(function(l){ return nameMatches(l.what, ownWords); })
    .sort(function(a, b){ return matchScore(b.what, ownWords) - matchScore(a.what, ownWords); });
  var topScore = lineHits.length ? matchScore(lineHits[0].what, ownWords) : 0;
  lineHits = lineHits.filter(function(l){ return matchScore(l.what, ownWords) === topScore; });
  var catHits = categories.filter(function(c){ return nameMatches(c, ownWords); });
  var synonym = null;
  SYNONYMS.forEach(function(s){
    if(s.words.some(function(w){ return ownWords.indexOf(w) !== -1; }) &&
       (categories.indexOf(s.category) !== -1 || lines.some(function(l){ return fold(l.what) === fold(s.category) || fold(l.category) === fold(s.category); })))
      synonym = s.category;
  });

  var line = null, category = "", noteWords = ownWords.slice(), conflict = "";
  if(lineHits.length > 1){
    return decline("Which line is it?",
      "“" + ownWords.join(" ") + "” could be " + lineHits.map(function(l){ return l.what; }).join(", ") +
      ". Name the line in full and I'll set it up — I won't pick one for you.",
      lineHits.map(function(l){ return { label: l.what, value: l.category || "Budget line" }; }),
      { kind: "budget" });
  }
  if(lineHits.length === 1){
    line = lineHits[0];
    category = line.category || "";
    var lineWords = fold(line.what).split(" ");
    noteWords = ownWords.filter(function(w){ return lineWords.indexOf(w) === -1; });
  } else {
    var wanted = catHits.length === 1 ? catHits[0] : synonym;
    if(catHits.length > 1 && !synonym)
      return decline("Which category is it?",
        "That could be " + catHits.join(" or ") + ". Name one and I'll set it up.",
        catHits.map(function(c){ return { label: c, value: "Category" }; }), { kind: "budget" });
    if(wanted){
      category = wanted;
      var inCat = lines.filter(function(l){ return fold(l.category) === fold(wanted) || fold(l.what) === fold(wanted); });
      if(inCat.length === 1) line = inCat[0];
      else if(inCat.length > 1 && catHits.length === 1){
        return decline("Which line is it?",
          wanted + " has " + inCat.length + " budget lines. Name the line — " +
          inCat.slice(0, 4).map(function(l){ return l.what; }).join(", ") + " — and I'll set it up.",
          inCat.slice(0, 6).map(function(l){ return { label: l.what, value: l.category || wanted }; }),
          { kind: "budget" });
      }
      var catWords = fold(wanted).split(" ");
      var synWords = synonym === wanted ? (SYNONYMS.find(function(s){ return s.category === wanted; }) || {}).words || [] : [];
      noteWords = ownWords.filter(function(w){ return catWords.indexOf(w) === -1 && synWords.indexOf(w) === -1; });
    }
  }
  if(merchant && merchant.lineId){
    var merchantLine = lines.find(function(l){ return l.id === merchant.lineId; });
    if(merchantLine && !line && !category){
      line = merchantLine; category = line.category || "";
      conflict = "Matched from " + merchant.name + " in your history — check the line below before confirming.";
    }
    else if(merchantLine && line && merchantLine.id !== line.id)
      conflict = merchant.name + " usually goes to " + merchantLine.what + " — check the line below before confirming.";
  }
  var note = merchant ? merchant.name : noteWords.join(" ");
  if(note && line && fold(note) === fold(line.what)) note = "";
  if(note && !merchant) note = note.charAt(0).toUpperCase() + note.slice(1);
  var account = (acct && acct.account) || (line && line.account) || "";
  var rows = [
    { label: "Amount", value: money(amount) },
    { label: "Budget line", value: line ? line.what : "None — one-off spend" },
    { label: "Category", value: category || "Not set" },
    { label: "Date", value: fmtDate(date, { year: true }) },
    { label: "Account", value: account || "Not set" }
  ];
  if(note) rows.splice(1, 0, { label: "Note", value: note });
  return proposalAnswer(
    "Log " + money(amount) + (line ? " to " + line.what : " as a one-off") + "?",
    conflict || "Nothing is logged until you tap Confirm. Undo takes it straight back out.",
    rows,
    { id: nextId(), kind: "spend", status: "pending", confirmLabel: "Confirm — log it",
      amount: amount, date: date, note: note, category: category,
      lineId: line ? line.id : null, lineName: line ? line.what : "", account: account,
      source: { kind: "transactions", direction: "out", from: date, to: date,
        line: line ? line.id : "", category: line ? "" : category, account: account, text: note } });
}

function incomeProposal(text, ctx){
  var dated = takeDate(text, ctx.today);
  if(dated && dated.error) return decline("I need the exact date", dated.error);
  var body = dated ? dated.text : text;
  var date = dated ? dated.date : ctx.today;
  var acct = takeAccount(body, ctx.accounts);
  if(acct && acct.error) return decline("Which account?", acct.error);
  if(acct) body = acct.text;
  var taken = takeAmounts(body);
  if(!taken.amounts.length)
    return decline("How much arrived?", "Tell me the amount and what it was — “Log $2,000 salary” — and I'll set it up for you to confirm.");
  if(taken.amounts.length > 1)
    return decline("That's more than one amount", "I can log one lot of income at a time. Say it again with a single amount.");
  var amount = taken.amounts[0];
  if(!(amount > 0)) return decline("That amount won't log", "Income needs an amount above $0.");
  var words = descriptorWords(taken.text).filter(function(w){ return w !== "income"; });
  var targets = ctx.incomeTargets || [];
  var kindWords = { net: ["salary", "pay", "wages", "wage", "takehome", "take", "home"],
    oneoff: ["bonus"], refund: ["refund"], rent: ["rent"], payout: ["distribution", "dividend", "payout"] };
  var wantedKinds = Object.keys(kindWords).filter(function(kind){
    return kindWords[kind].some(function(w){ return words.indexOf(w) !== -1; });
  });
  var hits = targets.filter(function(t){
    var labelWords = fold(t.label).split(" ");
    var named = labelWords.some(function(w){ return w.length > 2 && words.indexOf(w) !== -1 && ["take", "home", "pay", "after", "tax", "rent", "bonus", "refund", "distribution"].indexOf(w) === -1; });
    if(wantedKinds.length) return wantedKinds.indexOf(t.kind) !== -1 && (named || !words.some(function(w){ return labelWords.indexOf(w) === -1 && kindWords[t.kind].indexOf(w) === -1; }));
    return named;
  });
  if(!hits.length && !words.length) hits = targets.slice();
  if(!hits.length)
    return decline("What was that income?",
      targets.length ? "I couldn't match that to an income line. Name one of these and I'll set it up."
                     : "There's no income set up to log against yet — add your pay on Money → Income first.",
      targets.slice(0, 6).map(function(t){ return { label: t.label, value: "Income" }; }),
      { kind: "income" });
  if(hits.length > 1)
    return decline("Which income is it?",
      "That could be " + hits.map(function(t){ return t.label; }).join(", ") + ". Name it in full and I'll set it up — I won't pick one for you.",
      hits.slice(0, 6).map(function(t){ return { label: t.label, value: "Income" }; }),
      { kind: "income" });
  var target = hits[0];
  if(target.kind === "payout")
    return decline("That one needs its franking credit",
      "A distribution's credit is part of the record, and I don't know it from that sentence. Log it on Money → Income → Received, where the credit is asked for.",
      [{ label: target.label, value: money(amount) }], { kind: "income" });
  var account = (acct && acct.account) || target.account || "";
  var rows = [
    { label: "Amount", value: money(amount) },
    { label: "Income", value: target.label },
    { label: "Date", value: fmtDate(date, { year: true }) },
    { label: "Account", value: account || "Not set" }
  ];
  return proposalAnswer(
    "Log " + money(amount) + " received — " + target.label + "?",
    "Nothing is logged until you tap Confirm. Undo takes it straight back out.",
    rows,
    { id: nextId(), kind: "income", status: "pending", confirmLabel: "Confirm — log it",
      amount: amount, date: date, note: "", target: target.key, targetLabel: target.label, account: account,
      source: { kind: "income" } });
}

function billProposal(text, ctx){
  var words = descriptorWords(text).filter(function(w){
    return ["confirm", "mark", "bill", "bills", "payment", "payments", "paid", "autopay", "auto", "direct", "debit"].indexOf(w) === -1;
  });
  var waiting = ctx.bills || [];
  if(!waiting.length)
    return decline("Nothing is waiting to confirm",
      "No bill or automatic payment is sitting in Needs you right now, so there's nothing for me to confirm.",
      null, { kind: "bills" });
  var hits = waiting.filter(function(b){ return !words.length || nameMatches(b.what, words); });
  if(!hits.length)
    return decline("I can't find that bill waiting",
      "These are the ones Needs you is waiting on. Name one exactly and I'll set it up.",
      waiting.slice(0, 6).map(function(b){ return { label: b.what, value: money(b.amount) + " · due " + fmtDate(b.due, { year: true }) }; }),
      { kind: "bills" });
  if(hits.length > 1)
    return decline(words.length ? "Which one do you mean?" : "Which bill?",
      "More than one is waiting" + (words.length ? " under that name" : "") + ": " +
      hits.map(function(b){ return b.what + " (" + money(b.amount) + ", due " + fmtDate(b.due, { year: true }) + ")"; }).join("; ") +
      ". Name it with its due date or amount and I'll set it up.",
      hits.slice(0, 6).map(function(b){ return { label: b.what, value: money(b.amount) + " · due " + fmtDate(b.due, { year: true }) }; }),
      { kind: "bills" });
  var bill = hits[0];
  if(bill.kind === "autopay"){
    return proposalAnswer(
      "Confirm " + bill.what + " went through?",
      "This records the transfer exactly as scheduled. Nothing moves until you tap Confirm, and Undo reverses it.",
      [{ label: "Amount", value: money(bill.amount) },
       { label: "From", value: bill.from || "Not set" },
       { label: "To", value: bill.to || "Not set" },
       { label: "Date", value: fmtDate(bill.due, { year: true }) }],
      { id: nextId(), kind: "autopay", status: "pending", confirmLabel: "Confirm — it went through",
        autoPayId: bill.id, date: bill.due, amount: bill.amount, what: bill.what,
        source: { kind: "bills" } });
  }
  return proposalAnswer(
    "Confirm " + bill.what + " is paid?",
    "This logs the payment against its budget line, the same as Paid in Needs you. Nothing is logged until you tap Confirm, and Undo takes it back out.",
    [{ label: "Amount", value: money(bill.amount) },
     { label: "Budget line", value: bill.what },
     { label: "Due", value: fmtDate(bill.due, { year: true }) },
     { label: "Paid on", value: fmtDate(bill.paidOn || bill.due, { year: true }) },
     { label: "Account", value: bill.account || "Not set" }],
    { id: nextId(), kind: "bill", status: "pending", confirmLabel: "Confirm — it's paid",
      lineId: bill.id, what: bill.what, due: bill.due, amount: bill.amount,
      paidOn: bill.paidOn || bill.due, account: bill.account || "",
      source: { kind: "transactions", direction: "out", from: bill.paidOn || bill.due, to: bill.paidOn || bill.due, line: bill.id } });
}

function needsTargetProposal(text, ctx){
  var m = /(\d+(?:\.\d+)?)\s*(?:%|percent)/.exec(text) || /\bto\s+(\d+(?:\.\d+)?)\b/.exec(fold(text));
  if(!m)
    return decline("What share should Essentials be?",
      "Say it as a percentage — “Set Essentials to 45%” — and I'll set it up for you to confirm. It's " +
      ctx.needsTarget + "% now.");
  var pct = r2(Number(m[1]));
  if(!(pct > 0 && pct <= 100))
    return decline("That share won't save", "The Essentials target has to be above 0% and at most 100%. It's " + ctx.needsTarget + "% now.");
  if(pct === ctx.needsTarget)
    return decline("Essentials is already " + pct + "%", "Nothing to change — the target is already where you asked for it.",
      [{ label: "Essentials target", value: pct + "%" }], { kind: "settings" });
  return proposalAnswer(
    "Set the Essentials target to " + pct + "%?",
    "The same setting as Settings → Preferences. Nothing changes until you tap Confirm, and Undo puts it back.",
    [{ label: "Now", value: ctx.needsTarget + "%" },
     { label: "New target", value: pct + "%" }],
    { id: nextId(), kind: "needsTarget", status: "pending", confirmLabel: "Confirm — set it",
      from: ctx.needsTarget, to: pct, source: { kind: "settings" } });
}

// A goal question, answered from the same goalStatus figures Plan → Goals shows.
// goals: [{ name, target, current, left, by, status, tracked, neededMonthly }]
export function pipGoalAnswer(question, goals){
  var text = fold(question);
  if(!/\b(goals?|deposit)\b/.test(text)) return null;
  if(!/\b(how|am i|are we|on track|going|progress|left|saved|ready|when)\b/.test(text)) return null;
  var list = goals || [];
  if(!list.length)
    return decline("No goals yet", "There's no savings goal to report on. Add one on Plan → Goals and I'll keep an eye on it here.",
      null, { kind: "goals" });
  var words = descriptorWords(text);
  var hits = list.filter(function(g){ return nameMatches(g.name, words); });
  var shown = hits.length ? hits : list;
  var rows = shown.map(function(g){
    if(!g.tracked) return { label: g.name, value: "Not tracked yet" };
    var value = money(g.current) + " of " + money(g.target);
    if(g.left > 0) value += " · " + money(g.left) + " to go";
    else value += " · reached";
    if(g.by) value += " · by " + fmtDate(g.by, { year: true });
    return { label: g.name, value: value };
  });
  var one = shown.length === 1 ? shown[0] : null;
  return { title: one ? one.name + (one.left > 0 ? " — " + money(one.left) + " to go" : " — reached") : "Your goals",
    detail: one && !one.tracked ? "Its accounts have no recorded balance yet, so progress isn't known — update a balance on Accounts."
      : one && one.neededMonthly != null && one.left > 0 ? "That's " + money(one.neededMonthly) + " a month from here to reach it" + (one.by ? " by " + fmtDate(one.by, { year: true }) : "") + "."
      : "From the balances recorded on its accounts, the same figures Plan → Goals shows.",
    rows: rows, source: { kind: "goals" } };
}

// "Save scenario called Buy in February" (V4 slice 4): a new what-if starting from
// today, saved on Confirm and opened in scenario mode. The name is the person's own
// words; a taken name declines rather than overwriting a scenario that exists.
function scenarioProposal(raw, ctx){
  var m = /^(?:save|create|add|start|make)\s+(?:a\s+|the\s+)?(?:new\s+)?scenario\b\s*(?:called|named)?\s*(.*)$/i.exec(raw.trim());
  if(!m) return null;
  var name = m[1].replace(/[.!?]+$/, "").trim();
  if(!name)
    return decline("What should the scenario be called?",
      "Say it with a name — “Save scenario called Buy in February” — and I'll set it up for you to confirm.",
      null, { kind: "scenarios" });
  if(name.length > 60)
    return decline("That name is too long", "Scenario names stop at 60 characters. Say it shorter and I'll set it up.");
  var existing = ctx.scenarios || [];
  if(existing.some(function(n){ return n.toLowerCase() === name.toLowerCase(); }))
    return decline("There's already a scenario called " + name,
      "I won't overwrite it. Pick another name, or open it from Plan → Scenarios.",
      existing.map(function(n){ return { label: n, value: n === ctx.baseline ? "Current situation" : "Scenario" }; }),
      { kind: "scenarios" });
  return proposalAnswer(
    "Save scenario “" + name + "”?",
    "It starts from today with no changes, beside your household — never on it. Confirm saves it and opens it in scenario mode; Undo deletes it again.",
    [{ label: "Scenario", value: name },
     { label: "Starts from", value: ctx.baseline || "Today" },
     { label: "Then", value: "Opens in scenario mode" }],
    { id: nextId(), kind: "scenario", status: "pending", confirmLabel: "Save scenario",
      name: name, source: { kind: "scenarios" } });
}

// The instruction reader. ctx: { today, lines, categories, accounts, incomeTargets,
// bills, merchants, needsTarget, scenarios, baseline }. Returns an answer object,
// or null for a question.
export function pipActionAnswer(question, ctx){
  var raw = String(question || "").trim();
  if(!raw || raw.charAt(0) === "/") return null;
  var text = fold(raw);
  var scenario = scenarioProposal(raw, ctx);
  if(scenario) return scenario;
  if(/^(set|change|make|move)\b/.test(text) && /\b(essentials|needs)\b/.test(text))
    return needsTargetProposal(text, ctx);
  if(/^(confirm|mark)\b/.test(text) && !/\$/.test(raw))
    return billProposal(text, ctx);
  if(/^(log|add|record|note)\b/.test(text)){
    if(/\b(income|salary|wages?|bonus|refund|distribution|dividend|payout|rent received|pay)\b/.test(text) &&
       !/\b(spend|spent|expense|bill)\b/.test(text))
      return incomeProposal(text, ctx);
    return spendProposal(text, ctx);
  }
  if(/^(i\s+)?(spent|paid|bought)\b/.test(text)) return spendProposal(text, ctx);
  if(/^(i\s+)?(received|got)\b/.test(text) && /\$|\d/.test(raw)) return incomeProposal(text, ctx);
  return null;
}
