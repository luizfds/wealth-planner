import { receiptsFieldHtml } from "./receipts.js";
import { focusOnOpen } from "../lib/formfocus.js";
import { eventBudgetTransactions } from "../calc/eventsplits.js";
import { tripSpend } from "../calc/trips.js";
import { state, saveBatch, commit, genId, onStateReplaced } from "../state.js";
import { eventBudget, eventItem, itemTransfer, itemSpending, projectSpent } from "../calc/projects.js";
import { fmtCurrency0, fmtCurrency2, fmtDate } from "../lib/format.js";
import { fieldHtml } from "../lib/field.js";
import { forecastAccountOptions } from "../calc/dailyforecast.js";
import { escapeAttr } from "../lib/html.js";
import { confirmDialog } from "../lib/dialogs.js";
import { showToast } from "../lib/toast.js";
import { SPLIT_PURCHASE_KIND } from "../calc/purchasecheck.js";

function asCents(amount){
  return Math.round((Number(amount) || 0) * 100);
}

function money(cents){
  return (cents % 100 ? fmtCurrency2 : fmtCurrency0).format(cents / 100);
}

function balance(cents){
  return money(Math.abs(cents)) + (cents < 0 ? " over" : " left");
}

export function eventItemHint(event, itemId, amount){
  var item = eventItem(event, itemId);
  if(!item) return "";
  var transactions = eventBudgetTransactions(state, event);
  var spent = itemSpending(event, transactions).get(itemId) || 0;
  var total = event.lineId ? tripSpend(event, transactions) : projectSpent(event, transactions);
  return (amount > 0 ? "After this purchase · " : amount < 0 ? "After this refund · " : "") +
    item.name + " · " + balance(asCents(item.budget) - spent - asCents(amount)) + " · " + balance(asCents(event.budget) - asCents(total) - asCents(amount)) + " overall";
}

export function eventItemOptions(event, selectedId, emptyLabel="No item"){
  return '<option value="">'+escapeAttr(emptyLabel)+'</option>' + ((event && event.items) || []).map(function(item){
    return '<option value="' + escapeAttr(item.id) + '"' + (item.id === selectedId ? " selected" : "") + '>' + escapeAttr(item.name) + '</option>';
  }).join("");
}

const storeName = value => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";

function inferredStore(event,item){
  const matches=state.transactions.filter(t=>(t.project||t.trip)===event.id && t.eventItemId===item.id && t.amount>0);
  const name=storeName(matches[0]?.what);
  return name && matches.every(t=>storeName(t.what)===name) && item.name?.toLowerCase().startsWith(name.toLowerCase()+" - ") ? name : "";
}

function vendorGroups(rows){
  const groups = new Map();
  for(const row of rows){
    const name = storeName(row.item.store), key = name.toLocaleLowerCase("en-AU");
    if(!groups.has(key)) groups.set(key, { name, rows:[] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

function rowsHtml(rows, event, accounts, today, covered){
  rows=rows.map(row=>row.item.store ? row : {...row,item:{...row.item,store:inferredStore(event,row.item)}});
  const grouped = rows.some(row => storeName(row.item.store));
  return vendorGroups(rows).map(group => {
    const heading = grouped ? '<div class="event-store"><h5>' + escapeAttr(group.name || "Store not set") + '</h5><span>' +
      money(group.rows.reduce((sum,row) => sum + (covered ? row.paid : row.remaining), 0)) + '</span></div>' : '';
    return heading + '<ul>' + group.rows.map(row => {
      const { item, paid, estimate, remaining } = row;
      const account = accounts.find(option => item.paymentAccountId && option.value === item.paymentAccountId);
      const due = !["wishlist","cancelled"].includes(item.stage) && !covered && !event.lineId && item.paymentDate;
      const when = due ? (due < today ? "Past planned date · " : "Planned for ") + fmtDate(due, {year:true}) : "";
      const schedule = item.stage==="cancelled"?"Cancelled · logged payments retained":[item.installDate && 'Installation '+fmtDate(item.installDate,{year:true}),item.delivered && !item.deliveryDate && "Delivered",item.deliveryDate && ((item.delivered?"Delivered ":"Delivery ")+fmtDate(item.deliveryDate,{year:true})),!covered && (item.stage==="wishlist" ? "Wishlist" : item.stage==="committed" ? "Committed" : ""),when, !covered && item.paymentAccountId ? account?.label || "Account unavailable" : ""].filter(Boolean).join(" · ");
      const id = escapeAttr(item.id);
      const status=["cancelled","wishlist"].includes(item.stage)?item.stage:covered?"paid":paid>0?"partial":"open";
      const search=[group.name,item.name].join(" ").toLowerCase();
      return '<li class="event-item-row" data-event-item-row="' + id + '" data-status="'+status+'" data-search="'+escapeAttr(search)+'"><div class="event-item-line"><div class="event-item-description"><b>' +
        escapeAttr((group.name && item.name?.toLowerCase().startsWith(group.name.toLowerCase()+" - ") ? item.name.slice(group.name.length+3) : item.name) || "Unnamed item") + '</b>' +
        (remaining ? '<small>' + (paid ? money(paid) + ' logged · ' : '') + money(estimate) + ' estimated</small>' : '') +
        (schedule ? '<small' + (due && due < today ? ' class="event-payment-late"' : '') + '>' + escapeAttr(schedule) + '</small>' : '') +
        '</div><div class="event-item-value"><b>' + money(covered || item.stage==='cancelled' ? paid : remaining) + '</b><small>' +
        (item.stage==='cancelled' ? 'net paid' : covered ? (paid > estimate ? money(paid - estimate) + ' over estimate' : 'Logged') : item.stage==='wishlist' ? 'estimate' : paid>0?'part paid · left':'left to pay') + '</small></div></div>' +
        '<div class="event-item-actions">' +
        (!event.archived && item.stage!=="cancelled" && remaining > 0 ? '<button type="button" class="btn btn-sm" data-book-trip="' + escapeAttr(event.id) +
          '" data-book-item="' + id + '" aria-label="Log payment for ' + escapeAttr(item.name) + '">Log payment</button>' : '') +
        (paid>0 && !event.archived?'<button type="button" class="link-btn" data-item-payments="'+escapeAttr(event.id)+'" data-payment-item="'+id+'">Payments</button>':'')+
        '<button type="button" class="btn btn-sm btn-ghost" data-edit-event-item="' + id + '" aria-label="Edit ' +
        escapeAttr(item.name) + '">Edit</button></div>'+
        '<details class="work-fold"><summary>Quotes, receipts and warranty'+(item.receipts?.length?' · '+item.receipts.length:'')+'</summary>'+
        receiptsFieldHtml("event-item:"+JSON.stringify([event.id,item.id]),item.receipts,{label:"Attach document"})+
        state.transactions.filter(t=>(t.project || t.trip)===event.id && t.eventItemId===item.id && t.id).map(t=>
          '<button type="button" class="link-btn work-link" data-detail="transaction" data-detail-id="'+escapeAttr(t.id)+'">'+
          fmtDate(t.date)+' · '+(t.amount<0?'Refund':'Payment')+' '+fmtCurrency2.format(Math.abs(t.amount))+'</button>').join("")+'</details>'+
        '</li>';
    }).join("") + '</ul>';
  }).join("");
}

export function eventItemsHtml(event, summary, today){
  const accounts = forecastAccountOptions(state);
  const stores = [...new Set((event.items || []).map(item => storeName(item.store)).filter(Boolean))];
  const fieldId = "event-item-stores-" + escapeAttr(event.id);
  const id = escapeAttr(event.id);
  const { covered } = summary;
  const wishlist=summary.open.filter(row=>row.item.stage==="wishlist");
  const cancelled=summary.open.filter(row=>row.item.stage==="cancelled");
  const open=summary.open.filter(row=>!["wishlist","cancelled"].includes(row.item.stage));
  const committed=open.filter(row=>row.item.stage==="committed").reduce((sum,row)=>sum+row.remaining,0);
  return '<section role="group" class="event-items" data-event-items="' + id + '" aria-labelledby="event-items-title-' + id + '">' +
    '<div class="event-items-header"><h4 id="event-items-title-' + id + '">Planned items <span>' + (summary.open.length + covered.length) + '</span></h4>' +
    (event.archived ? '' : '<button type="button" class="btn btn-sm" data-add-event-item>+ Add item</button>') + '</div>' +
    (summary.open.length+covered.length>=3?'<div class="item-search"><input data-find-item type="search" class="field-control" aria-label="Find item or store" placeholder="Item or store">'+
      '<select data-item-state aria-label="Payment status" class="field-control"><option value="">All items</option><option value="open">Unpaid</option><option value="partial">Part paid</option><option value="paid">Covered</option><option value="wishlist">Wishlist</option><option value="cancelled">Cancelled</option></select>'+
      '<small role="status" data-item-count></small></div>':'')+
    '<div data-new-event-item><form class="event-item-form" data-event-item-form hidden><h5 data-item-form-title>Add item</h5>' +
    '<div class="event-item-fields"><label class="field-label">Item name<input class="field-control" name="name" required maxlength="70"></label>' +
    '<label class="field-label">Store <span class="label-optional">(optional)</span><input class="field-control" name="store" maxlength="70" list="' +
    fieldId + '"></label><datalist id="' + fieldId + '">' + stores.map(name => '<option value="' + escapeAttr(name) + '"></option>').join("") + '</datalist>' +
    '<label class="field-label">Planned amount ($)<input class="field-control" name="budget" type="number" min="0.01" step="0.01" inputmode="decimal" required></label>' +
    (event.lineId || event.kind===SPLIT_PURCHASE_KIND ? '' : '<label class="field-label">Purchase status<select name="stage" class="field-control"><option value="wishlist">Wishlist · exclude from forecast</option><option value="planned" selected>Planned</option><option value="committed">Committed · ordered or booked</option><option value="cancelled">Cancelled · keep payment history</option></select></label>')+
    (event.kind===SPLIT_PURCHASE_KIND?'':'<label class="field-label">Delivery date (optional)<input class="field-control" name="deliveryDate" type="date"></label><label class="event-forecast-mode"><input type="checkbox" name="delivered"> Delivered</label>'+
      '<label class="field-label">Installation date<input class="field-control" type="date" name="installDate"></label>'+
      '<label class="field-label">Move item and payments<select class="field-control" name="move"><option value="">Keep here</option></select></label>')+
    (!event.lineId ? '<label class="field-label">Payment date <span class="label-optional">(optional)</span><input class="field-control" name="paymentDate" type="date"></label>' +
      fieldHtml({ id:"event-payment-account-" + event.id, label:"Pay from", type:"select", options:accounts,
        help:"Add an account and a date to include the payment in its 90-day forecast.", attrs:{ name:"paymentAccountId" } }) : "") +
    '</div><div class="event-item-actions"><button class="btn btn-sm btn-primary" type="submit">Save item</button>' +
    '<button class="btn btn-sm btn-ghost" type="button" data-cancel-event-item>Cancel</button>' +
    '<button class="btn btn-sm btn-danger" type="button" data-remove-event-item hidden>Remove item</button></div></form></div>' +
    (!event.lineId && !event.archived && event.kind!==SPLIT_PURCHASE_KIND ?
      '<details class="event-forecast-pref"><summary>Forecast · '+(event.itemsOnly?'Planned and committed only':'Include remaining budget')+'</summary>'+
      '<label class="event-forecast-mode"><input type="checkbox" data-items-only '+(event.itemsOnly?'checked':'')+'> Forecast only planned and committed items</label><p class="event-items-note">When off, the remaining budget is also forecast in the event month. Wishlist items are excluded.</p></details>' : '')+
    (committed ? '<p class="event-items-note">'+money(committed)+' committed and unpaid</p>' : '')+
    (open.length ? '<h5 class="event-items-label">To pay <span>' + open.length + '</span></h5>' + rowsHtml(open,event,accounts,today,false) :
      wishlist.length ? '' : '<p class="event-items-note">' + (covered.length ? 'All planned amounts are covered.' : 'Add an item to set aside part of this budget.') + '</p>') +
    (cancelled.length?'<details class="event-covered"><summary>Cancelled · '+cancelled.length+'</summary>'+rowsHtml(cancelled,event,accounts,today,false)+'</details>':'')+
    (wishlist.length ? '<details class="event-covered"><summary>Wishlist · excluded from forecast <span>'+wishlist.length+'</span></summary>'+
      rowsHtml(wishlist,event,accounts,today,false)+'</details>' : '')+
    (covered.length ? '<details class="event-covered" data-event-covered="' + id + '"><summary>Covered items <span>' + covered.length +
      '</span></summary>' + rowsHtml(covered,event,accounts,today,true) + '</details>' : '') + '</section>';
}

function eventSection(body, id){
  return body.querySelector('[data-event-items="' + CSS.escape(id) + '"]');
}

function itemRow(section, id){
  return id ? section.querySelector('[data-event-item-row="' + CSS.escape(id) + '"]') : null;
}

// Keep the whole editor, including the store and account, through background redraws.
export function keepEventItemEditors(body, draw){
  const editing = Array.from(body.querySelectorAll("[data-event-item-form]:not([hidden])")).map(form => ({
    form, eventId:form.closest("[data-event-items]").dataset.eventItems
  }));
  const filters=Array.from(body.querySelectorAll("[data-find-item]"),input=>{
    const root=input.closest("[data-event-items]");
    return [root.dataset.eventItems,input.value,root.querySelector("[data-item-state]").value];
  });
  const focused = document.activeElement;
  draw();
  for(const { form, eventId } of editing){
    const section = eventSection(body, eventId);
    const row = section && itemRow(section, form.dataset.itemId);
    if(!section || (form.dataset.itemId && !row)) continue;
    const replacement = section.querySelector("[data-event-item-form]");
    const stores = replacement.querySelector("datalist");
    form.querySelector("datalist").replaceWith(stores);
    replacement.replaceWith(form);
    if(row) row.append(form);
    if(form.contains(focused)) focused.focus({preventScroll:true});
  }
  for(const [id,query,status] of filters){
    const root=eventSection(body,id);
    if(!root?.querySelector("[data-find-item]") || !(query || status)) continue;
    root.querySelector("[data-find-item]").value=query;
    root.querySelector("[data-item-state]").value=status;
    filterItems(root);
  }
}

function closeEditor(section, form, itemId){
  form.hidden = true;
  section.querySelector("[data-new-event-item]").append(form);
  filterItems(section);
  if(!itemId || itemRow(section,itemId)?.hidden) section.querySelector("[data-add-event-item]")?.focus({preventScroll:true});
  else {
    const row = itemRow(section, itemId);
    if(row?.closest("details")?.open === false) row.closest("details").querySelector("summary").focus({preventScroll:true});
    else (row?.querySelector("[data-edit-event-item]") || section.querySelector("[data-add-event-item]"))?.focus({preventScroll:true});
  }
}

function hasItemTransactions(event, item){
  return state.transactions.some(tx => (tx.project || tx.trip) === event.id && tx.eventItemId === item.id);
}

function isRemovable(event, item){
  return item && !event.archived && event.kind !== SPLIT_PURCHASE_KIND && !hasItemTransactions(event, item);
}

function saveItems(event, items){
  const previous = event.items;
  event.items = items;
  commit([event.lineId ? "trips" : "projects"], { rollback:() => { event.items = previous; } });
  return event.items === items;
}

function filterItems(section){
  const search=section.querySelector("[data-find-item]");
  if(!search) return;
  const terms=search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const status=section.querySelector("[data-item-state]").value;
  const filtering=!!(terms.length || status);
  let hits=0;
  for(const row of section.querySelectorAll("[data-event-item-row]")){
    const match=(!status || row.dataset.status===status) && terms.every(t=>row.dataset.search.includes(t));
    row.hidden=!match && !row.querySelector("[data-event-item-form]:not([hidden])");
    if(match) hits++;
  }
  for(const group of section.querySelectorAll(".event-store")){
    group.hidden=!group.nextElementSibling.querySelector("[data-event-item-row]:not([hidden])");
    group.querySelector("span").hidden=filtering;
  }
  const open=section.querySelector(".event-items-label");
  if(open){
    open.hidden=!section.querySelector(":scope > ul > [data-event-item-row]:not([hidden])");
    open.querySelector("span").hidden=filtering;
  }
  for(const fold of section.querySelectorAll(".event-covered")){
    if(filtering && !("wasOpen" in fold.dataset)) fold.dataset.wasOpen=String(fold.open);
    fold.hidden=!fold.querySelector("[data-event-item-row]:not([hidden])");
    if(filtering) fold.open=!fold.hidden;
    else if("wasOpen" in fold.dataset){
      fold.open=fold.dataset.wasOpen==="true" || !!fold.querySelector("[data-event-item-form]:not([hidden])");
      delete fold.dataset.wasOpen;
    }
    const count=fold.querySelector("summary span");
    if(count) count.hidden=filtering;
  }
  section.querySelector("[data-item-count]").textContent=filtering?
    (hits?hits+" matching "+(hits===1?"item":"items"):"No matches. Try another name or status."):"";
}

export function wireEventItems(body){
  body.addEventListener("input",e=>{
    if(e.target.matches("[data-find-item], [data-item-state]")) filterItems(e.target.closest("[data-event-items]"));
  });
  onStateReplaced(() => {
    body.querySelectorAll("[data-event-item-form]").forEach(form => { form.hidden = true; });
  });
  body.addEventListener("click", async e => {
    const button = e.target.closest("[data-add-event-item], [data-edit-event-item], [data-cancel-event-item], [data-remove-event-item]");
    if(!button) return;
    const section = button.closest("[data-event-items]");
    const id = section.dataset.eventItems;
    const form = section.querySelector("[data-event-item-form]");
    if(button.hasAttribute("data-cancel-event-item")){
      closeEditor(section,form,form.dataset.itemId);
      return;
    }
    const event = eventBudget(state,id);
    if(!event) return;
    if(button.hasAttribute("data-remove-event-item")){
      const item = eventItem(event,form.dataset.itemId);
      if(!isRemovable(event,item) || !await confirmDialog("Remove “" + item.name + "” from this event budget?",
        { title:"Remove planned item", accept:"Remove item", danger:true })) return;
      if(eventBudget(state,id) !== event || eventItem(event,item.id) !== item || !isRemovable(event,item)) return;
      if(saveItems(event,event.items.filter(row => row !== item))){
        const next = eventSection(body,id);
        if(next) closeEditor(next,next.querySelector("[data-event-item-form]"),"");
        showToast("Item removed");
      }
      return;
    }
    const item = eventItem(event,button.dataset.editEventItem);
    const target = item ? itemRow(section,item.id) : section.querySelector("[data-new-event-item]");
    if(!item && event.archived) return;
    form.reset();
    form.elements.name.setCustomValidity("");
    form.elements.name.value = item?.name || "";
    form.elements.store.value = storeName(item?.store) || (item ? inferredStore(event,item) : "");
    if(form.elements.deliveryDate){
      const move=form.elements.move;
      const choices=[...state.trips,...state.projects].filter(p=>p!==event && !p.archived && p.kind!==SPLIT_PURCHASE_KIND);
      move.innerHTML='<option value="">Keep here</option>'+choices.map(p=>'<option value="'+escapeAttr(p.id)+'">'+escapeAttr(p.name)+'</option>').join("");
      move.parentElement.hidden=!item || !choices.length || event.archived;
      form.elements.installDate.value=item?.installDate || "";
      form.elements.deliveryDate.value=item?.deliveryDate || "";
      form.elements.delivered.checked=!!item?.delivered;
    }
    if(form.elements.stage) form.elements.stage.value=item?.stage || "planned";
    form.elements.budget.value = item?.budget ?? "";
    if(form.elements.paymentDate) form.elements.paymentDate.value = item?.paymentDate || "";
    if(form.elements.paymentAccountId){
      const select = form.elements.paymentAccountId;
      const selected = item?.paymentAccountId || "";
      if(selected && !Array.from(select.options).some(option => option.value === selected)){
        select.add(new Option("Account unavailable", selected));
      }
      select.value = selected;
    }
    form.dataset.itemId = item?.id || "";
    form.querySelector("[data-item-form-title]").textContent = item ? "Edit item" : "Add item";
    form.querySelector("[data-remove-event-item]").hidden = !isRemovable(event,item);
    target.append(form);
    form.hidden = false;
    focusOnOpen(form.elements.name,form.querySelector("[data-cancel-event-item]"),{preventScroll:true});
    form.scrollIntoView({block:"nearest"});
  });
  body.addEventListener("change", e=>{
    if(!e.target.matches("[data-items-only]")) return;
    const event=eventBudget(state,e.target.closest("[data-event-items]").dataset.eventItems);
    if(!event || event.archived || event.lineId) return;
    saveBatch(["projects"],"Forecast updated",()=>{event.itemsOnly=e.target.checked;});
  });
  body.addEventListener("input", e => {
    if(e.target.matches('[data-event-item-form] [name="name"]')) e.target.setCustomValidity("");
  });
  body.addEventListener("submit", async e => {
    const form = e.target.closest("[data-event-item-form]");
    if(!form) return;
    e.preventDefault();
    const name = form.elements.name.value.trim();
    if(!name){
      form.elements.name.setCustomValidity("Enter an item name.");
      form.reportValidity();
      return;
    }
    const id = form.closest("[data-event-items]").dataset.eventItems;
    const event = eventBudget(state,id);
    const existing = eventItem(event,form.dataset.itemId);
    if(!event || (form.dataset.itemId && !existing) || (event.archived && !existing) || !form.reportValidity()) return;
    const item = { ...existing, id:existing?.id || genId("item"), name, budget:asCents(form.elements.budget.value) / 100 };
    if(form.elements.stage){
      if(form.elements.stage.value==="planned") delete item.stage;
      else item.stage=form.elements.stage.value;
    }
    const fields = { store:storeName(form.elements.store.value) };
    if(form.elements.deliveryDate){
      fields.installDate=form.elements.installDate.value;
      fields.deliveryDate=form.elements.deliveryDate.value;
      if(form.elements.delivered.checked) item.delivered=true;
      else delete item.delivered;
    }
    if(form.elements.paymentDate) fields.paymentDate = form.elements.paymentDate.value;
    if(form.elements.paymentAccountId) fields.paymentAccountId = form.elements.paymentAccountId.value;
    for(const [field,value] of Object.entries(fields)){
      if(value) item[field] = value;
      else delete item[field];
    }
    const items = existing ? event.items.map(row => row === existing ? item : row) : (event.items || []).concat(item);
    if(form.elements.move?.value){
      const dest=eventBudget(state,form.elements.move.value);
      const plan=itemTransfer(state,event,dest,item);
      if(!plan || dest.kind===SPLIT_PURCHASE_KIND){
        showToast("Check shared payments and refund links before moving this item."); return;
      }
      const before=JSON.stringify([event,dest,state.transactions,state.eventSharing]);
      const impact=(p,transactions)=>{
        const rows=eventBudgetTransactions({...state,transactions},p);
        return balance(asCents(p.budget)-asCents(p.lineId?tripSpend(p,rows):projectSpent(p,rows)));
      };
      const note=[event,dest].map(p=>p.name+" · "+impact(p,state.transactions)+" → "+impact(p,plan.transactions)).join(". ");
      if(dest.lineId && !event.lineId){
        delete item.paymentAccountId;
        delete item.paymentDate;
        delete item.stage;
      }
      if(!await confirmDialog(note+". "+plan.count+" payment or refund records will move with the item. "+
        (dest.lineId?"The trip budget line applies. Project payment scheduling and status will be cleared.":"The project will count these payments outside the regular budget."),
        {title:"Move "+item.name+"?",accept:"Move item"})) return;
      if(eventBudget(state,id)!==event || eventBudget(state,dest.id)!==dest || before!==JSON.stringify([event,dest,state.transactions,state.eventSharing])){
        showToast("Budgets changed. Review the move again."); return;
      }
      saveBatch(["trips","projects","transactions"],"Item moved",household=>{
        household.transactions=plan.transactions;
        event.items=event.items.filter(row=>row!==existing);
        dest.items=[...(dest.items||[]),item];
      });
      return;
    }
    if(!saveItems(event,items)) return;
    const next = eventSection(body,id);
    if(next) closeEditor(next,next.querySelector("[data-event-item-form]"),existing?.id || "");
    showToast(existing ? "Item updated" : "Item added");
  });
}
