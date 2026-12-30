// Turning a bank's CSV export into this app's transactions.
//
// No DOM, no state writes — parseBankCsv() is pure and returns what it found, including what it
// couldn't read and why. The caller previews that and decides what to commit, same shape as
// components/expenses-lines.js's parseExpensesImportCsv flow.
//
// The problem this solves is that a bank export is not a document format. Every Australian bank
// exports something different, several of them export no header row at all, and the one thing they
// all agree on — DD/MM/YYYY — is the one thing a naive parser gets backwards. What follows is
// written against the real shapes, not an idealised one.
import { localDateStr } from "../lib/format.js";
import { splitPurchases } from "./splitpurchases.js";
import { parseAmount, parseImportDate, detectDateOrder } from "./importparse.js";

// ---------------- Dates ----------------
// Australian bank exports are DD/MM/YYYY. This is not a preference to be inferred politely: read
// 03/04/2026 as 3 March and a third of the year's spending lands in the wrong month, every figure
// on the Spending tab moves, and nothing about the result looks wrong enough to notice.
//
// So DD/MM is the default and the only thing that overrides it is proof: a file containing any
// date whose first number is above 12 can only be DD/MM, and one whose *second* number is above 12
// can only be MM/DD. detectDateOrder() looks for that proof across the whole file rather than
// guessing per row, because a single file is written by a single bank in a single order.
//
// The date and amount parsing itself lives in ./importparse.js, shared with the broker, row,
// PDF and payslip imports (roadmap item 268) — one place that reads a date or a number, so a
// fix in one import is a fix in all of them. parseBankDate and parseBankAmount stay exported
// here so existing callers and tests keep working; they are thin wrappers now.
export { detectDateOrder };
export function parseBankDate(raw, order){
  return parseImportDate(raw, order);
}
function pad2(n){ return (n < 10 ? "0" : "") + n; }
function addDays(isoStr, days){
  var parts = isoStr.split("-");
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  d.setDate(d.getDate() + days);
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

// ---------------- Amounts ----------------
// Bank exports wrap negatives in parentheses as often as they use a minus sign, and thousands
// separators are routine. "$1,234.56" and "(1,234.56)" and "-1234.56" all have to land — and a
// decimal comma is a decimal point ("12,50" is 12.50, not 1,250), while a number the parser
// cannot read cleanly ("12.3.4") is an error the preview flags, never a silent truncation.
// parseBankAmount returns a number or null, for the places that only need to know whether a
// cell is an amount at all; the row parse uses parseAmount directly so it can surface the error.
export function parseBankAmount(raw){
  var r = parseAmount(raw);
  return r == null || r.error ? null : r.value;
}

// ---------------- Column detection ----------------
// Header aliases, longest-intent-first. `description` deliberately lists the narrative/particulars
// wording several banks use in place of anything containing the word "description".
var HEADER_ALIASES = {
  date: ["date", "transaction date", "date processed", "processed date", "posting date", "value date", "effective date"],
  description: ["description", "transaction details", "details", "narrative", "particulars", "merchant", "payee", "reference", "memo", "transaction description"],
  amount: ["amount", "transaction amount", "value"],
  debit: ["debit", "debit amount", "withdrawal", "withdrawals", "money out", "paid out"],
  credit: ["credit", "credit amount", "deposit", "deposits", "money in", "paid in"],
  balance: ["balance", "running balance", "account balance"]
};
function headerRoleOf(cell){
  var key = (cell || "").trim().toLowerCase().replace(/\s+/g, " ");
  if(!key) return null;
  var roles = Object.keys(HEADER_ALIASES);
  for(var i = 0; i < roles.length; i++){
    if(HEADER_ALIASES[roles[i]].indexOf(key) !== -1) return roles[i];
  }
  return null;
}
// True when a row looks like column names rather than data. A headerless export (CommBank's is the
// common one) starts straight in on "02/09/2026,-45.20,GROCERMART...", so treating row 0 as a
// header there would silently eat a transaction.
export function looksLikeHeaderRow(cells){
  if(!cells || !cells.length) return false;
  var named = cells.filter(function(c){ return headerRoleOf(c) !== null; }).length;
  if(named >= 2) return true;
  // Two roles is the usual tell, but a one-column-named file is still a header if nothing in the
  // row parses as a date or an amount — real data rows always carry at least one of those.
  var dataish = cells.filter(function(c){
    return parseBankDate(c, "DMY") !== null || (parseBankAmount(c) !== null && /\d/.test(c || ""));
  }).length;
  return named >= 1 && dataish === 0;
}

// Works out which column is which, from a header row where there is one and from the data itself
// where there isn't. Returns {date, description, amount, debit, credit} as column indexes (any of
// them undefined when absent) plus `hadHeader`.
export function detectColumns(rows){
  if(!rows.length) return { hadHeader: false };
  var hadHeader = looksLikeHeaderRow(rows[0]);
  var colOf = { hadHeader: hadHeader };
  if(hadHeader){
    rows[0].forEach(function(cell, i){
      var role = headerRoleOf(cell);
      if(role && colOf[role] === undefined) colOf[role] = i;
    });
    // A header naming a Balance column but no Amount/Debit/Credit is still unusable, so fall
    // through to sniffing rather than returning a half-detected map.
    if(colOf.date !== undefined && (colOf.amount !== undefined || colOf.debit !== undefined || colOf.credit !== undefined)) return colOf;
  }
  var data = rows.slice(hadHeader ? 1 : 0);
  if(!data.length) return colOf;
  var width = data.reduce(function(w, r){ return Math.max(w, r.length); }, 0);
  var scored = [];
  for(var c = 0; c < width; c++){
    var dates = 0, amounts = 0, texts = 0, longest = 0;
    data.forEach(function(r){
      var cell = (r[c] || "").trim();
      if(!cell) return;
      if(parseBankDate(cell, "DMY") !== null){ dates++; return; }
      if(/^[(\-+$\s]*[\d,]+\.?\d*\s*\)?$/.test(cell) && /\d/.test(cell)){ amounts++; return; }
      texts++;
      longest = Math.max(longest, cell.length);
    });
    scored.push({ c: c, dates: dates, amounts: amounts, texts: texts, longest: longest });
  }
  if(colOf.date === undefined){
    var dateCol = scored.slice().sort(function(a, b){ return b.dates - a.dates; })[0];
    if(dateCol && dateCol.dates > 0) colOf.date = dateCol.c;
  }
  if(colOf.description === undefined){
    // The longest free text, not merely the most: a bank export usually carries several short text
    // columns (transaction type, account number) alongside the one that names the merchant.
    var descCol = scored.filter(function(s){ return s.c !== colOf.date; })
      .sort(function(a, b){ return (b.texts * 1000 + b.longest) - (a.texts * 1000 + a.longest); })[0];
    if(descCol && descCol.texts > 0) colOf.description = descCol.c;
  }
  if(colOf.amount === undefined && colOf.debit === undefined && colOf.credit === undefined){
    // The balance column is numeric in every row too, so "most numeric" alone would often pick it.
    // A running balance almost never repeats a value and rarely changes sign; spending does both.
    // Between two equally-numeric columns, take the earlier one — every export puts the amount
    // before the balance it produces.
    var numeric = scored.filter(function(s){ return s.c !== colOf.date && s.c !== colOf.description && s.amounts > 0; })
      .sort(function(a, b){ return b.amounts - a.amounts || a.c - b.c; });
    if(numeric.length) colOf.amount = numeric[0].c;
    // And the balance is the numeric column after it (v3.64.0) — date, amount, description,
    // balance is the usual headerless shape.
    if(colOf.balance === undefined && colOf.amount !== undefined){
      var after = numeric.filter(function(s){ return s.c > colOf.amount; });
      if(after.length) colOf.balance = after[0].c;
    }
  }
  return colOf;
}

// ---------------- Duplicate detection ----------------
// Re-importing an overlapping date range is the normal case, not the edge case: you export "last
// 3 months" every month. Keyed on date + amount + a normalised description, which is everything a
// bank statement actually distinguishes two transactions by. Two genuinely identical purchases on
// one day (two $4.50 coffees) collapse into one key — so the count is per key, and a second
// identical row only reads as a duplicate once the first has been matched.
//
// There is a second, quieter case, and it is the one that matters most: a transaction logged BY
// HAND carries no description at all. logExpenseTransaction() leaves `what` blank on purpose, so
// the row displays its budget line's name rather than a stale copy of it. That means the person
// this whole feature is for — someone who has been logging by hand and is now importing instead —
// would re-import every purchase they had already logged, and see their spending silently double
// over the overlap.
//
// Matching those on date + amount alone is the only evidence available, and it is weaker evidence:
// two unrelated $20 purchases on one day are not far-fetched. So they are flagged separately, as
// `possibleDuplicate`, left out of the import by default, and counted out loud — the user decides,
// rather than the app either double-counting in silence or dropping real spending in silence.
export function normaliseDescription(s){
  return (s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}
export function transactionKey(dateStr, amount, description){
  return [dateStr || "", Math.round(Math.abs(Number(amount) || 0) * 100), normaliseDescription(description)].join("|");
}

function bankPurchaseMatchKey(t){
  return JSON.stringify([t.id, t.date, t.amount, t.what, t.account, t.accountId, t.bankWhat, t.matched,
    t.reviewed, t.linkedExpenseId, t.project, t.trip, t.eventItemId, t.forProperty, t.forCost,
    (t.receipts || []).map(ref => ref.id)]);
}

// ---------------- The parse ----------------
// opts.existing: the transactions already in state, used only for duplicate flagging; opts.received and
// opts.transfers (v3.209.1): money received and transfers, likewise.
// Returns { rows, errors, columns, dateOrder, headerOk } where every entry in `rows` carries
// `duplicate` and `direction` so the preview can group them without re-deriving anything.
//
// Credits (money in) are parsed and returned rather than dropped: a refund is a real thing to see
// in a review screen, and deciding what to do with it is the caller's call, not the parser's.
// What a file was missing, for a failure message that names it rather than guessing.
//
// "Couldn't find a date column and an amount column" is wrong half the time it is shown: a file
// with Merchant/Spend/Notes has a perfectly good amount column and no date, and being told both
// are missing sends the reader looking for the wrong thing. Returns the roles actually found and
// the ones still needed, so the UI can say which.
export function parseDiagnosis(columns){
  columns = columns || {};
  var hasDate = columns.date !== undefined;
  var hasAmount = columns.amount !== undefined || columns.debit !== undefined || columns.credit !== undefined;
  var found = [];
  if(hasDate) found.push("date");
  if(hasAmount) found.push("amount");
  if(columns.description !== undefined) found.push("description");
  var missing = [];
  if(!hasDate) missing.push("date");
  if(!hasAmount) missing.push("amount");
  return { hasDate: hasDate, hasAmount: hasAmount, found: found, missing: missing, hadHeader: !!columns.hadHeader };
}

export function parseBankCsv(rows, opts){
  opts = opts || {};
  if(!rows || !rows.length) return { rows: [], errors: [], columns: {}, dateOrder: "DMY", headerOk: false };
  var columns = detectColumns(rows);
  var usable = columns.date !== undefined &&
    (columns.amount !== undefined || columns.debit !== undefined || columns.credit !== undefined);
  // firstRow travels with the failure: the fastest way for someone to see why their file wasn't
  // read is to be shown the row the app read, rather than told a rule about columns.
  if(!usable) return { rows: [], errors: [], columns: columns, dateOrder: "DMY", headerOk: false,
    firstRow: (rows[0] || []).slice(0, 6) };

  var data = rows.slice(columns.hadHeader ? 1 : 0);
  var dateOrder = opts.dateOrder || detectDateOrder(data.map(function(r){ return r[columns.date]; }));
  // v3.74.2: one Amount column where some rows carry a minus sign is a signed column — the bank
  // marks spending with "-" and leaves money in bare ("-12.40", "300.00"), as several banks
  // others export. Only a column with no signs anywhere is read as all spending.
  if(columns.amount !== undefined){
    columns.amountSigned = data.some(function(r){ var v = String((r && r[columns.amount]) || "").trim(); return /^\(.*\)$/.test(v) || /^-|-\$|\$-|^\+/.test(v); });
  }

  // Each transaction already in the app, used at most once: an exact match (same description),
  // a hand-logged one with no description on the same day, or — v3.77.0 — anything with the same
  // amount a few days either side, whatever it was called. That last one is the case that actually
  // happens: "Fern delivery" logged by hand on the 3rd, "PAYPAL *FERN DELIVERY 1234" posted by
  // the bank on the 4th. Only the first is certain; the other two are possible duplicates, left out
  // by default and shown with what they matched so the person decides.
  // v3.150.0: a row matched to a statement before keeps the bank's words as `bankWhat` (its own
  // `what` is what the person typed) — those are what a re-import of the same statement compares.
  const splits = splitPurchases(opts.existing, opts.accountOf);
  const grouped = new Set([...splits.values()].flatMap(split=>split.parts.map(part=>part.tx)));
  function candidate(t){
    var amt = Number(t.amount) || 0, said = t.bankWhat || t.what || "";
    return { id: t.id || null, described: !!normaliseDescription(said), key: transactionKey(t.date, t.amount, said), ukey: transactionKey(t.date, t.amount, ""),
      date: t.date || "", cents: Math.round(Math.abs(amt) * 100), spend: amt >= 0, account: t.account || "", what: t.what || "", kind: "tx", used: false, transaction:t,
      reviewExact:!!(t.id && t.receipts?.length && !t.bankWhat && !t.matched && t.reviewed == null) };
  }
  var pool = (opts.existing || []).filter(t=>!grouped.has(t)).map(candidate);
  const splitCandidates = [];
  for(const split of splits.values()){
    const entry = candidate({ ...split, id:split.parts[0].tx.id });
    entry.split = split;
    entry.reviewExact = !split.bankWhat && !split.parts.every(part=>part.tx.matched);
    pool.push(entry);
    splitCandidates.push(entry);
  }
  // v3.209.1: money received (opts.received — pay, rent, a property manager's statement's payment) and transfers
  // (opts.transfers) are already in the app too, and a bank statement shows them as well: received as money in,
  // a transfer as money out of one account and into the other. Only ever possible duplicates — matched on the
  // amount, the way the money moved and its account, never on words — and left out of the import, not changed.
  (opts.received || []).forEach(function(r){
    var amt = Math.abs(Number(r.amount) || 0);
    if(!amt || !r.date) return;
    pool.push({ id: r.id || null, described: false, key: "", ukey: transactionKey(r.date, amt, ""), date: r.date, cents: Math.round(amt * 100),
      spend: false, account: r.account || "", what: "Money received" + (r.what ? ": " + r.what : ""), kind: "received", used: false });
  });
  (opts.transfers || []).forEach(function(t){
    var amt = Math.abs(Number(t.amount) || 0);
    if(!amt || !t.date) return;
    var what = "Transfer " + (t.from || "?") + " → " + (t.to || "?");
    [[true, t.from], [false, t.to]].forEach(function(side){
      if(t.eventRepayment && (!t.eventRepayment.bankRow && !side[1] ||
          side[0] !== (t.eventRepayment.from === "household"))) return;
      pool.push({ id: t.id || null, described: false, key: "", ukey: transactionKey(t.date, amt, ""), date: t.date, cents: Math.round(amt * 100),
        spend: side[0], account: side[1] || "", what: what, kind: "transfer", used: false });
    });
  });
  // What a row matched, for the preview; `kind` says when it was money received or a transfer.
  function matchOf(e, amount){
    if(e.ambiguous){
      const candidates = e.ambiguous.map(entry=>matchOf(entry, amount));
      return { kind:e.selectable?"purchase-review":"split-review", splitReview:true, selectable:!!e.selectable, candidates, key:JSON.stringify(candidates.map(row=>row.key || row.id)) };
    }
    const m = { id:e.id, date:e.date, what:e.what, amount:e.cents / 100 };
    if(e.kind !== "tx") m.kind = e.kind;
    else if(opts.reviewMatches){
      m.key = bankPurchaseMatchKey(e.transaction);
      m.hasReceipt = !!e.transaction.receipts?.length;
    }
    if(e.split){
      const split = e.split;
      m.splitGroup = split.id;
      m.splitReview = true;
      m.partIds = split.parts.map(({tx})=>tx.id);
      m.parts = split.parts.map(({tx})=>({ description:tx.what, line:tx.linkedExpenseId, category:tx.category, amount:tx.amount }));
      m.receipts = split.receipts;
      m.key = JSON.stringify([split.id, split.what, split.parts.map(({tx})=>bankPurchaseMatchKey(tx))]);
      if(e.cents !== Math.round(amount*100)) m.kind = "split-review";
    }
    return m;
  }
  function sameWay(e, spend){ return e.spend === spend && !(opts.account && e.account && e.account !== opts.account); }
  if(opts.account) pool.sort((a, b) => Number(b.account === opts.account) - Number(a.account === opts.account));
  function take(test){
    var hit = pool.find(function(e){ return !e.used && test(e); });
    if(hit) hit.used = true;
    return hit || null;
  }
  function takePossible(test){
    if(!opts.reviewMatches && !splitCandidates.some(entry=>!entry.used && test(entry))) return take(test);
    const hits = pool.filter(entry=>!entry.used && test(entry));
    if(!hits.length) return null;
    if(hits.length > 1){
      if(hits.some(h=>h.split)) return { ambiguous:hits };
      if(hits.every(h=>h.kind==="tx" && h.id && h.spend && !h.transaction.refundOf))
        return { ambiguous:hits, selectable:true };
    }
    hits[0].used = true;
    return hits[0];
  }
  var NEAR_DAYS = 4;
  function daysApart(a, b){ return Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / 86400000)); }

  var out = [], errors = [];
  data.forEach(function(cells, i){
    var rowNum = i + (columns.hadHeader ? 2 : 1);
    if(!cells || cells.every(function(c){ return !c || !c.trim(); })) return; // blank line
    var dateRaw = cells[columns.date] || "";
    var dateStr = parseBankDate(dateRaw, dateOrder);
    if(!dateStr){ errors.push({ row: rowNum, reason: 'Couldn\'t read "' + String(dateRaw).slice(0, 24) + '" as a date' }); return; }
    var signed = signedAmountFor(cells, columns);
    // A malformed amount is flagged in the preview, not saved as a wrong number: the
    // row is skipped and the reason names what could not be read ("12.3.4" is not
    // 12.3). A blank amount is still just "No amount on this row".
    if(signed && signed.error){ errors.push({ row: rowNum, reason: signed.error }); return; }
    if(signed === null){ errors.push({ row: rowNum, reason: "No amount on this row" }); return; }
    if(signed === 0) return; // a $0 line is a statement artifact, not a transaction
    var description = (columns.description !== undefined ? (cells[columns.description] || "") : "").trim();
    var key = transactionKey(dateStr, signed, description);
    var dupOf = take(function(e){ return e.described && !e.reviewExact && e.key === key && sameWay(e, signed < 0); });
    var duplicate = !!dupOf;
    // Only ever a *possible* duplicate, and only when it isn't already a certain one — consumed per
    // match, so two hand-logged $20 rows on a day absorb two bank rows and a third stays new.
    var possibleDuplicate = false, matched = null;
    if(!duplicate){
      var ukey = transactionKey(dateStr, signed, "");
      matched = takePossible(function(e){ return e.reviewExact && e.key === key && sameWay(e, signed < 0); }) ||
        takePossible(function(e){ return !e.described && e.ukey === ukey && sameWay(e, signed < 0); });
      possibleDuplicate = !!matched;
    }
    out.push({
      row: rowNum,
      date: dateStr,
      amount: Math.abs(signed),
      direction: signed < 0 ? "debit" : "credit",
      description: description,
      // The bank's running balance, when the file has one (v3.64.0) — what sets an account's
      // balance from its statement.
      balance: columns.balance !== undefined ? parseBankAmount(cells[columns.balance]) : null,
      duplicate: duplicate,
      // v3.150.0: which logged row it is, so what's logged and not on the statement can be named.
      duplicateOf: dupOf ? dupOf.id : null,
      ...(dupOf?.split ? { duplicateSplitPartIds:dupOf.split.parts.map(({tx})=>tx.id) } : {}),
      possibleDuplicate: possibleDuplicate,
      matched: matched ? matchOf(matched, Math.abs(signed)) : null
    });
  });
  // The near pass runs after every exact match has had its pick, so a near match never takes the
  // entry that belonged to an exact one later in the file. A row from another account isn't
  // matched against this statement's rows when both say which account they're from.
  // Item 293: the same amount on a nearby day is not enough on its own when the logged
  // row names the purchase — two different shops at the same price three days apart
  // are two purchases, not one twice. A day either side is still a posting lag, so
  // the amount and date stand there; further out the words have to agree (a shared
  // word, or the same name once trivial differences are dropped). A row with no name
  // at all — logged by hand, money received, a transfer — has nothing to compare, so
  // the amount and date are still all the evidence there is.
  var words = function(s){ return String(s || "").toLowerCase().split(/[^a-z]+/).filter(function(w){ return w.length >= 4; }); };
  function samePurchase(e, desc){
    if(e.kind !== "tx" || !e.described) return true;
    var logged = normaliseDescription(e.transaction.bankWhat || e.what);
    var bank = normaliseDescription(desc);
    if(!bank) return true;
    if(logged === bank) return true;
    var bankWords = words(bank);
    return words(logged).some(function(w){ return bankWords.indexOf(w) !== -1; });
  }
  out.forEach(function(r){
    if(r.duplicate || r.possibleDuplicate) return;
    var cents = Math.round(r.amount * 100), spend = r.direction === "debit";
    var m = takePossible(function(e){
      return e.cents === cents && e.spend === spend && e.date && daysApart(e.date, r.date) <= NEAR_DAYS &&
        !(opts.account && e.account && e.account !== opts.account) &&
        (daysApart(e.date, r.date) <= 1 || samePurchase(e, r.description));
    });
    if(m){ r.possibleDuplicate = true; r.matched = matchOf(m,r.amount); }
  });
  // v3.149.1: then a near amount on the same day or the next, when something says it's the same
  // purchase — a word the two share ("Rideshare to the station" / "RIDESHARE *TRIP"), or a foreign fee on the
  // statement line (logged before its 3% fee). Still only possible: within 3.5% (or 5c), last of all,
  // so it never takes an entry an exact or same-amount match wanted. A bare different amount with
  // nothing in common stays new.
  out.forEach(function(r){
    if(r.duplicate || r.possibleDuplicate) return;
    var cents = Math.round(r.amount * 100), spend = r.direction === "debit";
    var desc = words(r.description), foreign = /foreign (fee|transaction)|\b[a-z]{3}\s*\+\s*foreign/i.test(r.description || "");
    var m = takePossible(function(e){
      if(e.kind !== "tx") return false;
      if(!sameWay(e,spend) || !e.date || daysApart(e.date,r.date)>1) return false;
      const name = normaliseDescription(e.transaction.bankWhat || e.what);
      if(e.split && name && name === normaliseDescription(r.description)) return true;
      if(Math.abs(e.cents-cents)>Math.max(5,cents*0.035)) return false;
      return (foreign && e.cents < cents) || words(e.what).some(function(w){ return desc.indexOf(w) !== -1; });
    });
    if(m){ r.possibleDuplicate = true; r.matched = matchOf(m,r.amount); }
  });
  return { rows: out, errors: errors, columns: columns, dateOrder: dateOrder, headerOk: true };
}

// One row's amount as a signed number: negative for money out — or { error } when the
// amount cannot be read cleanly, so the caller can flag the row instead of saving a
// wrong number. Three shapes to reconcile — a single Amount column that is already
// signed; a Debit/Credit pair where the sign is the column you're in; and a single
// Amount column that is unsigned because the bank put the direction somewhere else
// entirely, which reads as spending (the overwhelmingly common case in a statement,
// and the one a review screen can correct).
function signedAmountFor(cells, columns){
  if(columns.debit !== undefined || columns.credit !== undefined){
    var debitRaw = columns.debit !== undefined ? (cells[columns.debit] || "").trim() : "";
    var creditRaw = columns.credit !== undefined ? (cells[columns.credit] || "").trim() : "";
    var debit = debitRaw ? parseAmount(debitRaw) : null;
    var credit = creditRaw ? parseAmount(creditRaw) : null;
    if(debit && debit.error) return { error: debit.error };
    if(credit && credit.error) return { error: credit.error };
    if(debit && debit.value) return -Math.abs(debit.value);
    if(credit && credit.value) return Math.abs(credit.value);
    if(columns.amount === undefined) return null;
  }
  if(columns.amount === undefined) return null;
  var raw = (cells[columns.amount] || "").trim();
  var amount = parseAmount(raw);
  if(amount == null) return null;
  if(amount.error) return { error: amount.error };
  if(amount.value === 0) return 0;
  var wasSigned = /^\(.*\)$/.test(raw) || /[-+]/.test(raw);
  return (wasSigned || columns.amountSigned) ? amount.value : -Math.abs(amount.value);
}

// Everything the parse found that's worth saying out loud before anyone commits anything — the
// date range, what got read, and how the dates were read, since that last one is the decision most
// likely to be silently wrong and the user is the only one who can confirm it.
export function bankImportSummary(parsed){
  var spend = parsed.rows.filter(function(r){ return r.direction === "debit" && !r.duplicate && !r.possibleDuplicate; });
  var dates = parsed.rows.map(function(r){ return r.date; }).sort();
  return {
    total: parsed.rows.length,
    newSpend: spend.length,
    newSpendAmount: spend.reduce(function(s, r){ return s + r.amount; }, 0),
    credits: parsed.rows.filter(function(r){ return r.direction === "credit" && !r.duplicate && !r.possibleDuplicate; }).length,
    duplicates: parsed.rows.filter(function(r){ return r.duplicate; }).length,
    possibleDuplicates: parsed.rows.filter(function(r){ return r.possibleDuplicate; }).length,
    skipped: parsed.errors.length,
    firstDate: dates.length ? dates[0] : null,
    lastDate: dates.length ? dates[dates.length - 1] : null,
    // A file reaching well into the future is a date-order misread often enough to be worth
    // checking for — 03/04 read as March in a file exported in April produces exactly this. The
    // two-week grace is the difference between that and an export that legitimately carries a few
    // pending or scheduled entries, which would otherwise cry wolf on every statement.
    hasFutureDates: dates.length ? dates[dates.length - 1] > addDays(localDateStr(), 14) : false,
    dateOrder: parsed.dateOrder
  };
}

// ---------------- OFX, QFX and QIF (v3.169.0, item 199) ----------------
// Many banks offer these beside (or instead of) CSV — "Quicken", "Money", "MYOB" or "OFX" on the
// export screen. Each is read into the same CSV this file already understands (Date, Description,
// Debit, Credit), so it goes through the same review, rules and duplicate check — nothing below
// decides anything a CSV wouldn't. Pure.
//
// OFX 1.x is SGML (leaf tags never closed: <TRNAMT>-84.50 then a newline), 2.x is XML (closed). QFX is
// OFX with Intuit's extra tags. Bank and card statements alike list <STMTTRN> blocks; reading each
// tag's value up to the next "<" or line end handles both dialects with one rule. Dates are
// YYYYMMDD[hhmmss[.xxx]][tz] — no ordering question. The amount is signed (negative = money out).
export function statementFormat(text, fileName){
  var head = String(text || "").slice(0, 2000);
  if(/\.(ofx|qfx)$/i.test(fileName || "") || /OFXHEADER\s*:|<\?OFX|<OFX>/i.test(head)) return "ofx";
  if(/\.qif$/i.test(fileName || "") || /^\s*!(Type|Account|Option)/im.test(head)) return "qif";
  return "csv";
}
function ofxTag(block, tag){
  var m = new RegExp("<" + tag + ">\\s*([^<\\r\\n]*)", "i").exec(block);
  return m ? m[1].trim() : "";
}
function decodeEntities(s){
  return String(s || "").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'").replace(/&nbsp;/gi, " ");
}
// -> [{ date: "YYYY-MM-DD", description, amount (signed), id }]
export function parseOfx(text){
  var out = [];
  var re = /<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi, m;
  while((m = re.exec(String(text || "")))){
    var b = m[1];
    var d = /^(\d{4})(\d{2})(\d{2})/.exec(ofxTag(b, "DTPOSTED") || ofxTag(b, "DTUSER"));
    // The shared parser reads a decimal comma directly, so the old ",NN" -> ".NN" fixup is gone.
    var amount = parseBankAmount(ofxTag(b, "TRNAMT"));
    if(!d || amount == null) continue;
    var name = decodeEntities(ofxTag(b, "NAME")), memo = decodeEntities(ofxTag(b, "MEMO"));
    // The name is often cut at 32 characters with the rest in the memo; say both unless one holds the other.
    var description = !memo ? name : !name ? memo : memo.toLowerCase().indexOf(name.toLowerCase()) !== -1 ? memo : name.toLowerCase().indexOf(memo.toLowerCase()) !== -1 ? name : name + " " + memo;
    out.push({ date: d[1] + "-" + d[2] + "-" + d[3], description: description.replace(/\s+/g, " ").trim(), amount: amount, id: ofxTag(b, "FITID") });
  }
  return out;
}
// QIF: one field per line, a letter then the value — D date, T (or U) amount, P payee, M memo — and
// "^" ends a record. Dates are whatever the bank wrote ("03/10/2026", "3/10'26", "10/ 3/26"), left as
// written apart from the apostrophe year and stray spaces, so the CSV path's DD/MM-unless-proven
// reading decides — the same as a CSV from the same bank. -> [{ date (as written), description, amount }]
export function parseQif(text){
  var out = [], cur = {};
  String(text || "").split(/\r?\n/).forEach(function(line){
    if(!line.trim() || line.charAt(0) === "!") return;
    var k = line.charAt(0), v = line.slice(1).trim();
    if(k === "^"){
      if(cur.date && cur.amount != null) out.push({ date: cur.date, description: [cur.payee, cur.memo && cur.memo !== cur.payee ? cur.memo : ""].filter(Boolean).join(" "), amount: cur.amount });
      cur = {};
      return;
    }
    if(k === "D") cur.date = v.replace(/\s+/g, "").replace(/'\s*(\d{1,2})$/, "/20$1").replace(/'(\d{4})$/, "/$1");
    else if((k === "T" || k === "U") && cur.amount == null) cur.amount = parseBankAmount(v);
    else if(k === "P") cur.payee = v;
    else if(k === "M") cur.memo = v;
  });
  return out;
}
// The CSV a statement in any of these formats reads as — or null for a CSV, which needs nothing.
export function statementTextToCsv(text, fileName){
  var fmt = statementFormat(text, fileName);
  if(fmt === "csv") return null;
  var rows = fmt === "ofx" ? parseOfx(text) : parseQif(text);
  function q(s){ s = String(s == null ? "" : s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  return "Date,Description,Debit,Credit\n" + rows.map(function(r){
    return [r.date, q(r.description), r.amount < 0 ? Math.abs(r.amount).toFixed(2) : "", r.amount > 0 ? r.amount.toFixed(2) : ""].join(",");
  }).join("\n") + "\n";
}

function paymentWords(value){
  return String(value || "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]{3,}/gu) || [];
}

// Suggest an explicitly confirmed match only for a single debit. Require a
// distinctive item word, or an exact payment on the planned account near its
// date. A row or item with competing matches stays unassigned.
export function matchPlannedEventPayments(groups, payments, accountId){
  const generic = new Set(["payment", "deposit", "balance", "invoice", "booking", "instalment", "installment"]);
  const candidates = payments.map(payment => ({ payment, words:paymentWords(payment.itemName).filter(word => !generic.has(word)) }));
  const possible = new Map(), uses = new Map();
  for(const group of groups){
    const row = group.rows.length === 1 && group.rows[0];
    if(!row || row.direction !== "debit" || group.transferHint || group.choice?.transferAccount) continue;
    const amount = Math.round(row.amount * 100);
    const text = new Set(paymentWords(row.description));
    const matches = candidates.filter(({ payment, words }) => {
      if(payment.accountId && payment.accountId !== accountId) return false;
      const days = Math.abs(Date.parse(payment.date) - Date.parse(row.date)) / 86400000;
      const due = Math.round(-payment.amount * 100);
      return amount > 0 && amount <= due && days <= 14 &&
        (words.some(word => text.has(word)) || (accountId && payment.accountId === accountId && amount === due && days <= 3));
    }).map(row => row.payment);
    matches.forEach(row => uses.set(row.value, (uses.get(row.value) || 0) + 1));
    if(matches.length === 1) possible.set(group.key, matches[0]);
  }
  return new Map([...possible].filter(([, payment]) => uses.get(payment.value) === 1));
}

const PURCHASE_BILL_NOISE = new Set(["the", "and", "for", "payment", "purchase", "bill", "cost", "costs", "fee", "fees",
  "balance", "deposit", "invoice", "final", "ref", "reference", "instalment", "installment"]);
function purchaseBillWords(value){
  return paymentWords(value).filter(word => !PURCHASE_BILL_NOISE.has(word) && /\p{L}/u.test(word)).map(word =>
    /^(conveyanc\w*|solicitors?|lawyers?)$/.test(word) ? "conveyancing" : word === "searches" ? "search" : word);
}
const COMPANY_SUFFIX = /^(?:pty|ltd|limited|inc|plc)$/;

// The row must fit one bill, and that bill must fit only one row in the statement.
export function matchPurchaseBillPayments(rows, bills, accountId){
  const byAmount = new Map();
  for(const bill of bills){
    if(bill.accountId && bill.accountId !== accountId) continue;
    const date = Date.parse(bill.date);
    const names = [purchaseBillWords(bill.name), purchaseBillWords(bill.supplier).filter(word => !COMPANY_SUFFIX.test(word))]
      .filter(words => words.length);
    if(!Number.isFinite(date) || !names.length) continue;
    const amount = Math.round(bill.remaining * 100);
    if(!byAmount.has(amount)) byAmount.set(amount, []);
    byAmount.get(amount).push({ bill, date, names });
  }
  const unique = new Map(), uses = new Map();
  for(const row of rows){
    if(row.direction !== "debit" || row.duplicate || row.possibleDuplicate || !(row.amount > 0)) continue;
    const options = byAmount.get(Math.round(row.amount * 100));
    if(!options) continue;
    const date = Date.parse(row.date);
    const words = new Set(purchaseBillWords(row.description));
    const matches = options.filter(option => {
      const days = (date - option.date) / 86400000;
      return (option.bill.dateKind === "invoice" ? days >= 0 && days <= 31 : Math.abs(days) <= 14) &&
        option.names.some(name => name.every(word => words.has(word)));
    });
    for(const {bill} of matches) uses.set(bill, (uses.get(bill) || 0) + 1);
    if(matches.length === 1) unique.set(row.row, matches[0].bill);
  }
  return new Map([...unique].filter(([, bill]) => uses.get(bill) === 1));
}
