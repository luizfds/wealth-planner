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
- [ ] Explain differences by reason, apply distinct variable income and rent rules and prioritise actual deposits above gross earnings.
- [ ] Reconcile partial bills, weekend and holiday shifts, unmatched card repayments and changed amounts in one monthly close.

## 2. Cash allocation

- [x] Distinguish tracking from fixed reservations, prevent overlapping goal progress and protect reservations in offset timing and cash comparisons.
- [ ] Show cash, commitments, reserves and free cash consistently across Accounts, Today and Kit.
- [ ] Reconcile emergency goals and settlement allocations that refer to the same money.

## 3. Today

- [x] Lead with the household’s 12-month outlook and fold routine payday detail. Retain urgent account warnings.
- [ ] Provide a payday preference, material changes since last visit, selectable horizons and one prioritised opportunity.
- [ ] Keep Today focused on outlook, attention, commitments and opportunities.

## 4. Unified action inbox

- [ ] Prioritise urgent actions and separate routine notices from household, import, receipt and event tasks.
- [ ] Keep confidently filed imports together and leave uncategorised rows for review.
- [ ] Resolve duplicates, category, event and unusual spending issues once per transaction with merchant history, combined search, historical corrections and equal or percentage splits.
- [ ] Simplify Budget to monthly totals, exceptions, collapsed on-track lines and search. Distinguish structural overruns from temporary costs.

## 5. Purchase and commitment management

- [x] Support wishlist, planned and committed amounts, transaction-based paid status and an items-only forecast.
- [ ] Provide store totals, delivery status, direct payment allocation and searchable payments.
- [ ] Link quotes, receipts, warranties, installation, refunds, cancellations and cross-event moves.
- [ ] Compare optional purchases and committed costs under separate forecast scenarios.

## 6. Financial decision centre

- [ ] Connect affordability, spare cash, refinancing, property, work, retirement and rate questions to Plan tools.
- [ ] Compare a saved option with current estimates and explain household reserve limits.
- [ ] Record actual outcomes, compare with estimates and consolidate overlapping workflows.
- [ ] Lead retirement with simulation uncertainty and downside outcomes.

## 7. Proactive Kit

- [ ] Explain committed purchases, savings protection and investment concentration with evidence and actions.
- [ ] Surface material recurring bill increases and annual impact. Distinguish recorded, calculated, forecast and suggested figures.
- [ ] Prioritise settlement, mortgage, duplicate, goal, tax and saved-decision prompts alongside editable routine suggestions.

## 8. Property and investments

- [ ] Provide a property overview with equity, debt, cash flow, rates and offset benefit.
- [ ] Surface portfolio return and holding concentration, with explicit limits for missing costs and ETF overlap.
- [ ] Connect refinance fees and break-even, fixed expiry, insurance, rental reviews, maintenance reserves, sale comparisons and settlement readiness.
- [ ] Show household property exposure and underlying ETF overlaps when holdings data is available.

## 9. Tax action centre

- [ ] Prioritise missing ownership and allow direct correction. Show supporting document progress, refund or payable and super actions.
- [ ] Connect deductible transactions, capital gains, evidence and financial-year deadlines.

## 10. Reporting and settings

- [ ] Prioritise month, cash flow, wealth changes, investment and property performance and annual tax reports. Preserve the searchable catalogue.
- [ ] Explain budget changes using the same drill-down data as the report.
- [ ] Reconcile net worth changes to activity before generating explanations.
- [ ] Simplify category management and improve settings discovery.

## Review protocol

Use synthetic household data only. Check narrow mobile layouts, light and dark themes, shared calculations, persistence and undo. Run npm test, npm run check and the affected browser journeys. Preview privately before merging. Keep open tasks here until verified.
