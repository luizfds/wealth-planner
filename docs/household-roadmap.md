# Wealth Planner household roadmap

This is the working checklist for the post-PR #659 assessment. The mobile assessment used a synthetic household. Impact is a product judgement out of ten. A tick means implemented on this branch. Open boxes include partial work. Deployment and user acceptance are separate from implementation.

| Batch | Focus | Impact | Effort |
|---|---|---:|---|
| 1 | Accuracy and reconciliation | 10 | Medium |
| 2 | Cash allocation and goal protection | 10 | High |
| 3 | Today financial outlook | 10 | Medium |
| 4 | Unified action inbox | 9 | High |
| 5 | Purchase and commitment management | 9 | Medium |
| 6 | Financial decision centre | 10 | High |
| 7 | Proactive Kit intelligence | 9 | High |
| 8 | Property and investment dashboards | 8 | High |
| 9 | Tax action centre | 8 | Medium |
| 10 | Reports and settings | 7 | Medium |

## 1. Accuracy and reconciliation

- [x] Flag differences beyond $2 for completed months and scheduled monthly pay due now. Accept and undo by deposit and plan amount.
- [x] Show expected bank deposits first and let users record a reason for a mismatch. Check rent at month end.
- [ ] Separate variable income matching from fixed salaries across all schedules.
- [ ] Reconcile partial bills, weekend and holiday shifts, unmatched card repayments and changed amounts in one monthly close.

## 2. Cash allocation

- [x] Distinguish tracking from fixed reservations, prevent overlapping goal progress and protect reservations in offset timing and cash comparisons.
- [x] Show cash, commitments, reserves and free cash consistently across Accounts, Today and Kit.
- [ ] Reconcile emergency goals and settlement allocations that refer to the same money.

## 3. Today

- [x] Lead with the household’s 12-month outlook and fold routine payday detail. Retain urgent account warnings.
- [ ] Provide a payday preference, material changes since last visit, selectable horizons and one prioritised opportunity.
- [ ] Keep Today focused on outlook, attention, commitments and opportunities.

## 4. Unified action inbox

- [x] Prioritise urgent actions and separate routine notices from household, import, receipt and event tasks.
- [x] Keep confidently filed imports together and leave uncategorised rows for review.
- [x] Split purchases between two destinations equally or by percentage.
- [ ] Resolve duplicate, category, event and unusual spending issues once per transaction. Add merchant history, combined search and historical corrections.
- [x] Show monthly totals and search budget lines by name, category or account.
- [ ] Collapse on-track lines and distinguish structural overruns, price increases and temporary expenses.

## 5. Purchase and commitment management

- [x] Support wishlist, planned and committed amounts, transaction-based paid status and an items-only forecast.
- [x] Provide store totals, delivery status, direct payment allocation and searchable payments.
- [ ] Link quotes, receipts, warranties, installation, refunds, cancellations and cross-event moves.
- [ ] Compare optional purchases and committed costs under separate forecast scenarios.

## 6. Financial decision centre

- [x] Link purchase, spare cash, refinance, property purchase, growth, retirement and interest rate questions to Plan tools.
- [ ] Model reducing work hours across income, tax and retirement.
- [x] Compare a saved option with current estimates and explain household reserve limits.
- [x] Save a decision note and compare the actual amount with the estimate without creating a transaction.
- [ ] Consolidate overlapping offset and spare cash workflows.
- [x] Lead retirement with simulation uncertainty and downside outcomes.

## 7. Proactive Kit

- [x] Explain committed purchases, savings protection and investment concentration with evidence and actions.
- [x] Show annual impact and payment history for increases after two stable monthly payments.
- [ ] Consistently label facts, calculations, forecasts and suggestions across Kit.
- [ ] Prioritise settlement, mortgage, duplicate, goal, tax and saved-decision prompts alongside editable routine suggestions.

## 8. Property and investments

- [x] Provide a property overview with equity, debt, cash flow, rates and offset benefit.
- [x] Surface portfolio return and holding concentration, with explicit limits for missing costs and ETF overlap.
- [x] Estimate refinance break-even after fees and surface the next fixed term expiry.
- [ ] Connect insurance comparisons, rental reviews, maintenance reserves, sale comparisons and a shared settlement readiness calculation.
- [ ] Show household property exposure and underlying ETF overlaps when holdings data is available.

## 9. Tax action centre

- [x] Prioritise missing ownership and allow direct correction. Show supporting document progress, refund or payable and super actions.
- [ ] Connect deductible transactions, capital gains, evidence and financial-year deadlines.

## 10. Reporting and settings

- [x] Prioritise month, cash flow, wealth changes, investment and property performance and annual tax reports. Preserve the searchable catalogue.
- [x] Explain budget changes using the same drill-down data as the report.
- [ ] Reconcile net worth changes to activity before generating explanations.
- [x] Simplify category management and improve settings discovery.

## Verification and handover

The first implementation is in `0dd5b86`. The follow-up in `be7330c` extends all ten areas. On this revision, 250 test files passed, the static checks passed and all six targeted browser journeys below passed across runs, including the 320 px event sheet in both themes. A batch stays open while it has unchecked items. For each follow-up, tick the smallest completed item, link the commit or PR and record the relevant regression check here.

- Calculation coverage in `tests/household-roadmap.test.js` includes shared cash, bill increases, splits, refinance costs, portfolio mix and Kit.
- Run `npm test` and `npm run check`. For the main mobile flows run `SPEED=0 JOURNEYS=householdRoadmap,eventBudgetUx,splitstatementpurchase,kitMoneyDecisions,moneyreviewinbox,monthlyReviewUx node scripts/journeys.mjs`.
- [ ] Review the private preview on a phone and record any changes before opening a PR.

## Review protocol

Use synthetic household data only. Check narrow mobile layouts, light and dark themes, shared calculations, persistence and undo. Run npm test, npm run check and the affected browser journeys. Preview privately before merging. Keep open tasks here until verified.
