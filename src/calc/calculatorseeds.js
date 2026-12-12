// ---------------- Seeded calculators (V4 slice 5, docs/design/v4-vision.md Move 5) ----------------
//
// Every standalone calculator starts from the household's own figures, each labelled
// with where it came from. This builder is pure: components/calculators.js gathers a
// snapshot from the same functions the rest of the app renders (scenarioIncomeMonthly,
// scenarioSharedItems, ipExpensesMonthly, ipLoansMonthly, recalcPurchase — 0011), and
// the seeds say, per field path, the value and its source. A field with no honest
// household source seeds null and says "enter yours" — an empty household gets blank
// fields, never an example dressed as its own figures. The one non-household default
// is labelled for what it is (the lenders' 3-point buffer; a starter rate/term only
// where no loan or purchase exists to take them from).
//
// Snapshot: { household, modeName, scenarioName, incomeMonthly, ipRentMonthly,
//   livingMonthly, ipExpensesMonthly, otherMonthly, adults, dependants,
//   purchase: { name, price, depositPct, rate, termYears, state, firstHomeBuyer,
//     repaymentType, loanAmount, repaymentMonthly } | null,
//   loan: { name, balance, rate, termYears, type } | null }
// incomeMonthly already has investment rent counted at 80% (the caller's sum, CA-1);
// livingMonthly is the budget with loan lines left out plus the IP's running costs;
// otherMonthly is the IP loan repayments, plus the scenario's own mortgage repayment
// in scenario mode (a what-if that buys already owes that repayment).

function r2(n){ return Math.round((Number(n) || 0) * 100) / 100 || 0; }
function seed(value, source, detail, kind){
  return { value: value, source: source, detail: detail || "", kind: kind || "household" };
}
function manual(detail){ return seed(null, "enter yours", detail || "No household figure to start from", "manual"); }

export function calculatorSeeds(snap){
  snap = snap || {};
  var mode = snap.modeName || null;
  var planLabel = mode ? mode + " what-if" : "your Money plan";
  var purchase = snap.purchase && Number(snap.purchase.price) > 0 ? snap.purchase : null;
  var purchaseLabel = purchase
    ? (mode && purchase.name === mode ? mode + " what-if" : purchase.name + " scenario") : "";
  var loan = snap.loan && Number(snap.loan.balance) > 0 ? snap.loan : null;
  var seeds = {};

  // Stamp duty + LMI: the purchase the household is already modelling, if any.
  if(purchase){
    seeds["sd.state"] = seed(purchase.state || "NSW", purchaseLabel);
    seeds["sd.price"] = seed(r2(purchase.price), purchaseLabel);
    seeds["sd.fhb"] = seed(purchase.firstHomeBuyer ? "yes" : "no", purchaseLabel);
    seeds["lmi.price"] = seed(r2(purchase.price), purchaseLabel);
    seeds["lmi.deposit"] = seed(Number(purchase.depositPct) || 0, purchaseLabel);
  } else {
    seeds["sd.state"] = seed("NSW", "enter yours", "No purchase scenario to start from", "manual");
    seeds["sd.price"] = manual("No purchase scenario to start from");
    seeds["sd.fhb"] = seed("no", "enter yours", "No purchase scenario to start from", "manual");
    seeds["lmi.price"] = manual("No purchase scenario to start from");
    seeds["lmi.deposit"] = manual("No purchase scenario to start from");
  }
  seeds["sd.manualDuty"] = manual("Only a state with no modelled scale asks for this");

  // Loan repayments: in scenario mode the what-if's mortgage; otherwise the biggest
  // loan the household actually has.
  if(mode && purchase){
    seeds["rep.loan"] = seed(r2(purchase.loanAmount), purchaseLabel);
    seeds["rep.rate"] = seed(Number(purchase.rate) || 0, purchaseLabel);
    seeds["rep.term"] = seed(Number(purchase.termYears) || 30, purchaseLabel);
    seeds["rep.type"] = seed(purchase.repaymentType === "IO" ? "IO" : "PI", purchaseLabel);
  } else if(loan){
    seeds["rep.loan"] = seed(r2(loan.balance), "from Accounts", loan.name);
    seeds["rep.rate"] = seed(Number(loan.rate) || 0, "from Accounts", loan.name);
    seeds["rep.term"] = seed(Number(loan.termYears) || 30, "from Accounts", loan.name);
    seeds["rep.type"] = seed(loan.type === "IO" ? "IO" : "PI", "from Accounts", loan.name);
  } else {
    seeds["rep.loan"] = manual("A loan in Accounts will seed this");
    seeds["rep.rate"] = manual("A loan in Accounts will seed this");
    seeds["rep.term"] = manual("A loan in Accounts will seed this");
    seeds["rep.type"] = seed("PI", "enter yours", "A loan in Accounts will seed this", "manual");
  }

  // Borrowing power, completely: take-home, living costs and other repayments from
  // the plan (CA-1's sums, to the cent — no rounding to dollars), the household's
  // adults and dependants, and a rate/term from the loan or purchase being modelled.
  if(snap.household){
    seeds["bp.income"] = seed(r2(snap.incomeMonthly), planLabel,
      Number(snap.ipRentMonthly) > 0 ? "Investment rent counted at 80%, as lenders count it" : "");
    seeds["bp.living"] = seed(r2(snap.livingMonthly), planLabel,
      Number(snap.ipExpensesMonthly) > 0
        ? "Rent/home costs and the investment property's running costs counted ✓"
        : "Rent/home costs counted ✓");
    seeds["bp.other"] = seed(r2(snap.otherMonthly), mode ? planLabel : "from Accounts",
      mode && purchase ? "Investment loan and this what-if's mortgage repayments"
        : Number(snap.otherMonthly) > 0 ? "Investment loan repayments" : "No other repayments on the household");
    seeds["bp.adults"] = seed(Math.min(2, Math.max(1, Number(snap.adults) || 1)), "your household");
    seeds["bp.dependants"] = seed(Math.max(0, Number(snap.dependants) || 0), "your household",
      "Saved to your household");
  } else {
    seeds["bp.income"] = manual("Add income on Money and this fills itself");
    seeds["bp.living"] = manual("Add budget lines on Money and this fills itself");
    seeds["bp.other"] = manual("");
    seeds["bp.adults"] = seed(1, "enter yours", "", "manual");
    seeds["bp.dependants"] = seed(0, "enter yours", "Saved to your household", "manual");
  }
  if(mode && purchase){
    seeds["bp.rate"] = seed(Number(purchase.rate) || 0, purchaseLabel);
    seeds["bp.term"] = seed(Number(purchase.termYears) || 30, purchaseLabel);
  } else if(loan){
    seeds["bp.rate"] = seed(Number(loan.rate) || 0, "from Accounts", loan.name);
    seeds["bp.term"] = seed(Number(loan.termYears) || 30, "from Accounts", loan.name);
  } else if(purchase){
    seeds["bp.rate"] = seed(Number(purchase.rate) || 0, purchaseLabel);
    seeds["bp.term"] = seed(Number(purchase.termYears) || 30, purchaseLabel);
  } else {
    seeds["bp.rate"] = seed(6, "example rate — enter yours", "No loan or purchase to take a rate from", "standard");
    seeds["bp.term"] = seed(30, "standard term — enter yours", "No loan or purchase to take a term from", "standard");
  }
  return seeds;
}
