import { openPayments } from "./eventreview.js";
import { eventBudget } from "../calc/projects.js";
import { wireEventSharing } from "./eventsplits.js";
import { wireEventItems } from "./eventitems.js";
import { wireFurnishing } from "./furnishing.js";
// ---------------- Money → Trips: its listeners (November 2026) ----------------
//
// Plan a trip, change or remove one, and answer the purchases on its days. Every edit commits what it touched — trips,
// and transactions for an answer — and that commit is the redraw (decision 0007).
import { state, commit } from "../state.js";
import { withUndo } from "./redraw.js";
import { removeTrip, answerTrips } from "../calc/trips.js";
import { renderTrips, tripsUi, tripToConfirm } from "./trips.js";
import { showToast, showUndoToast } from "../lib/toast.js";

function toggleShop(card,open){
  const toggle=card.querySelector("[data-shop-toggle]");
  toggle.setAttribute("aria-expanded",String(open));
  toggle.textContent=open?"Back to overview":"Shopping list";
  const template=card.querySelector("[data-shop-template]");
  if(open){
    template.after(template.content.cloneNode(true));
    card.querySelector(".shop-view").hidden=false;
  }else card.querySelector(".shop-view")?.remove();
  card.classList.toggle("shopping",open);
}

function shopAction(button){
  const card=button.closest("[data-event-id]");
  const view=card.querySelector(".shop-view");
  if(button.hasAttribute("data-shop-filter")){
    const key=button.dataset.shopFilter;
    for(const option of view.querySelectorAll("[data-shop-filter]")) option.setAttribute("aria-pressed",String(button===option));
    let count=0;
    for(const row of view.querySelectorAll("[data-shop-tags]")){
      row.hidden=key!=="all" && !row.dataset.shopTags.split(" ").includes(key);
      if(!row.hidden) count++;
    }
    for(const group of view.querySelectorAll("section")) group.hidden=!group.querySelector(".shop-row:not([hidden])");
    view.querySelector("[data-shop-status]").textContent=count?count+" "+(count===1?"item":"items"):"No items in this view.";
    return;
  }
  if(button.hasAttribute("data-shop-toggle")){
    toggleShop(card,!view);
    return;
  }
  toggleShop(card,false);
  const id=button.dataset.shopEdit;
  const target=card.querySelector(id?'[data-edit-event-item="'+CSS.escape(id)+'"]':"[data-add-event-item]");
  if(!target) return;
  for(const filter of card.querySelectorAll("[data-find-item],[data-item-state]")){
    filter.value="";
    filter.dispatchEvent(new Event("input",{bubbles:true}));
  }
  const fold=target.closest(".event-covered");
  if(fold) fold.open=true;
  target.click();
}

export function wireTrips(){
  var body = document.getElementById("tripsBody");
  wireFurnishing(body, renderTrips);
  wireEventItems(body);
  wireEventSharing();
  document.addEventListener("click", function(e){
    const payments=e.target.closest("[data-payments], [data-item-payments]");
    if(payments){ openPayments(payments.dataset.payments || payments.dataset.itemPayments,payments.dataset.paymentItem); return; }
  });
  body.addEventListener("click", function(e){
    const shop=e.target.closest("[data-shop-toggle],[data-shop-edit],[data-shop-add],[data-shop-filter]");
    if(shop){ shopAction(shop); return; }
    var conf = e.target.closest("[data-trip-confirm]");
    if(conf){
      var cid = conf.getAttribute("data-trip-confirm");
      tripsUi.confirming = tripsUi.confirming === cid ? "" : cid;
      renderTrips();
      return;
    }
    var yes = e.target.closest("[data-trip-yes]"), no = e.target.closest("[data-trip-no]"), all = e.target.closest("[data-trip-all]");
    if(yes || no){
      var b = yes || no, tid = b.getAttribute(yes ? "data-trip-yes" : "data-trip-no");
      answerTrips(state, tid, [b.getAttribute("data-trip-tx")], !!yes);
      commit(["transactions"]);
      return;
    }
    if(all){
      var aid = all.getAttribute("data-trip-all");
      var t = state.trips.find(function(x){ return x.id === aid; });
      if(!t) return;
      var ids = tripToConfirm(t).map(function(x){ return x.id; });
      answerTrips(state, aid, ids, true);
      tripsUi.confirming = "";
      commit(["transactions"]);
      showToast(ids.length + " filed to " + t.name);
      return;
    }
    var archive = e.target.closest("[data-event-archive]");
    if(archive){
      const event = eventBudget(state, archive.dataset.eventArchive);
      if(!event) return;
      const archived = event.archived === true;
      const keys = [event.lineId ? "trips" : "projects"];
      if(archived) delete event.archived;
      else event.archived = true;
      commit(keys);
      showUndoToast(event.name + (archived ? " restored" : " archived · its history is kept"), () => {
        if(eventBudget(state, event.id) !== event) return;
        if(archived) event.archived = true;
        else delete event.archived;
        commit(keys);
      });
      return;
    }
    var del = e.target.closest("[data-trip-del]");
    if(del){
      var id = del.getAttribute("data-trip-del");
      var trip2 = state.trips.find(function(x){ return x.id === id; });
      if(!trip2) return;
      withUndo("Removed the trip “" + trip2.name + "” — its purchases stay on their lines", function(){ if(!removeTrip(state, id)) return false; renderTrips(); });
    }
  });
  renderTrips();
}
