import { applyImportItem, suggestedItem } from "../calc/eventreview.js";
import { cardStatementSnapshot, cardStatementTotal, cardStatementsInMonth, validCardPeriod, setCardStatement, cardFundingAccounts, validStatementRepayment } from "../calc/cardstatement.js";
import { genId as defaultId } from "../lib/ids.js";
import { eventPaymentSchedule } from "../calc/liquidity.js";
import { canReviewBankBalance, recordBankStatement, setBankStatement } from "../calc/monthreview.js";
import { availableEventBudgets, eventBudget, eventItem, fileProject } from "../calc/projects.js";
import { cents, HOUSEHOLD, participants, recordRepayment, sharingSummary, suggestEventRepayment } from "../calc/eventsplits.js";
// The bank-import review screen: drop a statement in, check what it worked out, confirm.
//
// Its own file rather than more of the budget-lines module, which was already the biggest
// component. This is a self-contained flow — one entry point
// (startBankImport), one exit (commitBankImport), and session-only state that nothing else reads —
// so it splits cleanly, unlike the page-level render functions that genuinely belong together.
// DOM event *registration* still lives in app.js, same as every other component here.
import { keepUi } from "../lib/keepui.js";
import { redraw } from "../lib/views.js";
import { state, commit, onSaved } from "../state.js";
import { parseCsv } from "../lib/backup.js";
import { csvUnclosedQuote, detectCsvDelimiter } from "../calc/importparse.js";
import { normaliseDescription, matchPlannedEventPayments, matchPurchaseBillPayments, parseBankCsv, bankImportSummary, parseDiagnosis, statementTextToCsv } from "../calc/bank-import.js";
import { statementCsv } from "../calc/pdfstatement.js";
import { cleanMerchantName } from "../calc/merchantbook.js";
import { isActiveOn, transactionDisplayName } from "../calc/ledger.js";
import { applySuggestions, learnRule, coverageOf, merchantKey, proposedLineFor, suggestedLineName, pruneRules, detectTransfer, closingBalance, matchIncomeTarget } from "../calc/import-rules.js";
import { addTransfer, deleteTransfer } from "../calc/cashflowlist.js";
import { accountBalance, restoreImportedBalance, setAccountBalance, isOwedType, resolveLink, loanAccountFor, addTransferAccount, removeAccounts, setRowAccount } from "../calc/accounts.js";
import { splitLoanStatement, bankRepaymentOf, loanRowKind, looksLikeLoanStatement } from "../calc/loancharges.js";
import { fmtCurrency0, fmtCurrency2, fmtDate, localDateStr } from "../lib/format.js";
import { escapeAttr } from "../lib/html.js";
import { loggableBudgetLineItems, budgetLineOptgroupsHtml, sortedCategories, transactionAccount } from "./expenses-lines.js";
import { incomeTargets, receiptTargets, receiptTargetKey, logIncomeReceived, deleteIncomeReceived } from "../calc/received.js";
import { tripOn, tripTakes } from "../calc/trips.js";
import { tripProtectedLineIds } from "./trips.js";
import { INBOX_DIR, inboxMessage } from "../calc/inbox.js";
import { propertyPaymentChoices, propertyPaymentTarget, propertyPurchaseBills, purchaseBillBalance, purchaseFromTransactions } from "../calc/propertymoney.js";
import { purchaseFigures } from "../calc/purchase.js";
import { purchaseInvoiceMatchDetails } from "../calc/purchaseinvoice.js";
import { propertyPaymentFieldsHtml, recordPropertyPayment } from "./propertymoney.js";
import { matchBankReceipts } from "../calc/receiptinbox.js";
import { attachReceipt, detachReceipt } from "../calc/receipts.js";

// Active reviews stay in memory until explicitly saved for later or confirmed.
export var bankImport = null;
export const BANK_DRAFT_KEY = "wealthPlanner.bankReviewDraft";
var bankRead = null;
var bankSaveRevision = 0, watchingBankSaves = false;
export function setBankRead(read){ bankRead = read; }


function genId(prefix){ return defaultId(prefix + "_"); }

// ---------------- Grouping ----------------
// The single decision that makes this usable on a phone: one row per *merchant*, not one per
// transaction. A month of spending is 40-odd transactions and about a dozen merchants, and being
// asked "where does GROCERMART go" eight times is how a review screen gets abandoned halfway.
//
// Grouped across the whole file rather than per month, so a merchant you see weekly is answered
// once for the quarter.
function groupRows(rows){
  var byKey = {}, order = [];
  rows.forEach(function(row){
    var prefix = row.direction === "credit" ? "credit:" : row.tripId ? "trip:" + row.tripId + ":" : "";
    var key = prefix + (merchantKey(row.description) || "(no description)");
    if(row.suggestion.budgetRouting && !row.tripId) key += "|budget:" + row.suggestion.budgetRouting;
    if(!byKey[key]){
      byKey[key] = {
        key: key,
        // The longest raw description in the group, because that's the one most likely to carry
        // the merchant's actual name rather than an abbreviation.
        label: row.description || "(no description)",
        rows: [], total: 0,
        choice: { linkedExpenseId: row.suggestion.linkedExpenseId, category: row.suggestion.category, account: row.suggestion.account, transferAccount: row.suggestion.transferAccount || "" },
        source: row.suggestion.source, word: row.suggestion.word || "",
        tripId: row.tripId || null, tripName: row.tripName || "", tripLineId: row.tripLineId || "", preTrip: row.preTrip || null
      };
      order.push(key);
    }
    var g = byKey[key];
    if((row.description || "").length > g.label.length) g.label = row.description;
    g.rows.push(row);
    g.total += row.amount;
  });
  // Biggest spend first: the merchant worth getting right is the one you spent the most at, and on
  // a phone the top of the list is the part that actually gets read.
  return order.map(function(k){ return byKey[k]; }).sort(function(a, b){ return b.total - a.total; });
}

// ---------------- Entry ----------------
export function startBankImport(text, fileName, opts){
  bankRead = null;
  opts = opts || {};
  // v3.169.0: an OFX, QFX or QIF statement is read into the CSV the rest of this already understands.
  var asCsv = statementTextToCsv(text, fileName);
  // A European export separates with ";" and keeps the comma as its decimal point —
  // read with the file's own delimiter, detected here (an OFX/QIF file is converted
  // to CSV by the app itself, so it is always comma-separated).
  var delimiter = asCsv == null ? detectCsvDelimiter(text) : ",";
  var rows = parseCsv(asCsv != null ? asCsv : text, delimiter);
  // An unclosed quote swallows the rest of the file into one field: the last row is the
  // incomplete fragment, not a data row, so it is dropped rather than read as one.
  // Only for a CSV — an OFX/QIF file is converted to CSV by the app itself, so its quotes
  // are always closed.
  var unclosedQuote = asCsv == null && csvUnclosedQuote(text);
  if(unclosedQuote && rows.length > 1) rows = rows.slice(0, -1);
  var parsed = parseStatement(rows, guessStatementAccount(fileName));
  // An unclosed quote swallows the rest of the file, so the rows after it never arrive:
  // say so in the preview, rather than letting the import look complete with rows missing.
  if(unclosedQuote){
    parsed.errors.push({ row: rows.length + 1, reason: UNCLOSED_QUOTE_REASON });
  }
  // Held here rather than handed back in by the caller: reparseBankImportWith() depends on it, and
  // a caller that forgot the second call would leave the date-order control silently doing nothing.
  return rebuildBankImport(parsed, fileName, rows, null, new Map(), {
    delimiter: delimiter,
    encoding: opts.encoding || "UTF-8",
    encodingGuessed: !!opts.encodingGuessed,
    statement: opts.statement || null,
    statementRows: opts.statement ? opts.statement.rows : null,
    // Item 291: when nothing in the file dates the statement, the year is unknown —
    // leave it blank in the preview instead of presenting the current calendar year
    // (the fallback the rows were placed with) as if the statement said so.
    yearAssumed: opts.statement && !opts.statement.yearUnknown ? opts.statement.assumedYear : null
  });
}
function parseStatement(rows, account, dateOrder){
  return parseBankCsv(rows, { existing:state.transactions, received:state.incomeLog, transfers:state.transfers,
    dateOrder, account, accountOf:transactionAccount, reviewMatches:true });
}
// The reason text for an unclosed quote, shared by the first read and the re-parse below.
var UNCLOSED_QUOTE_REASON = "The file ends inside a quoted cell — a missing closing quote swallowed the rest of the file";
// Re-parses with an explicit date order — what the "read as DD/MM · change" control calls. Kept
// separate from startBankImport so the original file text has to be held onto, which it is: a
// misread date order is the one mistake worth being able to undo without finding the file again.
export function reparseBankImportWith(order){
  if(!bankImport) return null;
  var parsed = parseStatement(bankImport.rawRows, bankImport.account, order);
  // The quote error is about the file, not the rows, so a re-parse would drop it — carry it over.
  var quote = (bankImport.parsed.errors || []).find(function(e){ return e.reason === UNCLOSED_QUOTE_REASON; });
  if(quote) parsed.errors.push(quote);
  return rebuildReview(parsed);
}
// Re-dates a PDF statement's yearless rows — what the "read as 2026" control calls. The
// statement's own rows are held (with which ones had their year assumed), so the year can
// be changed without finding the file again; the dates are re-read from those rows, not
// from the already-shifted ones, so flipping twice doesn't drift. The date order the user
// already picked is kept, and so are the review's choices.
export function reparseBankImportYear(year){
  if(!bankImport || !bankImport.statementRows) return null;
  year = Number(year);
  if(!Number.isInteger(year) || year < 1900 || year > 2100) return null;
  const base = statementBaseYear(bankImport.statement);
  var rows = bankImport.statementRows.map(function(r){
    if(r.assumedYear == null) return r;
    const rowYear = year + (r.assumedYear - base);
    return { ...r, date: rowYear + "-" + r.date.slice(5) };
  });
  var parsedRows = parseCsv(statementCsv(rows), ",");
  var parsed = parseStatement(parsedRows, bankImport.account, bankImport.parsed.dateOrder);
  return rebuildBankImport(parsed, bankImport.fileName, parsedRows, bankImport.account, bankImport.matchChoices, {
    delimiter: ",",
    encoding: bankImport.encoding, encodingGuessed: bankImport.encodingGuessed,
    statement: bankImport.statement, statementRows: bankImport.statementRows, yearAssumed: year, cardPeriod:bankImport.cardPeriod, cardRepayment:bankImport.cardRepayment,
    setBalance: bankImport.setBalance,
    propertyPayments: bankImport.propertyPayments, receiptSelections: bankImport.receiptSelections,
    draftId: bankImport.draftId, draftFromInbox: bankImport.draftFromInbox
  });
}
// Which account a statement is for (v3.64.0): one whose name appears in the file name, if exactly
// one does — "Bank One savings 2026-09.csv" — else none, and the review asks.
export function guessStatementAccount(fileName){
  var f = " " + String(fileName || "").toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ";
  var hits = (state.accounts || []).filter(function(a){
    var k = String(a.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return k && f.indexOf(" " + k + " ") !== -1;
  });
  return hits.length === 1 ? hits[0].name : "";
}
// Transfer guesses for groups nothing else placed: another account named in the description is a
// confident guess (pre-selected); transfer-ish words alone only get a "looks like a transfer" hint.
function markTransfers(groups, statementAccount, isCredit){
  var names = (state.accounts || []).map(function(a){ return a.name; });
  groups.forEach(function(g){
    if(g.choice.transferAccount){ g.source = g.source || "rule"; return; }
    if(g.source === "rule" || g.choice.incomeTarget || g.choice.repayment) return;
    var t = detectTransfer(g.label, names, statementAccount, { accounts: state.accounts || [], transfers: state.transfers || [] });
    if(!t) return;
    g.transferHint = true;
    if(t.account){
      g.choice.transferAccount = t.account;
      g.choice.linkedExpenseId = null; g.choice.category = ""; g.choice.newLine = null;
      g.source = "transfer";
    }
  });
  return groups;
}
// Item 243: the property loan a statement's account is linked to ({ loan, property, label }), or null.
function loanOfAccount(name){
  var a = name && (state.accounts || []).find(function(x){ return x.name === name; });
  var src = a && a.link && String(a.link).indexOf("loan:") === 0 ? resolveLink(a.link) : null;
  return src && src.kind === "loan" ? { loan: src.record, property: src.property, label: src.label } : null;
}
// A loan account's statement: its interest charges, fees and drawdown are the loan's, not spending — taken out of
// the rows here and recorded on the loan at import (calc/loancharges.js). Its repayments stay in the review, where
// they match the transfers already logged or are placed as one; what the bank takes is noted for the loan.
function takeLoanRows(suggested, statementAccount){
  var hit = loanOfAccount(statementAccount);
  if(!hit) return { rows: suggested, loan: null };
  var split = splitLoanStatement(suggested.filter(function(r){ return !r.duplicate || r.duplicateOfTransfer; }), hit.loan);
  var taken = new Set(split.charges.map(function(c){ return c.row; }));
  if(split.drawdown) taken.add(split.drawdown);
  // A charge already recorded, met again on a re-import, is neither spending nor new.
  suggested.forEach(function(r){ var k = loanRowKind(r); if((k === "interest" || k === "fee") && !split.charges.some(function(c){ return c.row === r; })) taken.add(r); });
  return {
    rows: suggested.filter(function(r){ return !taken.has(r); }),
    loan: { loanId: hit.loan.id, label: hit.label, charges: split.charges, drawdown: split.drawdown, known: split.known,
      settledWas: hit.loan.settlementDate || "",
      repayment: bankRepaymentOf(suggested.filter(function(r){ return r.direction === "credit" && loanRowKind(r) === "repayment"; })) }
  };
}
// Exact repeats can skip duplicate review only after the statement itself is approved.
function suggestFromHistory(rows,account,lines){
  if(!account) return;
  const history=new Map();
  for(const t of state.transactions){
    if(t.account!==account || !t.reviewed || !(t.amount>0) || !t.date) continue;
    const key=merchantKey(t.bankWhat || t.what);
    if(!key || key.length<4) continue;
    if(!history.has(key)) history.set(key,[]);
    history.get(key).push(t);
  }
  for(const row of rows){
    if(row.direction!=="debit" || row.duplicate || row.possibleDuplicate || row.suggestion.source==="rule" ||
       row.suggestion.budgetRouting || row.suggestion.transferAccount) continue;
    const previous=history.get(merchantKey(row.description));
    if(!previous) continue;
    const recent=previous.filter(t=>t.date<row.date).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3);
    const last=recent[0];
    if(recent.length<3 || !last.linkedExpenseId || !recent.every(t=>t.linkedExpenseId===last.linkedExpenseId &&
      t.category===last.category && !t.trip && !t.project && !t.eventItemId && !t.refundOf && !t.splitGroup && !t.forProperty)) continue;
    const line=lines.find(l=>l.id===last.linkedExpenseId && isActiveOn(l,row.date));
    if(!line) continue;
    const repeat=line.billKind==="spending" && new Set(recent.map(t=>t.date)).size===3 &&
      recent.every(t=>Number(t.amount)===row.amount && !t.billOccurrence && !t.transfer &&
        !state.transactions.some(other=>other.refundOf && other.refundOf===t.id)) &&
      rows.filter(r=>r.date===row.date && r.amount===row.amount && merchantKey(r.description)===merchantKey(row.description)).length===1;
    row.suggestion={repeat,source:"history",linkedExpenseId:line.id,category:state.categories.includes(last.category)?last.category:"",account,
      budgetRouting:"history:"+line.id};
  }
}

function rebuildBankImport(parsed, fileName, rawRows, accountOverride = null, proposedChoices = new Map(), meta = null){
  var lines = loggableBudgetLineItems();
  const previous = bankImport?.rawRows === rawRows ? bankImport : null;
  var keepAccount = previous?.account ?? null;
  var statementAccount = accountOverride ?? keepAccount ?? guessStatementAccount(fileName);
  var suggested = applySuggestions(parsed.rows, state.importRules, lines, { categories: state.categories });
  suggestFromHistory(suggested,statementAccount,lines);
  // v3.78.0: spending inside a trip's dates goes to the trip's line, ahead of the merchant rules —
  // except bills that happen to land on those days (see calc/trips.js tripTakes).
  var protectedIds = tripProtectedLineIds();
  suggested.forEach(function(r){
    if(r.direction !== "debit") return;
    var trip = tripOn(r.date, state.trips);
    if(!trip || !trip.lineId || !lines.some(function(l){ return l.id === trip.lineId; })) return;
    var current = r.suggestion && r.suggestion.linkedExpenseId ? lines.find(function(l){ return l.id === r.suggestion.linkedExpenseId; }) : null;
    if(r.suggestion && r.suggestion.transferAccount) return;
    if(!tripTakes(current, protectedIds)) return;
    r.tripId = trip.id; r.tripName = trip.name; r.tripLineId = trip.lineId;
    // November 2026: kept, so "No, not the trip" puts back where it would have gone.
    r.preTrip = r.suggestion;
    r.suggestion = Object.assign({}, r.suggestion, { linkedExpenseId: trip.lineId, category: "", source: "trip" });
  });
  // v3.149.1: a row that's a transfer already logged — a card repayment typed in by hand, then met
  // again on the card's statement — is a duplicate too: same amount to the cent, within four days.
  // Only transactions were checked, so the same repayment went in twice.
  var DAY = 86400000;
  suggested.forEach(function(r){
    if(r.duplicate || (r.possibleDuplicate && (!r.matched?.kind || r.matched.splitReview))) return;
    var amt = Math.abs(Number(r.amount) || 0), at = Date.parse(r.date);
    if(!(amt > 0) || isNaN(at)) return;
    var hit = (state.transfers || []).some(function(t){
      const account = r.direction === "debit" ? t.from : t.to;
      return (!statementAccount || !account || account === statementAccount) &&
        Math.abs((Number(t.amount) || 0) - amt) < 0.005 && Math.abs(Date.parse(t.date) - at) <= 4 * DAY;
    });
    if(hit){ r.duplicate = true; r.duplicateOfTransfer = true; }
  });
  var loanPart = takeLoanRows(suggested, statementAccount);
  suggested = loanPart.rows;
  const possibleDuplicates = suggested.filter(row => row.possibleDuplicate && !row.duplicate);
  const matchChoices = new Map();
  const claimed=new Set(suggested.flatMap(r=>[r.duplicateOf,r.matched?.id,...(r.matched?.partIds || [])]).filter(Boolean));
  for(const row of possibleDuplicates){
    const key = paymentRowKey(row), choice = proposedChoices.get(key);
    if(row.matched?.selectable && choice?.action==="match" && choice.target===matchTargetKey(row)){
      const selected=row.matched.candidates.find(c=>c.id===choice.purchase);
      if(selected && !claimed.has(selected.id)){
        claimed.add(selected.id);
        row.matched={...row.matched,id:selected.id,kind:null};
        matchChoices.set(key,choice);
      }
      continue;
    }
    if(choice?.target === matchTargetKey(row) && (choice.action === "new" || choice.action === existingMatchAction(row))){
      matchChoices.set(key, choice);
    }
  }
  const importAsNew = row => !row.duplicate && (!row.possibleDuplicate || matchChoices.get(paymentRowKey(row))?.action === "new");
  var targets = receiptTargets();
  var spend = suggested.filter(row => row.direction === "debit" && importAsNew(row));
  const credits = suggested.filter(row => row.direction === "credit" && importAsNew(row));
  bankImport = {
    fileName: fileName || "",
    rawRows: rawRows || null,
    parsed: parsed,
    summary: bankImportSummary(parsed),
    coverage: coverageOf(spend),
    groups: markTransfers(groupRows(spend), statementAccount, false),
    propertyPayments: meta?.propertyPayments ?? previous?.propertyPayments ?? new Map(),
    receiptSelections: meta?.receiptSelections ?? previous?.receiptSelections ?? new Map(),
    // v3.64.0: the account this statement is for, its closing balance, and whether to set it.
    account: statementAccount,
    draftId: meta?.draftId ?? previous?.draftId,
    draftFromInbox: meta?.draftFromInbox ?? previous?.draftFromInbox,
    changedDraftChoices:previous?.changedDraftChoices,
    // Item 243: a loan account's charges, drawdown and repayment (takeLoanRows), or null.
    loan: loanPart.loan,
    // Item 245: no loan account picked, but it reads like one — the review asks which loan.
    loanGuess: !loanPart.loan && looksLikeLoanStatement(suggested) && propertyLoans().length > 0,
    closing: closingBalance(parsed.rows),
    setBalance: meta?.setBalance ?? previous?.setBalance ?? true,
    // How the file itself was read (roadmap item 269): its delimiter and encoding, and — for
    // a PDF statement — the rows with their year assumed, so the preview can say all three
    // plainly and the year can be corrected without finding the file again. A re-parse of
    // the same review keeps them; a new file replaces them through meta.
    delimiter: meta?.delimiter ?? previous?.delimiter ?? ",",
    encoding: meta?.encoding ?? previous?.encoding ?? "UTF-8",
    encodingGuessed: meta?.encodingGuessed ?? previous?.encodingGuessed ?? false,
    statement: meta?.statement ?? previous?.statement ?? null,
    cardPeriod: meta?.cardPeriod ?? previous?.cardPeriod ?? null,
    cardRepayment: meta?.cardRepayment ?? previous?.cardRepayment ?? null,
    statementRows: meta?.statementRows ?? previous?.statementRows ?? null,
    yearAssumed: meta?.yearAssumed ?? previous?.yearAssumed ?? null,
    reviewSavedPdfDates: meta?.reviewSavedPdfDates ?? previous?.reviewSavedPdfDates ?? false,
    duplicates: suggested.filter(function(r){ return r.duplicate; }),
    possibleDuplicates,
    matchChoices,
    // Money in, grouped the same way spending is so it can be reviewed rather than merely counted.
    // Every one of these starts unassigned and stays out of the import unless the user puts it
    // somewhere: the app cannot tell a $220 refund from a $220 salary instalment from a transfer
    // between your own accounts, and importing salary as negative spending would wreck every
    // figure on the page. Assigning one to a budget line is the user saying "this is a refund".
    creditGroups: groupRows(credits)
      .map(function(g){
        // A learned income rule (v3.49.0) places the group, if what it points at still exists;
        // anything else starts unassigned, as before.
        var learned = receiptTargetKey(g.rows[0]?.suggestion?.incomeTarget);
        var live = learned && targets.some(function(t){ return t.key === learned; });
        var tAcct = g.rows[0] && g.rows[0].suggestion && g.rows[0].suggestion.transferAccount;
        // November 2026: no rule yet, but its amount or words fit an income row — offered as that, marked.
        var fit = !live && !tAcct ? matchIncomeTarget(g.rows, targets) : null;
        return Object.assign(g, { choice: { linkedExpenseId: null, category: "", account: live ? (g.rows[0].suggestion.account || "") : "", incomeTarget: live ? learned : fit ? fit.key : null, transferAccount: tAcct || "" },
          source: live || tAcct ? "rule" : fit ? "income" : null, matchLabel: fit ? fit.label : "", isCredit: true });
      }),
    credits
  };
  markTransfers(bankImport.creditGroups, statementAccount, true);
  if(bankImport.receiptSelections.size){
    const visible = new Set(bankImport.groups.flatMap(g => g.rows).concat(reconcilable()).map(paymentRowKey));
    for(const key of bankImport.receiptSelections.keys()) if(!visible.has(key)) bankImport.receiptSelections.delete(key);
  }
  refreshPlannedPaymentMatches();
  bankImport.coverage = coverageOfGroups(bankImport.groups);
  return bankImport;
}
// The membership of the groups can change, so restore destination choices only where they still apply.
function rebuildReview(parsed = bankImport.parsed, account = bankImport.account, choices = bankImport.matchChoices){
  const previous = bankImport;
  const assigned = previous.groups.concat(previous.creditGroups).filter(g => g.source === "chosen");
  const rebuilt = rebuildBankImport(parsed, previous.fileName, previous.rawRows, account, choices);
  const lines = new Set(loggableBudgetLineItems().map(line => line.id));
  const targets = new Set(incomeTargets().map(target => target.key));
  for(const prior of assigned){
    const group = findGroup(prior.key), choice = groupLineValue(prior.choice);
    if(!group || !restoredChoice(group, choice, lines, targets)) continue;
    setBankImportGroupLine(group.key, choice);
    if(prior.choice.itemId) chooseImportItem(group.key,prior.choice.itemId);
    if(catApplies(group)) setBankImportGroupCategory(group.key, prior.choice.category);
  }
  refreshPlannedPaymentMatches();
  rebuilt.coverage = coverageOfGroups(rebuilt.groups);
  return rebuilt;
}
export function clearBankImport(){
  bankRead = null;
  bankImport = null;
  var panel = document.getElementById("bankImportPanel");
  if(panel){ panel.hidden = true; panel.innerHTML = ""; }
  renderBankReviewDraft();
}

let lastDraftText, lastDraft;
function readBankDraft(){
  try {
    const saved = localStorage.getItem(BANK_DRAFT_KEY);
    if(saved === lastDraftText) return lastDraft;
    const draft = JSON.parse(saved || "null");
    lastDraftText = saved;
    lastDraft = draft?.version === 1 && typeof draft.id === "string" && typeof draft.fileName === "string" &&
      Array.isArray(draft.rows) && draft.rows.every(row => Array.isArray(row) && row.every(cell => typeof cell === "string")) &&
      Array.isArray(draft.assignments) ? draft : null;
    return lastDraft;
  } catch { return null; }
}

function rowKey(row){ return JSON.stringify([row.date, row.description, row.amount, row.direction]); }
function paymentRowKey(row){ return row.row + ":" + rowKey(row); }
function matchTargetKey(row){
  return row.matched?.key || JSON.stringify(row.matched);
}
function existingMatchAction(row){ return row.matched?.id && !row.matched.kind ? "match" : "skip"; }
// Equal prices and a short posting delay alone cannot identify two named merchants.
function merchantConflict(row){
  const match=row.matched;
  if(!match?.id || match.kind || match.splitGroup || match.amount!==row.amount) return false;
  const tokens=text=>normaliseDescription(text).split(" ").filter(w=>/[a-z]/.test(w) &&
    !["payment","card","debit","pos","purchase","australia","aus","pty","ltd","the"].includes(w));
  const bank=tokens(row.description), logged=tokens(match.what);
  return bank.length>0 && logged.length>0 && !logged.some(word=>bank.includes(word));
}
function bankMatchAction(row){
  return bankImport.matchChoices.get(paymentRowKey(row))?.action ??
    (row.matched?.hasReceipt || row.matched?.splitReview || merchantConflict(row) ? null : existingMatchAction(row));
}
export function setBankMatchChoice(rowNumber, action, purchase){
  if(!bankImport || bankImport.saveFailed) return false;
  const row = bankImport.possibleDuplicates.find(r => r.row === rowNumber);
  if(!row) return false;
  if(row.matched?.selectable && action!=="new"){
    if(action!=="match" || !row.matched.candidates.some(c=>c.id===purchase)) return false;
    if(bankImport.possibleDuplicates.some(r=>r!==row && r.matched?.id===purchase)) return false;
  }else if(action !== "new" && action !== existingMatchAction(row)) return false;
  const choices = new Map(bankImport.matchChoices);
  choices.set(paymentRowKey(row), { action, target:matchTargetKey(row), ...(purchase?{purchase}:{}) });
  rebuildReview(bankImport.parsed, bankImport.account, choices);
  return true;
}
export function setIncludePossibleDuplicates(include){
  if(!bankImport || bankImport.saveFailed) return;
  const choices = new Map(bankImport.matchChoices);
  for(const row of bankImport.possibleDuplicates){
    if(row.matched?.selectable) continue;
    if(!include && (row.matched?.kind === "split-review" || merchantConflict(row))) continue;
    choices.set(paymentRowKey(row), { action:include && row.direction === "debit" ? "new" : existingMatchAction(row), target:matchTargetKey(row) });
  }
  return rebuildReview(bankImport.parsed, bankImport.account, choices);
}

function importPropertyPayment(row){ return bankImport.propertyPayments.get(paymentRowKey(row)); }
function instalmentCandidates(candidate, schedule){
  if(!schedule) return [candidate];
  return schedule.entries.filter(row=>row.remaining > 0).map(row=>({
    ...candidate, instalmentId:row.id, date:row.dueDate, dateKind:"due", remaining:row.remaining
  }));
}
function buyingPaymentCandidates(today){
  return (state.purchases || []).flatMap(purchase => {
    if(!purchase?.id) return [];
    const figures = purchaseFigures(purchaseFromTransactions(state, purchase, today).purchase, today, null);
    const originalCosts = new Map((purchase.costs || []).map(cost => [cost.id, cost]));
    return figures.costs.flatMap(cost => {
      if(!cost.id || cost.withheld || cost.tbc || cost.auto || !(cost.remaining > 0)) return [];
      const record = originalCosts.get(cost.id);
      const invoice = purchaseInvoiceMatchDetails(record, record.invoiceMatch?.receiptId, record.invoiceMatch);
      const added = (record.receipts || []).map(ref => ref.added).filter(Boolean).sort().pop();
      return instalmentCandidates({
        id:purchase.id, cost:cost.id, name:cost.what, property:purchase.what || "Buying",
        buying:true, supplier:invoice?.supplier, receiptId:invoice?.receiptId, accountId:record.paidFrom, remaining:cost.remaining,
        date:invoice?.date || cost.dueDate || added || purchase.settlementDate,
        dateKind:invoice?.date ? "invoice" : cost.dueDate ? "due" : added ? "attached" : "settlement"
      }, cost.schedule);
    });
  });
}

function bankPurchaseBillMatches(){
  const reserved = new Set(), rows = [];
  const today = localDateStr();
  for(const group of bankImport.groups){
    for(const row of group.rows){
      const selected = importPropertyPayment(row);
      if(selected?.cost && !selected.suggested) reserved.add(JSON.stringify([selected.id, selected.cost]));
      if(row.date <= today && (selected?.suggested || (!selected && !group.choice.transferAccount && !group.choice.project))) rows.push(row);
    }
  }
  const bills = (state.properties || []).flatMap(property => {
    if(!property?.id || property.soldDate) return [];
    return propertyPurchaseBills(property).flatMap(bill => {
      if(reserved.has(JSON.stringify([property.id, bill.id]))) return [];
      const balance = purchaseBillBalance(state, property, bill, bill.instalments?.length ? today : undefined);
      const invoice = purchaseInvoiceMatchDetails(bill, bill.invoiceMatch?.receiptId, bill.invoiceMatch);
      return balance.remaining > 0 && !balance.pending ? instalmentCandidates({
        id:property.id, cost:bill.id, name:bill.what, property:property.what || "Property",
        date:bill.dueDate, accountId:bill.accountId, remaining:balance.remaining, supplier:invoice?.supplier, receiptId:invoice?.receiptId
      }, balance.schedule) : [];
    });
  });
  const accountId = state.accounts.find(account => account.name === bankImport.account)?.id;
  const buying = buyingPaymentCandidates(today).filter(cost => !reserved.has(JSON.stringify([cost.id, cost.cost])));
  return matchPurchaseBillPayments(rows, bills.concat(buying), accountId);
}

function buyingMatchBasis(match, account){
  return JSON.stringify([match.property, match.name, match.remaining, match.date, match.dateKind, match.accountId, account,
    match.supplier, match.receiptId].concat(match.instalmentId || []));
}
function samePurchaseBill(selection, match){
  return !!match && selection.id === match.id && selection.cost === match.cost &&
    (match.buying || match.instalmentId ? selection.buyingBasis === buyingMatchBasis(match, bankImport.account) : !selection.buyingBasis);
}

function purchaseBillHintHtml(group, matches){
  return group.rows.map(row => {
    const selected = importPropertyPayment(row), match = matches.get(row.row);
    if(selected?.suggested && !samePurchaseBill(selected, match)){
      return '<div class="bank-repayment-hint is-ambiguous"><div><strong>' + (selected.instalmentId ? 'Instalment' : selected.buyingBasis ? 'Buying cost' : 'Purchase bill') + ' match changed</strong>' +
        '<p class="ledger-note">Check the amount, date and paying account before importing this debit.</p></div></div>';
    }
    if(!match) return "";
    const label = match.name + " · " + match.property;
    const source = match.buying ? { invoice:"invoice dated ", due:"due ", attached:"invoice added ", settlement:"settles " }[match.dateKind] : "due ";
    const buyingBasis = match.buying || match.instalmentId ? ' data-bank-buying-basis="' + escapeAttr(buyingMatchBasis(match, bankImport.account)) + '"' : "";
    const hint = match.instalmentId ? 'Suggested instalment' : match.buying ? 'Suggested Buying cost' : 'Suggested purchase bill';
    return '<div class="bank-repayment-hint" data-bank-purchase-bill-hint><div><strong>' + hint + '</strong><b>' +
      escapeAttr(label) + '</b><p class="ledger-note">' + fmtCurrency2.format(match.remaining) + ' remaining · ' + source +
      escapeAttr(fmtDate(match.date, {year:true})) + '</p>' +
      (match.supplier ? '<p class="ledger-note">Supplier · ' + escapeAttr(match.supplier) + '</p>' : '') +
      '<p class="ledger-note">Debit on ' + escapeAttr(fmtDate(row.date, {year:true})) +
      (group.rows.length > 1 ? ' · ' + escapeAttr(row.description) : '') + '</p>' +
      (match.buying || match.instalmentId ? '<p class="ledger-note">' + (match.instalmentId ? 'Instalment remaining' : 'Remaining') + ' after this payment · ' +
        fmtCurrency2.format(Math.max(0, match.remaining - row.amount)) + '</p>' : '') + '</div>' +
      (selected?.suggested ? '<span class="bank-repayment-selected">✓ Match selected</span>' :
        '<button type="button" class="btn btn-sm" data-bank-use-bill-match="' + row.row +
        '"' + buyingBasis + ' data-bank-bill-property="' + escapeAttr(match.id) + '" data-bank-bill-cost="' + escapeAttr(match.cost) +
        '" aria-label="' + escapeAttr("Use match for " + label + (match.instalmentId ? " due " + fmtDate(match.date, {year:true}) : "")) + '">Use match</button>') + '</div>';
  }).join("");
}

function bankReceiptReview(){
  const debits = [], rows = new Map();
  const selected = bankImport.receiptSelections;
  const assigned = new Map([...selected].map(([key, id]) => [id, key]));
  if(!state.receiptInbox?.length && !selected.size) return { rows, matches:new Map(), selected, assigned };
  for(const group of bankImport.groups){
    for(const row of group.rows){
      rows.set(paymentRowKey(row), row);
      if(importPropertyPayment(row)?.cost || (!group.choice.transferAccount && !group.choice.repayment)) debits.push(row);
    }
  }
  for(const row of reconcilable()){
    rows.set(paymentRowKey(row), row);
    debits.push(row);
  }
  return { rows, matches:matchBankReceipts(debits, state.receiptInbox), selected, assigned };
}

function receiptChoiceHtml(row, review){
  if(!row) return "";
  const key = paymentRowKey(row);
  const candidates = review.matches.get(row) || [];
  const active = review.selected.get(key);
  const activeMatch = active && candidates.some(entry => active === entry.id);
  if(!candidates.length && !active) return "";
  const title = active && !activeMatch ? "Receipt match changed" : candidates.length === 1 ? "Suggested receipt" : candidates.length + " possible receipts";
  return '<div class="bank-repayment-hint bank-receipt-hint' + (!activeMatch && (active || candidates.length > 1) ? ' is-ambiguous' : '') + '">' +
    '<div><strong>' + title + '</strong><p class="ledger-note">' + escapeAttr(row.description || "Debit") + ' · ' +
    escapeAttr(fmtDate(row.date, { year:true })) + ' · ' + fmtCurrency2.format(row.amount) + '</p>' +
    candidates.map(entry => {
      const here = active === entry.id;
      const elsewhere = !here && review.assigned.has(entry.id);
      const details = [entry.merchant, entry.date && fmtDate(entry.date, { year:true }),
        Number.isFinite(entry.amount) ? fmtCurrency2.format(entry.amount) : ""].filter(Boolean).join(" · ");
      return '<div class="bank-receipt-option"><b>' + escapeAttr(entry.name) + '</b>' +
        (details ? '<p class="ledger-note">' + escapeAttr(details) + '</p>' : '') +
        '<div class="bank-receipt-actions"><button type="button" class="btn btn-sm btn-ghost" data-rc-open="' + escapeAttr(entry.id) +
        '" aria-label="' + escapeAttr("Open file " + entry.name) + '">Open file</button>' +
        (here ? '<span class="bank-repayment-selected">Will attach on import</span>' :
          elsewhere ? '<span class="ledger-note">Selected for another debit</span>' :
          '<button type="button" class="btn btn-sm" data-bank-receipt-use="' + escapeAttr(entry.id) +
          '" aria-label="' + escapeAttr("Use receipt " + entry.name) + '">Use receipt</button>') +
        '</div></div>';
    }).join("") +
    (active ? '<button type="button" class="btn btn-sm btn-ghost" data-bank-receipt-clear>Clear receipt choice</button>' : '') +
    '</div></div>';
}

function receiptSlotHtml(row, review){
  const html = receiptChoiceHtml(row, review);
  return '<div data-bank-receipt-row="' + escapeAttr(paymentRowKey(row)) + '"' + (html ? '' : ' hidden') + '>' + html + '</div>';
}

function patchBankReceiptChoices(panel, review){
  for(const slot of panel.querySelectorAll("[data-bank-receipt-row]")){
    const html = receiptChoiceHtml(review.rows.get(slot.dataset.bankReceiptRow), review);
    if(slot.innerHTML !== html) slot.innerHTML = html;
    slot.hidden = !html;
  }
}

export function setBankReceiptChoice(button){
  if(!bankImport || bankImport.saveFailed) return false;
  const slot = button.closest("[data-bank-receipt-row]");
  const key = slot.dataset.bankReceiptRow;
  const pending = bankImport.receiptSelections;
  const review = bankReceiptReview();
  const id = button.dataset.bankReceiptUse;
  const candidates = review.matches.get(review.rows.get(key)) || [];
  const cleared = !id && pending.get(key);
  const use = id && candidates.some(entry => entry.id === id) && (!review.assigned.has(id) || review.assigned.get(id) === key);
  if(use) pending.set(key, id);
  if(cleared) pending.delete(key);
  patchBankReceiptChoices(slot.closest("#bankImportPanel"), bankReceiptReview());
  const focus = use ? slot.querySelector("[data-bank-receipt-clear]") :
    cleared ? Array.from(slot.querySelectorAll("[data-bank-receipt-use]")).find(el => el.dataset.bankReceiptUse === cleared) : null;
  (focus || slot.closest(".bank-import-group")?.querySelector(".bank-group-line") ||
    document.getElementById("bankImportConfirmBtn"))?.focus({ preventScroll:true });
  return !!(use || cleared);
}

function otherDebitGroups(){
  return bankImport.groups.flatMap(g => {
    const rows = g.rows.filter(row => !importPropertyPayment(row)?.cost);
    if(rows.length === g.rows.length) return [g];
    if(!rows.length) return [];
    const rest = { ...g, rows, total:rows.reduce((sum, row) => sum + row.amount, 0), choice:{ ...g.choice } };
    if(rest.choice.newLine) rest.choice.newLine = proposedLineFor(rest, bankImport.parsed.rows);
    return [rest];
  });
}

export function saveBankReviewDraft(fromInbox = false){
  if(!bankImport?.parsed.headerOk || !bankImport.rawRows || bankImport.saveFailed) return "Open a statement review first.";
  const prior = readBankDraft();
  if(prior && prior.id !== bankImport.draftId) return "Discard the other saved review before saving this one.";
  const groups = bankImport.groups.concat(bankImport.creditGroups);
  const draft = { version:1, id:genId("bankdraft"), fileName:bankImport.fileName, rows:bankImport.rawRows,
    account:bankImport.account, dateOrder:bankImport.parsed.dateOrder, setBalance:bankImport.setBalance,
    fromInbox:!!(fromInbox || bankImport.draftFromInbox),
    statement:bankImport.statement, cardPeriod:bankImport.cardPeriod, cardRepayment:bankImport.cardRepayment, yearAssumed:bankImport.yearAssumed, reviewSavedPdfDates:bankImport.reviewSavedPdfDates,
    matchChoices:[...bankImport.matchChoices],
    propertyPayments:[...bankImport.propertyPayments],
    receiptSelections:[...bankImport.receiptSelections],
    assignments:groups.filter(g => g.source === "chosen").map(g => ({
      key:g.key, value:groupLineValue(g.choice), itemId:g.choice.itemId, category:g.choice.category || ""
    })) };
  try { localStorage.setItem(BANK_DRAFT_KEY, JSON.stringify(draft)); }
  catch { return "This device couldn’t save the review. It’s still open."; }
  clearBankImport();
  return "";
}

export function discardBankReviewDraft(onlyId = null){
  if(onlyId && readBankDraft()?.id !== onlyId) return false;
  try { localStorage.removeItem(BANK_DRAFT_KEY); }
  catch { return false; }
  renderBankReviewDraft();
  return true;
}

export function bankReviewDraftSummary(){
  const draft = readBankDraft();
  if(!draft || draft.id === bankImport?.draftId) return null;
  return { id: draft.id, fileName: draft.fileName || "Statement", canResume: !bankRead && !bankImport };
}

let shownDraft;
export function renderBankReviewDraft(){
  const host = document.getElementById("bankReviewDraft");
  if(!host) return;
  const draft = bankReviewDraftSummary();
  host.hidden = !draft;
  host.innerHTML = host.hidden ? "" : '<div class="ledger-footer"><span class="ledger-note">Saved on this device · ' +
    escapeAttr(draft.fileName) + '</span>' + (draft.canResume ?
      '<button type="button" class="btn btn-sm" data-bank-draft-resume="' + escapeAttr(draft.id) + '">Resume review</button>' : "") +
    '<button type="button" class="btn btn-sm btn-ghost" data-bank-draft-discard>Discard saved review</button></div>';
  // A saved draft is local to this browser. Refresh the inbox without saving any household state.
  const signature = JSON.stringify(draft);
  if(shownDraft !== signature){ shownDraft = signature; redraw(["budgetSplit"]); }
}

function restoredChoice(g, value, lines, targets){
  if(!value) return true;
  if(value === NEW_LINE_VALUE) return !g.isCredit;
  if(value.startsWith(REPAYMENT_PREFIX)) return repaymentChoices(g).some(choice => choice.value === value);
  if(value.startsWith(PAYMENT_PREFIX)) return bankImport.paymentMatches.get(g.key)?.value === value;
  if(value.startsWith("project:")) return availableEventBudgets(state).some(event => event.id === value.slice(8)) && !g.isCredit;
  if(value.startsWith(RECEIVED_PREFIX)) return g.isCredit && targets.has(value.slice(RECEIVED_PREFIX.length));
  if(value.startsWith(TRANSFER_PREFIX)){
    const account = value.slice(TRANSFER_PREFIX.length);
    return account.startsWith(NEW_ACCOUNT_MARK)
      ? g.transferHint && account.slice(NEW_ACCOUNT_MARK.length) === newTransferAccountName(g.label) &&
        !state.accounts.some(a => a.name.toLowerCase() === account.slice(NEW_ACCOUNT_MARK.length).toLowerCase())
      : account !== bankImport.account && state.accounts.some(a => a.name === account);
  }
  return lines.has(value);
}

export function resumeBankReviewDraft(id){
  const draft = readBankDraft();
  if(!draft || draft.id !== id || bankImport || bankRead) return false;
  const account = state.accounts.some(row => row.name === draft.account) ? draft.account : "";
  const parsed = parseStatement(draft.rows, account, draft.dateOrder === "MDY" ? "MDY" : "DMY");
  if(!parsed.headerOk) return false;
  const savedMatches = new Map((Array.isArray(draft.matchChoices) ? draft.matchChoices : []).filter(entry =>
    Array.isArray(entry) && typeof entry[0] === "string" && entry[1]?.target && ["match","new","skip"].includes(entry[1].action)));
  const statement = draft.statement ?? null;
  rebuildBankImport(parsed, draft.fileName, draft.rows, account, savedMatches, {
    statement, statementRows:statement?.rows, yearAssumed:draft.yearAssumed, cardPeriod:draft.cardPeriod, cardRepayment:draft.cardRepayment,
    // Older PDF drafts kept the parsed dates but no information about how they were chosen.
    reviewSavedPdfDates:draft.reviewSavedPdfDates ?? (!Object.hasOwn(draft,"statement") && /\.pdf$/i.test(draft.fileName))
  });
  const optedIn = new Set(Array.isArray(draft.includedMaybes) ? draft.includedMaybes : []);
  if(optedIn.size){
    const legacy = new Map(bankImport.possibleDuplicates.filter(row => row.direction === "debit" && optedIn.has(rowKey(row)))
      .map(row => [paymentRowKey(row), { action:"new", target:matchTargetKey(row) }]));
    rebuildBankImport(parsed, draft.fileName, draft.rows, account, legacy);
  }
  const lines = new Set(loggableBudgetLineItems().map(line => line.id));
  const targets = new Set(incomeTargets().map(target => target.key));
  const categories = new Set(sortedCategories());
  let changed = Math.max(0, savedMatches.size - bankImport.matchChoices.size);
  const storedPayments = new Map((Array.isArray(draft.propertyPayments) ? draft.propertyPayments : []).filter(entry => Array.isArray(entry) && typeof entry[0] === "string"));
  for(const g of bankImport.groups){
    for(const row of g.rows){
      const key = paymentRowKey(row);
      const selection = storedPayments.get(key);
      if(!selection) continue;
      if(propertyPaymentTarget(state, selection.id, selection.cost, true) ||
          (!selection.cost && propertyPaymentChoices(state, true).some(x => x.id === selection.id))) bankImport.propertyPayments.set(key, selection);
      else changed++;
    }
  }
  refreshPlannedPaymentMatches();
  bankImport.coverage = coverageOfGroups(bankImport.groups);
  for(const assignment of draft.assignments){
    const g = findGroup(assignment?.key);
    if(!g) continue;
    if(typeof assignment.value !== "string" || !restoredChoice(g, assignment.value, lines, targets)){
      setBankImportGroupLine(g.key, "");
      setBankImportGroupCategory(g.key, "");
      changed++;
      continue;
    }
    setBankImportGroupLine(g.key, assignment.value);
    if(assignment.itemId && !chooseImportItem(g.key,assignment.itemId)) changed++;
    if(catApplies(g)) setBankImportGroupCategory(g.key, categories.has(assignment.category) ? assignment.category : "");
  }
  const receiptReview = bankReceiptReview(), reserved = new Set();
  for(const entry of (Array.isArray(draft.receiptSelections) ? draft.receiptSelections : [])){
    if(!Array.isArray(entry)) continue;
    const [key, id] = entry;
    const choices = receiptReview.matches.get(receiptReview.rows.get(key));
    if(!reserved.has(id) && choices?.some(row => row.id === id)){
      bankImport.receiptSelections.set(key, id);
      reserved.add(id);
    }else changed++;
  }
  Object.assign(bankImport, { draftId:draft.id, draftFromInbox:!!draft.fromInbox, changedDraftChoices:changed, setBalance:draft.setBalance !== false });
  return true;
}

// ---------------- Editing a group ----------------
// The sentinel the "+ New budget line" option carries. A staged line, not a created one: the review
// screen's promise is that nothing reaches state until Import is pressed, and a budget line written
// the moment you picked it from a dropdown would strand a row in the app for anyone who then
// cancels. commitBankImport() creates it for real.
export var NEW_LINE_VALUE = "__new_budget_line__";
// Spending and money-in groups share every control, so every lookup searches both. Keys can't
// collide between them in practice, and a wrong hit would only mis-assign within one import.
function findGroup(key){
  if(!bankImport) return null;
  return bankImport.groups.find(function(x){ return x.key === key; }) ||
    bankImport.creditGroups.find(function(x){ return x.key === key; }) || null;
}
// Money in can also be income received (v3.46.0): pay, rent or a distribution, logged against its
// income line rather than imported as a refund. The select carries "received:<target>".
export var RECEIVED_PREFIX = "received:";
export var TRANSFER_PREFIX = "transfer:";
const REPAYMENT_PREFIX = "event-repayment:";
function repaymentGroupCents(g){ return g.rows.reduce((sum, row) => sum + (importPropertyPayment(row)?.cost ? 0 : cents(row.amount)), 0); }
function repaymentChoices(g, minimum = repaymentGroupCents(g)){
  const choices = [];
  for(const group of (state.eventSharing || [])){
    const event = eventBudget(state, group.id);
    if(event?.splitWithFriends !== true) continue;
    const names = new Map(participants(group).map(person => [person.id, person.name]));
    for(const due of sharingSummary(group, state.transactions, state.transfers).due){
      if((g.isCredit ? due.to : due.from) !== HOUSEHOLD || due.amount < minimum) continue;
      choices.push({ ...due, eventId:event.id, eventName:event.name, payerName:names.get(due.from),
        value: REPAYMENT_PREFIX + JSON.stringify([event.id, due.from, due.to]),
        label: event.name + " · " + names.get(due.from) + " → " + names.get(due.to) });
    }
  }
  return choices;
}
function repaymentOptionsHtml(g, choices){
  return choices.length ? '<optgroup label="Event repayments">' + choices.map(choice =>
    '<option value="' + escapeAttr(choice.value) + '"' + (g.choice.repayment === choice.value ? ' selected' : '') + '>' +
    escapeAttr(choice.label) + '</option>').join("") + '</optgroup>' : '';
}
function repaymentHint(g, choices){
  if(!g.isCredit || g.choice.incomeTarget || g.choice.transferAccount || !choices.length) return null;
  return suggestEventRepayment(g.rows, choices, repaymentGroupCents(g));
}
function repaymentHintHtml(g, hint){
  if(!hint?.matches.length) return "";
  const { matches, eventWord } = hint;
  if(matches.length > 1){
    return '<div class="bank-repayment-hint is-ambiguous" data-bank-repayment-hint><div><strong>' + matches.length +
      ' possible repayments</strong><p class="ledger-note">More than one balance fits. Check the bank description before choosing where it goes.</p></div></div>';
  }
  const match = matches[0];
  const reason = eventWord ? match.payerName + ' and “' + eventWord + '” appear in the bank description.' :
    match.payerName + ' appears in the bank description and the amount fits.';
  return '<div class="bank-repayment-hint" data-bank-repayment-hint><div><strong>Suggested repayment</strong><b>' +
    escapeAttr(match.label) + '</b><p class="ledger-note">' + escapeAttr(reason) + '</p></div>' +
    (g.choice.repayment === match.value ? '<span class="bank-repayment-selected">✓ Match selected</span>' :
      '<button type="button" class="btn btn-sm" data-bank-use-repayment="' + escapeAttr(g.key) +
        '" aria-label="' + escapeAttr("Use match for " + g.label + ": " + match.label) + '">Use match</button>') + '</div>';
}
export function useBankRepaymentMatch(key){
  const group = findGroup(key);
  if(!group) return false;
  const hint = repaymentHint(group, repaymentChoices(group, 0));
  if(hint?.matches.length !== 1) return false;
  setBankImportGroupLine(key, hint.matches[0].value);
  return true;
}
const PAYMENT_PREFIX = "payment:";
function plannedPaymentMatches(){
  const accountId = state.accounts.find(account => account.name === bankImport.account)?.id;
  const candidates = (state.projects || []).flatMap(project => eventPaymentSchedule(state, project).dated.map(payment => ({
    ...payment, itemName:project.items.find(item => item.id === payment.itemId)?.name,
    value:PAYMENT_PREFIX + encodeURIComponent(project.id) + "/" + encodeURIComponent(payment.itemId)
  })));
  return matchPlannedEventPayments(otherDebitGroups(), candidates, accountId);
}

function refreshPlannedPaymentMatches(){
  bankImport.paymentMatches = plannedPaymentMatches();
  for(const group of bankImport.groups){
    if(group.choice.payment && group.choice.payment !== bankImport.paymentMatches.get(group.key)?.value){
      setBankImportGroupLine(group.key, "");
    }
  }
}

function paymentHintHtml(g){
  const match = bankImport.paymentMatches.get(g.key);
  if(!match) return "";
  return '<div class="bank-repayment-hint" data-bank-payment-hint><div><strong>Suggested event payment</strong><b>' +
    escapeAttr(match.what) + '</b><p class="ledger-note">' + fmtCurrency2.format(-match.amount) + ' remaining · planned for ' +
    escapeAttr(fmtDate(match.date, {year:true})) + '</p></div>' +
    (g.choice.payment === match.value ? '<span class="bank-repayment-selected">✓ Match selected</span>' :
      '<button type="button" class="btn btn-sm" data-bank-use-payment="' + escapeAttr(g.key) +
        '" aria-label="' + escapeAttr("Use payment match for " + match.what) + '">Use match</button>') + '</div>';
}
export function useBankPaymentMatch(key){
  const match = bankImport.paymentMatches.get(key);
  if(!match) return false;
  setBankImportGroupLine(key, match.value);
  return true;
}

export function setBankImportGroupLine(key, expenseId){
  var g = findGroup(key);
  if(!g) return;
  const isRepayment = expenseId?.startsWith(REPAYMENT_PREFIX);
  const payment = expenseId?.startsWith(PAYMENT_PREFIX) ? bankImport.paymentMatches.get(key) : null;
  if(expenseId?.startsWith(PAYMENT_PREFIX) && payment?.value !== expenseId) return;
  if(isRepayment && !repaymentChoices(g).some(choice => choice.value === expenseId)) return;
  delete g.choice.itemId;
  delete g.choice.project;
  delete g.choice.payment;
  delete g.choice.repayment;
  g.choice.incomeTarget = null;
  g.choice.transferAccount = "";
  g.choice.newAccount = "";
  if(isRepayment){
    g.choice.repayment = expenseId;
    g.choice.linkedExpenseId = null; g.choice.newLine = null; g.choice.category = "";
    g.source = "chosen";
    bankImport.coverage = coverageOfGroups(bankImport.groups);
    return;
  }
  if(payment || expenseId?.startsWith("project:")){
    g.choice.project = payment?.eventId || expenseId.slice(8);
    if(payment) g.choice.payment = payment.value;
    g.choice.linkedExpenseId = null;
    g.choice.category = "";
    g.choice.newLine = null;
    g.source = "chosen";
    bankImport.coverage = coverageOfGroups(bankImport.groups);
    return;
  }
  if(expenseId && expenseId.indexOf(TRANSFER_PREFIX) === 0){
    g.choice.transferAccount = expenseId.slice(TRANSFER_PREFIX.length);
    // A new account (named from the description), made when the import is confirmed.
    if(g.choice.transferAccount.indexOf(NEW_ACCOUNT_MARK) === 0){ g.choice.newAccount = g.choice.transferAccount.slice(NEW_ACCOUNT_MARK.length); g.choice.transferAccount = g.choice.newAccount; }
    g.choice.linkedExpenseId = null; g.choice.newLine = null; g.choice.category = "";
    g.source = "chosen";
    bankImport.coverage = coverageOfGroups(bankImport.groups);
    return;
  }
  if(g.isCredit && expenseId && expenseId.indexOf(RECEIVED_PREFIX) === 0){
    g.choice.incomeTarget = expenseId.slice(RECEIVED_PREFIX.length);
    g.choice.linkedExpenseId = null;
    g.choice.newLine = null;
    g.choice.category = "";
    g.source = "chosen";
    bankImport.coverage = coverageOfGroups(bankImport.groups);
    return;
  }
  if(expenseId === NEW_LINE_VALUE && !g.isCredit){
    g.choice.newLine = proposedLineFor(g, bankImport.parsed.rows);
    g.choice.linkedExpenseId = null;
    g.choice.category = g.choice.newLine.category;
    g.source = "chosen";
    bankImport.coverage = coverageOfGroups(bankImport.groups);
    return;
  }
  g.choice.newLine = null;
  g.choice.linkedExpenseId = expenseId || null;
  // Taking the line's category too, so assigning a line answers both questions at once — the
  // category select below it is for the one-offs that have no line to inherit from.
  var line = expenseId && loggableBudgetLineItems().find(function(i){ return i.id === expenseId; });
  if(line) g.choice.category = line.category || "";
  g.source = "chosen";
  bankImport.coverage = coverageOfGroups(bankImport.groups);
}
export function setBankImportGroupCategory(key, category){
  var g = findGroup(key);
  if(!g) return;
  g.choice.category = category || "";
  g.source = "chosen";
  bankImport.coverage = coverageOfGroups(bankImport.groups);
}
// Coverage recomputed off the groups once the user starts editing — coverageOf() reads per-row
// suggestions, which stop being the truth the moment a group is reassigned.
function coverageOfGroups(groups){
  var total = 0, placed = 0;
  groups.forEach(function(g){
    total += g.rows.length;
    if(groupIsPlaced(g)) placed += g.rows.length;
    else placed += g.rows.filter(row => importPropertyPayment(row)?.cost).length;
  });
  return { total: total, placed: placed, fraction: total ? placed / total : 0 };
}
// One definition, used by the coverage count, the section split, the row's own marker and the
// in-place patch. They disagreed the moment a fourth way to place a group (a pending new line) was
// added, so there is only one of these now.
function groupIsPlaced(g){
  return !!(g.choice.repayment || g.choice.project || g.choice.linkedExpenseId || (g.choice.category || "").trim() || g.choice.newLine ||
    g.choice.incomeTarget || g.choice.transferAccount || g.rows.every(row => importPropertyPayment(row)?.cost));
}

function bankPropertyPaymentsHtml(g){
  if(g.isCredit || !propertyPaymentChoices(state, true).length) return "";
  const assigned = g.rows.filter(row => importPropertyPayment(row)?.cost).length;
  return '<details class="bank-property-payments"' + (g.rows.some(importPropertyPayment) ? " open" : "") +
    '><summary>Link a debit to a purchase cost <span data-bank-property-count>' + (assigned ? "· " + assigned + " linked" : "") + '</span></summary>' +
    '<p class="field-help">The other debits in this group still use the Goes to selection above.</p>' + g.rows.map(row => {
      const selection = importPropertyPayment(row);
      return '<div class="bank-property-payment" data-bank-property-row="' + row.row + '"><div class="m-row-sub">' +
        escapeAttr(fmtDate(row.date, {year:true})) + ' · <b>' + fmtCurrency2.format(row.amount) + '</b>' +
        (row.description && row.description !== g.label ? ' · ' + escapeAttr(row.description) : "") + '</div>' +
        propertyPaymentFieldsHtml("bankProperty" + row.row, selection?.id, selection?.cost, true) + '</div>';
    }).join("") + '</details>';
}

export function setBankPropertyPayment(input){
  const wrapper = input.closest("[data-bank-property-row]");
  const g = wrapper && findGroup(wrapper.closest(".bank-import-group").dataset.bankGroup);
  const row = g?.rows.find(r => r.row === Number(wrapper.dataset.bankPropertyRow));
  if(!row) return;
  const selectingProperty = input.hasAttribute("data-payment-property");
  const id = selectingProperty ? input.value : importPropertyPayment(row)?.id;
  const cost = selectingProperty ? "" : input.value;
  setPropertyPayment(g, row, id ? {id, cost} : null, wrapper, selectingProperty);
}

export function useBankPurchaseBillMatch(button){
  const groupNode = button.closest(".bank-import-group");
  const group = findGroup(groupNode?.dataset.bankGroup);
  const row = group?.rows.find(item => item.row === Number(button.dataset.bankUseBillMatch));
  if(!row || importPropertyPayment(row)) return;
  const match = bankPurchaseBillMatches().get(row.row);
  const { bankBillProperty:id, bankBillCost:cost, bankBuyingBasis:buyingBasis } = button.dataset;
  if(!samePurchaseBill({id, cost, buyingBasis}, match)){
    patchBankImportPanel(group.key);
    return;
  }
  const wrapper = groupNode.querySelector('[data-bank-property-row="' + row.row + '"]');
  if(!wrapper) return;
  wrapper.closest("details").open = true;
  setPropertyPayment(group, row, {id, cost, suggested:true, ...(buyingBasis ? {buyingBasis} : {}),
    ...(match.instalmentId ? {instalmentId:match.instalmentId} : {})}, wrapper, true);
}

function setPropertyPayment(g, row, selection, wrapper, redrawFields){
  const key = paymentRowKey(row);
  if(selection) bankImport.propertyPayments.set(key, selection);
  else bankImport.propertyPayments.delete(key);
  refreshPlannedPaymentMatches();
  bankImport.coverage = coverageOfGroups(bankImport.groups);
  if(redrawFields){
    wrapper.querySelector(".property-payment-fields").outerHTML = propertyPaymentFieldsHtml("bankProperty" + row.row, selection?.id, selection?.cost, true);
    const select = wrapper.querySelector(selection ? "[data-payment-cost]" : "[data-payment-property]");
    select?.focus({ preventScroll:true });
  }
  const assigned = g.rows.filter(r => importPropertyPayment(r)?.cost).length;
  wrapper.closest("details").querySelector("[data-bank-property-count]").textContent = assigned ? "· " + assigned + " linked" : "";
  patchBankImportPanel(g.key);
}
// An account a transfer names that isn't in the app yet: "TRANSFER TO SAVINGS" → "Savings". The follow-up review
// (November 2026): with no other account to pick, a row read as a transfer could only come in as spending.
export function newTransferAccountName(label){
  var m = String(label || "").replace(/\s+/g, " ").trim().match(/\b(?:to|from)\s+([a-z][a-z ]{1,24})$/i);
  var name = m ? m[1].trim() : "";
  if(!name) return "Other account";
  return name.split(" ").map(function(w){ return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }).join(" ");
}
export var NEW_ACCOUNT_MARK = "+new:"; // no account name starts with it: a value, never shown
// "Transfer to/from" one of your other accounts (v3.64.0) — never spending, never income. A row that reads like a
// transfer also offers an account that isn't in the app yet, made when the import is confirmed.
function transferOptgroupHtml(g){
  var others = (state.accounts || []).filter(function(a){ return a.name && a.name !== bankImport.account; });
  var fresh = g.transferHint ? newTransferAccountName(g.label) : "";
  if(fresh && others.some(function(a){ return a.name.toLowerCase() === fresh.toLowerCase(); })) fresh = "";
  if(!others.length && !g.choice.transferAccount && !fresh) return "";
  var label = g.isCredit ? "Transfer from your account" : "Transfer to your account";
  var newOpt = fresh ? '<option value="' + escapeAttr(TRANSFER_PREFIX + NEW_ACCOUNT_MARK + fresh) + '"' + (g.choice.newAccount === fresh ? " selected" : "") + '>A new account: ' + escapeAttr(fresh) + '</option>' : '';
  var opts = others.map(function(a){
    var v = TRANSFER_PREFIX + a.name;
    return '<option value="' + escapeAttr(v) + '"' + (g.choice.transferAccount === a.name ? " selected" : "") + '>' + escapeAttr(a.name) + '</option>';
  }).join("");
  if(g.choice.transferAccount && !g.choice.newAccount && !others.some(function(a){ return a.name === g.choice.transferAccount; })){
    opts += '<option value="' + escapeAttr(TRANSFER_PREFIX + g.choice.transferAccount) + '" selected>' + escapeAttr(g.choice.transferAccount) + '</option>';
  }
  return '<optgroup label="' + label + '">' + opts + newOpt + '</optgroup>';
}
export function setStatementAccount(name){
  const account = name || "";
  if(!bankImport || bankImport.account === account) return;
  const choices = new Map([...bankImport.matchChoices].filter(([, choice]) => choice.action === "new"));
  rebuildReview(parseStatement(bankImport.rawRows, account, bankImport.parsed.dateOrder), account, choices);
}
export function setStatementBalanceOn(on){ if(bankImport) bankImport.setBalance = !!on; }
export function confirmSavedPdfDates(){
  if(bankImport) bankImport.reviewSavedPdfDates = false;
}
function receivedOptgroupHtml(g){
  var targets = receiptTargets();
  if(!targets.length) return "";
  return '<optgroup label="Income received">' + targets.map(function(t){
    var v = RECEIVED_PREFIX + t.key;
    return '<option value="' + escapeAttr(v) + '"' + (receiptTargetKey(g.choice.incomeTarget) === t.key ? " selected" : "") + '>' + escapeAttr(t.label) + '</option>';
  }).join("") + '</optgroup>';
}

// ---------------- Render ----------------
export function renderBankImportPanel(){
  renderBankReviewDraft();
  var panel = document.getElementById("bankImportPanel");
  if(!panel) return;
  if(bankRead){
    panel.hidden = false;
    panel.innerHTML = '<p class="ledger-note bank-import-source" role="status" tabindex="-1" data-bank-read-status>' +
      (bankRead.error ? escapeAttr(bankRead.error) : 'Reading ' + escapeAttr(bankRead.name) + '…') + '</p>' +
      '<p class="ledger-note bank-import-source">' + (bankRead.note ? escapeAttr(bankRead.note) : bankRead.error ? escapeAttr(bankRead.name) + ' is kept in this tab for Retry. You can also choose another file.' : 'Nothing is saved until you confirm a review. You can cancel while the file is being read.') + '</p>' +
      '<div class="bank-import-actions">' + (bankRead.error ? '<button type="button" class="btn btn-sm" data-bank-read-retry>Retry</button>' : '') +
      '<button type="button" class="btn btn-sm btn-ghost" id="bankImportCancelBtn">Cancel</button></div>';
    return;
  }
  if(!bankImport){ panel.hidden = true; panel.innerHTML = ""; return; }
  panel.hidden = false;
  if(bankImport.saveFailed){
    var savedLater = bankSaveRevision > bankImport.saveFailed.revision;
    panel.innerHTML = '<p class="ledger-note bank-import-source" role="status" tabindex="-1" data-bank-save-status>' + (savedLater ? 'Save warning resolved — ' : 'Not saved — ') + escapeAttr(bankImport.fileName || 'statement') + '</p>' +
      (savedLater ? '<p class="ledger-note">Your household has since been saved. This attempt cannot be confirmed again. Check your records before reviewing this statement again.</p>' :
        '<p class="ledger-note">The imported records are only in this tab. Download an unsaved copy to keep them, or reload the saved household to discard them. Closing this review keeps the unsaved records in this tab.</p>') +
      (bankImport.saveFailed.receipts ? '<p class="ledger-note">The selected receipts stayed in Needs filing.</p>' : '') +
      (bankImport.saveFailed.inboxSource ? '<p class="ledger-note">Your inbox statement is still pending.</p>' : '<p class="ledger-note">Keep the original statement so you can choose it again after reloading.</p>') +
      '<div class="bank-import-actions"><button type="button" class="btn btn-sm" data-bank-save-export>' + (savedLater ? 'Download this tab’s copy' : 'Download unsaved copy') + '</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-bank-save-close>Close review</button></div>';
    return;
  }
  var s = bankImport.summary;
  var source = '<p class="ledger-note bank-import-source">Review ' + escapeAttr(bankImport.fileName || 'statement') + '</p>';
  if(bankImport.draftId){
    source += '<p class="ledger-note" role="status">Saved review reopened. Checked again against your current records.' +
      (bankImport.changedDraftChoices ? ' Review the assignments whose destinations changed.' : '') + '</p>';
    if(bankImport.draftFromInbox) source += '<p class="ledger-note">This file stays in your Statements folder after importing the saved review.</p>';
  }
  if(!bankImport.parsed.headerOk){
    panel.innerHTML = source + bankImportFailureHtml() + bankImportActionsHtml(false);
    return;
  }
  if(!bankImport.groups.length && !bankImport.duplicates.length && !bankImport.credits.length && !bankImport.possibleDuplicates.length && !loanRowCount() && !cardImportAccount() && !bankImport.statement?.cardPeriod){
    panel.innerHTML = source + '<p class="ledger-note bank-import-problem">Nothing importable in that file' +
      (s.skipped ? " — " + s.skipped + " row" + (s.skipped === 1 ? "" : "s") + " couldn't be read." : ".") + '</p>' +
      bankImportActionsHtml(false);
    return;
  }
  const receiptReview = bankReceiptReview();
  panel.innerHTML = source +
    bankImportHeaderHtml(s) +
    loanPartHtml() +
    bankLoggedMatchesHtml(receiptReview) +
    bankImportGroupsHtml(receiptReview) +
    bankImportAsideHtml() +
    bankImportActionsHtml(true);
}

// The help sits in the card from load, before any file is picked. Rendered rather than written
// into index.html so the copy lives next to the parser it describes — the two drift apart the
// moment a new header alias is added and nobody remembers the help text exists.
export function renderBankImportHelp(){
  var el = document.getElementById("bankImportHelp");
  if(el) el.innerHTML = bankImportHelpHtml();
}

// v3.142.0 (item 181): statements waiting in the Statements folder, or where to put them.
// files: lib/inbox.js listInbox(); places: the names of where it looked ("Dropbox", a folder's name).
// current: the one under review now, if it came from there.
export function inboxNoteHtml(files, places, current){
  files = files || []; places = places || [];
  if(current){
    var rest = files.filter(function(f){ return f !== current; }).length;
    return '<div class="bank-inbox"><p>Reviewing <b>' + escapeAttr(current.name) + '</b> from ' + escapeAttr(current.label) + ' → ' + INBOX_DIR + '.' +
      (rest ? ' ' + (rest === 1 ? 'One more is' : rest + ' more are') + ' waiting after it.' : '') + '</p></div>';
  }
  if(!files.length){
    if(!places.length) return "";
    return '<p class="ledger-note help bank-inbox-hint" style="margin-left:0">Or drop statements into the <b>' + INBOX_DIR + '</b> folder in ' + places.map(escapeAttr).join(" or ") +
      ' — from any device — and they\'re picked up next time the app opens.</p>';
  }
  var where = files[0].label === "Dropbox" ? "Dropbox" : files[0].label;
  var names = files.slice(0, 3).map(function(f){ return '<li>' + escapeAttr(f.name) + (f.label && f.label !== where ? ' <small>(' + escapeAttr(f.label) + ')</small>' : '') + '</li>'; }).join("") +
    (files.length > 3 ? '<li><small>and ' + (files.length - 3) + ' more</small></li>' : '');
  return '<div class="bank-inbox"><p><b>' + escapeAttr(inboxMessage(files.length, where + " → " + INBOX_DIR)) + '.</b> Each one goes through the same rules as a file you choose, and moves to ' +
    INBOX_DIR + '/Imported once it\'s in.</p><ul>' + names + '</ul>' +
    '<button type="button" class="btn btn-sm btn-primary" data-inbox-next>' + (files.length === 1 ? "Review it" : "Review the oldest") + '</button></div>';
}

// Why that file couldn't be read, named rather than guessed.
//
// The old copy said "couldn't find a date column and an amount column" whatever was wrong, which is
// misleading for the common case: a file with Merchant/Spend/Notes has a perfectly good amount
// column and no date, and being told both are missing sends the reader looking for the wrong thing.
// Showing the row the app actually read is the fastest way to see the mismatch — faster than any
// rule about columns, because the reader recognises their own file.
function bankImportFailureHtml(){
  var d = parseDiagnosis(bankImport.parsed.columns);
  var first = bankImport.parsed.firstRow || [];
  var article = function(word){ return /^[aeiou]/i.test(word) ? "an " : "a "; };
  var missing = d.missing.length === 2
    ? "a date column or an amount column"
    : article(d.missing[0]) + d.missing[0] + " column";
  var found = !d.found.length ? ""
    : d.found.length === 1
      ? " It did find " + article(d.found[0]) + d.found[0] + " column."
      : " It did find " + d.found.slice(0, -1).join(", ") + " and " + d.found[d.found.length - 1] + " columns.";
  return '<p class="ledger-note bank-import-problem"><b>Couldn\'t find ' + missing + ' in that file.</b>' + found +
      ' Most banks\' "export as CSV" includes a date and an amount. A PDF statement works too — for an old statement, a closed account or a card that only gives PDFs.</p>' +
    (first.length
      ? '<p class="ledger-note bank-import-meta">The first row it read was: <code>' +
        first.map(function(c){ return escapeAttr(String(c).slice(0, 22)); }).join(" · ") + '</code></p>'
      : "") +
    bankImportHelpHtml();
}

// What this actually accepts. Always available, not only after something goes wrong — the panel
// otherwise says "export a CSV and drop it in here" and leaves the reader to find out by failing.
// A <details> so it costs nothing when it isn't wanted.
export function bankImportHelpHtml(){
  return '<details class="bank-import-help">' +
    '<summary>What this reads — no template needed</summary>' +
    '<p>Drop in whatever your bank exports. There is no template to fill in: unlike the CSV imports on the other pages, this one works out your bank\'s own layout.</p>' +
    '<ul>' +
      '<li><b>Columns</b> — it matches the wording banks use: <i>date, transaction date, processed date</i> · <i>description, transaction details, narrative, particulars, merchant, payee</i> · <i>amount, value</i>, or separate <i>debit/credit</i> (<i>withdrawal, money out</i> / <i>deposit, money in</i>).</li>' +
      '<li><b>No header row?</b> Fine — several banks export none. It works the columns out from the data instead.</li>' +
      '<li><b>Dates</b> are read as DD/MM unless the file proves otherwise. The next screen says which way it read them and lets you flip it.</li>' +
      '<li><b>Amounts</b> can be <code>$1,234.56</code>, <code>(1,234.56)</code> or <code>-1234.56</code>.</li>' +
      '<li><b>Re-importing</b> an overlapping range is expected — anything already logged is detected and skipped.</li>' +
      '<li><b>Other formats</b> — <b>OFX</b>, <b>QFX</b> and <b>QIF</b> (offered for Quicken, MYOB or Money) read the same way, and so does a <b>PDF</b> statement.</li>' +
    '</ul>' +
  '</details>' + exportStepsHtml();
}
// v3.169.0 (item 199): where the export button is. Written for anyone — no account details — and in
// "usually" terms, since banks rename their menus; the formats are what each says it offers. Exports
// live in web banking far more often than in the apps, which is the first thing worth knowing.
export var EXPORT_STEPS = [
  { bank: "CommBank", where: "NetBank on a computer → the account → its transactions → Export.", formats: "CSV, OFX, QIF" },
  { bank: "NAB", where: "Internet Banking → the account → Transaction history → Export.", formats: "CSV, QIF" },
  { bank: "ANZ", where: "Internet Banking on a computer → the account → transactions → Download. (The ANZ Plus app gives PDF statements.)", formats: "CSV and accounting-software formats" },
  { bank: "Westpac", where: "Online Banking → Overview → Exports and reports → Export CSV, QBO, QIF, OFX file.", formats: "CSV, OFX, QIF" },
  { bank: "Other banks, credit unions and card issuers", where: "Web banking rather than the app: open the account's transactions and look for Export or Download. If there's only a PDF statement, use that.", formats: "usually CSV; often OFX or QIF" }
];
export function exportStepsHtml(){
  return '<details class="bank-import-help bank-import-where">' +
    '<summary>Where\'s the export?</summary>' +
    '<p>Pick the longest date range it allows (two years is common), then choose CSV — or OFX, if it\'s offered: OFX says which way each amount went, so nothing is left to guess. Menu names change from time to time, so look for the nearest match.</p>' +
    '<dl class="bank-export-steps">' + EXPORT_STEPS.map(function(b){
      return '<div><dt>' + escapeAttr(b.bank) + ' <span>' + escapeAttr(b.formats) + '</span></dt><dd>' + escapeAttr(b.where) + '</dd></div>';
    }).join("") + '</dl>' +
  '</details>';
}

// The reasons rows were skipped. parseBankCsv has always collected these — row number and what
// went wrong — and the panel has always thrown them away and shown a bare count. "3 rows couldn't
// be read" is not something anyone can act on; "row 14: couldn't read \"Pending\" as a date" is.
// Capped at three, because a file whose every row fails does not need forty copies of one sentence.
function skippedReasonsHtml(){
  var errs = (bankImport.parsed.errors || []);
  if(!errs.length) return "";
  var shown = errs.slice(0, 3).map(function(e){
    return '<li>Row ' + e.row + ': ' + escapeAttr(e.reason) + '</li>';
  }).join("");
  var more = errs.length > 3 ? '<li>…and ' + (errs.length - 3) + ' more</li>' : "";
  return '<details class="bank-import-help bank-import-skipped">' +
    '<summary>Why ' + errs.length + ' row' + (errs.length === 1 ? " was" : "s were") + ' skipped</summary>' +
    '<ul>' + shown + more + '</ul>' +
    '<p>Skipped rows are usually a statement\'s own headings, a pending line with no date, or a total at the bottom — normally nothing you need.</p>' +
  '</details>';
}

// How the file itself was read, said plainly (roadmap item 269): a semicolon or tab
// delimiter, a non-UTF-8 encoding, and — for a PDF statement — the years assumed for
// dates printed without one. The year itself is correctable below; the rest is a
// statement of fact, so a file that read oddly says why instead of looking wrong.
function fileFactsHtml(){
  var facts = [];
  if(bankImport.delimiter === ";") facts.push("Read as semicolon-separated");
  else if(bankImport.delimiter === "\t") facts.push("Read as tab-separated");
  if(bankImport.encoding && bankImport.encoding !== "UTF-8"){
    facts.push("Read as " + bankImport.encoding + (bankImport.encodingGuessed ? " — guessed from the file's bytes, so check accented words look right" : ""));
  }
  var st = bankImport.statement;
  if(st && st.assumedYears){
    var years = Object.keys(st.assumedYears).sort();
    if(years.length > 1) facts.push("Dates without a year were read as " + years.join(" and "));
  }
  // Item 291: nothing in the file dates the statement, so the year is unknown —
  // said plainly here as well as in the year control below.
  if(st && st.yearUnknown && st.assumedYears) facts.push("The year is unknown — nothing in the file dates it");
  if(!facts.length) return "";
  return '<p class="ledger-note bank-import-meta">' + facts.map(escapeAttr).join(" · ") + '</p>';
}

function statementBaseYear(statement){
  return statement?.assumedYear ?? statement?.rows?.find(row => row.assumedYear != null)?.assumedYear;
}

function yearChoiceRequired(){
  return bankImport?.statement?.yearUnknown && statementBaseYear(bankImport.statement) != null && bankImport.yearAssumed == null;
}

// For an undated statement spanning December and January, anchor the first row
// and keep the relative year of each subsequent row.
function yearAssumedHtml(){
  var st = bankImport.statement;
  var base = statementBaseYear(st);
  if(base == null || (!st.yearUnknown && st.assumedYear == null)) return "";
  var unknown = yearChoiceRequired();
  var cur = unknown ? null : (bankImport.yearAssumed != null ? Number(bankImport.yearAssumed) : base);
  var n = st.assumedYears && st.assumedYears[String(base)] != null ? st.assumedYears[String(base)] : 0;
  const years = st.yearUnknown ? Array.from({ length: 201 }, (_, index) => 2100 - index) : [base - 1, base, base + 1];
  var opts = (unknown ? '<option value="" selected>Unknown — choose a year</option>' : "") +
    years.map(function(yy){
      return '<option value="' + yy + '"' + (yy === cur ? " selected" : "") + '>' + yy + '</option>';
    }).join("");
  return '<p class="ledger-note bank-import-meta"><label>' + (st.assumedYear == null ? "Year of the first statement row: " :
      unknown ? "Year for dates without one: " : "Dates without a year were read as ") +
    '<select class="field-control" data-bank-year aria-label="Year for dates without one">' + opts + '</select>' +
    (n ? ' (' + n + (n === 1 ? ' row' : ' rows') + ')' : '') + '</label></p>';
}

function bankImportHeaderHtml(s){
  var cov = bankImport.coverage;
  // Counted off the groups, not off summary.newSpend — the summary always excludes the possible
  // duplicates, so once they're opted in the two would disagree and the header would contradict
  // the button directly underneath it.
  var count = cov.total;
  var amount = bankImport.groups.reduce(function(sum, g){ return sum + g.total; }, 0);
  var range = s.firstDate && s.lastDate
    ? (s.firstDate === s.lastDate ? fmtDate(s.firstDate, { year: true }) : fmtDate(s.firstDate, { year: true }) + " → " + fmtDate(s.lastDate, { year: true }))
    : "";
  // The date order is stated and changeable rather than quietly assumed. It is the one decision in
  // this whole flow that can be wrong without looking wrong: 03/04 read the other way moves a third
  // of the file into the wrong months and every figure downstream moves with it.
  var orderLabel = s.dateOrder === "MDY" ? "MM/DD" : "DD/MM";
  var otherOrder = s.dateOrder === "MDY" ? "DMY" : "MDY";
  var acctOpts = '<option value="">— not sure —</option>' + (state.accounts || []).map(function(a){
    return '<option value="' + escapeAttr(a.name) + '"' + (a.name === bankImport.account ? " selected" : "") + '>' + escapeAttr(a.name) + '</option>';
  }).join("");
  var cb = bankImport.closing, acct = (state.accounts || []).find(function(a){ return a.name === bankImport.account; });
  var balLine = "";
  if(cb && acct){
    var owed = isOwedType(acct.type);
    var shown = owed ? Math.abs(cb.balance) : cb.balance;
    const recorded = accountBalance(acct);
    const now = recorded.balance;
    const earlier = canReviewBankBalance(acct) && recorded.date && recorded.date > cb.date;
    balLine = earlier ? '<p class="ledger-note">This statement closes before the latest balance in Accounts.</p>' :
      '<label class="bank-import-balance"><input type="checkbox" data-bank-setbalance' + (bankImport.setBalance ? " checked" : "") + '><span>Set ' + escapeAttr(acct.name) + '\'s ' + (owed ? "amount owed" : "balance") + ' to <b>' + fmtCurrency2.format(shown) + '</b>, the statement\'s closing balance on ' + escapeAttr(fmtDate(cb.date, { year: true })) +
      (now != null ? ' <small>(now ' + fmtCurrency2.format(now) + ')</small>' : '') + '</span></label>';
    if(canReviewBankBalance(acct)) balLine += '<p class="ledger-note bank-import-meta">The closing balance will be available in Monthly review.</p>';
  } else if(cb){
    balLine = '<p class="ledger-note bank-import-meta">The statement ends on a balance of ' + fmtCurrency2.format(cb.balance) + ' (' + escapeAttr(fmtDate(cb.date, { year: true })) + ') — pick its account above to record it.</p>';
  }
  const reviewLine = cardImportAccount() ? cardImportDatesHtml() : "";
  var acctLine = '<label class="bank-import-account"><span>This statement is for</span><select class="field-control" data-bank-account aria-label="Which account this statement is for">' + acctOpts + '</select></label>';
  return '<div class="bank-import-head">' + acctLine + reviewLine + balLine +
    '<p class="ledger-note" style="margin:0">' + (!count && bankImport.loan ? 'No spending in it.' : '<b>' + count + ' transaction' + (count === 1 ? "" : "s") + '</b> to import' +
      (amount > 0 ? ", " + fmtCurrency0.format(amount) + " in total" : "") + '.') +
      (s.duplicates ? " " + s.duplicates + " already logged." : "") +
      (s.skipped ? " " + s.skipped + " row" + (s.skipped === 1 ? "" : "s") + " couldn't be read." : "") +
    '</p>' +
    skippedReasonsHtml() +
    (range ? '<p class="ledger-note bank-import-meta">' + escapeAttr(range) + ' · dates read as <b>' + orderLabel + '</b> ' +
      '<button type="button" class="calc-hint-link" data-bank-date-order="' + otherOrder + '">read them the other way</button></p>' : "") +
    fileFactsHtml() + yearAssumedHtml() +
    (s.hasFutureDates ? '<p class="tax-cap-note warn" style="margin:8px 0 0">Some of these dates are months in the future, which is what a back-to-front date order looks like. Worth checking before you import.</p>' : "") +
    (cov.total ? '<p class="ledger-note bank-import-meta" data-bank-coverage>' + cov.placed + ' of ' + cov.total + ' placed automatically' +
      (cov.placed < cov.total ? ' — the rest are at the top, waiting on you.' : '.') + '</p>' : "") +
  '</div>';
}

// Unplaced merchants first and in bold, because they're the only thing on this screen that needs a
// decision. Everything else is there to be skimmed and confirmed.
function bankImportGroupsHtml(receiptReview){
  const billMatches = bankPurchaseBillMatches();
  var unplaced = bankImport.groups.filter(function(g){ return !groupIsPlaced(g); });
  var placed = bankImport.groups.filter(groupIsPlaced);
  var html = "";
  // The counts carry a hook because rows don't move between these two sections when answered (see
  // patchBankImportPanel) — so without patching the numbers, "Needs you (7)" would still say 7
  // after you'd dealt with two of them, which is worse than not showing a count at all.
  if(unplaced.length){
    html += '<h3 class="bank-import-subhead">Needs you (<span data-bank-count="unplaced">' + unplaced.length + '</span>)</h3>' +
      '<div class="m-card"><div class="m-rows">' + unplaced.map(g => groupRowHtml(g, billMatches, receiptReview)).join("") + '</div></div>';
  }
  if(placed.length){
    // Keep suggestions and possible matches visible. Only collapse routine
    // purchases that would already skip a second transaction review.
    const routine=new Set(placed.filter(g=>!g.transferHint && !g.choice.payment && !g.choice.repayment &&
      !purchaseBillHintHtml(g,billMatches) && g.rows.every(row=>followsEstablishedRule(row,g) &&
        !row.matched && !row.duplicate && !receiptReview.matches.has(row) && !importPropertyPayment(row))));
    if(routine.size<4) routine.clear();
    const groupList=groups=>'<div class="m-card"><div class="m-rows">'+groups.map(g=>groupRowHtml(g,billMatches,receiptReview)).join("")+'</div></div>';
    const visible=placed.filter(g=>!routine.has(g));
    html += '<h3 class="bank-import-subhead">Ready (<span data-bank-count="placed">' + placed.length + '</span>)</h3>' +
      (visible.length?groupList(visible):"")+
      (routine.size?'<details class="work-fold"><summary>Matched automatically · '+routine.size+' merchants</summary>'+groupList([...routine])+'</details>':"");
  }
  if(bankImport.creditGroups.length){
    html += '<h3 class="bank-import-subhead">Money in (' + bankImport.creditGroups.length + ')</h3>' +
      '<p class="ledger-note" style="margin:0 0 8px">Money that fits an income row — its amount or its words — is offered as that income received; anything else is left out unless you say otherwise. ' +
      'Put one on a budget line and it imports as a refund, reducing what you spent on that line.</p>' +
      '<div class="m-card"><div class="m-rows">' + bankImport.creditGroups.map(function(g){ return groupRowHtml(g); }).join("") + '</div></div>';
  }
  return html;
}

function groupRowHtml(g, billMatches, receiptReview){
  const billHint = g.isCredit ? "" : purchaseBillHintHtml(g, billMatches);
  const payment = bankImport.paymentMatches.get(g.key);
  const allRepayments = repaymentChoices(g, 0);
  const repaymentHintContent = repaymentHintHtml(g, repaymentHint(g, allRepayments));
  const groupAmount = repaymentGroupCents(g);
  const repaymentOptions = repaymentOptionsHtml(g, allRepayments.filter(choice => choice.amount >= groupAmount));
  var badge = g.source === "rule"
    ? '<span class="bank-import-badge is-rule" title="From a rule you taught this app on an earlier import">learned</span>'
    : g.source === "history" ? '<span class="bank-import-badge">Last 3 reviewed purchases</span>'
    : g.source === "name" ? '<span class="bank-import-badge" title="Matched to a budget line by name — worth a glance">guessed</span>'
    : g.source === "known" ? '<span class="bank-import-badge" title="A well-known business, filed where that kind of spending usually goes — worth a glance">known shop</span>'
    : g.source === "word" && g.word ? '<span class="bank-import-badge" title="Its description says what kind of place it was, so filed where that usually goes — worth a glance">guessed from “' + escapeAttr(g.word) + '”</span>' : "";
  if(g.tripId) badge = '<span class="bank-import-badge is-trip" title="On a trip\'s days — part of the trip unless you say no">on ' + escapeAttr(g.tripName) + '\'s days</span>';
  else if(g.choice.transferAccount) badge = '<span class="bank-import-badge is-transfer" title="Money moved between your own accounts — saved as a transfer, not spending or income">transfer</span>';
  else if(g.transferHint) badge = '<span class="bank-import-badge is-transfer" title="Reads like a transfer between your own accounts. If it is, pick the account under Transfer.">looks like a transfer</span>';
  else if(g.isCredit && g.source === "income" && g.choice.incomeTarget) badge = '<span class="bank-import-badge is-credit" title="Its amount or words fit this income row, so it is offered as that income received — worth a glance">matches ' + escapeAttr(g.matchLabel) + '</span>';
  else if(g.isCredit && g.source === "rule") badge = '<span class="bank-import-badge is-rule" title="Matched to an income line by a rule you taught this app on an earlier import">learned · money in</span>';
  else if(g.isCredit) badge = '<span class="bank-import-badge is-credit" title="Money in. Assign it to an income line to log it as received, or to a budget line to import it as a refund against that line.">money in</span>';
  var countLabel = g.rows.length === 1 ? "1 transaction" : g.rows.length + " transactions";
  const dates = g.rows[0].suggestion.budgetRouting ? g.rows.map(row=>row.date).sort() : [];
  const dateLabel = dates.length ? ' · ' + escapeAttr(fmtDate(dates[0]) + (dates.at(-1) === dates[0] ? "" : " – " + fmtDate(dates.at(-1)))) : "";
  var placed = groupIsPlaced(g);
  return '<div class="m-row bank-import-group' + (placed ? "" : " is-unplaced") + '" data-bank-group="' + escapeAttr(g.key) + '">' +
    '<div class="m-row-summary" style="cursor:default">' +
      '<div style="flex:1 1 auto; min-width:0">' +
        // v3.111.0: the merchant, with the bank's own text underneath.
        '<div class="m-row-name">' + escapeAttr(cleanMerchantName(g.label)) + badge + '</div>' +
        (cleanMerchantName(g.label) !== g.label ? '<div class="m-row-sub bank-import-raw">' + escapeAttr(g.label) + '</div>' : '') +
        '<div class="m-row-sub">' + countLabel + dateLabel + ' · ' + (g.isCredit ? "+" : "") + fmtCurrency2.format(g.total) + '</div>' +
      '</div>' +
    '</div>' +
    '<div class="bank-import-assign">' + repaymentHintContent + paymentHintHtml(g) +
      '<label class="bank-import-field"><span>Goes to</span>' +
        '<select class="bank-group-line field-control" data-bank-group="' + escapeAttr(g.key) + '">' +
          '<option value="">' + (g.isCredit ? "Don't import" : "Spending, not on a budget line") + '</option>' +
          (g.isCredit ? "" : '<option value="' + NEW_LINE_VALUE + '"' + (g.choice.newLine ? " selected" : "") + '>+ New line "' + escapeAttr(suggestedLineName(g.key)) + '"</option>') +
          (g.isCredit ? receivedOptgroupHtml(g) : "") +
          (payment ? '<option value="' + escapeAttr(payment.value) + '"' + (g.choice.payment === payment.value ? ' selected' : '') +
            '>' + escapeAttr(payment.what) + ' · planned payment</option>' : '') +
          (!g.isCredit ? '<optgroup label="Event budgets">' + availableEventBudgets(state).map(function(p){
            return '<option value="project:' + escapeAttr(p.id) + '"' + (g.choice.project === p.id && !g.choice.payment ? ' selected' : '') + '>' + escapeAttr(p.name) + '</option>';
          }).join("") + '</optgroup>' : "") +
          repaymentOptions + transferOptgroupHtml(g) +
          budgetLineOptgroupsHtml(g.choice.linkedExpenseId) +
        '</select>' +
      '</label>' +
      // November 2026: the category under "Goes to" as a line of text, its list a tap away — a line
      // sets it, so most rows never need it opened.
      '<details class="bank-import-cat"' + (catApplies(g) ? '' : ' hidden') + '>' +
        '<summary>' + categorySummaryHtml(g.choice.category) + '</summary>' +
        '<label class="bank-import-field"><span>Category</span>' +
          '<select class="bank-group-category field-control" data-bank-group="' + escapeAttr(g.key) + '">' +
            '<option value="">None</option>' +
            sortedCategories().map(function(c){
              return '<option value="' + escapeAttr(c) + '"' + (c === g.choice.category ? " selected" : "") + '>' + escapeAttr(c) + '</option>';
            }).join("") +
          '</select>' +
        '</label>' +
      '</details>' +
      newLineNoteHtml(g) +
      tripQuestionHtml(g) +
      '<div data-item-slot>'+importItemHtml(g)+'</div>' +
      (!g.isCredit && receiptReview.rows.size ? g.rows.map(row => receiptSlotHtml(row, receiptReview)).join("") : "") +
      (g.isCredit ? "" : '<div data-bank-purchase-hints' + (billHint ? "" : " hidden") + '>' + billHint + '</div>') +
      bankPropertyPaymentsHtml(g) +
    '</div>' +
  '</div>';
}

// Pay received or a transfer carries no category — only spending and a refund on a line do.
function catApplies(g){ return !(g.choice.repayment || g.choice.payment || g.choice.incomeTarget || g.choice.transferAccount); }
function categorySummaryHtml(category){
  return '<span data-bank-cat-text>Category: <b>' + escapeAttr(category || "none") + '</b></span><span class="bank-import-cat-change"><span aria-hidden="true">· </span>' + (category ? "Change" : "Set one") + '</span>';
}

// November 2026: a group on a trip's days asks — part of the trip? Yes (the default) keeps it on the trip's line and
// counts it to the trip; No puts back where it would have gone. Answered by the line it ends on: still the trip's line
// at Import is yes (commitBankImport).
function groupEvent(g){
  if(g.isCredit || g.isRefund || g.choice.payment || g.choice.repayment || g.choice.transferAccount) return null;
  const id=g.choice.project || (g.tripId && g.choice.linkedExpenseId===g.tripLineId && g.tripId);
  const event=id && eventBudget(state,id);
  return event?.items?.length && !event.archived ? event : null;
}

function validItemChoice(g,id){
  const event=groupEvent(g);
  return event && (id==="__general" || eventItem(event,id));
}

export function chooseImportItem(key,id){
  const g=findGroup(key);
  if(!g || (id && !validItemChoice(g,id))) return false;
  g.choice.itemId=id;
  g.source="chosen";
  return true;
}

function importItemHtml(g){
  const event=groupEvent(g);
  if(!event) return "";
  const row=g.rows.length===1 && g.rows[0];
  const hint=row && suggestedItem(state,event,{project:event.id,what:row.description,amount:row.amount,
    date:row.date,account:g.choice.account || bankImport.account,reviewed:false});
  const auto=event.autoItems===true;
  const fallback=auto && hint?.days>=3 ? "Auto · "+hint.item.name :
    auto && !row ? "Auto where eligible" : "Choose later";
  return '<label class="field-label">'+(row?"Event item":"Event item for all "+g.rows.length+" payments")+
    '<select class="field-control" data-bank-item="'+escapeAttr(g.key)+'"><option value="">'+escapeAttr(fallback)+'</option>'+
    '<option value="__general"'+(g.choice.itemId==="__general"?' selected':'')+'>General spending</option>'+
    event.items.map(item=>'<option value="'+escapeAttr(item.id)+'"'+(g.choice.itemId===item.id?' selected':'')+'>'+
      escapeAttr(item.name)+(hint?.item===item?' · Suggested':'')+'</option>').join("")+'</select></label>'+
    (hint && !g.choice.itemId && !(auto && hint.days>=3) ?
      '<button type="button" class="btn btn-sm" data-use-item="'+escapeAttr(hint.item.id)+'">Use '+escapeAttr(hint.item.name)+' · past purchases</button>':'');
}

function tripQuestionHtml(g){
  if(!g.tripId || g.choice.repayment || g.choice.payment) return "";
  var yes = g.choice.linkedExpenseId === g.tripLineId;
  return '<div class="bank-import-trip" role="group" aria-label="' + escapeAttr("Part of " + g.tripName + "?") + '" data-bank-trip="' + escapeAttr(g.key) + '">' +
    '<span>Part of ' + escapeAttr(g.tripName) + '?</span>' +
    '<button type="button" class="btn btn-sm' + (yes ? ' is-on' : '') + '" aria-pressed="' + yes + '" data-bank-trip-yes="' + escapeAttr(g.key) + '">Yes, the trip</button>' +
    '<button type="button" class="btn btn-sm' + (yes ? '' : ' is-on') + '" aria-pressed="' + !yes + '" data-bank-trip-no="' + escapeAttr(g.key) + '">No, not the trip</button></div>';
}
export function setBankImportGroupTrip(key, yes){
  var g = findGroup(key);
  if(!g || !g.tripId || g.choice.payment) return;
  delete g.choice.itemId;
  if(yes){
    g.choice.linkedExpenseId = g.tripLineId; g.choice.category = ""; g.choice.newLine = null; g.choice.transferAccount = "";
  } else {
    var pre = g.preTrip || {};
    g.choice.linkedExpenseId = pre.linkedExpenseId || null; g.choice.category = pre.category || ""; g.choice.newLine = null;
    if(pre.account) g.choice.account = pre.account;
  }
  g.source = "chosen";
}

// The amount on a created line is derived, not typed, so the screen shows its working — the user is
// about to plan against this figure, and "$138.70/mo" with no provenance is a number to distrust.
// A part-month import is called out rather than corrected for: inflating a real total to cover days
// the file doesn't contain would be inventing spending.
function newLineNoteHtml(g){
  if(!g.choice.newLine) return "";
  const rows = g.rows.filter(row => !importPropertyPayment(row)?.cost);
  if(!rows.length) return "";
  const proposal = rows.length === g.rows.length ? g.choice.newLine : proposedLineFor({ ...g, rows }, bankImport.parsed.rows);
  var b = proposal.basis;
  return '<p class="ledger-note bank-import-newline" data-bank-newline="' + escapeAttr(g.key) + '">Creates a budget line <b>' +
    escapeAttr(proposal.what) + '</b> at <b>' + fmtCurrency2.format(proposal.amount) + '/mo</b> — ' +
    b.transactions + ' transaction' + (b.transactions === 1 ? "" : "s") + ' totalling ' + fmtCurrency2.format(b.total) +
    ' over ' + b.months + ' month' + (b.months === 1 ? "" : "s") + ' of statement. Edit it on the Budget tab afterwards.</p>';
}

// Duplicates and credits are stated but not actionable: knowing 12 rows were already logged is
// what stops someone importing the same statement twice and then wondering why their spending
// doubled. Money in is named rather than silently dropped, because a refund landing in a spending
// import would otherwise look like the file lost rows.
function bankLoggedMatchesHtml(receiptReview){
  const rows = bankImport.possibleDuplicates;
  if(!rows.length) return "";
  const transactions = new Map(state.transactions.map(tx => [tx.id, tx]));
  const lines = loggableBudgetLineItems();
  const date = d => escapeAttr(fmtDate(d, { year:true }));
  const allocationHtml = match => match.parts?.length ? '<ul class="bank-split-allocations">' + match.parts.map(part => {
    const label = lines.find(line=>line.id===part.line)?.what || part.category || part.description || "One-off";
    return '<li><span>' + escapeAttr(label) + '</span><b>' + fmtCurrency2.format(Number(part.amount) || 0) + '</b></li>';
  }).join("") + '</ul>' : "";
  const cards = rows.map(row => {
    const action = bankMatchAction(row), target = existingMatchAction(row);
    const match = row.matched, tx = target === "match" ? transactions.get(match.id) : null;
    const name = match.splitGroup ? match.what || "Split purchase" : tx ? transactionDisplayName(tx, lines) : match.what || "Logged entry";
    const event = tx && eventBudget(state, tx.project || tx.trip);
    const receipts = (match.receipts || tx?.receipts || []).map(ref => '<button type="button" class="link-btn" data-rc-open="' + escapeAttr(ref.id) +
      '" aria-label="' + escapeAttr("Open receipt " + ref.name) + '">' + escapeAttr(ref.name) + '</button>').join("");
    const id = "bank-logged-match-" + row.row;
    const choice = (value, label) => '<button type="button" class="btn btn-sm" data-bank-match-choice="' + value +
      '" aria-pressed="' + (action === value) + '">' + label + '</button>';
    const existing = match.candidates ? '<b>Several purchases could match</b>' +
      match.candidates.map(candidate=>{
        const label=escapeAttr(candidate.what || "Logged purchase")+' · '+date(candidate.date)+' · '+fmtCurrency2.format(candidate.amount);
        if(!match.selectable) return '<p class="ledger-note">'+label+'</p>'+allocationHtml(candidate);
        const entry=transactions.get(candidate.id);
        const context=[entry?.account,lines.find(l=>l.id===entry?.linkedExpenseId)?.what || entry?.category,candidate.hasReceipt?"Receipt attached":""].filter(Boolean);
        const taken=rows.some(r=>r!==row && r.matched?.id===candidate.id);
        return '<button class="btn bank-candidate" type="button" data-bank-match-choice="match" data-purchase="'+escapeAttr(candidate.id)+
          '" aria-pressed="'+(match.id===candidate.id)+'"'+(taken?' disabled':'')+'>'+label+'<small>'+escapeAttr(context.join(" · "))+
          (taken?' · Already selected':'')+'</small></button>';
      }).join("") :
      '<b>' + escapeAttr(name) + '</b><span>' + date(match.date) + ' · ' + fmtCurrency2.format(match.amount) + '</span>' +
      allocationHtml(match) + (match.splitGroup && target === "skip" ? '<p class="ledger-note">The totals differ. Check the split amounts before matching.</p>' : '');
    return '<article class="bank-match-card" data-bank-match-row="' + row.row + '"><div class="bank-match-pair">' +
      '<div><span class="ledger-note">On statement</span><b id="' + id + '">' + escapeAttr(row.description || "Statement row") +
      '</b><span>' + date(row.date) + ' · ' + fmtCurrency2.format(row.amount) + '</span></div>' +
      '<div><span class="ledger-note">Already logged</span>' + existing + (event ? '<span class="ledger-note">' + escapeAttr(event.name) + '</span>' : '') +
      (receipts ? '<div class="bank-match-receipts">' + receipts + '</div>' : '') + '</div></div>' +
      (merchantConflict(row)?'<p class="ledger-note">Same amount, different names. Check the dates and shop before matching.</p>':'')+
      '<div class="bank-match-buttons" role="group" aria-labelledby="' + id + '">' +
      (match.selectable?"":choice(target, target === "match" ? (match.splitGroup ? "Match split purchase" : "Match existing purchase") : "Keep existing")) + choice("new", "Import as new") +
      '</div>' + (action === "match" && row.direction === "debit" ? receiptSlotHtml(row, receiptReview) : "") + '</article>';
  }).join("");
  return '<section class="bank-logged-matches" aria-labelledby="bankLoggedMatches"><h4 id="bankLoggedMatches">Possible matches · ' + rows.length +
    '</h4><p class="ledger-note">Matching keeps the receipt and budget links. For a split purchase, the allocations keep their amounts.</p>' +
    cards + '<div class="bank-match-buttons"><button type="button" class="btn btn-sm" data-bank-maybes="0">Match all</button>' +
    '<button type="button" class="btn btn-sm" data-bank-maybes="1">Import all debits as new</button></div></section>';
}

function bankImportAsideHtml(){
  var shortDate = function(d){ return escapeAttr(fmtDate(d, { year: true })); };
  var maybeNote = "";
  // v3.150.0: logged here, not on the statement.
  var strays = strayLogged();
  if(strays.length){
    var strayTotal = strays.reduce(function(t, x){ return t + (Number(x.amount) || 0); }, 0);
    maybeNote += '<div class="tax-cap-note warn bank-strays" style="margin:12px 0 0"><p style="margin:0">' + strays.length + (strays.length === 1 ? ' row' : ' rows') + ' (' + fmtCurrency2.format(strayTotal) + ') logged on ' + escapeAttr(bankImport.account) +
      ' between ' + shortDate(strays[0].date) + ' and ' + shortDate(strays[strays.length - 1].date) + (strays.length === 1 ? " isn't" : " aren't") + ' on this statement — posted later, paid another way, or logged twice?</p><ul class="bank-maybe-list">' +
      strays.slice(0, 12).map(function(t){
        return '<li><span>' + escapeAttr(transactionDisplayName(t, loggableBudgetLineItems()) || "(no description)") + ' · ' + shortDate(t.date) + '</span> <b>' + fmtCurrency2.format(Number(t.amount) || 0) + '</b> <button type="button" class="btn btn-sm btn-danger" data-bank-stray-del="' + escapeAttr(t.id) + '">Delete</button></li>';
      }).join("") + (strays.length > 12 ? '<li>…and ' + (strays.length - 12) + ' more</li>' : '') + '</ul></div>';
  }
  var bits = [];
  if(bankImport.duplicates.length){
    bits.push(bankImport.duplicates.length + " row" + (bankImport.duplicates.length === 1 ? " was" : "s were") +
      " already logged and will be skipped");
  }

  var errs = bankImport.parsed.errors;
  if(!bits.length && !errs.length) return maybeNote;
  return maybeNote + '<details class="tax-advanced bank-import-aside"><summary>What isn\'t being imported</summary>' +
    '<ul class="bank-import-aside-list">' +
      bits.map(function(b){ return "<li>" + escapeAttr(b) + "</li>"; }).join("") +
      errs.slice(0, 8).map(function(e){ return "<li>Row " + e.row + ": " + escapeAttr(e.reason) + "</li>"; }).join("") +
      (errs.length > 8 ? "<li>and " + (errs.length - 8) + " more</li>" : "") +
    '</ul></details>';
}

// What the Import button will actually create: every spending row, plus the rows from any money-in
// group the user has assigned. Counting only the spending groups meant a statement whose only new
// rows were refunds offered no button at all — the second import of a file, where the spending is
// all duplicates and the refund is the one thing left to do.
export function importableCount(){
  if(!bankImport) return 0;
  return bankImport.coverage.total + assignedCreditRowCount() + reconcilable().length + loanRowCount();
}
// Item 243: what a loan statement records on the loan — its new charges and a drawdown that moves when it settled.
function loanRowCount(){
  var lp = bankImport && bankImport.loan;
  if(!lp) return 0;
  return lp.charges.length + (lp.drawdown && lp.drawdown.date !== lp.settledWas ? 1 : 0);
}
function propertyLoans(){
  var out = [];
  (state.properties || []).forEach(function(p){ (p.loans || []).forEach(function(l){ if(l && l.id && !l.endedOn) out.push({ id: l.id, label: (l.what || "Loan") + ((state.properties || []).length > 1 ? " — " + (p.what || "Property") : "") }); }); });
  return out;
}
// Item 245: which loan a statement is for, when no loan account was picked — its account is made (or found) and linked.
export function useLoanForStatement(loanId){
  if(!bankImport) return;
  var name = loanAccountFor(loanId);
  if(!name) return;
  commit(["accounts"]);
  setStatementAccount(name);
}
function loanGuessHtml(){
  var loans = propertyLoans();
  return '<div class="tax-cap-note bank-loan-part" data-bank-loanguess><p style="margin:0"><b>This looks like a loan statement.</b> Which loan is it for? Its interest and fees then go on the loan, not into spending.</p>' +
    '<div class="bank-loan-pick">' + (loans.length > 1 ? '<select class="field-control" data-bank-loanpick-sel aria-label="Which loan this statement is for">' + loans.map(function(l){ return '<option value="' + escapeAttr(l.id) + '">' + escapeAttr(l.label) + '</option>'; }).join("") + '</select>'
      : '<input type="hidden" data-bank-loanpick-sel value="' + escapeAttr(loans[0].id) + '"><span>' + escapeAttr(loans[0].label) + '</span>') +
    '<button type="button" class="btn btn-sm btn-primary" data-bank-loanpick>Read it as this loan\'s</button></div></div>';
}
function loanPartHtml(){
  var lp = bankImport.loan;
  if(!lp) return bankImport.loanGuess ? loanGuessHtml() : "";
  var items = [];
  var sum = function(kind){ return lp.charges.filter(function(c){ return c.kind === kind; }); };
  var interest = sum("interest"), fees = sum("fee");
  var total = function(list){ return list.reduce(function(s, c){ return s + c.amount; }, 0); };
  var span = function(list){ var d = list.map(function(c){ return c.row.date; }).sort(); return d.length > 1 ? " (" + escapeAttr(fmtDate(d[0], { year: true })) + " → " + escapeAttr(fmtDate(d[d.length - 1], { year: true })) + ")" : d.length ? " (" + escapeAttr(fmtDate(d[0], { year: true })) + ")" : ""; };
  if(interest.length) items.push('<li><b>' + interest.length + ' interest charge' + (interest.length === 1 ? "" : "s") + '</b>, ' + fmtCurrency2.format(total(interest)) + span(interest) + ' — the interest the year so far and the tax return use, in place of the worked-out figure.</li>');
  if(fees.length) items.push('<li><b>' + fees.length + ' fee' + (fees.length === 1 ? "" : "s") + '</b>, ' + fmtCurrency2.format(total(fees)) + span(fees) + ' — deductible costs of the loan.</li>');
  if(lp.drawdown && lp.drawdown.date !== lp.settledWas) items.push('<li>Drawn down on <b>' + escapeAttr(fmtDate(lp.drawdown.date, { year: true })) + '</b> — becomes the loan\'s settled-on date' + (lp.settledWas ? ' (now ' + escapeAttr(fmtDate(lp.settledWas, { year: true })) + ')' : '') + ', so no interest is counted before it.</li>');
  if(lp.known) items.push('<li>' + lp.known + ' charge' + (lp.known === 1 ? " is" : "s are") + ' already recorded.</li>');
  if(lp.repayment) items.push('<li>The bank takes <b>' + fmtCurrency2.format(lp.repayment.amount) + ' ' + lp.repayment.freq.toLowerCase() + '</b>. Repayments below are transfers into the loan; ones already logged are matched.</li>');
  if(!items.length) items.push('<li>No interest, fees or drawdown in this statement.</li>');
  return '<div class="tax-cap-note bank-loan-part" data-bank-loan><p style="margin:0"><b>Loan statement for ' + escapeAttr(lp.label) + '.</b> Recorded on the loan, not as spending:</p><ul>' + items.join("") + '</ul></div>';
}
// v3.150.0: what's logged on the statement's account, inside the dates the statement covers, that
// nothing on the statement accounts for — a purchase that posted later, one paid another way, one
// logged twice. Named after an import so a gap points at rows, not a sum. Spending only (refunds
// and transfers are matched elsewhere); a statement for no account names none.
export function strayLogged(){
  if(!bankImport || !bankImport.account) return [];
  var rows = bankImport.parsed.rows || [];
  if(!rows.length) return [];
  var dates = rows.map(function(r){ return r.date; }).sort();
  var from = dates[0], to = dates[dates.length - 1];
  var seen = {};
  // Imported as new instead, a possible match stays a separate row — and then it is one of these.
  rows.forEach(function(r){
    if(r.duplicateOf) seen[r.duplicateOf] = true;
    for(const id of r.duplicateSplitPartIds || []) seen[id] = true;
  });
  for(const row of bankImport.possibleDuplicates){
    if(row.matched?.id && bankMatchAction(row) !== "new"){
      for(const id of row.matched.partIds || [row.matched.id]) seen[id] = true;
    }
  }
  return state.transactions.filter(function(t){
    return t.account === bankImport.account && t.date >= from && t.date <= to && (Number(t.amount) || 0) > 0 && !seen[t.id] && !t.bankWhat;
  }).sort(function(a, b){ return a.date < b.date ? -1 : 1; });
}
// v3.150.0: possible duplicates to match to what was logged by hand (when not imported as new).
function reconcilable(){
  return bankImport?.possibleDuplicates.filter(row => bankMatchAction(row) === "match" &&
    state.transactions.some(tx => tx.id === row.matched.id)) ?? [];
}
function assignedCreditRowCount(){
  return bankImport.creditGroups.reduce(function(n, g){
    return n + (groupIsPlaced(g) ? g.rows.length : 0);
  }, 0);
}
function reviewedStatementAccount(){
  const account = (state.accounts || []).find(row => row.name === bankImport.account);
  return bankImport.closing && canReviewBankBalance(account) ? account : null;
}
function cardImportAccount(){
  return (state.accounts || []).find(row => row.name === bankImport.account && row.type === "credit" && row.id);
}
function printedCardPeriod(){
  return bankImport.statement?.cardPeriod ?? bankImport.statement?.cardCycle;
}
function reviewedCardStatement(){
  const parsed = bankImport.statement;
  const account = cardImportAccount();
  const printed = printedCardPeriod();
  const period = bankImport.cardPeriod ?? printed;
  if(!account || !validCardPeriod(period)) return null;
  const verified = parsed?.cardCycle && period.start === parsed.cardCycle.start && period.end === parsed.cardCycle.end &&
    !bankImport.parsed.errors.length && bankImport.yearAssumed === parsed.assumedYear;
  const statement = verified ? cardStatementSnapshot(period, bankImport.parsed.rows) : { ...period, entries:null };
  if(!printed || period.start !== printed.start || period.end !== printed.end) statement.manualDates = true;
  const repayment = readRepaymentPlan(account, period);
  if(repayment.enabled && repaymentIsValid(repayment, period.end)){
    statement.repayment = { due:repayment.due, amount:Number(repayment.amount), accountId:repayment.accountId };
  }
  return { account, statement };
}
function cardImportSummary(card){
  if(!card) return "";
  return '<strong>Monthly review</strong> · ' + escapeAttr(fmtDate(card.start)) + ' – ' + escapeAttr(fmtDate(card.end)) + ' · ' +
    (card.entries ? fmtCurrency2.format(cardStatementTotal(card)) + ' in charges after refunds. Card repayments are separate.' :
      'Dates ready to save. Enter the statement total in Monthly review.');
}
function readRepaymentPlan(account, period){
  const edited = bankImport.cardRepayment;
  if(edited?.cardId === account.id) return edited;
  const saved = period?.end && cardStatementsInMonth(state, period.end.slice(0, 7), account.id).find(row => row.end === period.end)?.repayment;
  if(saved) return { ...saved, enabled:true, cardId:account.id };
  const read = bankImport.statement?.cardRepayment;
  const payer = cardFundingAccounts(state.accounts).find(row => row.name === account.autoPayFrom);
  const amount = payer && read?.balance != null ? read.balance : "";
  return { cardId:account.id, due:read?.due || "", amount, accountId:payer?.id || "",
    enabled:!!payer && amount !== "" && !!read?.due && read.due >= localDateStr() };
}
function repaymentIsValid(plan, end){
  return String(plan.amount).trim() !== "" &&
    validStatementRepayment({ ...plan, amount:Number(plan.amount) }, end) &&
    (Number(plan.amount) === 0 || cardFundingAccounts(state.accounts).some(account => account.id === plan.accountId));
}
function cardRepaymentHtml(account, period){
  const plan = readRepaymentPlan(account, period);
  const read = bankImport.statement?.cardRepayment;
  const printed = [
    read?.balance != null ? "Statement balance " + fmtCurrency2.format(read.balance) : "",
    read?.minimum != null ? "Minimum payment " + fmtCurrency2.format(read.minimum) : ""
  ].filter(Boolean).join(" · ");
  const choices = cardFundingAccounts(state.accounts).map(row => '<option value="' + escapeAttr(row.id) + '"' +
    (row.id === plan.accountId ? ' selected' : '') + '>' + escapeAttr(row.name) + '</option>').join("");
  return '<details class="bank-import-meta" data-bank-repayment' + (read?.due || plan.enabled ? ' open' : '') +
    '><summary>Statement repayment</summary>' + (printed ? '<p class="ledger-note">' + printed + '</p>' : '') +
    '<label class="bank-import-balance"><input type="checkbox" data-bank-repayment-field="enabled"' + (plan.enabled ? ' checked' : '') +
    '> Use this payment in cash forecasts</label><div class="fgrid">' +
    '<label>Payment due<input type="date" class="field-control" data-bank-repayment-field="due" value="' + escapeAttr(plan.due) + '"></label>' +
    '<label>Planned payment ($)<input type="number" min="0" step="0.01" class="field-control" data-bank-repayment-field="amount" value="' +
    escapeAttr(plan.amount) + '"></label><label>Pay from<select class="field-control" data-bank-repayment-field="accountId">' +
    '<option value="">Choose an account</option>' + choices + '</select></label></div>' +
    '<p class="ledger-note">Confirm the amount you intend to pay. Logged repayments from this account reduce what’s still due.</p></details>';
}
export function setBankCardRepayment(field, value){
  const account = bankImport && cardImportAccount();
  if(!account || !["enabled", "due", "amount", "accountId"].includes(field)) return;
  bankImport.cardRepayment = { ...readRepaymentPlan(account, bankImport.cardPeriod ?? printedCardPeriod()), [field]:value };
}
function cardImportDatesHtml(){
  const current = bankImport.cardPeriod ?? printedCardPeriod();
  const card = reviewedCardStatement()?.statement;
  return '<p class="ledger-note bank-import-meta" data-bank-card-cycle' + (card ? '' : ' hidden') +
    '>' + cardImportSummary(card) + '</p><details class="bank-import-meta"' + (card && !bankImport.cardPeriod ? '' : ' open') +
    '><summary>' + (card ? 'Check or change statement dates' : 'Enter statement dates') + '</summary>' +
    '<p class="ledger-note">Use the start and end dates printed on the statement.</p><div class="fgrid">' +
    '<label>Statement start<input type="date" class="field-control" data-bank-cycle-date="start" value="' + escapeAttr(current?.start || "") + '"></label>' +
    '<label>Statement end<input type="date" class="field-control" data-bank-cycle-date="end" value="' + escapeAttr(current?.end || "") + '"></label></div></details>' + cardRepaymentHtml(cardImportAccount(), current);
}
export function setBankCardPeriod(field, value){
  if(!bankImport || !cardImportAccount() || !["start", "end"].includes(field)) return;
  const printed = printedCardPeriod();
  const edited = { ...(bankImport.cardPeriod ?? printed), [field]:value };
  bankImport.cardPeriod = printed || edited.start || edited.end ? edited : null;
  const card = reviewedCardStatement()?.statement;
  const summary = document.querySelector("#bankImportPanel [data-bank-card-cycle]");
  if(summary){
    summary.innerHTML = cardImportSummary(card);
    summary.hidden = !card;
  }
  const actions = document.querySelector("#bankImportPanel .bank-import-actions");
  // Preserve the click target when the date input loses focus to Import.
  if(actions && !importableCount() && !bankImport.possibleDuplicates.length) actions.outerHTML = bankImportActionsHtml(true);
}
function followsEstablishedRule(row,g){
  const s=row.suggestion;
  if(s?.repeat && s.source==="history") return !g.tripId && !g.choice.project && !g.choice.transferAccount &&
    !g.isRefund && !row.possibleDuplicate && !row.matched && !row.duplicate && g.choice.account===s.account &&
    s.linkedExpenseId===g.choice.linkedExpenseId && s.category===g.choice.category;
  return !!(s?.source==="rule" && s.ruleId && s.linkedExpenseId && s.linkedExpenseId===g.choice.linkedExpenseId &&
    !g.tripId && !g.choice.project && !g.choice.transferAccount && !g.isRefund && !row.possibleDuplicate && !s.budgetRouting);
}

function bankImportActionsHtml(canImport){
  var n = canImport ? importableCount() : 0, loanN = canImport ? loanRowCount() : 0, txN = n - loanN;
  // Item 243: what goes on the loan is said apart from the transactions.
  const card = canImport && reviewedCardStatement();
  var label = !n ? (card ? "Save card statement" : "Save statement balance") : !loanN ? "Import " + n + " transaction" + (n === 1 ? "" : "s")
    : txN ? "Import " + txN + " transaction" + (txN === 1 ? "" : "s") + " + " + loanN + " for the loan"
    : "Record " + loanN + " on the loan";
  const pending = bankImport.possibleDuplicates.filter(row => bankMatchAction(row) === null).length;
  const splitPending = bankImport.possibleDuplicates.some(row=>(row.matched?.splitReview || merchantConflict(row)) && bankMatchAction(row)===null);
  const routine=canImport ? bankImport.groups.reduce((count,g)=>count+g.rows.filter(row=>followsEstablishedRule(row,g)).length,0) : 0;
  return '<div class="bank-import-actions">' +
    (routine ? '<p class="ledger-note">'+routine+' covered by existing rules or three identical reviewed purchases. These skip the second review and stay editable in Transactions.</p>' : '') +
    (canImport && bankImport.reviewSavedPdfDates
      ? '<p class="ledger-note">This saved PDF review has no year information. Check the dates shown or reopen the original PDF to change them.</p>' +
        '<button type="button" class="btn btn-sm" data-bank-confirm-dates>Confirm these dates</button>' : "") +
    (pending ? '<p class="ledger-note bank-match-pending" role="status">Review ' + pending +
      (splitPending ? (pending === 1 ? ' possible purchase match' : ' possible purchase matches') :
        (pending === 1 ? ' possible receipt match' : ' possible receipt matches')) + ' before importing.</p>' : '') +
    (canImport && (n || pending || card || reviewedStatementAccount()) ? '<button type="button" class="btn btn-sm btn-primary" id="bankImportConfirmBtn"' +
      (pending || yearChoiceRequired() || bankImport.reviewSavedPdfDates ? ' disabled' : '') + '>' + (pending && !n ? "Import statement" : label) + '</button>' : "") +
    (canImport && bankImport.rawRows ? '<button type="button" class="btn btn-sm" data-bank-draft-save>Save review for later</button>' : '') +
    '<button type="button" class="btn btn-sm btn-ghost" id="bankImportCancelBtn">Cancel</button>' +
  '</div>';
}

function groupLineValue(choice){
  if(choice.payment) return choice.payment;
  if(choice.repayment) return choice.repayment;
  if(choice.project) return "project:" + choice.project;
  if(choice.incomeTarget) return RECEIVED_PREFIX + choice.incomeTarget;
  if(choice.transferAccount) return TRANSFER_PREFIX + (choice.newAccount ? NEW_ACCOUNT_MARK + choice.newAccount : choice.transferAccount);
  return choice.newLine ? NEW_LINE_VALUE : choice.linkedExpenseId || "";
}

// Updates one group's badge and the panel's counts after the user assigns it, without rebuilding
// the list. A full re-render would move that row out of "Needs you" and into "Ready" the instant it
// was answered — reordering the list under the finger that just answered it, which on a phone is
// how a long review gets abandoned. The row stays put; only what it says about itself changes.
export function patchBankImportPanel(groupKey){
  if(!bankImport) return;
  var panel = document.getElementById("bankImportPanel");
  if(!panel) return;
  patchBankReceiptChoices(panel, bankReceiptReview());
  const billMatches = bankPurchaseBillMatches();
  for(const slot of panel.querySelectorAll("[data-bank-purchase-hints]")){
    const group = findGroup(slot.closest(".bank-import-group").dataset.bankGroup);
    const html = purchaseBillHintHtml(group, billMatches);
    if(slot.innerHTML !== html) slot.innerHTML = html;
    slot.hidden = !html;
  }
  var g = findGroup(groupKey);
  var row = panel.querySelector('.bank-import-group[data-bank-group="' + cssEscape(groupKey) + '"]');
  if(g && row){
    var nameEl = row.querySelector(".m-row-name");
    var badge = nameEl && nameEl.querySelector(".bank-import-badge");
    var placed = groupIsPlaced(g);
    if(badge) badge.remove();
    if(placed){
      var span = document.createElement("span");
      span.className = "bank-import-badge is-rule";
      span.textContent = "set";
      span.title = g.rows.some(importPropertyPayment) ? "Purchase cost links are for this statement only" :
        g.choice.repayment || g.choice.project ? "Assigned to an event for this statement" : "You set this one — it'll be remembered for next time";
      if(nameEl) nameEl.appendChild(span);
    }
    row.classList.toggle("is-unplaced", !placed);
    // Keep the dropdown and repayment hint in sync when a button changes the assignment.
    var lineSel = row.querySelector(".bank-group-line");
    if(lineSel) lineSel.value = groupLineValue(g.choice);
    const hint = row.querySelector("[data-bank-repayment-hint]");
    const hintHtml = g.isCredit ? repaymentHintHtml(g, repaymentHint(g, repaymentChoices(g, 0))) : "";
    if(hint) hint.outerHTML = hintHtml;
    else if(hintHtml) row.querySelector(".bank-import-assign")?.insertAdjacentHTML("afterbegin", hintHtml);
    const paymentHint = row.querySelector("[data-bank-payment-hint]");
    if(paymentHint) paymentHint.outerHTML = paymentHintHtml(g);
    const slot=row.querySelector("[data-item-slot]");
    if(slot) slot.innerHTML=importItemHtml(g);
    var tripQ = row.querySelector(".bank-import-trip");
    if(tripQ) tripQ.hidden = !!g.choice.payment;
    if(tripQ && !tripQ.hidden) tripQ.outerHTML = tripQuestionHtml(g);
    // A line brings its category: the line of text and the list follow it.
    var catSel = row.querySelector(".bank-group-category");
    if(catSel && catSel.value !== (g.choice.category || "")) catSel.value = g.choice.category || "";
    var catFold = row.querySelector(".bank-import-cat");
    if(catFold) catFold.hidden = !catApplies(g);
    var catSum = row.querySelector(".bank-import-cat > summary");
    if(catSum) catSum.innerHTML = categorySummaryHtml(g.choice.category);
    // The created-line note lives in groupRowHtml, which only runs on a full render — so without
    // patching it here, picking "+ New line" showed no sign of what it was about to create. The
    // amount on that line is derived rather than typed; showing its working is the point.
    var existingNote = row.querySelector("[data-bank-newline]");
    if(existingNote) existingNote.remove();
    var noteHtml = newLineNoteHtml(g);
    var assign = row.querySelector(".bank-import-assign");
    if(noteHtml && assign) assign.insertAdjacentHTML("beforeend", noteHtml);
  }
  var cov = bankImport.coverage;
  var covEl = panel.querySelector("[data-bank-coverage]");
  if(covEl) covEl.textContent = cov.placed + " of " + cov.total + " ready" + (cov.placed < cov.total ? " — the rest are waiting on you." : ".");
  // The two section counts, recomputed off the live choices rather than off which section a row
  // happens to be sitting in — rows stay put, so the section is no longer the source of truth.
  var stillUnplaced = bankImport.groups.filter(function(x){ return !groupIsPlaced(x); }).length;
  var unplacedEl = panel.querySelector('[data-bank-count="unplaced"]');
  if(unplacedEl) unplacedEl.textContent = stillUnplaced;
  var placedEl = panel.querySelector('[data-bank-count="placed"]');
  if(placedEl) placedEl.textContent = bankImport.groups.length - stillUnplaced;
  // Rebuilt rather than relabelled: assigning the first money-in group can take the count from 0,
  // where no button was rendered at all, to 1.
  var actions = panel.querySelector(".bank-import-actions");
  if(actions) actions.outerHTML = bankImportActionsHtml(true);
}
// document.querySelector needs the merchant key escaped: it's derived from a bank's free text and
// can legitimately contain characters that mean something in a selector.
function cssEscape(s){
  if(window.CSS && window.CSS.escape) return window.CSS.escape(s);
  return String(s).replace(/["\\]/g, "\\$&");
}

// ---------------- Commit ----------------
const BANK_IMPORT_KEYS = ["transactions", "incomeLog", "transfers", "importRules", "shared", "accounts", "assets", "debts", "properties", "monthReviews", "purchases"];

function returnBankReceipts(moves){
  if(!moves.length) return false;
  const inbox = state.receiptInbox;
  const live = new Set(state.transactions);
  let restored = false;
  for(const { entry, index, transaction } of moves.slice().reverse()){
    if(!live.has(transaction) || !detachReceipt(transaction, entry.id)) continue;
    if(!inbox.some(row => row.id === entry.id)) inbox.splice(index, 0, entry);
    restored = true;
  }
  return restored;
}

// Returns observed save success and the created ids. Only a saved result completes the source
// and offers Undo; a rejected save stays available for recovery without another confirmation.
export function commitBankImport(inboxSource){
  if(!bankImport || bankImport.saveFailed) return { saved: false, ids: [], learned: 0, lineIds: [], linesCreated: 0 };
  if(yearChoiceRequired()) return { saved:false, problem:"Choose a statement year before importing." };
  if(bankImport.reviewSavedPdfDates) return { saved:false, problem:"Confirm the dates shown before importing." };
  if(cardImportAccount() && bankImport.cardPeriod && !validCardPeriod(bankImport.cardPeriod)){
    return { saved:false, problem:"Enter the statement’s start and end dates in order before importing." };
  }
  const selectedCard = cardImportAccount();
  if(selectedCard){
    const period = bankImport.cardPeriod ?? printedCardPeriod();
    const repayment = readRepaymentPlan(selectedCard, period);
    if(repayment.enabled && (!validCardPeriod(period) || !repaymentIsValid(repayment, period.end))){
      return { saved:false, problem:"Confirm the statement dates, payment amount, due date and paying account before importing." };
    }
  }
  const propertyRows = [], staleBillMatches = [];
  let staleBuyingMatch = false;
  let staleInstalment = false;
  const billMatches = bankPurchaseBillMatches();
  for(const g of bankImport.groups){
    for(const row of g.rows){
      const choice = importPropertyPayment(row);
      if(!choice) continue;
      if(choice.suggested && !samePurchaseBill(choice, billMatches.get(row.row))){
        staleBillMatches.push(paymentRowKey(row));
        staleBuyingMatch ||= !!choice.buyingBasis;
        staleInstalment ||= !!choice.instalmentId;
        continue;
      }
      const target = propertyPaymentTarget(state, choice.id, choice.cost, true);
      if(!target) return { saved:false, problem:"Choose a valid purchase cost for each property payment, or clear its property." };
      if(choice.instalmentId) target.instalmentId = choice.instalmentId;
      propertyRows.push({ row, target });
    }
  }
  if(staleBillMatches.length){
    for(const key of staleBillMatches) bankImport.propertyPayments.delete(key);
    refreshPlannedPaymentMatches();
    bankImport.coverage = coverageOfGroups(bankImport.groups);
    const changed = staleInstalment ? "An instalment match changed." : staleBuyingMatch ? "A Buying cost match changed." : "A purchase bill match changed.";
    return { saved:false, problem:changed + " Review the debit before importing." };
  }
  const selectedReceipts = new Map(), usedReceipts = new Set();
  const receiptReview = bankReceiptReview();
  let receiptChanged = false;
  for(const [key, id] of bankImport.receiptSelections){
    const row = receiptReview.rows.get(key);
    const entry = receiptReview.matches.get(row)?.find(match => match.id === id);
    if(!entry || usedReceipts.has(id)){
      bankImport.receiptSelections.delete(key);
      receiptChanged = true;
      continue;
    }
    usedReceipts.add(id);
    selectedReceipts.set(row, entry);
  }
  const parsed = parseStatement(bankImport.rawRows, bankImport.account, bankImport.parsed.dateOrder);
  const matchSnapshot = review => JSON.stringify(review.rows.map(row => [row.duplicate, row.duplicateOf, row.duplicateSplitPartIds, matchTargetKey(row)]));
  if(receiptChanged || matchSnapshot(parsed) !== matchSnapshot(bankImport.parsed)){
    rebuildReview(parsed);
    return { saved:false, problem:receiptChanged ? "A receipt match changed. Review the debit before importing. Unfiled receipts are in Needs filing." :
      "A logged purchase match changed. Review the statement before importing." };
  }
  if(bankImport.possibleDuplicates.some(row => bankMatchAction(row) === null)){
    if(bankImport.possibleDuplicates.some(row=>row.matched?.selectable && !bankMatchAction(row))) return {saved:false,problem:"Choose a logged purchase or import as new."};
    const splitPending = bankImport.possibleDuplicates.some(row=>row.matched?.splitReview && bankMatchAction(row) === null);
    if(bankImport.possibleDuplicates.some(row=>merchantConflict(row) && bankMatchAction(row)===null)){
      return { saved:false, problem:"Review the different merchant names before importing." };
    }
    return { saved:false, problem:splitPending ? "Review the split purchases before importing." : "Review the possible receipt matches before importing." };
  }
  const debits = otherDebitGroups();
  const groups = debits.concat(bankImport.creditGroups);
  if(groups.some(g=>g.choice.itemId && !validItemChoice(g,g.choice.itemId))){
    return {saved:false,problem:"An event item changed. Choose the item again before importing."};
  }
  // Check every group before writing anything. Multiple groups may be assigned
  // to the same balance and their combined amount must still fit.
  const paymentChoices = plannedPaymentMatches();
  if(bankImport.groups.some(group => group.choice.payment && group.choice.payment !== paymentChoices.get(group.key)?.value)){
    refreshPlannedPaymentMatches();
    return { saved:false, problem:"A planned payment changed. Review the event matches before importing." };
  }
  const chosenRepayments = groups.filter(g => g.choice.repayment);
  const remaining = new Map();
  const repayments = [];
  for(const g of chosenRepayments){
    const match = repaymentChoices(g).find(choice => choice.value === g.choice.repayment);
    const amount = repaymentGroupCents(g);
    if(!match || amount > (remaining.get(match.value) ?? match.amount)){
      return { saved:false, problem:"Review the event repayments. The selected amounts exceed what’s still owed." };
    }
    remaining.set(match.value, (remaining.get(match.value) ?? match.amount) - amount);
    repayments.push({ g, match });
  }
  // commit() reports touched keys; only onSaved certifies that persistence succeeded.
  if(!watchingBankSaves){
    onSaved(function(){
      bankSaveRevision++;
      if(bankImport && bankImport.saveFailed) keepUi(renderBankImportPanel);
    });
    watchingBankSaves = true;
  }
  let autoAssigned=0;
  var created = [];
  const inbox = state.receiptInbox;
  const receiptMoves = [];
  function fileSelectedReceipt(row, transaction){
    const entry = selectedReceipts.get(row);
    if(!entry) return;
    const index = inbox.indexOf(entry);
    if(index < 0) return;
    attachReceipt(transaction, entry.receipts[0]);
    inbox.splice(index, 1);
    receiptMoves.push({ entry, index, transaction });
  }
  const statementCard = cardImportAccount();
  function storeTransaction(t, row){
    if(statementCard) setRowAccount(t, "account", statementCard.id);
    if(applyImportItem(state,t)) autoAssigned++;
    state.transactions.push(t);
    created.push(t.id);
    fileSelectedReceipt(row, t);
  }
  var createdLineIds = [];
  var learned = 0;
  // Money-in groups the user assigned to a budget line are refunds, and import as negative
  // transactions against it. An unassigned one is skipped, which is the default and the safe
  // reading — importing salary as negative spending would wreck every figure on the page.
  var receivedIds = [];
  bankImport.creditGroups.filter(function(g){ return !!g.choice.incomeTarget; }).forEach(function(g){
    g.rows.forEach(function(row){
      var rec = logIncomeReceived({ target: g.choice.incomeTarget, amount: row.amount, date: row.date, what: row.description || "", account: g.choice.account || bankImport.account || "" });
      if(rec) receivedIds.push(rec.id);
    });
    // Next month's credit from the same payer is placed without asking (v3.49.0).
    var before = state.importRules.length;
    learnRule(state.importRules, g.label, { incomeTarget: g.choice.incomeTarget, account: g.choice.account || "" }, function(){ return genId("rule"); });
    if(state.importRules.length > before) learned++;
  });
  // Transfers between your own accounts (v3.64.0): one transfer per row, out of the statement's
  // account for money out, into it for money in. Never spending, never income.
  var transferIds = [], accountIds = [];
  var stAcct = bankImport.account || "";
  const propertyUndos = [];
  for(const { row, target } of propertyRows){
    const t = { id:genId("t"), date:row.date, amount:row.amount, what:row.description || "", account:stAcct, category:"", reviewed:false };
    propertyUndos.push(recordPropertyPayment(t, target));
    storeTransaction(t, row);
  }
  for(const { g, match } of repayments){
    // The validated bank rows are independent cash movements. Do not learn
    // an import rule from a one-off repayment.
    g.rows.forEach(row => {
      const rec = recordRepayment(state, match.eventId, { ...match, amount:row.amount, date:row.date,
        account:stAcct, what:row.description, bankRow:true }, genId("repay"), null, true);
      if(rec) transferIds.push(rec.id);
    });
  }
  // Accounts a transfer named that weren't in the app yet (chosen as "A new account: …"), made before their transfers.
  groups.forEach(function(g){
    var nm = g.choice.newAccount;
    if(!nm || (state.accounts || []).some(function(a){ return a.name === nm; })) return;
    accountIds.push(addTransferAccount(state, nm));
  });
  groups.filter(function(g){ return !!g.choice.transferAccount; }).forEach(function(g){
    g.rows.forEach(function(row){
      var rec = addTransfer({ date: row.date, amount: row.amount, what: row.description || "",
        from: g.isCredit ? g.choice.transferAccount : stAcct, to: g.isCredit ? stAcct : g.choice.transferAccount });
      transferIds.push(rec.id);
    });
    var before = state.importRules.length;
    learnRule(state.importRules, g.label, { transferAccount: g.choice.transferAccount, transferDirection: g.isCredit ? "credit" : "debit" }, function(){ return genId("rule"); });
    if(state.importRules.length > before) learned++;
  });
  var refundGroups = bankImport.creditGroups.filter(function(g){ return !g.choice.repayment && !g.choice.transferAccount && !g.choice.incomeTarget && (!!g.choice.linkedExpenseId || !!(g.choice.category || "").trim()); });
  refundGroups.forEach(function(g){ g.isRefund = true; });
  debits.filter(function(g){ return !g.choice.repayment && !g.choice.transferAccount; }).concat(refundGroups).forEach(function(g){
    // Staged budget lines become real here and nowhere earlier — see NEW_LINE_VALUE. Created
    // before the transactions below so they have an id to link to, and pushed onto state.shared
    // with an explicit id rather than waiting for migrateState to backfill one on the next load,
    // which would be far too late for the rows about to reference it.
    if(g.choice.newLine){
      var line = {
        id: genId("exp"),
        what: g.choice.newLine.what,
        classification: g.choice.newLine.classification || "Needs",
        category: g.choice.newLine.category || "",
        account: g.choice.account || "",
        amount: g.choice.newLine.amount,
        freq: g.choice.newLine.freq || "Monthly",
        irregular: false,
        dueMonth: null
      };
      state.shared.push(line);
      createdLineIds.push(line.id);
      g.choice.linkedExpenseId = line.id;
      g.choice.newLine = null;
    }
    g.rows.forEach(function(row){
      var t = {
        id: genId("t"),
        date: row.date,
        // Negative for a refund: money coming back reduces what this budget line cost you.
        amount: g.isRefund ? -row.amount : row.amount,
        // The bank's own description is kept as the transaction's `what`. A linked transaction
        // normally leaves this blank and shows its budget line's name, but here it's the only
        // record of which of eight Grocermart trips this row was — and it's what makes a re-import
        // recognise this row as a duplicate.
        what: row.description || "",
        linkedExpenseId: g.choice.linkedExpenseId || null,
        account: g.choice.account || bankImport.account || "",
        category: g.choice.linkedExpenseId && !(row.suggestion.budgetRouting && row.suggestion.linkedExpenseId === g.choice.linkedExpenseId)
          ? "" : (g.choice.category || ""),
        reviewed: followsEstablishedRule(row,g)
      };
      // November 2026: on a trip's days, the answer — still on the trip's line is "part of the trip".
      if(g.tripId){ if(g.choice.linkedExpenseId && g.choice.linkedExpenseId === g.tripLineId) t.trip = g.tripId; else t.tripNo = g.tripId; }
      if(g.choice.project && fileProject(state, t, g.choice.project) && g.choice.payment){
        t.eventItemId = paymentChoices.get(g.key).itemId;
        t.account = stAcct || t.account;
      }
      if(g.choice.itemId==="__general") t.eventGeneral=true;
      else if(g.choice.itemId) t.eventItemId=g.choice.itemId;
      storeTransaction(t, row);
    });
    // Confirming the import is confirming the suggestion, so a group the user never touched still
    // teaches its rule — which turns next month's "guessed" into "learned" and makes the coverage
    // number climb with use rather than staying wherever the line names happened to land it.
    var before = state.importRules.length;
    // A trip's rows say where the trip went, not where this merchant belongs — nothing to learn.
    const suggestion = g.rows[0].suggestion;
    const followsBudgetRule = suggestion.budgetRouting && suggestion.ruleId &&
      g.choice.linkedExpenseId === suggestion.linkedExpenseId && g.choice.category === suggestion.category;
    if(g.source!=="history" && !g.tripId && !g.choice.project && !followsBudgetRule) learnRule(state.importRules, g.label, g.choice, function(){ return genId("rule"); });
    if(state.importRules.length > before) learned++;
  });
  // v3.150.0: what was logged by hand, matched to its statement row, takes the bank's amount, date
  // and account; the bank's words go alongside (`bankWhat`) so a re-import knows it. Line, category
  // and the person's own words stay. Remembered for undo.
  var reconciled = [];
  reconcilable().forEach(function(row){
    const ids = row.matched.partIds || [row.matched.id];
    const parts = ids.map(id=>state.transactions.find(tx=>tx.id===id));
    for(const t of parts){
      reconciled.push({ id:t.id, date:t.date, amount:t.amount, what:t.what, account:t.account, accountId:t.accountId, bankWhat:t.bankWhat, matched:t.matched });
      t.date = row.date;
      if(!row.matched.splitGroup) t.amount = (Number(t.amount) || 0) < 0 ? -row.amount : row.amount;
      if(row.description){
        t.bankWhat = row.description;
        if(!String(t.what || "").trim()) t.what = row.description;
      }
      if(stAcct) setRowAccount(t, "account", stAcct);
      t.matched = true;
    }
    fileSelectedReceipt(row, parts[0]);
  });
  // The statement's closing balance onto its account (v3.64.0), remembering what it was for undo.
  var balanceSet = null;
  var acctRec = (state.accounts || []).find(function(a){ return a.name === stAcct; });
  const card = reviewedCardStatement();
  const cardMonth = card?.statement.end.slice(0, 7);
  const priorCard = card && cardStatementsInMonth(state, cardMonth, card.account.id).find(row => row.end === card.statement.end);
  if(priorCard && priorCard.start === card.statement.start){
    if(priorCard.entries && !card.statement.entries) card.statement.entries = priorCard.entries;
    if(Number.isFinite(priorCard.override)) card.statement.override = priorCard.override;
  }
  const cardStatementReview = card && setCardStatement(state, cardMonth, card.account.id, card.statement);
  const statementReview = recordBankStatement(state, reviewedStatementAccount(), bankImport.closing, bankImport.parsed.rows);
  if(acctRec && bankImport.closing && bankImport.setBalance){
    var prev = accountBalance(acctRec);
    var value = isOwedType(acctRec.type) ? Math.abs(bankImport.closing.balance) : bankImport.closing.balance;
    const linkBefore = acctRec.link;
    if((!canReviewBankBalance(acctRec) || !prev.date || prev.date <= bankImport.closing.date) && setAccountBalance(acctRec, value, bankImport.closing.date)){
      balanceSet = { account:acctRec.name, id:acctRec.id, linkBefore, linkAfter:acctRec.link,
        value, prev:prev.balance, prevDate:prev.date, date:bankImport.closing.date };
    }
  }
  // Item 243: a loan statement's charges, drawdown and repayment onto the loan, remembering what it had for undo.
  var loanSet = null, lp = bankImport.loan;
  var loanHit = lp && loanOfAccount(stAcct);
  if(loanHit && loanHit.loan.id === lp.loanId){
    var loan = loanHit.loan;
    if(!Array.isArray(loan.charges)) loan.charges = [];
    loanSet = { loanId: loan.id, ids: [], settledWas: loan.settlementDate || "", repaymentWas: loan.bankRepayment || null };
    lp.charges.forEach(function(c){
      var rec = { id: genId("lc"), date: c.row.date, amount: Math.round(c.amount * 100) / 100, kind: c.kind, what: c.row.description || "" };
      loan.charges.push(rec); loanSet.ids.push(rec.id);
    });
    if(lp.drawdown) loan.settlementDate = lp.drawdown.date;
    if(lp.repayment) loan.bankRepayment = lp.repayment;
  }
  var saveRevision = bankSaveRevision;
  const skippedCredits = bankImport.credits.length - assignedCreditRowCount();
  commit(receiptMoves.length ? BANK_IMPORT_KEYS.concat("receiptInbox") : BANK_IMPORT_KEYS, {
    rollback(){ returnBankReceipts(receiptMoves); }
  });
  var saved = bankSaveRevision !== saveRevision;
  bankImport.saveFailed = saved ? null : { inboxSource:!!inboxSource, revision:saveRevision, receipts:receiptMoves.length };
  return { saved: saved, loanSet: loanSet, loanCharges: loanSet ? loanSet.ids.length : 0, ids: created, autoAssigned, learned: learned, groups: bankImport.groups.length, transferIds: transferIds, repaymentCount: repayments.reduce((n, row) => n + row.g.rows.length, 0), skippedCredits, balanceSet: balanceSet, statementReview, cardStatementReview,
           lineIds: createdLineIds, linesCreated: createdLineIds.length, receivedIds: receivedIds, reconciled: reconciled, accountIds: accountIds, propertyUndos,
           receiptMoves:saved ? receiptMoves : [], refunds: refundGroups.reduce(function(n, g){ return n + g.rows.length; }, 0) };
}

// Undo: drop exactly the transactions this import created. Rules it taught are deliberately left
// alone — they're a preference the user expressed, not part of the data being undone, and
// re-importing the same file is the normal reason to undo.
export function undoBankImport(ids, lineIds, receivedIds, transferIds, balanceSet, reconciled, loanSet, accountIds, statementReview = null, propertyUndos = [], receiptMoves = [], cardStatementReview = null){
  if(cardStatementReview && cardStatementsInMonth(state, cardStatementReview.ym, cardStatementReview.accountId).includes(cardStatementReview.statement)){
    setCardStatement(state, cardStatementReview.ym, cardStatementReview.accountId, cardStatementReview.before, cardStatementReview.end);
  }
  if(statementReview && state.monthReviews?.[statementReview.ym]?.bankStatements?.[statementReview.accountId] === statementReview.statement){
    setBankStatement(state, statementReview.ym, statementReview.accountId, statementReview.before);
  }
  // The follow-up review: accounts the import made for a transfer go too (their transfers are undone below).
  if(accountIds && accountIds.length) removeAccounts(state, accountIds);
  // Item 243: the loan's charges, settled-on date and the bank's repayment go back.
  if(loanSet){
    var gone = {};
    loanSet.ids.forEach(function(id){ gone[id] = true; });
    (state.properties || []).forEach(function(p){ (p.loans || []).forEach(function(l){
      if(l.id !== loanSet.loanId) return;
      l.charges = (l.charges || []).filter(function(c){ return !gone[c.id]; });
      l.settlementDate = loanSet.settledWas;
      if(loanSet.repaymentWas) l.bankRepayment = loanSet.repaymentWas; else delete l.bankRepayment;
    }); });
  }
  // v3.150.0: matched rows go back to what was logged.
  (reconciled || []).forEach(function(was){
    var t = state.transactions.find(function(x){ return x.id === was.id; });
    if(!t) return;
    ["date", "amount", "what", "account", "accountId", "bankWhat", "matched"].forEach(function(k){ if(was[k] === undefined) delete t[k]; else t[k] = was[k]; });
  });
  (receivedIds || []).forEach(function(id){ deleteIncomeReceived(id); });
  (transferIds || []).forEach(function(id){ deleteTransfer(id); });
  // The balance goes back to what it was — or, if it had none, the snapshot this import added is removed.
  if(balanceSet) restoreImportedBalance(balanceSet);
  for(const undo of propertyUndos.slice().reverse()) undo();
  const receiptsReturned = returnBankReceipts(receiptMoves);
  var kill = {};
  (ids || []).forEach(function(id){ kill[id] = true; });
  state.transactions = state.transactions.filter(function(t){ return !kill[t.id]; });
  // Budget lines the import created go back too. They only exist because of this import, so
  // leaving them behind would turn "undo" into "undo the transactions and keep the clutter" — and
  // unlike a rule, a stray budget line shows up in every total on the Budget tab.
  if(lineIds && lineIds.length){
    var killLines = {};
    lineIds.forEach(function(id){ killLines[id] = true; });
    state.shared = state.shared.filter(function(i){ return !killLines[i.id]; });
    // Rules that pointed at them would otherwise file next month's spend against nothing — the
    // same failure pruneRules() exists for.
    state.importRules = pruneRules(state.importRules, loggableBudgetLineItems());
  }
  commit(receiptsReturned ? BANK_IMPORT_KEYS.concat("receiptInbox") : BANK_IMPORT_KEYS);
}
