import { focusAccountForecast } from "./todayverdict.js";
// ---------------- Bringing data in, wired (v3.206.1, item 237) ----------------
//
// A payslip, spreadsheets for expenses, income and assets, a bank CSV or PDF, and statements from a folder.
// Moved out of app.js as it was, listener for listener; app.js calls each wire…() where its listeners used to be
// added, so they're added in the same order.
import { inboxMessage } from "../calc/inbox.js";
import { periodsOf } from "../calc/ledger.js";
import { parsePayslip, payFrequency, payslipYtdReview } from "../calc/payslip.js";
import { payslipCheck } from "../calc/payslipcheck.js";
import { statementFromLines, statementCsv } from "../calc/pdfstatement.js";
import { notificationText } from "../lib/receiptocr.js";
import { notificationDrafts, decodeImportBytes } from "../calc/importparse.js";
import { logIncomeReceived, deleteIncomeReceived } from "../calc/received.js";
import { getTaxPeople, personTaxSettings } from "../calc/tax.js";
import { downloadBackupCopy, exportExpensesImportTemplateCsv, exportIncomeImportTemplateCsv, exportAssetsImportTemplateCsv } from "../lib/backup.js";
import { dropboxConnected } from "../lib/dropbox.js";
import { fmtDate, fmtCurrency2 } from "../lib/format.js";
import { listInbox, readInboxFile, markInboxFileImported } from "../lib/inbox.js";
import { pdfLines } from "../lib/pdftext.js";
import { savedFolder } from "../lib/safekeeping.js";
import { showToast, showUndoToast, showPersistentToast } from "../lib/toast.js";
import { state, persist, commit, onStateReplaced } from "../state.js";
import { BANK_DRAFT_KEY, confirmSavedPdfDates, discardBankReviewDraft, renderBankReviewDraft, resumeBankReviewDraft, saveBankReviewDraft } from "./bank-import.js";
import { chooseImportItem, useLoanForStatement, setBankRead, startBankImport, reparseBankImportWith, reparseBankImportYear, clearBankImport, setBankImportGroupLine, setBankImportGroupCategory, setBankImportGroupTrip, renderBankImportPanel, patchBankImportPanel, setIncludePossibleDuplicates, commitBankImport, undoBankImport, setStatementAccount, setStatementBalanceOn, setBankCardPeriod, setBankCardRepayment, inboxNoteHtml, bankImport, useBankPaymentMatch, useBankRepaymentMatch } from "./bank-import.js";
import { setBankPropertyPayment, useBankPurchaseBillMatch, setBankReceiptChoice, setBankMatchChoice } from "./bank-import.js";
import { keepUi } from "../lib/keepui.js";
import { currentHistoryBudget, renderBudgetFromHistory } from "./budgethistory.js";
import { renderRecurring } from "./recurring.js";
import { renderCards, renderDetail } from "./dashboard.js";
import { renderTransactions, renderActualVsPlannedPanel } from "./expenses-transactions.js";
import { renderSharedGroups } from "./expenses-budget.js";
import { renderHomeSummary } from "./home.js";
import { escapeAttr } from "../lib/html.js";
import { withholdingCheckHtml, payslipRead, salaryRowFor } from "./income.js";
import { showPage, showDashboardSubpage, showExpensesSubpage, showTaxSubpage, appAssetUrl } from "./nav.js";
import { renderProjectionOutputs } from "./projections.js";
import { renderReceived } from "./received.js";
import { renderTotals, renderAll } from "./redraw.js";
import { renderTxReviewBanner } from "./reviewqueue.js";
import { renderTrips } from "./trips.js";
import { wireRowImports } from "./rowimport.js";
import { chooseInvestmentProperty, openStatementForm, investmentProperties } from "./rentstatement.js";
import { agentStatementFromLines, isAgentStatement, propertyNamedIn } from "../calc/pdfstatement.js";
import { receiptAccepts } from "../calc/receipts.js";
import { choiceDialog, whenDialogsClosed } from "../lib/dialogs.js";
import { captureReceipt, revealReceiptInbox } from "./receiptinboxwiring.js";

// Rows read from a spreadsheet, waiting for Import — nothing touches state.shared, state.income or state.assets
// until its confirm button (handled in assetswiring.js's click delegate).

var inbox;

let takingShare = false;
export async function pickUpSharedFiles(){
  if(takingShare || typeof caches === "undefined" || document.documentElement.classList.contains("is-locked")) return;
  const params = new URLSearchParams(location.search);
  const batch = params.get("shared");
  const clearShareQuery = () => {
    const url = new URL(location.href);
    url.searchParams.delete("shared");
    url.searchParams.delete("shareError");
    history.replaceState(history.state, "", url);
  };
  if(params.has("shareError")){
    clearShareQuery();
    showToast("Couldn’t open the shared files. Share them again or choose them in the app.");
    return;
  }
  if(batch !== "1" && !/^[0-9a-f-]{36}$/.test(batch || "")) return;
  takingShare = true;
  const scope = new URL(appAssetUrl("sw.js"), location.href);
  try{
    await whenDialogsClosed();
    if(document.documentElement.classList.contains("is-locked")) return;
    const cache = await caches.open("wealth-planner-share");
    const prefix = new URL("shared-files/" + batch + "/", scope).href;
    const keys = batch === "1" ? [new URL("shared-statement", scope).href]
      : (await cache.keys()).map(request => request.url).filter(url => url.startsWith(prefix));
    let savedId, remaining = keys.length, statement, legacyExpiry;
    for(const key of keys){
      const response = await cache.match(key);
      if(!response){ remaining--; continue; }
      let expires = response.headers.get("X-Share-Expires");
      if(expires === null){
        legacyExpiry ??= (await cache.match(new URL("shared-files-legacy-expiry", scope).href))?.headers.get("X-Share-Expires") || "";
        expires = legacyExpiry;
      }
      if(Number(expires) > 0 && Number(expires) <= Date.now()){
        await cache.delete(key);
        remaining--;
        continue;
      }
      const name = decodeURIComponent(response.headers.get("X-File-Name") || "Shared file");
      const file = new File([await response.blob()], name, { type:response.headers.get("Content-Type") || "" });
      const accepts = receiptAccepts(file);
      const isImage = /^image\//i.test(file.type) || /\.(?:jpe?g|png|gif|webp|heic|heif)$/i.test(file.name);
      const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      let choice = isImage ? "accept" : "alternative";
      if(pdf && batch !== "1"){
        choice = await choiceDialog(file.name, { title:"Where should this PDF go?", accept:"Save to Needs filing",
          alternative:"Import as a statement", alternativeNeutral:true });
      }
      if(!choice) break;
      if(choice === "accept"){
        if(!accepts.ok){ showToast(accepts.reason); break; }
        const id = await captureReceipt(file, "rc-share-" + batch + "-" + key.slice(prefix.length));
        if(!id) break;
        savedId = id;
      }else statement = file;
      await cache.delete(key);
      remaining--;
      if(statement) break;
    }
    if(!remaining) clearShareQuery();
    if(statement){
      await showPage("expenses");
      await showExpensesSubpage("spending", { replace:true });
      importBankFile(statement);
    }else if(savedId){
      await revealReceiptInbox(savedId);
      if(!remaining) showToast("Shared receipt saved to Needs filing");
    }else if(!remaining) showToast("These shared files are no longer waiting. Share them again or choose them in the app.");
    if(remaining) showPersistentToast("Shared files are still waiting on this device.", "Resume", pickUpSharedFiles);
  }catch{
    showPersistentToast("Couldn’t open the shared files.", "Retry", pickUpSharedFiles);
  }finally{
    takingShare = false;
  }
}

// ---------------- A payslip, read (v3.116.0) ----------------
function redrawPayslipPanel(person){
  var host = [].find.call(document.querySelectorAll("[data-tax-person]"), function(el){ return el.getAttribute("data-tax-person") === person; });
  var d = host && host.querySelector(".tax-ytd");
  if(d){ d.outerHTML = withholdingCheckHtml(person); var again = host.querySelector(".tax-ytd"); if(again) again.open = true; }
}
function focusPayslipReview(person, selector){
  var host = [].find.call(document.querySelectorAll("[data-tax-person]"), function(el){ return el.getAttribute("data-tax-person") === person; });
  var target = host && (selector ? host.querySelector(selector) : host.querySelector("[data-slip-result]") || host.querySelector("[data-slip-review]") || host.querySelector("[data-slip-pick]"));
  if(target && target.getClientRects().length){ target.scrollIntoView({ block: "center" }); target.focus({ preventScroll: true }); }
}
var payslipRequests = Object.create(null);
function nextPayslipRequest(person){ return payslipRequests[person] = (payslipRequests[person] || 0) + 1; }
function livePayslipPerson(person){ return getTaxPeople().indexOf(person) !== -1; }
function readPayslipLines(person, lines, request){
  if(request != null && payslipRequests[person] !== request || !livePayslipPerson(person)) return;
  if(request == null) nextPayslipRequest(person);
  var r = parsePayslip(lines);
  r.sourceText = lines.join("\n"); r.pasted = request == null;
  payslipRead[person] = r.found.length ? r : { sourceText: r.sourceText, pasted: r.pasted, error: "Nothing in that reads like a payslip — no Gross, Tax or Net lines with amounts." };
  redrawPayslipPanel(person);
  focusPayslipReview(person);
}
function finishPayslipInbox(read){
  if(read && read.fromInbox){ var file = read.fromInbox; delete read.fromInbox; inboxFileDone(file); }
}
function applyPayslipYtd(person, read, expected){
  if(!livePayslipPerson(person)){ showToast("That person is no longer available. Read the payslip for the right person again."); return false; }
  var settings = personTaxSettings(person), was = settings.ytd ? Object.assign({}, settings.ytd) : null;
  if(JSON.stringify(was) !== expected){ redrawPayslipPanel(person); showToast("Saved figures changed. Review them again before applying."); return false; }
  var review = payslipYtdReview(read, was);
  if(!review.value || review.status === "same") return false;
  var applied = review.value;
  settings.ytd = applied;
  commit(["tax"]);
  focusPayslipReview(person, "[data-slip-result]");
  showUndoToast("Year-to-date figures applied for " + person + " (to " + fmtDate(applied.asOf) + ")", function(){
    if(!livePayslipPerson(person) || JSON.stringify(personTaxSettings(person).ytd) !== JSON.stringify(applied)){
      showToast("Year-to-date figures changed again; Undo kept the newer edit."); return;
    }
    if(was) personTaxSettings(person).ytd = was; else delete personTaxSettings(person).ytd;
    commit(["tax"]);
    focusPayslipReview(person, "[data-slip-use]");
  });
  return true;
}
// One way in for a statement file, whether chosen here or shared to the app (v3.93.0).
var bankRequest = null;
function currentBankRequest(request){ return bankRequest === request && state === request.household; }
function cancelBankRead(){
  bankRequest = null;
  clearBankImport();
  if(inbox){ inbox.current = null; renderInbox(); }
}
function focusBankRead(){
  var card = document.getElementById("bankImportCard");
  if(card) card.open = true;
  var status = document.querySelector("[data-bank-read-status], [data-bank-save-status]") || document.getElementById("bankImportPanel");
  if(status && !status.hidden && status.getClientRects().length){
    status.setAttribute("tabindex", "-1"); status.scrollIntoView({ block: "center" }); status.focus({ preventScroll: true }); }
}
function importBankFile(file, fromInbox, request){
  if(request && !currentBankRequest(request)) return;
  if(!request){ cancelBankRead(); request = bankRequest = { file: file, fromInbox: fromInbox, household: state }; }
  else request.file = file;
  inbox.current = fromInbox || null;
  renderInbox();
  setBankRead({ name: file.name });
  renderBankImportPanel();
  focusBankRead();
  var pdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
  // A statement file's bytes are decoded here, not read as text: a BOM says the
  // encoding outright, and a Latin-1 export falls back to Windows-1252 instead of
  // reading its accented words as mojibake (roadmap item 269). The encoding rides
  // with the import so the preview can say it plainly.
  var decoded = null;
  Promise.resolve().then(function(){
    if(!currentBankRequest(request)) return null;
    return pdf ? file.arrayBuffer().then(function(buf){
      if(!currentBankRequest(request)) return null;
      return pdfLines(new Uint8Array(buf));
    }) : file.arrayBuffer().then(function(buf){
      if(!currentBankRequest(request)) return null;
      decoded = decodeImportBytes(new Uint8Array(buf));
      return decoded.text;
    });
  }).then(function(content){
    if(!currentBankRequest(request)) return;
    if(pdf){
      var st = statementFromLines(content);
      // Guard recognition as well as the final bank preview: a late PDF must not open another tool.
      if(openAsPayslip(content, st, fromInbox, request) || openAsAgentStatement(content, fromInbox, request, file.name)){
        request.file = null; clearBankImport(); return;
      }
      if(!st.rows.length && !(st.card && st.cardPeriod)) throw new Error("No statement transactions");
      startBankImport(statementCsv(st.rows), file.name, { statement: st });
      var cards = (state.accounts || []).filter(function(a){ return a.type === "credit" && a.name; });
      if(st.card && cards.length === 1 && bankImport && !bankImport.account) setStatementAccount(cards[0].name);
    }else{
      startBankImport(content, file.name, decoded ? { encoding: decoded.encoding, encodingGuessed: decoded.guessed } : null);
    }
    request.file = null;
    renderBankImportPanel();
    var panel = document.getElementById("bankImportPanel");
    panel.setAttribute("tabindex", "-1");
    panel.scrollIntoView({ block: "start" }); panel.focus({ preventScroll: true });
  }).catch(function(){
    if(!currentBankRequest(request)) return;
    setBankRead({ name: file.name, error: pdf ? "Couldn't read transactions from this PDF. Retry, or choose a CSV export from your bank." : "Couldn't read this file. Retry, or choose another statement." });
    renderBankImportPanel(); focusBankRead();
  });
}
// v3.148.0: a payslip chosen or dropped in Statements reads as one (gross, net, and tax or super,
// and next to no statement rows) — it opens on that person's tax card (Tax → This year), checked
// against the plan.
// Whose: the person it names, else the one whose pay is nearest its gross.
function openAsPayslip(lines, st, fromInbox, request){
  var text = lines.map(function(l){ return l.cells.map(function(c){ return c.s; }).join("   "); });
  var slip = parsePayslip(text);
  if(!(slip.gross > 0 && slip.net > 0 && (slip.tax != null || slip.super != null)) || st.rows.length > 2) return false;
  var people = getTaxPeople();
  if(!people.length) return false;
  var all = text.join(" ").toLowerCase();
  var named = people.filter(function(p){ return new RegExp("\\b" + p.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(all); });
  var freq = payFrequency(slip);
  var near = function(p){ var row = salaryRowFor(p); return row && freq ? Math.abs(periodsOf(Number(row.amount) || 0, row.freq).yearly - periodsOf(slip.gross, freq).yearly) : Infinity; };
  var person = named.length === 1 ? named[0] : (named.length ? named : people).slice().sort(function(a, b){ return near(a) - near(b); })[0];
  nextPayslipRequest(person);
  slip.sourceText = text.join("\n");
  payslipRead[person] = slip;
  if(fromInbox) slip.fromInbox = fromInbox;
  inbox.current = null; renderInbox();
  // The person's tax card, where the payslip panel lives: Tax → This year.
  Promise.resolve(showPage("tax")).then(function(shown){
    if(shown === false || !currentBankRequest(request)) return;
    showTaxSubpage("year", { replace: true });
    redrawPayslipPanel(person);
    focusPayslipReview(person);
  });
  showToast("A payslip for " + person + " — review before saving");
  return true;
}
function openAsAgentStatement(lines, fromInbox, request, name){
  var r = agentStatementFromLines(lines);
  if(!isAgentStatement(r)) return false;
  inbox.current = null; renderInbox();
  var text = lines.map(function(l){ return l.cells.map(function(c){ return c.s; }).join(" "); }).join(" ");
  var go = function(p){
    if(!currentBankRequest(request)) return;
    openStatementForm(p, r, { name: name, isCurrent: function(){ return currentBankRequest(request); }, onLogged: fromInbox ? function(){ inboxFileDone(fromInbox); } : null });
  };
  var named = propertyNamedIn(text, investmentProperties());
  if(named) go(named); else chooseInvestmentProperty("Which property is this statement for?", go);
  return true;
}
function inboxPlaces(){
  var p = [];
  if(dropboxConnected()) p.push("your Dropbox app folder");
  return savedFolder().then(function(h){ if(h) p.push("the backup folder (" + h.name + ")"); return p; }).catch(function(){ return p; });
}
function renderInbox(){
  var el = document.getElementById("bankInboxNote");
  if(!el) return;
  var html = inboxNoteHtml(inbox.files, inbox.places, inbox.current);
  el.innerHTML = html;
  el.hidden = !html;
}
function checkInbox(announce){
  return Promise.all([listInbox(), inboxPlaces()]).then(function(r){
    inbox.files = r[0]; inbox.places = r[1];
    renderInbox();
    if(announce && inbox.files.length) showPersistentToast(inboxMessage(inbox.files.length, inbox.files[0].label) + ".", "Review", openNextInbox);
  }).catch(function(){});
}
function openNextInbox(file){
  var f = file || inbox.files[0];
  if(!f) return;
  cancelBankRead();
  var request = bankRequest = { file: null, fromInbox: f, household: state };
  inbox.current = f; renderInbox();
  Promise.resolve(showPage("expenses")).then(function(shown){
    if(shown === false || !currentBankRequest(request)) return;
    showExpensesSubpage("spending"); focusBankRead();
  });
  setBankRead({ name: f.name }); renderBankImportPanel(); focusBankRead();
  readInboxFile(f).then(function(chosen){
    if(currentBankRequest(request)) importBankFile(chosen, f, request);
  }).catch(function(){
    if(!currentBankRequest(request)) return;
    setBankRead({ name: f.name, error: "Couldn't open this statement. Retry, or choose another file.", note: f.name + " is still in your inbox." });
    renderBankImportPanel(); focusBankRead();
  });
}
function inboxFileDone(f){
  if(inbox.current === f) inbox.current = null;
  inbox.files = inbox.files.filter(function(x){ return x !== f; });
  renderInbox();
  markInboxFileImported(f).catch(function(){ showToast("Imported, but " + f.name + " couldn't be moved to Imported — move it yourself so it isn't offered again"); });
  if(inbox.files.length) setTimeout(function(){
    showPersistentToast(inboxMessage(inbox.files.length, inbox.files[0].label) + ".", "Next", openNextInbox);
  }, 4500);
}
// Every panel on the Spending tab reads state.transactions, and an import moves all of them at
// once — which is the point, and also why this is one named function rather than a list repeated
// at the import and undo call sites where the two could drift apart.
function refreshAfterBankImport(){
  renderRecurring();
  renderBudgetFromHistory();
  renderTrips();
  renderReceived();
  renderTransactions();
  renderActualVsPlannedPanel();
  // An import can now create budget lines, which moves the planned side too — the Budget tab's
  // list and totals, and every scenario figure derived from them.
  renderSharedGroups();
  renderCards(); renderDetail(); renderTotals();
  renderProjectionOutputs();
}

export function wirePayslip(){  document.addEventListener("change", function(e){
    var person = e.target.getAttribute && e.target.getAttribute("data-slip-file");
    if(person == null || !e.target.files || !e.target.files[0]) return;
    var file = e.target.files[0], request = nextPayslipRequest(person);
    e.target.value = "";
    payslipRead[person] = { loading: true }; redrawPayslipPanel(person); focusPayslipReview(person);
    file.arrayBuffer().then(function(buf){ return pdfLines(new Uint8Array(buf)); }).then(function(lines){
      readPayslipLines(person, lines.map(function(l){ return l.cells.map(function(c){ return c.s; }).join("   "); }), request);
    }).catch(function(){ if(payslipRequests[person] !== request || !livePayslipPerson(person)) return; payslipRead[person] = { error: "That PDF couldn't be read. Paste its text instead." }; redrawPayslipPanel(person); focusPayslipReview(person); });
  });
  document.addEventListener("click", function(e){
    var pick = e.target.closest("[data-slip-pick]");
    if(pick){ pick.closest(".slip-read").querySelector("[data-slip-file]").click(); return; }
    var read = e.target.closest("[data-slip-read]");
    if(read){
      var p0 = read.getAttribute("data-slip-read");
      var ta = read.closest(".slip-paste").querySelector("textarea");
      readPayslipLines(p0, String(ta.value || "").split(/\r?\n/));
      return;
    }
    var dismiss = e.target.closest("[data-slip-cancel]");
    if(dismiss){ var person = dismiss.getAttribute("data-slip-cancel"); nextPayslipRequest(person); delete payslipRead[person]; redrawPayslipPanel(person); focusPayslipReview(person, "[data-slip-pick]"); return; }
    var done = e.target.closest("[data-slip-done]");
    if(done){ var personDone = done.getAttribute("data-slip-done"); finishPayslipInbox(payslipRead[personDone]); delete payslipRead[personDone]; redrawPayslipPanel(personDone); return; }
    var use = e.target.closest("[data-slip-use]");
    if(use){
      var p1 = use.getAttribute("data-slip-use"), r1 = payslipRead[p1];
      if(!r1 || r1.error) return;
      applyPayslipYtd(p1, r1, use.getAttribute("data-slip-before"));
      return;
    }
    // v3.148.0: the pay itself, logged as take-home received.
    var lg = e.target.closest("[data-slip-log]");
    if(lg){
      var p3 = lg.getAttribute("data-slip-log"), r3 = payslipRead[p3], chk = r3 && payslipCheck(p3, r3);
      if(!chk || !chk.loggable || !livePayslipPerson(p3)) return;
      var srow = salaryRowFor(p3);
      var rec = logIncomeReceived({ target: "net:" + p3, amount: chk.loggable.amount, date: chk.loggable.date, what: "Pay (from payslip)", account: srow ? srow.account || "" : "" });
      persist(); renderAll(); redrawPayslipPanel(p3);
      if(rec) showUndoToast("Pay logged as received", function(){ deleteIncomeReceived(rec.id); persist(); renderAll(); redrawPayslipPanel(p3); });
      return;
    }
    var sal = e.target.closest("[data-slip-salary]");
    if(sal){
      var p2 = sal.getAttribute("data-slip-salary"), r2 = payslipRead[p2], row = salaryRowFor(p2), freq = payFrequency(r2 || {});
      if(!r2 || !row || !freq || !livePayslipPerson(p2)) return;
      var was = { amount: row.amount, freq: row.freq };
      row.amount = r2.gross; row.freq = freq;
      persist(); renderAll();
      showUndoToast("Salary set from the payslip", function(){ row.amount = was.amount; row.freq = was.freq; persist(); renderAll(); });
    }
  });
}

function clearForecastHandoff(){
  const handoff = document.getElementById("bankForecastHandoff");
  handoff.hidden = true;
  handoff.replaceChildren();
}

function firstStatementForecast(result, accountName, hasBudgetSuggestion){
  const handoff = document.getElementById("bankForecastHandoff");
  handoff.hidden = false;
  handoff.innerHTML = '<section class="forecast-coverage" aria-label="After importing your first statement">' +
    '<p role="status"><strong>Statement saved</strong>' + (accountName ? ' · ' + escapeAttr(accountName) : '') + '</p>' +
    (result.balanceSet ? '<p>Closing balance recorded on ' + escapeAttr(fmtDate(result.balanceSet.date)) + '.</p>' : '') +
    '<div class="planning-actions"><button type="button" class="btn btn-sm btn-primary" data-bank-check-forecast>Check cash through payday</button>' +
    (hasBudgetSuggestion ? '<button type="button" class="link-btn" data-go="expenses/budget" data-go-record="historyBudgetCard">Review suggested budget</button>' : '') +
    '<button type="button" class="link-btn" data-bank-dismiss-forecast>Dismiss</button></div></section>';
  handoff.querySelector("[data-bank-check-forecast]").focus({ preventScroll:true });
  handoff.scrollIntoView({ block:"nearest" });
}

export function wireImports(){
  let offeredForecast = false;
  document.getElementById("bankForecastHandoff").addEventListener("click", async event => {
    if(event.target.closest("[data-bank-dismiss-forecast]")){
      clearForecastHandoff();
      document.getElementById("bankImportPickBtn").focus({ preventScroll:true });
      return;
    }
    if(!event.target.closest("[data-bank-check-forecast]")) return;
    clearForecastHandoff();
    if(await showPage("dashboard") === false) return;
    showDashboardSubpage("overview", { replace:true });
    focusAccountForecast();
  });
  onStateReplaced(source => {
    if(source === "tab-merge" && bankImport?.saveFailed) return;
    cancelBankRead();
    clearForecastHandoff();
    offeredForecast = false;
    if(source !== "adopted" && source !== "tab-merge") discardBankReviewDraft();
  });
  document.getElementById("expenseDownloadTemplateBtn").addEventListener("click", exportExpensesImportTemplateCsv);
  // The Budget, Income and Assets CSV imports: rowimport.js.
  wireRowImports();
  // ---------------- Spending: import a bank CSV ----------------
  // The review can be saved separately on this device. Confirming the import writes the transactions.
  renderBankReviewDraft();
  window.addEventListener("storage", e => { if(e.key === BANK_DRAFT_KEY || e.key === null) renderBankReviewDraft(); });
  document.addEventListener("click", e => {
    const resume = e.target.closest("[data-bank-draft-resume]");
    if(!resume) return;
    if(!resumeBankReviewDraft(resume.dataset.bankDraftResume)){ showToast("Couldn’t reopen the saved review"); return; }
    if(resume.closest("#budgetSplitBody")) showExpensesSubpage("spending");
    renderBankImportPanel();
    focusBankRead();
  });
  document.getElementById("bankReviewDraft").addEventListener("click", e => {
    if(e.target.closest("[data-bank-draft-discard]")){
      if(!discardBankReviewDraft()){ showToast("Couldn’t discard the saved review"); return; }
      document.getElementById("bankImportPickBtn").focus();
      showToast("Saved review discarded");
    }
  });
  wireNotices();
  document.getElementById("bankImportPickBtn").addEventListener("click", function(){
    document.getElementById("bankImportFile").click();
  });
  document.getElementById("bankImportFile").addEventListener("change", function(e){
    var file = e.target.files[0];
    e.target.value = "";
    if(!file) return;
    importBankFile(file);
  });  // Patched, not re-rendered. A full renderBankImportPanel() here would move the row the user just
  // touched out of "Needs you" and into "Ready" — reordering the list under their finger mid-review,
  // on a phone, which is how a review screen gets abandoned. The counts and badge update in place
  // and the row stays where it is until the next file is loaded.
  document.getElementById("bankImportPanel").addEventListener("change", function(e){
    if(e.target.matches("[data-payment-property], [data-payment-cost]")){ setBankPropertyPayment(e.target); return; }
    // The statement's account changes what counts as a transfer and whose balance it sets — a full render.
    if(e.target.hasAttribute("data-bank-repayment-field")){
      setBankCardRepayment(e.target.dataset.bankRepaymentField, e.target.type === "checkbox" ? e.target.checked : e.target.value);
      return;
    }
    if(e.target.hasAttribute("data-bank-cycle-date")){ setBankCardPeriod(e.target.dataset.bankCycleDate, e.target.value); return; }
    if(e.target.hasAttribute("data-bank-account")){ setStatementAccount(e.target.value); renderBankImportPanel(); return; }
    // A PDF statement's yearless dates were read as one year — the year is the
    // reader's guess, so changing it re-dates those rows and re-reads the file.
    if(e.target.hasAttribute("data-bank-year")){ reparseBankImportYear(e.target.value); renderBankImportPanel(); return; }
    if(e.target.hasAttribute("data-bank-setbalance")){ setStatementBalanceOn(e.target.checked); return; }
    if(e.target.hasAttribute("data-bank-item")){
      const key=e.target.dataset.bankItem;
      const group=e.target.closest(".bank-import-group");
      chooseImportItem(key,e.target.value);
      patchBankImportPanel(key);
      group.querySelector("[data-bank-item]")?.focus({preventScroll:true});
      return;
    }
    var lineSel = e.target.closest(".bank-group-line");
    if(lineSel) setBankImportGroupLine(lineSel.getAttribute("data-bank-group"), lineSel.value);
    var catSel = e.target.closest(".bank-group-category");
    if(catSel) setBankImportGroupCategory(catSel.getAttribute("data-bank-group"), catSel.value);
    if(lineSel || catSel) patchBankImportPanel((lineSel || catSel).getAttribute("data-bank-group"));
  });
  document.getElementById("bankImportPanel").addEventListener("click", function(e){
    const item=e.target.closest("[data-use-item]");
    if(item){
      const group=item.closest(".bank-import-group");
      chooseImportItem(group.dataset.bankGroup,item.dataset.useItem);
      patchBankImportPanel(group.dataset.bankGroup);
      group.querySelector("[data-bank-item]")?.focus();
      return;
    }
    const loggedMatch = e.target.closest("[data-bank-match-choice]");
    if(loggedMatch){
      const row = Number(loggedMatch.closest("[data-bank-match-row]").dataset.bankMatchRow);
      if(setBankMatchChoice(row, loggedMatch.dataset.bankMatchChoice,loggedMatch.dataset.purchase)) keepUi(renderBankImportPanel);
      return;
    }
    const receipt = e.target.closest("[data-bank-receipt-use], [data-bank-receipt-clear]");
    if(receipt){
      if(!setBankReceiptChoice(receipt)) showToast("That receipt is no longer available for this debit.");
      return;
    }
    const billMatch = e.target.closest("[data-bank-use-bill-match]");
    if(billMatch){ useBankPurchaseBillMatch(billMatch); return; }
    const match = e.target.closest("[data-bank-use-repayment], [data-bank-use-payment]");
    if(match){
      const payment = match.dataset.bankUsePayment;
      const key = payment || match.dataset.bankUseRepayment;
      const line = match.closest(".bank-import-group").querySelector(".bank-group-line");
      if(payment ? useBankPaymentMatch(key) : useBankRepaymentMatch(key)){
        patchBankImportPanel(key);
        line.focus({ preventScroll:true });
      }
      return;
    }
    // November 2026: part of the trip? — patched in place, like a line picked from the list.
    var tripAns = e.target.closest("[data-bank-trip-yes], [data-bank-trip-no]");
    if(tripAns){
      var tkey = tripAns.getAttribute("data-bank-trip-yes") || tripAns.getAttribute("data-bank-trip-no");
      setBankImportGroupTrip(tkey, tripAns.hasAttribute("data-bank-trip-yes"));
      patchBankImportPanel(tkey);
      return;
    }
    if(e.target.closest("[data-bank-read-retry]")){
      if(bankRequest && bankRequest.file) importBankFile(bankRequest.file, bankRequest.fromInbox);
      else if(bankRequest && bankRequest.fromInbox) openNextInbox(bankRequest.fromInbox);
      return;
    }
    var orderBtn = e.target.closest("[data-bank-date-order]");
    if(orderBtn){
      reparseBankImportWith(orderBtn.getAttribute("data-bank-date-order"));
      renderBankImportPanel();
      return;
    }
    // v3.150.0: a row logged on the statement's account that the statement doesn't have.
    var strayDel = e.target.closest("[data-bank-stray-del]");
    if(strayDel){
      var sid = strayDel.getAttribute("data-bank-stray-del");
      var si = state.transactions.findIndex(function(t){ return t.id === sid; });
      if(si === -1) return;
      var gone = state.transactions.splice(si, 1)[0];
      persist(); renderBankImportPanel(); refreshAfterBankImport();
      showUndoToast("Deleted " + (gone.what || "the row"), function(){ state.transactions.splice(si, 0, gone); persist(); renderBankImportPanel(); refreshAfterBankImport(); });
      return;
    }
    // Folding the maybes in or out changes which rows exist, so this one does need a full render —
    // unlike assigning a group, where re-rendering would move the row out from under the finger.
    var maybesBtn = e.target.closest("[data-bank-maybes]");
    if(maybesBtn){
      setIncludePossibleDuplicates(maybesBtn.getAttribute("data-bank-maybes") === "1");
      keepUi(renderBankImportPanel);
      return;
    }
    // Item 245: "This looks like a loan statement" — read it as the loan picked.
    var loanPick = e.target.closest("[data-bank-loanpick]");
    if(loanPick){
      useLoanForStatement(loanPick.parentElement.querySelector("[data-bank-loanpick-sel]").value);
      renderBankImportPanel();
      return;
    }
    if(e.target.closest("[data-bank-confirm-dates]")){
      confirmSavedPdfDates();
      renderBankImportPanel();
      const next = document.querySelector("#bankImportConfirmBtn:enabled, .bank-import-actions [data-bank-draft-save]");
      if(next instanceof HTMLElement) next.focus();
      return;
    }
    if(e.target.closest("[data-bank-draft-save]")){
      const problem = saveBankReviewDraft(!!inbox.current);
      if(problem){ showToast(problem); return; }
      cancelBankRead();
      document.querySelector("#bankReviewDraft [data-bank-draft-resume]")?.focus();
      showToast("Review saved on this device");
      return;
    }
    if(e.target.closest("[data-bank-save-export]")){ downloadBackupCopy().catch(function(){ showToast("Couldn’t download the unsaved copy. Keep this tab open and try again."); }); return; }
    if(e.target.closest("#bankImportCancelBtn, [data-bank-save-close]")){ cancelBankRead(); document.getElementById("bankImportPickBtn").focus(); return; }
    if(!e.target.closest("#bankImportConfirmBtn")) return;
    const firstStatement = !offeredForecast && !(state.transactions || []).some(row => row?.bankWhat) &&
      !Object.values(state.monthReviews || {}).some(review => Object.keys(review?.statements || {}).length ||
        Object.keys(review?.cardStatements || {}).length);
    const statementAccount = bankImport.account;
    var result = commitBankImport(!!inbox.current);
    if(!result.saved){
      if(result.problem){ renderBankImportPanel(); showToast(result.problem); return; }
      refreshAfterBankImport();
      renderBankImportPanel(); focusBankRead();
      return;
    }
    const offerForecast = firstStatement && !!(result.balanceSet || result.receivedIds?.length || result.ids.length ||
      result.reconciled?.length || result.cardStatementReview || result.statementReview);
    if(offerForecast) offeredForecast = true;
    if(bankImport.draftId) discardBankReviewDraft(bankImport.draftId);
    bankRequest = null; clearBankImport();
    if(inbox.current) inboxFileDone(inbox.current);
    refreshAfterBankImport();
    // v3.163.0 (item 193): what was just imported waits to be reviewed — say so where it's counted.
    renderTxReviewBanner(); renderHomeSummary();
    // Transfers and a statement balance reach Accounts, Home and net worth too.
    if((result.transferIds && result.transferIds.length) || result.balanceSet || result.loanSet) renderAll();
    var transferCount = (result.transferIds?.length || 0) - (result.repaymentCount || 0);
    const repaymentLabel = result.repaymentCount ? result.repaymentCount + " event repayment" + (result.repaymentCount === 1 ? "" : "s") : "";
    const repaymentsOnly = repaymentLabel && !result.ids.length && !result.reconciled?.length && !result.loanSet &&
      !result.receivedIds?.length && !transferCount;
    showUndoToast(
      ((result.statementReview || result.cardStatementReview) && !result.ids.length && !result.reconciled?.length && !result.loanSet && !transferCount &&
        !result.receivedIds?.length && !repaymentLabel ? (result.cardStatementReview ? "Card statement saved" : "Statement balance saved") : repaymentsOnly ? "Imported " + repaymentLabel :
        result.ids.length || !(result.reconciled && result.reconciled.length || result.loanSet) ? "Imported " + result.ids.length + " transaction" + (result.ids.length === 1 ? "" : "s") : result.loanSet ? "Loan statement recorded" : "Nothing new") +
        (result.autoAssigned ? " · " + result.autoAssigned + " auto-assigned" : "") +
        (result.refunds ? " · " + result.refunds + " refund" + (result.refunds === 1 ? "" : "s") : "") +
        (result.receivedIds && result.receivedIds.length ? " · " + result.receivedIds.length + " income received" : "") +
        (repaymentLabel && !repaymentsOnly ? " · " + repaymentLabel : "") +
        (transferCount ? " · " + transferCount + " transfer" + (transferCount === 1 ? "" : "s") : "") +
        (result.reconciled && result.reconciled.length ? " · " + result.reconciled.length + " matched to what you logged" : "") +
        (result.receiptMoves.length ? " · " + result.receiptMoves.length + " receipt" + (result.receiptMoves.length === 1 ? "" : "s") + " attached" : "") +
        (result.loanCharges ? " · " + result.loanCharges + " loan charge" + (result.loanCharges === 1 ? "" : "s") : "") +
        (result.balanceSet ? " · " + result.balanceSet.account + " balance updated" : "") +
        (result.statementReview || result.cardStatementReview ? " · saved for Monthly review" : "") +
        (result.linesCreated ? " · " + result.linesCreated + " new budget line" + (result.linesCreated === 1 ? "" : "s") : "") +
        (result.learned ? " · learned " + result.learned + " shop" + (result.learned === 1 ? "" : "s") : "") +
        (repaymentLabel && result.skippedCredits ? " · " + result.skippedCredits + " credit" + (result.skippedCredits === 1 ? "" : "s") + " skipped" : ""),
      function(){
        // Rules the import taught are left in place on purpose — they're a preference, not part of
        // the data being undone, and re-importing the same file is the usual reason to undo.
        if(offerForecast){ clearForecastHandoff(); offeredForecast = false; }
        undoBankImport(result.ids, result.lineIds, result.receivedIds, result.transferIds, result.balanceSet, result.reconciled, result.loanSet, result.accountIds, result.statementReview, result.propertyUndos, result.receiptMoves, result.cardStatementReview);
        refreshAfterBankImport();
        renderAll();
      }
    );
    // v3.162.0 (item 192): a first statement with three months in it and nothing budgeted yet goes
    // straight on to the budget it suggests — the step a new household would otherwise have to find.
    const budgetProposal = result.ids.length && !(state.shared || []).length ? currentHistoryBudget() : null;
    const canSuggestBudget = budgetProposal?.ready && !!budgetProposal.proposals.length;
    if(offerForecast) firstStatementForecast(result, statementAccount, canSuggestBudget);
    else if(canSuggestBudget){
      renderBudgetFromHistory();
      showPage("expenses"); showExpensesSubpage("budget", { replace: true });
      var hb = document.getElementById("historyBudgetCard");
      var hbWrap = hb && hb.closest("details.bh-all-suggest"); if(hbWrap) hbWrap.open = true;
      if(hb){ hb.open = true; setTimeout(function(){ hb.scrollIntoView({ behavior: "smooth", block: "start" }); }, 120); }
    }
  });
  // ---------------- Statements from a folder (v3.142.0, item 181) ----------------
  // What's waiting in Statements (Dropbox, or the backup folder) is listed once the app has opened
  // and synced; each goes through importBankFile like a chosen file, and moves to Statements/Imported
  // once confirmed. Cancelling leaves it where it is, for next time.
  inbox = { files: [], places: [], current: null };
  document.getElementById("bankInboxNote").addEventListener("click", function(e){
    if(e.target.closest("[data-inbox-next]")) openNextInbox();
  });
  document.getElementById("incomeDownloadTemplateBtn").addEventListener("click", exportIncomeImportTemplateCsv);
  document.getElementById("assetsDownloadTemplateBtn").addEventListener("click", exportAssetsImportTemplateCsv);
}

export { checkInbox };

function wireNotices(){
  const root=document.getElementById("noticeCapture");
  const file=root.querySelector("#noticeFile"),text=root.querySelector("textarea"),form=root.querySelector("form");
  const list=form.querySelector("[data-notice-items]"),status=root.querySelector('[role="status"]');
  const stop=root.querySelector("[data-notice-stop]"),manual=root.querySelector("[data-notice-manual]");
  const find=root.querySelector("[data-find-notices]");
  const source=root.querySelector("[data-notice-source]");
  const batch=form.querySelector("[data-notice-batch]"),day=batch.querySelector("input");
  const submit=form.querySelector("[type=submit]");
  const included=()=>[...list.children].filter(item=>item.querySelector("input[type=checkbox]").checked);
  const field=(item,name)=>item.querySelector('[name="'+name+'"]');
  function refresh(){
    const selected=included();
    let missing=0,issues=0,out=0,incoming=0;
    for(const item of list.children){
      const active=selected.includes(item);
      const amount=field(item,"amount"),date=field(item,"date").value;
      const direction=field(item,"direction").value,merchant=field(item,"merchant").value.trim();
      const valid=amount.value && amount.validity.valid;
      const issue=!merchant?"Add merchant":!valid?"Check amount":!date?"Set date":!direction?"Choose direction":"";
      if(active){
        if(!date) missing++;
        if(issue) issues++;
        if(valid && direction==="debit") out+=Math.round(Number(amount.value)*100);
        if(valid && direction==="credit") incoming+=Math.round(Number(amount.value)*100);
      }
      item.querySelector("fieldset").disabled=!active;
      item.querySelector("input[type=checkbox]").setAttribute("aria-label","Include "+(merchant || "payment")+" "+item.dataset.number);
      item.querySelector("b").textContent=merchant || "Unknown merchant";
      item.querySelector("strong").textContent=valid?(direction==="credit"?"+":"")+fmtCurrency2.format(Number(amount.value)):"—";
      const meta=item.querySelector("small");
      meta.textContent=active?[date && fmtDate(date,{year:true}),item.dataset.time,issue || (direction==="credit"?"Money in":"Money out")].filter(Boolean).join(" · "):"Excluded";
      item.classList.toggle("needs-edit",active && !!issue);
      item.classList.toggle("excluded",!active);
    }
    form.querySelector("[data-notice-count]").textContent=selected.length+" of "+list.children.length+" selected";
    form.querySelector("[data-notice-total]").textContent=[out && fmtCurrency2.format(out/100)+" out",incoming && fmtCurrency2.format(incoming/100)+" in"].filter(Boolean).join(" · ");
    form.querySelector("[data-notice-help]").textContent=issues?issues+" to check · Tap a payment to edit":"Tap to edit · Untick to exclude";
    batch.hidden=missing<2;
    batch.querySelector("span").textContent="Set missing dates · "+missing;
    batch.querySelector("button").disabled=!day.value;
    submit.disabled=!selected.length;
    submit.textContent=issues?"Check next payment":"Continue to bank review";
  }
  list.oninput=refresh;
  day.oninput=()=>{batch.querySelector("button").disabled=!day.value;};
  batch.querySelector("button").onclick=()=>{
    if(!day.value) return;
    for(const item of included()) if(!field(item,"date").value) field(item,"date").value=day.value;
    day.value="";
    refresh();
    status.textContent="Missing dates filled. You can still edit any payment.";
    list.querySelector("summary")?.focus();
  };
  form.noValidate=true;
  let job;
  function cancel(){
    job?.abort();
    job=null;
    stop.hidden=true;
    find.disabled=false;
  }
  function fallback(message){
    status.textContent=message+" Paste the notification below or enter the payment manually.";
    manual.hidden=false;
  }
  function clear(){
    cancel();
    manual.hidden=true;
    source.open=true;
    day.value=text.value=file.value=status.textContent="";
    list.replaceChildren();
    form.hidden=true;
  }
  function preview(rows=notificationDrafts(text.value)){
    manual.hidden=!!rows.length;
    list.replaceChildren();
    form.hidden=!rows.length;
    source.open=!rows.length;
    day.value="";
    status.textContent=rows.length?"Check the details below. Nothing has been saved.":
      "No clear payments found. Try a tighter crop, edit the text below or enter a payment manually.";
    rows.forEach((row,i)=>{
      const item=document.createElement("div");
      item.className="notice-row";
      item.dataset.number=String(i+1);
      item.dataset.time=row.time || "";
      item.innerHTML='<label class="notice-pick"><input type="checkbox" checked></label>'+
        '<details><summary><span class="notice-line"><b></b><strong></strong><small></small></span></summary>'+
        '<fieldset><legend class="visually-hidden">Payment '+(i+1)+'</legend><label>Merchant or description<input class="field-control" name="merchant" maxlength="100" required></label>'+
        '<label>Amount (AUD)<input class="field-control" type="number" inputmode="decimal" min="0.01" step="0.01" name="amount" required></label>'+
        '<label>Payment date<input class="field-control" type="date" name="date" required></label>'+
        '<label>Direction<select class="field-control" name="direction" required><option value="">Choose</option><option value="debit">Money out</option><option value="credit">Money in</option></select></label>'+
        '<button type="button" class="btn btn-sm">Done</button></fieldset></details>';
      field(item,"merchant").value=row.description;
      field(item,"amount").value=row.amount?.toFixed(2) || "";
      field(item,"date").value=row.date;
      field(item,"direction").value=row.direction;
      const details=item.querySelector("details");
      item.querySelector("button").onclick=()=>{details.open=false;item.querySelector("summary").focus();};
      item.querySelector("input").onchange=()=>{details.open=false;refresh();};
      list.appendChild(item);
    });
    refresh();
  }
  onStateReplaced(clear);
  root.querySelector("[data-clear-notices]").onclick=clear;
  root.querySelector("[data-notice-pick]").onclick=()=>file.click();
  find.onclick=()=>preview();
  stop.onclick=()=>{cancel();fallback("Reading cancelled.");};
  manual.onclick=()=>{
    preview([{date:"",description:"",direction:""}]);
    list.querySelector("details").open=true;
    field(list,"merchant").focus();
  };
  text.oninput=()=>{cancel();manual.hidden=true;form.hidden=true;list.replaceChildren();status.textContent="";};
  file.onchange=async()=>{
    const chosen=file.files[0];
    if(!chosen) return;
    clear();
    if(!/^image\/(png|jpeg|webp)$/.test(chosen.type) || chosen.size>12*1024*1024){
      fallback("Choose a PNG, JPEG or WebP up to 12 MB.");return;
    }
    job=new AbortController();
    const signal=job.signal;
    stop.hidden=false;
    find.disabled=true;
    status.textContent="Opening screenshot…";
    status.scrollIntoView({block:"nearest"});
    const timer=setTimeout(()=>{
      cancel();
      fallback("The reader took too long. Try a smaller crop.");
    },30000);
    signal.addEventListener("abort",()=>clearTimeout(timer),{once:true});
    try{
      const result=await notificationText(chosen,signal,message=>{
        if(!signal.aborted) status.textContent=message;
      });
      if(signal.aborted) return;
      text.value=result;
      preview();
      if(!form.hidden) form.scrollIntoView({block:"start"});
    }catch{
      if(!signal.aborted) fallback("Couldn’t read this screenshot. Try a cropped image.");
    }finally{
      clearTimeout(timer);
      if(!signal.aborted) cancel();
    }
  };
  form.onsubmit=e=>{
    e.preventDefault();
    if(bankImport || !document.getElementById("bankImportPanel").hidden){
      status.textContent="Finish or close the current statement review first.";return;
    }
    for(const item of included()){
      const invalid=[...item.querySelectorAll("fieldset input,select")].find(el=>!el.value.trim() || !el.validity.valid);
      if(invalid){
        item.querySelector("details").open=true;
        invalid.focus();
        invalid.reportValidity();
        return;
      }
    }
    const rows=included().map(item=>{
      const value=name=>item.querySelector('[name="'+name+'"]').value.trim();
      return {date:value("date"),description:value("merchant"),[value("direction")]:Number(value("amount"))};
    });
    if(!rows.length || rows.some(r=>!r.description || !r.date || !(r.debit || r.credit))){
      status.textContent="Complete the payment details before continuing.";return;
    }
    importBankFile(new File([statementCsv(rows)],"Reviewed payments.csv",{type:"text/csv"}));
    clear();
    root.open=false;
  };
}
