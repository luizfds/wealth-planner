import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareMortgageOffer, mortgageBreakEvenRate, mortgageRateBenchmark, mortgageRateInput } from "../src/calc/mortgagerates.js";

const today = "2026-12-10";
const loan = { balance: 600000, rate: 6, repaymentType: "IO", termYears: 25, offsetBalance: 75000 };
const model = mortgageRateInput({ loan, currentOffset: 100000, fraction: 1 }, today);
const rounded = value => Math.round(value * 100) / 100;

test("rate review reads the current rate, rolled offset and partial offset benefit", () => {
  const input = mortgageRateInput({ loan: { ...loan, rateHistory: [
    { date: "2026-01-01", rate: 6 }, { date: "2026-12-01", rate: 5.8 }, { date: "2026-12-15", rate: 5.9 }
  ] }, currentOffset: 100000, fraction: 0.5 }, today);
  const result = mortgageRateBenchmark(input, amount => amount * 0.3);
  assert.equal(input.rate, 5.8);
  assert.equal(result.rate, 5.55);
  assert.equal(result.afterTax, true);
  assert.equal(rounded(result.first.interestSaved), 1375);
  assert.equal(rounded(result.first.net), 962.5);
  assert.equal(mortgageRateInput({ loan: { ...loan, settlementDate: "2026-12-11" } }, today), null);
  assert.equal(mortgageRateInput({ loan: { ...loan, endedOn: today } }, today), null);
  assert.equal(mortgageRateBenchmark(mortgageRateInput({ loan: { ...loan, fixedUntil: today } }, today)), null);
  assert.equal(mortgageRateBenchmark(mortgageRateInput({ loan: { ...loan, rate: "" } }, today)), null);
});

test("break-even uses interest, tax and fees and shows the best first-year quote before tax", () => {
  const offer = { rate: 5.6, costs: 1500, cashback: 500, annualFees: 200 };
  const withTax = compareMortgageOffer(model, offer, amount => amount * 0.3);
  assert.equal(withTax.breakEven, 10);
  assert.equal(rounded(withTax.first.net), 200);
  assert.equal(rounded(withTax.end.net), 5000);
  assert.equal(rounded(withTax.paymentChange), -166.67);
  assert.equal(mortgageBreakEvenRate(model, offer), 5.76);
  const unknownTax = compareMortgageOffer(model, offer, () => null);
  assert.equal(unknownTax.afterTax, false);
  assert.equal(unknownTax.breakEven, 7);
  assert.equal(rounded(unknownTax.first.net), 800);
});

test("a lower rate can lose money when it removes an offset, even with cashback", () => {
  const offer = { rate: 5.8, coverage: 0, cashback: 2000 };
  const result = compareMortgageOffer(model, offer);
  assert.equal(result.breakEven, null);
  assert.equal(rounded(result.first.net), -2800);
  assert.equal(rounded(result.first.interestSaved), -4800);
  assert.equal(rounded(result.paymentChange), 400);
  assert.equal(mortgageBreakEvenRate(model, { ...offer, costs: 50000 }), null);
});

test("principal repayment is not counted as savings, and payoff caps the comparison", () => {
  const input = mortgageRateInput({ loan: { ...loan, repaymentType: "PI", termYears: 1 }, fraction: 0 }, today);
  const result = compareMortgageOffer(input, { rate: 0, costs: 500 });
  assert.equal(result.months, 12);
  assert.equal(result.first, result.end);
  assert.ok(Math.abs(result.first.interestSaved - (600000 * 0.06)) > 10000);
  assert.ok(Math.abs(result.first.interestSaved + result.paymentChange * result.months) < 0.005);
  assert.equal(result.breakEven, 1);
  assert.equal(mortgageRateInput({ loan: { ...loan, endedOn: "2027-03-09" } }, today).months, 2);
});

test("a fully offset interest-only loan can save from lower fees without a rate cut", () => {
  const input = { ...model, offset: model.balance };
  assert.equal(mortgageRateBenchmark(input), null);
  assert.equal(compareMortgageOffer(input, { rate: 6, annualFees: -120 }).first.net, 120);
  assert.equal(compareMortgageOffer(input, { rate: 6, annualFees: -120 }).breakEven, 0);
});
