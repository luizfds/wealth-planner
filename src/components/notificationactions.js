import { openBalances } from "./balancesheet.js";
import { getNotifications, markNotificationRead } from "../lib/notifications.js";
import { closeNotifPanel, notificationFromElement, renderNotifBadge } from "./notifpanel.js";
import { renderHealth } from "./health.js";
import { renderMonthReview, showPlanStep } from "./monthreview.js";
import { showPage, showDashboardSubpage, showExpensesSubpage, showAccountsSubpage, showTaxSubpage, currentView } from "./nav.js";
import { budgetSplitUi, renderBudgetSplit } from "./budgetsplit.js";
import { openCashRateDialog } from "./cashrate.js";
import { openBillsToConfirm, openBillPaidFor, openAutoPayConfirmation, openPurchaseBillPayment, openBuyingPayment } from "./cashflowwiring.js";
import { openBuyingCost } from "./buyingwiring.js";
import { openPurchaseBillInvoice } from "./propertieswiring.js";
import { renderTaxYear, setTaxYearSelected } from "./taxyear.js";
import { reportShown, rememberReport, renderReports } from "./reports.js";

// Where a To do is done. One function for the bell's rows and Home's To do, which carry the same attributes.
export function followNotification(el){
  followNotificationItem(notificationFromElement(el), el);
}

export function followNotificationItem(n, opener){
  var page = n.page, sub = n.sub, action = n.action, fy = n.fy;
  var returnFocus = (action === "purchasebill" || action === "buyingcost") && document.querySelector('.notif-bell-btn[aria-expanded="true"]');
  markNotificationRead(n.id);
  renderNotifBadge();
  closeNotifPanel();
  if(n.id?.startsWith("acctstale:")){openBalances();return;}
  if(action === "backup"){ var exp = document.getElementById("exportBtn"); if(exp) exp.click(); return; }
  if(action === "txreview"){ openTransactionReviewInbox(); return; }
  // #415: bills that fell due with nothing logged — the confirm sheet, over whatever page is showing.
  if(action === "catchup"){
    var batch = getNotifications().find(item => item.id === n.id);
    if(batch) openBillsToConfirm(batch.entries);
    return;
  }
  // A bill that's due: the "Paid" sheet for it, filled in — over whatever page is showing.
  if(action === "billpaid" && n.line){
    var bill = getNotifications().find(item => item.id === n.id);
    if(bill) openBillPaidFor(n.line, n.due, bill.amount);
    return;
  }
  if(action === "autopay"){ openAutoPayConfirmation(n.line, n.due, opener); return; }
  if(action === "purchasebill" || action === "buyingcost"){
    const bill = getNotifications().find(item => item.id === n.id);
    if(!bill) return;
    if(action === "buyingcost"){
      if(bill.invoicePending) openBuyingCost(bill.propertyId, bill.billId);
      else openBuyingPayment(bill.propertyId, bill.billId, returnFocus || opener, bill.instalmentId);
    }else if(bill.invoicePending) openPurchaseBillInvoice(bill.propertyId, bill.billId);
    else openPurchaseBillPayment(bill.propertyId, bill.billId, returnFocus || opener, bill.instalmentId);
    return;
  }
  // The cash-rate form is a dialog over whatever page is showing — no navigation, which would close it again.
  if(action === "cashrate"){ openCashRateDialog(); return; }
  if(action === "cashshortfall"){
    Promise.resolve(showPage("dashboard")).then(async shown => {
      if(shown === false) return;
      await showDashboardSubpage("overview",{ replace:true });
      const card = document.getElementById("homeShortfall");
      if(card){ card.hidden = false; card.scrollIntoView({block:"center"}); document.getElementById("homeShortfallTitle")?.focus({preventScroll:true}); }
    });
    return;
  }
  // #400: next year's plan — the month review, at its plan step.
  if(action === "planstep"){ showPage("dashboard"); showDashboardSubpage("review", { replace: true }); showPlanStep(); renderMonthReview(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  if(page === "tax"){ if(fy) setTaxYearSelected(fy); showPage("tax"); showTaxSubpage(sub || "year", { replace: true }); renderTaxYear(); return; }
  // #396: a report by its key — the year in review once a year has finished.
  if(page === "reports" && sub){ reportShown.key = sub; rememberReport(sub); showPage("reports"); renderReports(); return; }
  showPage(page);
  if(sub && page === "dashboard"){ showDashboardSubpage(sub, { replace: true }); if(sub === "review") renderMonthReview(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  if(sub && page === "accounts"){ showAccountsSubpage(sub); if(sub === "checks") renderHealth(); }
  if(sub && page === "expenses") showExpensesSubpage(sub, { replace: true });
}

export async function openTransactionReviewInbox(all=false){
  var fromMoney = currentView().page === "expenses";
  if(!fromMoney && !await showPage("expenses")) return;
  showExpensesSubpage("budget", { replace: !fromMoney });
  const filter=document.querySelector("#bhInboxBody [data-action-filter]");
  if(filter) filter.value="";
  budgetSplitUi.inboxOpen = true;
  renderBudgetSplit();
  var row = !all && document.querySelector('[data-review-row="imported-transactions-review"]');
  if(row) row.open = true;
  var target = row?.querySelector("summary") || document.getElementById("moneyReviewInbox");
  if(target){ target.scrollIntoView({ block: "center" }); target.focus({ preventScroll: true }); }
}
