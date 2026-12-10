import { calcRepaymentMonthly, loanBalance, loanRateOn } from "./property.js";

export const RATE_REVIEW_CUT = 0.25;
export const RATE_REVIEW_MONTHS = 60;

export function mortgageRateInput(target, today){
  const { loan } = target;
  const balance = loanBalance(loan, today);
  if(target.planned || !(balance > 0) || loan.settlementDate > today) return null;
  const rawRate = loanRateOn(loan, today);
  const rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : null;
  const io = loan.repaymentType === "IO";
  const term = Number.isFinite(Number(loan.termYears)) ? Number(loan.termYears) : 0;
  let months = Math.min(RATE_REVIEW_MONTHS, term > 0 ? Math.round(term * 12) : io ? RATE_REVIEW_MONTHS : 0);
  if(loan.endedOn){
    const [year, month, day] = today.split("-").map(Number);
    const [endYear, endMonth, endDay] = loan.endedOn.split("-").map(Number);
    months = Math.min(months, (endYear - year) * 12 + endMonth - month - Number(endDay < day));
  }
  return {
    balance, rate, io, term, months: Math.max(0, months),
    offset: Math.max(0, Number(target.currentOffset ?? loan.offsetBalance) || 0),
    coverage: Math.min(1, Math.max(0, Number(target.fraction) || 0)),
    fixedUntil: loan.fixedUntil >= today ? loan.fixedUntil : ""
  };
}

function schedule(loan, rate, coverage, months){
  let balance = loan.balance;
  const monthlyRate = rate / 1200;
  const offset = loan.offset * coverage;
  const payment = !loan.io ? calcRepaymentMonthly(balance, rate, loan.term, "PI") : Math.max(0, balance - offset) * monthlyRate;
  const interest = [];
  for(let month = 0; month < months; month++){
    const charge = Math.max(0, balance - offset) * monthlyRate;
    interest.push(charge);
    if(!loan.io) balance = Math.max(0, balance + charge - payment);
  }
  return { interest, payment };
}

const coversCosts = amount => amount >= -0.005;

// Compare interest and fees. The scheduled payment is shown separately because its principal component builds equity.
export function compareMortgageOffer(loan, offer, taxForYear = (_interest) => /** @type {number|null} */ (0)){
  if(loan.rate == null || loan.months < 1) return null;
  const { rate, costs = 0, cashback = 0, annualFees = 0, coverage = loan.coverage } = offer;
  if(![rate, costs, cashback, annualFees, coverage].every(Number.isFinite) || rate < 0 || costs < 0 ||
    cashback < 0 || coverage < 0 || coverage > 1) return null;
  const { months } = loan;
  const before = schedule(loan, loan.rate, loan.coverage, months);
  const after = schedule(loan, rate, coverage, months);
  const savings = before.interest.map((interest, i) => interest - after.interest[i]);
  const annualTaxes = [];
  for(let start = 0; start < months; start += 12){
    const year = savings.slice(start, start + 12);
    const annualInterest = year.reduce((sum, n) => sum + n, 0) * 12 / year.length;
    annualTaxes.push(taxForYear(annualInterest));
  }
  const afterTax = annualTaxes.every(tax => tax != null && Number.isFinite(tax));
  let interestSaved = 0, taxChange = 0;
  const netUpfront = costs - cashback;
  let breakEven = coversCosts(-netUpfront) ? 0 : 1;
  const points = [];
  for(let i = 0; i < months; i++){
    interestSaved += savings[i];
    if(afterTax) taxChange += annualTaxes[Math.floor(i / 12)] / 12;
    const net = interestSaved - taxChange - netUpfront - annualFees * (i + 1) / 12;
    if(!coversCosts(net)) breakEven = i + 2;
    points.push({ interestSaved, taxChange, net });
  }
  const end = points.at(-1);
  return { afterTax, netUpfront, first: points[Math.min(12, months) - 1], firstMonths: Math.min(12, months),
    end, months, breakEven: breakEven <= months ? breakEven : null, paymentChange: after.payment - before.payment };
}

export function mortgageRateBenchmark(loan, taxForYear){
  if(!loan || loan.rate == null || loan.months < 1 || loan.fixedUntil) return null;
  const rate = Math.max(0, Math.round((loan.rate - RATE_REVIEW_CUT) * 100) / 100);
  const result = compareMortgageOffer({ ...loan, months: Math.min(12, loan.months) }, { rate }, taxForYear);
  return result && result.end.interestSaved > 0.005 ? { ...result, rate } : null;
}

// The highest quoted rate, to a hundredth of a percentage point, that covers costs in the first year.
export function mortgageBreakEvenRate(loan, offer){
  if(loan.rate == null || loan.months < 1) return null;
  const firstYear = { ...loan, months: Math.min(12, loan.months) };
  const works = cents => coversCosts(compareMortgageOffer(firstYear, { ...offer, rate: cents / 100 })?.end.net);
  if(!works(0)) return null;
  // An interest-free balance or waived fees can let even today's rate cover costs.
  let low = 0, high = Math.floor(loan.rate * 100 + 1e-6);
  while(low < high){
    const mid = Math.ceil((low + high) / 2);
    if(works(mid)) low = mid;
    else high = mid - 1;
  }
  return low / 100;
}
