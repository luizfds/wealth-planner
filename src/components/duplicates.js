import { state } from "../state.js";
import { duplicateGroups } from "../calc/kitrecords.js";
import { eventIssues } from "../calc/eventreview.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";
import { escapeAttr as esc } from "../lib/html.js";
import { panel } from "./manage.js";
import { openPayments } from "./eventreview.js";
import { openDetail } from "./searchwiring.js";

export function showDuplicates(){
  const events=eventIssues(state).filter(r=>r.duplicates.length);
  const groups=duplicateGroups(state.transactions);
  const d=panel("Possible duplicates",'<p>Repeated charges can be genuine. Check each purchase before making changes.</p>'+
    events.map(({event},i)=>'<button class="manage-row" data-dupe-event="'+i+'">'+esc(event.name)+'<strong>Review →</strong></button>').join("")+
    groups.map(group=>'<p>'+esc(group[0].what)+' · '+esc(fmtDate(group[0].date,{year:true}))+'</p>'+
      group.map((t,i)=>'<button class="manage-row" data-dupe-id="'+esc(t.id)+'">'+esc(t.account || "Purchase")+' · '+(i+1)+'<strong>'+fmtCurrency2.format(t.amount)+' →</strong></button>').join("")).join(""));
  d.onclick=e=>{
    const b=e.target.closest("[data-dupe-event],[data-dupe-id]");
    if(!b) return;
    d.close();
    if(b.dataset.dupeId) openDetail("transaction",b.dataset.dupeId);
    else openPayments(events[Number(b.dataset.dupeEvent)].event.id);
  };
}
