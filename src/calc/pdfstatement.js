// ---------------- A PDF bank or card statement into rows (v3.92.0) ----------------
//
// Amounts are read by the shared parser in ./importparse.js (roadmap item 268) — one
// place that reads a number, so a fix in one import is a fix in all of them.
import { parseAmount, parseImportDate } from "./importparse.js";

// Banks give a CSV for recent transactions and a PDF for everything else — a statement from last
// year, a closed account, a card. lib/pdftext.js turns the PDF into lines of positioned text; this
// turns those lines into transactions, then into the same CSV the bank import already reads, so a
// PDF goes through the same review, rules, transfers and duplicate checks as any export.
//
// What statements share, and what this leans on:
//   - a header line naming the columns: Date, Description/Transaction/Details, and Debit/Withdrawal,
//     Credit/Deposit, Amount, Balance. Amounts are right-aligned under their header, so an amount
//     belongs to the column whose header's right edge is nearest its own.
//   - each transaction starts with a date at the left: "01 Oct 2026", "13 Jul", "Oct 1", "03/02/2026".
//     Lines below it without a date are the rest of its description (some banks put the amounts
//     there too). Dates without a year take it from a month heading ("Oct 2025") or the statement's
//     own dates, choosing the year that keeps the order the statement runs in.
//   - opening, closing and carried-forward balance lines aren't transactions.
// Pure: lines in, rows out.

var MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function pad(n){ return String(n).padStart(2, "0"); }
function monIdx(s){ return MON.indexOf(String(s || "").slice(0, 3).toLowerCase()); }

// A date at the start of a text: { day, month (1-12), year|null, rest } or null.
var DATE_RES = [
  { re: /^(\d{1,2})[\s-]([A-Za-z]{3,9})\.?[\s-](\d{4}|\d{2})\b\s*(.*)$/, f: function(m){ return { day: +m[1], month: monIdx(m[2]) + 1, year: m[3].length === 2 ? 2000 + +m[3] : +m[3], rest: m[4] }; } },
  { re: /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b\s*(.*)$/, f: function(m){ return { day: +m[1], month: +m[2], year: m[3].length === 2 ? 2000 + +m[3] : +m[3], rest: m[4] }; } },
  { re: /^(\d{4})-(\d{2})-(\d{2})\b\s*(.*)$/, f: function(m){ return { day: +m[3], month: +m[2], year: +m[1], rest: m[4] }; } },
  { re: /^(\d{1,2})\s([A-Za-z]{3,9})\.?(?=\s|$)\s*(.*)$/, f: function(m){ return { day: +m[1], month: monIdx(m[2]) + 1, year: null, rest: m[3] }; } },
  { re: /^([A-Za-z]{3,9})\.?\s(\d{1,2})(?=\s|$)\s*(.*)$/, f: function(m){ return { day: +m[2], month: monIdx(m[1]) + 1, year: null, rest: m[3] }; } }
];
export function leadingDate(text){
  var s = String(text || "").trim();
  for(var i = 0; i < DATE_RES.length; i++){
    var m = DATE_RES[i].re.exec(s);
    if(!m) continue;
    var d = DATE_RES[i].f(m);
    if(d.month >= 1 && d.month <= 12 && d.day >= 1 && d.day <= 31) return d;
  }
  return null;
}

// Cents are optional — a statement that prints a whole-dollar amount ("$45", "(45)",
// "45 CR") is an amount, not a word. But a bare integer with no money marker at all
// ("45" with no $, no parentheses, no sign, no CR/DR) is still not an amount: it is a
// year or a reference number, and reading it as money would invent transactions.
var MONEY = /^\(?([+-]?)\$?([+-]?)\s?([\d,]+(?:\.\d{1,2})?)\)?\s*(CR|DR|Cr|Dr|cr|dr)?\s*(-?)$/;
export function moneyOf(text){
  var s = String(text || "").trim();
  var m = MONEY.exec(s);
  if(!m) return null;
  var parsed = parseAmount(m[3]);
  if(!parsed || parsed.error) return null;
  var hasMarker = /[$()+-]/.test(s) || !!m[4];
  if(!hasMarker && !/\./.test(m[3])) return null;
  var v = Math.abs(parsed.value);
  var neg = m[1] === "-" || m[2] === "-" || m[5] === "-" || /^\(/.test(s) || /\)$/.test(s);
  return { value: v, neg: neg, cr: /^cr$/i.test(m[4] || ""), dr: /^dr$/i.test(m[4] || "") };
}

var ROLE_WORDS = {
  date: /^(date|date of|date of transaction|transaction date|trans\.? date|posting date|processed)$/,
  desc: /^(description|transaction|transaction details|details|particulars|narrative|transaction description)$/,
  debit: /^(debit|debits|withdrawal|withdrawals|withdrawal\(\$\)|debit\(\$\)|money out|paid out|debits \(\$\))$/,
  credit: /^(credit|credits|deposit|deposits|deposit\(\$\)|credit\(\$\)|money in|paid in|credits \(\$\))$/,
  amount: /^(amount|amount\(\$\)|transaction amount|value)$/,
  balance: /^(balance|balance\(\$\)|running balance)$/
};
function roleOf(s){
  // v3.149.1: a trailing note in brackets is about the column, not its name — "Credits (-)",
  // "Debits ($)", "Amount (AUD)".
  var k = String(s || "").trim().toLowerCase().replace(/\s+/g, " ").replace(/\s*\([^)]*\)$/, "");
  var keys = Object.keys(ROLE_WORDS);
  for(var i = 0; i < keys.length; i++) if(ROLE_WORDS[keys[i]].test(k)) return keys[i];
  return null;
}
function headerOf(line){
  var cols = {};
  line.cells.forEach(function(c){ var r = roleOf(c.s); if(r && !cols[r]) cols[r] = { x: c.x, x2: c.x2 }; });
  var money = ["debit", "credit", "amount", "balance"].filter(function(r){ return cols[r]; }).length;
  return cols.date && money >= 1 && (money >= 2 || cols.desc) ? cols : null;
}

var SKIP_DESC = /\b(opening balance|closing balance|brought forward|carried forward|balance (b\/f|c\/f|brought|carried)|total (debits|credits))\b/i;
var NOISE = /^(page \d+( of \d+)?\)?|copyright|abn \d|continued|statement \d+|\(?page \d)/i;

// Read the printed dates independently from the amount check. A missing page
// can prevent reconciliation even when the dates on the cover are clear.
function statementPeriodFromLines(lines){
  const date = text => parseImportDate(text, "DMY");
  const found = [];
  for(const line of lines){
    const from = line.cells.find(c => /^statement from$/i.test(c.s));
    const to = line.cells.find(c => /^statement to$/i.test(c.s));
    let dates;
    if(from && to){
      dates = [date(underLabel(lines, line, from, 20, date)?.s), date(underLabel(lines, line, to, 20, date)?.s)];
    }else{
      const text = line.cells.map(c => c.s).join(" ");
      const period = /^(?:statement|billing) period\s*:?\s*(.+?)\s+(?:to|through|[-–—])\s+(.+)$/i.exec(text);
      if(period) dates = [date(period[1]), date(period[2])];
    }
    if(dates?.[0] && dates[1] && dates[0] <= dates[1]) found.push({ start:dates[0], end:dates[1] });
  }
  return found.length && found.every(p => p.start === found[0].start && p.end === found[0].end) ? found[0] : null;
}

function underLabel(lines, line, label, maxDistance, read, tolerance = 12){
  const centre = (label.x + label.x2) / 2;
  return lines.filter(l => l.page === line.page && l.y < line.y && line.y - l.y <= maxDistance)
    .map(l => l.cells.find(c => c.x <= centre + tolerance && c.x2 >= centre - tolerance && read(c.s) != null))
    .find(Boolean);
}

function cardRepaymentFromLines(lines, period){
  const positiveMoney = text => {
    const money = moneyOf(text);
    return money ? (money.neg || money.cr ? 0 : money.value) : null;
  };
  const readField = (label, read) => {
    const values = new Set();
    for(const line of lines){
      for(const cell of line.cells){
        const match = label.exec(cell.s);
        if(!match) continue;
        const adjacent = line.cells[line.cells.indexOf(cell) + 1];
        const value = read(match[1]) ?? (adjacent && adjacent.x - cell.x2 < 35 ? read(adjacent.s) : null) ??
          read(underLabel(lines, line, cell, 24, read, 18)?.s);
        if(value != null) values.add(value);
      }
    }
    return values.size === 1 ? [...values][0] : null;
  };
  const due = readField(/^(?:payment due date|due date|payment due by)\s*:?\s*(.*)$/i, text => {
    const date = parseImportDate(text, "DMY");
    return date && date > period.end && date <= shift(period.end, 62) ? date : null;
  });
  const balance = readField(/^(?:closing balance|statement balance|new balance)\s*:?\s*(.*)$/i, positiveMoney);
  const minimum = readField(/^minimum (?:payment|repayment)(?: due)?\s*:?\s*(.*)$/i, positiveMoney);
  return due || balance != null || minimum != null ? { due, balance, minimum } : null;
}

function verifiedCardCycle(lines, rows, period){
  const labels = (line, label) => line.cells.find(c => label.test(c.s));
  const cash = text => {
    const m = moneyOf(text);
    return m ? Math.round(m.value * 100) * (m.neg || m.cr ? -1 : 1) : null;
  };
  for(const line of lines){
    const opening = labels(line, /^opening balance$/i);
    if(!opening || !labels(line, /^statement from$/i) || !labels(line, /^statement to$/i)) continue;
    const initial = cash(underLabel(lines, line, opening, 20, cash)?.s);
    if(initial == null) continue;
    const summary = lines.find(l => l.page === line.page && l.y < line.y && line.y - l.y < 120 &&
      labels(l, /^new purchases$/i) && labels(l, /^fees\b/i));
    const closingLine = lines.find(l => l.page === line.page && l.cells.length === 1 && labels(l, /^closing balance$/i));
    if(!summary || !closingLine) continue;
    const purchases = cash(underLabel(lines, summary, labels(summary, /^new purchases$/i), 40, cash)?.s);
    const fees = cash(underLabel(lines, summary, labels(summary, /^fees\b/i), 40, cash)?.s);
    // Some covers right-align the large balance further right than the title.
    const closing = lines.find(l => l.page === line.page && l.y < closingLine.y && closingLine.y - l.y <= 24 &&
      l.cells.some(c => c.x >= closingLine.cells[0].x && cash(c.s) != null));
    const final = cash(closing?.cells.find(c => c.x >= closingLine.cells[0].x && cash(c.s) != null)?.s);
    const debits = rows.reduce((sum, r) => sum + Math.round(r.debit * 100), 0);
    const credits = rows.reduce((sum, r) => sum + Math.round(r.credit * 100), 0);
    if(purchases == null || fees == null || final == null || debits !== purchases + fees || initial + debits - credits !== final) continue;
    if(rows.some(r => !parseImportDate(r.date, "DMY") || r.date > period.end || r.date < shift(period.start, -31))) continue;
    return period;
  }
  return null;
}

// lines: [{page, y, cells:[{x, x2, s}]}] → { rows: [{date, description, debit, credit, balance, assumedYear}],
//   columns, skipped, card, assumedYears, assumedYear, yearUnknown }
// A row's date had no year on the statement when assumedYear is set — the year placeYear chose for
// it (roadmap item 269). assumedYears counts those rows per year, and assumedYear is the one year
// when they all share it (else null): the preview states the assumption and lets the person
// correct it, rather than a silently wrong year moving a year's spending into the wrong one.
// yearUnknown (item 291) is true when nothing in the file dates the statement at all —
// no full date anywhere, no month heading with a year — so the year placeYear fell back
// to is the current calendar year, not one the statement gave. The preview then shows
// the year as unknown instead of presenting that fallback as fact.
export function statementFromLines(lines){
  lines = lines || [];
  const period = statementPeriodFromLines(lines);
  var cols = null, monthCtx = null, blocks = [], cur = null, sawMonthHeading = false;
  // Every full date in the document, to place dates printed without a year.
  var fullDates = [];
  (lines || []).forEach(function(l){
    l.cells.forEach(function(c){
      var re = /\b(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-](\d{4})\b|\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, m;
      while((m = re.exec(c.s))){
        var mo = m[2] ? monIdx(m[2]) + 1 : +m[5], y = m[3] ? +m[3] : +m[6], d = m[1] ? +m[1] : +m[4];
        if(mo >= 1 && mo <= 12 && y > 1990 && y < 2100) fullDates.push(y + "-" + pad(mo) + "-" + pad(d));
      }
    });
  });
  fullDates.sort();
  var minD = period?.start || fullDates[0] || null, maxD = period?.end || fullDates[fullDates.length - 1] || null;
  // v3.149.1: a credit card's statement — a limit, a minimum payment. On a card an amount with no
  // sign is a purchase (money out) and a minus or CR is a payment or refund: the opposite of a bank
  // account's signed Amount column. Read the other way round, every purchase became income.
  var isCard = (lines || []).some(function(l){ return /\b(credit limit|minimum (monthly )?(payment|repayment)( due)?|available credit)\b/i.test(l.cells.map(function(c){ return c.s; }).join(" ")); });

  function close(){ if(cur){ blocks.push(cur); cur = null; } }
  (lines || []).forEach(function(l){
    var h = headerOf(l);
    if(h){ close(); cols = h; return; }
    var text = l.cells.map(function(c){ return c.s; }).join(" ");
    // A month heading ("Oct 2025") sets the year for the dates under it.
    var mh = /^([A-Za-z]{3,9})\s(\d{4})$/.exec(text.trim());
    if(mh && monIdx(mh[1]) !== -1){ close(); monthCtx = { year: +mh[2], month: monIdx(mh[1]) + 1 }; sawMonthHeading = true; return; }
    // A margin note printed flush against the date gets joined to it; start the line again from
    // the run that sits in the date column.
    if(cols && l.cells[0] && l.cells[0].x < cols.date.x - 6 && l.raw){
      var at = l.raw.find(function(r){ return Math.abs(r.x - cols.date.x) <= 18 && leadingDate(r.s); });
      if(at) l = { page: l.page, y: l.y, cells: [at].concat(l.cells.filter(function(c){ return c.x > at.x2 + 0.5; })), raw: l.raw };
    }
    var first = l.cells[0];
    var lead = first ? leadingDate(first.s) : null;
    // The date has to sit in the date column (when there is one), not be a date mentioned mid-line.
    var atLeft = lead && (!cols || Math.abs(first.x - cols.date.x) <= 18);
    if(atLeft){
      close();
      var cells = l.cells.slice();
      cells[0] = { x: first.x, x2: first.x2, s: lead.rest };
      cur = { page: l.page, y: l.y, date: lead, cells: cells.filter(function(c){ return c.s; }), extra: 0, monthCtx: monthCtx };
      return;
    }
    if(!cur) return;
    // Printed in the margin (a barcode line, a mailing code): not part of anything.
    if(cols && l.cells[0].x < cols.date.x - 6) return;
    if(l.page !== cur.page || NOISE.test(text.trim()) || cur.y - l.y > 26 || cur.extra >= 3){ close(); return; }
    cur.cells = cur.cells.concat(l.cells);
    cur.y = l.y; cur.extra++;
  });
  close();

  var rows = [], skipped = 0, prev = null;
  blocks.forEach(function(b){
    var amounts = [], words = [];
    for(var i = 0; i < b.cells.length; i++){
      var c = b.cells[i];
      var mv = moneyOf(c.s);
      if(mv){
        var nxt = b.cells[i + 1];
        if(nxt && /^(CR|DR)$/i.test(nxt.s) && nxt.x - c.x2 < 14){ mv.cr = /^cr$/i.test(nxt.s); mv.dr = /^dr$/i.test(nxt.s); i++; }
        amounts.push({ x: c.x, x2: c.x2, m: mv });
      } else if(!/^(CR|DR|\$)$/i.test(c.s)) words.push(c.s);
    }
    var description = words.join(" ").replace(/\s+/g, " ").trim();
    if(!amounts.length || SKIP_DESC.test(description)){ skipped++; return; }
    var role = {};
    amounts.forEach(function(a, k){
      var r;
      if(cols){
        var best = null;
        ["debit", "credit", "amount", "balance"].forEach(function(name){
          if(!cols[name]) return;
          var d = Math.abs(a.x2 - cols[name].x2);
          if(!best || d < best.d) best = { name: name, d: d };
        });
        r = best.name;
      } else r = amounts.length > 1 && k === amounts.length - 1 ? "balance" : "amount";
      if(!role[r]) role[r] = a;
    });
    var debit = 0, credit = 0, a;
    if((a = role.debit)) debit = a.m.value;
    if((a = role.credit)) credit = a.m.value;
    if(!role.debit && !role.credit && (a = role.amount)){
      if(a.m.cr || (!a.m.neg && !a.m.dr && cols && cols.amount && !cols.debit)) credit = a.m.value;
      else debit = a.m.value;
      // A signed Amount column: minus is money out, unsigned money in — on a bank account. On a
      // card it's the other way round (v3.149.1).
      if(!a.m.cr && !a.m.dr){
        var out = isCard ? !a.m.neg : a.m.neg;
        if(out){ debit = a.m.value; credit = 0; } else { credit = a.m.value; debit = 0; }
      }
    }
    // A Debit/Withdrawal column that prints its amounts with a minus, or a credit column with
    // a "-" for a reversal: the column decides, the sign only flips a reversal.
    if(role.debit && role.debit.m.cr){ credit = debit; debit = 0; }
    if(!debit && !credit){ skipped++; return; }
    var bal = role.balance ? (role.balance.m.neg || role.balance.m.dr ? -role.balance.m.value : role.balance.m.value) : null;
    var date = placeYear(b.date, b.monthCtx, prev, minD, maxD);
    var assumed = b.date.year ? null : Number(date.slice(0, 4));
    rows.push({ date: date, description: description, debit: debit, credit: credit, balance: bal, assumedYear: assumed });
    prev = date;
  });
  var assumedYears = {};
  rows.forEach(function(r){ if(r.assumedYear != null) assumedYears[String(r.assumedYear)] = (assumedYears[String(r.assumedYear)] || 0) + 1; });
  var assumedKeys = Object.keys(assumedYears);
  return { rows: rows, columns: cols, skipped: skipped, card: isCard,
    cardPeriod: period,
    cardRepayment: isCard && period ? cardRepaymentFromLines(lines, period) : null,
    cardCycle: isCard && period ? verifiedCardCycle(lines, rows, period) : null,
    assumedYears: assumedKeys.length ? assumedYears : null,
    assumedYear: assumedKeys.length === 1 ? Number(assumedKeys[0]) : null,
    yearUnknown: !period && !fullDates.length && !sawMonthHeading };
}

// The year for a date printed without one: the one in the statement's range, nearest the date
// before it (statements run in order, oldest or newest first).
function placeYear(d, ctx, prev, minD, maxD){
  if(d.year) return d.year + "-" + pad(d.month) + "-" + pad(d.day);
  // Under a month heading ("Oct 2025"), a date in that month takes its year.
  if(ctx && ctx.month === d.month) return ctx.year + "-" + pad(d.month) + "-" + pad(d.day);
  var years = [];
  var y0 = minD ? +minD.slice(0, 4) : (prev ? +prev.slice(0, 4) : new Date().getFullYear());
  var y1 = maxD ? +maxD.slice(0, 4) : y0;
  for(var y = y0 - 1; y <= y1 + 1; y++) years.push(y);
  var cands = years.map(function(y){ return y + "-" + pad(d.month) + "-" + pad(d.day); });
  var inRange = cands.filter(function(c){ return (!minD || c >= shift(minD, -35)) && (!maxD || c <= shift(maxD, 35)); });
  var pool = inRange.length ? inRange : cands;
  if(prev){
    pool.sort(function(a, b){ return Math.abs(Date.parse(a) - Date.parse(prev)) - Math.abs(Date.parse(b) - Date.parse(prev)); });
    return pool[0];
  }
  return pool[0];
}
function shift(iso, days){ var t = new Date(Date.parse(iso) + days * 86400000); return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate()); }

// The bank import's own CSV shape: what statementFromLines found, ready for parseBankCsv.
export function statementCsv(rows){
  function q(s){ s = String(s == null ? "" : s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  return "Date,Description,Debit,Credit,Balance\n" + rows.map(function(r){
    return [r.date, q(r.description), r.debit ? r.debit.toFixed(2) : "", r.credit ? r.credit.toFixed(2) : "", r.balance == null ? "" : r.balance.toFixed(2)].join(",");
  }).join("\n") + "\n";
}

// ---------------- A property manager's statement (v3.92.0) ----------------
//
// The statement's own Money In / Money Out columns, read into the fields of Property → Log a
// property manager statement: rent collected, water usage recovered from the tenant, the manager's
// fees, water rates and anything else paid out of the rent. The payment to you and running totals
// aren't amounts to log. The form is filled, not submitted — the person checks it and logs it.
var PM_SKIP = /\b(total|balance|brought forward|carried forward|withdrawal by eft|eft transfer|paid to owner|disbursement to owner|you received|money in|money out|gst|tax on agency)\b/i;
export function agentStatementFromLines(lines){
  var inCol = null, outCol = null, date = null, received = null;
  var out = { rent: 0, water: 0, fees: 0, waterRates: 0, others: [] };
  (lines || []).forEach(function(l){
    var text = l.cells.map(function(c){ return c.s; }).join(" ");
    l.cells.forEach(function(c){
      if(/^money in$/i.test(c.s)) inCol = c;
      if(/^money out$/i.test(c.s)) outCol = c;
      if(!date){ var d = leadingDate(c.s); if(d && d.year && /^\d{1,2}[\s/-]\w+[\s/-]\d{2,4}$/.test(c.s.trim())) date = d.year + "-" + pad(d.month) + "-" + pad(d.day); }
    });
    if(/you received/i.test(text)){ var mr = l.cells.map(function(c){ return moneyOf(c.s); }).filter(Boolean).pop(); if(mr) received = mr.value; }
    var amounts = l.cells.map(function(c){ return { c: c, m: moneyOf(c.s) }; }).filter(function(x){ return x.m; });
    if(!amounts.length || !inCol || !outCol) return;
    var label = l.cells.filter(function(c){ return !moneyOf(c.s); }).map(function(c){ return c.s; }).join(" ").trim();
    if(!label || PM_SKIP.test(label)) return;
    var a = amounts[amounts.length - 1];
    var isIn = Math.abs(a.c.x2 - inCol.x2) < Math.abs(a.c.x2 - outCol.x2);
    var v = a.m.value;
    if(isIn){
      if(/\bwater\b/i.test(label)) out.water += v;
      else if(/\brent\b/i.test(label)) out.rent += v;
    } else {
      if(/(management|letting|statement|admin|lease (renewal|preparation)|advertising|inspection) fee|commission/i.test(label)) out.fees += v;
      else if(/\bwater\b/i.test(label)) out.waterRates += v;
      else out.others.push({ what: label.replace(/\s*\*$/, ""), amount: v });
    }
  });
  function r2(n){ return Math.round(n * 100) / 100; }
  return { date: date, rent: r2(out.rent), water: r2(out.water), fees: r2(out.fees), waterRates: r2(out.waterRates),
    others: out.others.map(function(o){ return { what: o.what, amount: r2(o.amount) }; }), received: received };
}

// v3.208.0 (item 240): whether a PDF read by agentStatementFromLines is a property manager's statement — rent in the
// money-in column, and an agency fee or a "you received" line. A bank statement has neither, so the main import
// can send one to the property's statement form instead of reading it as bank transactions.
export function isAgentStatement(r){
  return !!r && r.rent > 0 && (r.fees > 0 || r.received != null);
}
// The investment property a statement names — its name (usually the address) appearing in the text, matched on
// letters and digits only — or null when none or several do.
export function propertyNamedIn(text, properties){
  var flat = function(s){ return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); };
  var hay = " " + flat(text) + " ";
  var hits = (properties || []).filter(function(p){ var n = flat(p && p.what); return n.length >= 4 && hay.indexOf(" " + n + " ") !== -1; });
  return hits.length === 1 ? hits[0] : null;
}
