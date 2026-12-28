import { state } from "../state.js";
import { fmtCurrency0, fmtCurrency2, fmtDate } from "./format.js";
import { transactionDisplayName } from "../calc/ledger.js";
import { currentScenario } from "../calc/engine.js";
import { receiptOwners } from "../calc/receipts.js";
import { fyLabel } from "../calc/property.js";

// Computed income rows are regenerated, so their source identity outlives any row object.
export function incomeSearchId(row){
  var fields = ["syntheticNetFor", "syntheticRentForProperty", "syntheticOneOffFor", "syntheticEndingFor", "syntheticRefundFor"];
  var field = fields.find(function(key){ return row[key]; });
  return field ? "computed:" + JSON.stringify([field, row[field]]) : row.id || null;
}

function* attachmentEntries(lines, scenarioNow){
  for(const owner of receiptOwners(state)){
    const { kind, row, property, scenario, fy, person, index, evidenceKey, refs } = owner;
    let identity = row?.id;
    let context, detail, source, sourceLabel, terms;
    let type = "Receipt";
    if(kind === "transaction"){
      const place = row.forProperty && (state.properties.find(p => p.id === row.forProperty) ||
        (state.purchases || []).find(p => p.id === row.forProperty));
      const cost = place && [place.costs, place.purchaseBills, place.purchaseInvoices]
        .flatMap(rows => rows || []).find(c => c.id === row.forCost);
      context = [transactionDisplayName(row, lines), place?.what, cost?.what, fmtDate(row.date, { year:true })];
      terms = [row.what, row.account];
      if(identity){
        detail = { kind, id:identity };
        sourceLabel = "View transaction";
      }
    }else if(kind === "receipt-inbox"){
      context = [row.merchant, "Needs filing"];
      source = { kind, rowId:row.id };
      sourceLabel = "View in inbox";
    }else if(kind === "line"){
      context = [row.what, scenario, "Budget line"];
      identity = [scenario, row.id];
      if(row.id){
        detail = scenario && scenario !== scenarioNow ? { kind:"scenario", id:scenario } : { kind:"line", id:row.id };
        sourceLabel = detail.kind === "scenario" ? "View scenario" : "View budget line";
      }
    }else if(property){
      type = "Invoice";
      identity = [property.id, row.id];
      context = [row.what, property.what, kind === "purchase-cost" ? "Buying" : kind === "property-bill" ? "Purchase bill" : "Settled property"];
      if(property.id && row.id){
        source = { kind, propertyId:property.id, rowId:row.id };
        sourceLabel = kind === "property-invoice" ? "View cost" : "View bill";
      }
    }else{
      identity = [fy, person, row?.id, evidenceKey];
      const evidenceProperty = evidenceKey?.startsWith("prop:") &&
        state.properties.find(p => evidenceKey.startsWith("prop:" + p.id + ":"));
      context = [kind === "deduction" ? row.what || row.label || "Deduction" : "Tax evidence", person, evidenceProperty?.what, fyLabel(Number(fy))];
      terms = evidenceKey?.split(":");
      source = { kind, fy, ownerKey:kind === "deduction" ? "ded:" + fy + ":" + person + ":" + index : "ev:" + fy + ":" + evidenceKey };
      sourceLabel = "View tax record";
    }
    for(const ref of refs){
      if(!ref?.id) continue;
      const label = ref.name || type;
      const sublabel = context.filter(Boolean).join(" · ");
      yield { key:JSON.stringify(["attachment", kind, identity, ref.id]), type, label, sublabel,
        terms:[type, label, sublabel, ...(terms || [])].join(" ").toLowerCase(),
        extra:{ detail, attachment:{ id:ref.id, source, sourceLabel } } };
    }
  }
}

// Rebuild destinations from current state; callers retain the stable key shown on screen.
// Never resolve a rendered result by its position in a newly computed list.
function searchEntries(){
  var results = [];
  function add(type, label, sublabel, page, extra){
    if(!label) return;
    extra = extra || {};
    var target = extra.detail;
    var key = target && target.id ? JSON.stringify([target.kind, target.id]) : null;
    results.push({ key: key, type: type, label: label, sublabel: sublabel || "", page: page, extra: extra });
  }

  // Housing lives in state.home keyed by scenario, and an investment property's costs live on the
  // property, but both are listed on the Budget tab alongside state.shared — so both are
  // searchable on the same terms. Mirrors expenses.js's budgetLineItems() without importing a
  // component into lib/; keep the two in step.
  const scenarioNow = currentScenario();
  function budgetLines(){
    var lines = (state.shared || []).concat(state.home && state.home[scenarioNow] || []);
    (state.properties || []).forEach(function(p){
      if(p.kind === "IP" && Array.isArray(p.expenses)) lines = lines.concat(p.expenses);
    });
    return lines;
  }
  // Details exposes the exact line even when its Budget group is collapsed.
  // Keep the source destination for the detail page's edit/reveal flow.
  var lines = budgetLines();
  lines.forEach(function(item){
    add("Expense", item.what, fmtCurrency0.format(Number(item.amount) || 0) + " " + (item.freq || "").toLowerCase() + (item.account ? " · " + item.account : ""),
      "expenses", item.id ? { sub: "budget", lineId: item.id, detail: { kind: "line", id: item.id } } : { sub: "budget", lineId: item.id });
  });
  const events=new Map();
  for(const event of [...state.projects || [],...state.trips || []]){
    events.set(event.id,event);
    for(const item of [null,...event.items || []]){
      const label=item?.name || event.name;
      const sublabel=item ? [event.name,item.store].filter(Boolean).join(" · ") : "Event budget";
      results.push({key:JSON.stringify(["event",event.id,item?.id]),type:item ? "Planned item" : "Event",label,sublabel,
        terms:[label,sublabel].join(" ").toLowerCase(),page:"expenses",extra:{sub:"trips",scrollToId:"event-budget-"+event.id,itemId:item?.id}});
    }
  }
  (state.transactions || []).forEach(function(t){
    // Indexed by its display name, not t.what: a transaction logged against "Groceries" with no
    // description of its own is still expected to turn up when you search "groceries".
    // A dated Details destination avoids changing Spending filters to expose an older record.
    var linked = lines.find(function(l){ return l.id === t.linkedExpenseId; });
    var account = (t.account || "").trim() || (linked && linked.account) || "";
    const event=events.get(t.project || t.trip);
    const label=transactionDisplayName(t,lines) || t.bankWhat || "Transaction";
    add("Transaction", label, fmtDate(t.date, { year: true }) + " · " + fmtCurrency2.format(Number(t.amount) || 0) + (account ? " · " + account : ""),
      "expenses", { sub: "spending", detail: t.id ? { kind: "transaction", id: t.id } : null });
    const result=results.at(-1);
    result.terms=[label,result.sublabel,t.date,t.bankWhat,t.what,Number(t.amount).toFixed(2),event?.name,
      event?.items?.find(i=>i.id===t.eventItemId)?.name].join(" ").toLowerCase();
  });
  (state.income || []).forEach(function(i){
    var incomeId = incomeSearchId(i);
    add("Income", i.what, (i.person || i.syntheticNetFor ? (i.person || i.syntheticNetFor) + " · " : "") + fmtCurrency0.format(Number(i.amount) || 0) + " " + (i.freq || "").toLowerCase(), "income", { detail: incomeId ? { kind: "income", id: incomeId } : null });
  });
  (state.assets || []).forEach(function(a){
    add("Asset", a.what, (a.category || "") + " · " + fmtCurrency0.format(Number(a.amount) || 0) + (a.person ? " · " + a.person : ""), "assets", a.id ? { sub: a.category, detail: { kind: "asset", id: a.id } } : { sub: a.category });
  });
  (state.properties || []).forEach(function(p){
    add("Property", p.what, (p.kind || "") + " · " + fmtCurrency0.format(Number(p.value) || 0), "properties", { scrollToId: "property-card-" + p.id, detail: { kind: "property", id: p.id } });
    (p.loans || []).forEach(function(l, i){
      if(l.id) add("Loan", l.what || (p.what || "Property") + " loan" + ((p.loans || []).length > 1 ? " " + (i + 1) : ""), (p.what || "Property") + " · " + fmtCurrency0.format(Number(l.balance) || 0) + " owed", "properties", { detail: { kind: "loan", id: l.id } });
    });
  });
  (state.debts || []).forEach(function(d){
    add("Debt", d.what, fmtCurrency0.format(Number(d.balance) || 0), "accounts", d.id ? { detail: { kind: "debt", id: d.id } } : {});   // #413: debts are on Accounts
  });
  (state.accounts || []).forEach(function(a){
    add("Account", a.name, ({ everyday: "Everyday account", savings: "Savings account", offset: "Offset account", credit: "Credit card", loan: "Loan" })[a.type] || "Account", "accounts", a.id ? { detail: { kind: "account", id: a.id } } : {});
  });
  // v3.128.0: the people, each to their own page.
  var seen = Object.create(null);
  (state.income || []).forEach(function(i){
    if(i.incomeType !== "Gross" || !i.person || seen[i.person]) return;
    seen[i.person] = true;
    add("Person", i.person, "Income, tax and super", "tax", { detail: { kind: "person", id: i.person } });
  });

  (state.scenarios || []).forEach(function(name){
    add("Scenario", name, (state.scenarioNotes || {})[name] || "Planned monthly cash flow", "plan", { detail: { kind: "scenario", id: name } });
  });
  [
    { key: "action:import", label: "Import data", sublabel: "Bank, loan, broker, property, payslip, prices, spreadsheet or backup", page: "expenses", extra: { importChooser: true } },
    { key: "action:reports", label: "Reports", sublabel: "View reports and choose a download", page: "reports" },
    { key: "action:rules", label: "Import rules", sublabel: "Manage statement matching rules in Settings", page: "settings", extra: { sub: "rules" } },
    { key: "action:calculators", label: "Calculators", sublabel: "Explore purchase and investment calculations", page: "calc" }
  ].forEach(function(action){ results.push(Object.assign({ type: "Action", extra: {} }, action)); });
  for(const attachment of attachmentEntries(lines, scenarioNow)) results.push(attachment);
  return results;
}

export function searchApp(query){
  var q = (query || "").trim().toLowerCase();
  if(!q) return [];
  const words = q.split(/\s+/);
  return searchEntries().filter(function(r){
    return r.terms ? words.every(word => r.terms.includes(word) || (r.type==="Transaction" && /^[$]?[0-9,]+(?:[.][0-9]+)?$/.test(word) && r.terms.includes(word.replace(/[$,]/g,"")))) : (r.label + " " + r.sublabel).toLowerCase().includes(q);
  });
}

export function resolveSearchResult(key){
  if(!key) return null;
  return searchEntries().find(function(r){ return r.key === key; }) || null;
}
