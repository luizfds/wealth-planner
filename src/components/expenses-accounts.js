// ---------------- Accounts and the year basis: the Accounts page delegation, deleting/renaming an account everywhere, and the household-year preference. Split out of components/expenses.js (item 272). ----------------
import { householdYearWindow, householdYearToDate, householdYearProgress, householdYearBasis, HOUSEHOLD_YEAR_BASES } from "../calc/ledger.js";
import { fmtPercent0, fmtDate } from "../lib/format.js";
import { state, commit } from "../state.js";
import { renderAccountsPage } from "./accounts.js";
import { showUndoToast } from "../lib/toast.js";
import { renderActualVsPlannedPanel, renderTransactions } from "./expenses-transactions.js";

// Which twelve months the household counts as a year — rendered here rather than in app.js because
export function renderYearBasisPreference(){
  const prefs=document.getElementById("reviewPreferences");
  if(prefs){
    for(const field of prefs.querySelectorAll("[data-review-pref]")) field.value=state.reviewPreferences?.[field.dataset.reviewPref] || "";
    const restore=prefs.querySelector("[data-reset-hidden]");
    if(restore) restore.hidden=!state.reviewPreferences?.hidden?.length;
    const dates=prefs.querySelector("[data-local-dates]");
    if(dates) dates.replaceChildren(...(state.reviewPreferences?.localDates || []).map(day=>{
      const button=document.createElement("button");
      button.type="button"; button.className="btn btn-sm"; button.dataset.removeLocal=day;
      button.textContent="Remove "+day;
      return button;
    }));
    const remove=prefs.querySelector("[data-clear-review]");
    if(remove) remove.hidden=!state.reviewPreferences?.baseline;
  }
  var group = document.getElementById("yearBasisControl");
  var basis = householdYearBasis();
  if(group){
    group.querySelectorAll("[data-year-basis]").forEach(function(btn){
      var on = btn.getAttribute("data-year-basis") === basis;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }
  var win = householdYearToDate();
  var current = document.getElementById("yearBasisCurrent");
  if(current) current.textContent = win.label;
  var note = document.getElementById("yearBasisNote");
  if(note){
    note.textContent = "Right now that's " + win.label + ": " + fmtDate(win.start, { year: true }) + " to " + fmtDate(householdYearWindow().end, { year: true }) +
      (win.complete ? "." : ", and you're " + fmtPercent0.format(householdYearProgress()) + " through it.") +
      " Budget lines marked \"no fixed timing\" follow this unless you give one its own budget year.";
  }
}

export function setYearBasis(basis){
  if(HOUSEHOLD_YEAR_BASES.indexOf(basis) === -1) return;
  state.yearBasis = basis;
  commit(["yearBasis", "shared", "home", "properties"]);
}
// The page itself is components/accounts.js since v3.56.0 (balances, types, grouping).

export function renderAccounts(){ renderAccountsPage(); }
// field is the same plain string, which is all either caller touches.

// Every array whose rows carry an `account` name — the account-side twin of
// everyCategorisableArray(), and for the same reason: renaming or deleting an account has to reach
// rows that aren't on screen right now.
//
// The one both account helpers used to miss is **state.home** — one array per scenario, and its
// rows carry accounts exactly like shared expenses do. On a real three-scenario household that was
// 12 housing rows (Rent, Council Rates, Home Insurance, …) silently left pointing at an account
// that had just been renamed out from under them. everyCategorisableArray() already included
// state.home; the account side hand-listed its arrays and simply never did.
//
// state.transactions is in here too. Its rows are a different shape from a ledger item, but the
function everyAccountBearingArray(){
  // state.incomeLog carries an account too (money received, v3.46.0) — it was missing here until
  // v3.59.0, so a rename left received pay on the old name.
  var arrays = [state.income || [], state.shared || [], state.transactions || [], state.incomeLog || []];
  Object.keys(state.home || {}).forEach(function(name){
    if(Array.isArray(state.home[name])) arrays.push(state.home[name]);
  });
  (state.properties || []).forEach(function(p){
    if(Array.isArray(p.income)) arrays.push(p.income);
    if(Array.isArray(p.expenses)) arrays.push(p.expenses);
  });
  return arrays;
}
// the same spelling would pick back up.

// Counts what still names an account — what a delete is about to strand, and what a re-add with
function rowsNamingAccount(name){
  if(!name) return [];
  return everyAccountBearingArray().reduce(function(acc, items){
    return acc.concat(items.filter(function(row){ return (row.account || "") === name; }));
  }, []);
}
// see transactionAccountOptionsHtml.

// Deleting an account never deletes what referenced it, and — unlike deleting a category, which
// blanks `item.category` — it deliberately **leaves the name in place**.
//
// The two are not the same kind of link. A category is a label the row owns: drop the label and
// nothing true is lost. An account is a statement of fact about where money actually moved, so
// blanking it destroys information the app cannot recover, and the row would go on claiming
// "no account" long after the mistake. Because the link is by *name*, leaving it costs nothing and
// buys the undo of last resort: re-add an account spelled the same way and all of it re-attaches
// by itself, in a later session, after a reload, long past the undo toast.
//
// Reporting the count is the point, not decoration: on one household this reached 93 rows and
// transactions at once, and took the whole "this bill so far — by statement cycle" panel with it
// (that panel keys off the credit account's own statement day, so with the account gone it renders
// nothing at all). A toast reading only "Deleted account" gave no hint any of that had happened.
//
// The cost of keeping the names is that a row can name an account that no longer exists, and every
// UI that offers accounts has to cope. The free-text `f-account` inputs on ledger rows already do
// (they are plain text with a datalist). The transactions `<select>` is the one that could not:
export function deleteAccount(idx){
  var removed = state.accounts[idx];
  if(!removed) return;
  var name = removed.name || "";
  var stranded = rowsNamingAccount(name).length;
  state.accounts.splice(idx, 1);
  renderAccounts();
  renderTransactions();
  renderActualVsPlannedPanel();
  commit(["accounts"]);
  showUndoToast('Deleted "' + (name || "account") + '"' +
    (stranded ? " — " + stranded + " line" + (stranded === 1 ? "" : "s") + " still name it; re-add an account called \"" + name + "\" to relink them" : ""), function(){
    state.accounts.splice(Math.min(idx, state.accounts.length), 0, removed);
    renderAccounts();
    renderTransactions();
    renderActualVsPlannedPanel();
    commit(["accounts"]);
  });
}
// the old name isn't caught and none linked to it is missed.
