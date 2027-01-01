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
- [x] Let users designate variable deposits by income line. Compare variable amounts at month end while keeping regular salary checks. See 39392e8 and b25e14b.
- [x] Show explicit partial bills, unmatched card payments, price differences and weekend or common fixed holiday postings during close. Require a matching payment as evidence. See 4ee1d15 and 81353a8.
- [x] Offer common regional and movable holiday hints with optional local dates. Let users assign partial imports already linked to a bill to a nearby occurrence.

## 2. Cash allocation

- [x] Distinguish tracking from fixed reservations, prevent overlapping goal progress and protect reservations in offset timing and cash comparisons.
- [x] Show cash, commitments, reserves and free cash consistently across Accounts, Today and Kit.
- [x] Let goals explicitly count toward emergency or settlement protection, capped by the modelled need. See 4ee1d15.

## 3. Today

- [x] Lead with the household’s 12-month outlook and fold routine payday detail. Retain urgent account warnings.
- [x] Add 3, 6 and 12 month outlooks, payday expansion, an in-session low balance change and a 12-month spare cash opportunity. See e9b1458.
- [x] Compare changes between visits using an opt-in household baseline stored with household data.
- [x] Group outlook, urgent tasks, upcoming commitments and opportunities while keeping account warnings and habit prompts accessible.

## 4. Unified action inbox

- [x] Prioritise urgent actions and separate routine notices from household, import, receipt and event tasks.
- [x] Keep confidently filed imports together and leave uncategorised rows for review.
- [x] Split purchases between two destinations equally or by percentage.
- [x] Show duplicate, event and unusual amount evidence with the current import. Search across name, account, amount and date. Offer opt-in corrections to earlier imports with matching merchant, account and filing. See d960351 and b25e14b.
- [ ] Finish non-event duplicates and ambiguous matches without leaving review. Keep corrections explicit for split, refunded or document-linked purchases.
- [x] Show monthly totals and search budget lines by name, category or account.
- [x] Keep all-line groups collapsed by default and compare the last six full months with the current plan. Highlight recurring and occasional overruns and potential price changes. See e9b1458.

## 5. Purchase and commitment management

- [x] Support wishlist, planned and committed amounts, transaction-based paid status and an items-only forecast.
- [x] Provide store totals, delivery status, direct payment allocation and searchable payments.
- [x] Attach quotes, receipts and warranties to items. Track installations, cancellations and logged refunds. Move unpaid items within the same event type. See 39392e8 and b25e14b.
- [x] Move ordinary paid items and linked refunds between trips and projects after comparing budget impacts. Shared or conflicting links block the move.
- [x] Use the same forecast to compare current project plans, committed items and all items including wishlist. Exclude cancellations. See 8fae089 and b25e14b.

## 6. Financial decision centre

- [x] Link purchase, spare cash, refinance, property purchase, growth, retirement and interest rate questions to Plan tools.
- [x] Estimate a reduction in work hours through take-home pay, income tax, levy and employer super contributions. See 8fae089.
- [x] Run the linked income change through household tax and retirement simulations, including downside outcomes and the first age reaching 90% modelled success.
- [x] Compare a saved option with current estimates and explain household reserve limits.
- [x] Save a decision note and compare the actual amount with the estimate without creating a transaction.
- [x] Carry the offset amount into Money decisions and share reserve calculations. See 8fae089.
- [x] Carry the account and amount in both directions between offset timing and spare cash comparisons. Keep the dated offset model separate from Plan’s annual comparison.
- [x] Lead retirement with simulation uncertainty and downside outcomes.

## 7. Proactive Kit

- [x] Explain committed purchases, savings protection and investment concentration with evidence and actions.
- [x] Show annual impact and payment history for increases after two stable monthly payments.
- [x] Label evidence for purchases, cash forecasts, records and proposed actions. Carry a purchase amount from Kit to Plan. See 441223d and f8019b0.
- [ ] Complete evidence labels for legacy Kit replies and mixed answers.
- [x] Surface settlement, mortgage expiry and goal pace prompts in the existing inbox alongside duplicate, tax and saved decision reviews. See 441223d.
- [ ] Rank non-urgent prompts by comparable impact and confidence across sources.

## 8. Property and investments

- [x] Provide a property overview with equity, debt, cash flow, rates and offset benefit.
- [x] Surface portfolio return and holding concentration, with explicit limits for missing costs and ETF overlap.
- [x] Estimate refinance break-even after fees and surface the next fixed term expiry.
- [x] Compare premiums, rent changes, maintenance reserves and pre-tax sale proceeds. Reference the settlement commitments used by the cash forecast. See dac0563 and 441223d.
- [x] Show direct property exposure and overlapping ETF constituents using supplied percentages. Never scale partial lists to 100%. See 441223d and dac0563.

## 9. Tax action centre

- [x] Prioritise missing ownership and allow direct correction. Show supporting document progress, refund or payable and super actions.
- [x] Link recorded deductions without receipts, capital gains, evidence and the financial year end to Tax actions. See dac0563.

## 10. Reporting and settings

- [x] Prioritise month, cash flow, wealth changes, investment and property performance and annual tax reports. Preserve the searchable catalogue.
- [x] Explain budget changes using the same drill-down data as the report.
- [x] Explain the latest complete month from the net worth check only when the recorded movement reconciles to a cent and there are no stale or newly started balances. See dac0563.
- [x] Simplify category management and improve settings discovery.

## Cross-page workflows

- [x] Reconciliation and merchant memory in Money → Transactions → Review imports. A correction to an older entry requires its own selection.
- [x] Plan → Money decisions → Household timeline includes dated purchase payments, deliveries, installations, settlements, annual bills, irregular income, expiring fixed terms, decision reviews and financial year end. See 8fae089 and f8019b0.
- [x] Plan → Money decisions → Simulate a purchase or reduced hours compares now, half the price now and a three-month delay. The 12-month forecast uses month-end balances. Always check the source account separately.
- [x] Save a purchase comparison with a review date, reopen it from Plan and compare the forecast again. Saving does not post a payment. See `16d087f`.

## Verification and handover

The first implementation is in `0dd5b86`. The follow-up in `be7330c` extends all ten areas. At `16d087f`, all 251 test files and static checks passed. Targeted browser runs during this round covered the mobile household roadmap, import and event review, bills, investments, goals and reports. The final simulator run checked Kit’s $15,000 example through saving and reopening it. A batch stays open while it has unchecked items. For each follow-up, tick the smallest completed item, link the commit or PR and record the relevant regression check here.

- `tests/decisionlab.test.js` covers cancellations, purchase timing, reduced hours, shared reserves, imported transactions, fund exposures, bill postings and attachment backup.
- Calculation coverage in `tests/household-roadmap.test.js` includes shared cash, bill increases, splits, refinance costs, portfolio mix and Kit.
- Run `npm test` and `npm run check`. For the main mobile flows run `SPEED=0 JOURNEYS=householdRoadmap,eventBudgetUx,splitstatementpurchase,kitMoneyDecisions,moneyreviewinbox,monthlyReviewUx node scripts/journeys.mjs`.
- [ ] Review the private preview on a phone and record any changes before opening a PR.

## Review protocol

Use synthetic household data only. Check narrow mobile layouts, light and dark themes, shared calculations, persistence and undo. Run npm test, npm run check and the affected browser journeys. Preview privately before merging. Keep open tasks here until verified.

## Decision review after PR #661

See [assessment and phone review sequence](audits/financial-review-661.md) for baseline findings, evidence and limits. Work is on `codex/financial-review`.

- [x] Require explicit reconciliation of conflicting merchant names at the same price. See a9bb214 and bankimport-match tests.
- [x] Count dated irregular receipts and explain monthly spending and recorded net worth changes. See 3995940 and 7c4860b, monthreview and nwhistory tests.
- [x] Save and reopen a standalone work-hours comparison. Compare retirement paths with the full first-year purchase and reduced take-home pay. See 79a661d and b9061c4, workHoursReview.
- [x] Open a linked financial health summary from Today. Separate household notices from scenario findings. See 45b9178, financialHealth and householdPosition.
- [x] Cap proposed offset transfers by protected room and surface one annual impact in Today. See 2c198b5.
- [x] Add a linked household tax estimate and allow an explicit choice between competing ordinary purchases.
- [ ] Validate impact ranking across additional prompt types.
- [ ] Review the private preview on a physical phone before requesting a PR.

## Household intelligence after PR #662

Branch `codex/household-intelligence` from 1988d39. Test using a synthetic household.

- [x] Bank import · choose a competing ordinary purchase explicitly. Repeated consistent merchant history on the same account can suggest a category. Check the suggestion before importing. See 70b9caf.
- [x] Settings → Preferences · choose a state or territory for common holiday posting hints and prioritise bill or offset opportunities in Kit. Hints alone never mark a bill paid. See 11ab486.
- [x] Today → Household overview · save four totals, reload, compare and replace or remove the baseline. These totals travel with household backups and sync. Monthly review flags changed totals after close. See dc2bacb and 5d15389.
- [x] Plan → Goals · link an income line to a reduced-hours comparison. Check household tax, HELP and super, then save and reopen. This is an annualised estimate. See 21b84c5.
- [x] Properties → Compare rentals · compare planned monthly cash flow and net yield. Check ownership for estimated after-tax cash. Rate sensitivity holds offsets and balances constant and estimates interest only. See f3b6049.
- [x] Add local calendar exceptions, offer a bill occurrence picker and validate linked income through retirement in the mobile browser suite.

Verification included 251 passing test files, 19 browser journeys including rentalComparison, linkedHours and reviewPreferences, and the full smoke suite at 320, 390, 768 and 1280 pixels. Light and dark were both exercised at 390 and 1280 pixels.

## Financial follow-through after PR #663

Branch `codex/financial-follow-through` from fb00a30. Private preview before PR.

### Phone review

1. **Today** — expand Financial opportunities. Check up to three prompts. Project shortfalls take precedence over annual estimates. Within annual estimates Kit honours the household priority, then compares dollar impact and breaks ties by evidence. Dismiss a prompt and reload. Settings → Kit and household reviews restores dismissed prompts and accepts local holiday dates.
2. **Money → Budget** — review an ordinary duplicate or a smaller payment filed against a recurring bill. Pick a due date within 31 days and check the remainder. Merchant rules leave linked, refunded and split purchases for explicit review. Monthly review links straight to the first outstanding section.
3. **Money → Events** — edit a paid item, choose another event and review the two remaining budgets. Moving to a trip replaces project payment scheduling with the trip budget line. Check Add → Undo recent changes. Up to six eligible batch changes stay in memory for this session. Later changes to affected records block stale undo.
4. **Plan → Money decisions** — change an amount in the offset planner and bring it back to Plan. Link a salary, model fewer hours and expand retirement odds. The age comparison uses 400 paths per age through 75. Tax and super changes are annual estimates held constant until retirement.
5. **Decisions** — save two dated outcomes and compare the earlier assumptions. New scheduled purchase funding decisions also track changes in net payments for the saved items. A change in payment totals can include corrections to older records. Other outcomes are manually entered and never add a bank transaction.

### Verification and open work

- [x] Browser journeys cover the deposit move and undo, duplicate removal, dismissal and reload, profile preferences, offset round trip, retirement and historical outcomes. See followThrough, kitOpportunities, reviewPreferences, kitMoneyDecisions and linkedHours in scripts/journeys.mjs.
- [x] Calculation checks cover linked refunds, instalments, duplicate safeguards, ranking and net payments in tests/household-roadmap.test.js.
- [ ] Physical phone review, including the keyboard and long merchant names in both themes.
- [ ] Multi-way duplicates, shared-purchase transfers and unfiled partial imports still need individual review. Extend automatic outcome tracking only where a transaction can be attributed reliably.
- [ ] Continue evaluating Kit evidence and ranking across additional sources. A model estimate remains conditional on the entered rates and balances.

### Weekly adviser and bank screenshot review

- [x] Add → Import a file → Bank screenshot or notification. Read a cropped image locally or paste completed AUD payments. Check the description, date, amount and direction before continuing to the existing bank import review. Confirm there to record the transactions. Discard unrelated rows, check the account and look for duplicates before confirming.
- [x] Reduce repeated spending checks after three consistent, previously reviewed examples on distinct dates. Keep uncertain matches in review.
- [x] Show recorded changes and available cash in the weekly household recap. Flag gaps in investment ownership and concentrated positions where evidence supports them.
- [x] Compare selling a rental with holding for one year. Review the assumptions about tax, costs and the use of sale proceeds. Compare portfolio returns consistently and show a limited distribution tax estimate for supported holdings.
- [x] Shorten long Budget, Categories and Capital gains reports. Keep totals visible, make rows searchable and retain full print and export output. Fold long lists of holding returns.

#### Mobile assessment and follow-up

The offline review covered 52 views at 390 × 844. Long reports hid totals and required repeated scrolling. After the layout change the three longest reports tested fit within four initial screen heights. No page-level horizontal overflow or uncaught browser errors appeared in that run. This checks presentation, not the correctness of every financial projection.

The synthetic notification journey exercises local image reading, pasted text, deleting an unrelated row, editing the amount, and confirming a single transaction. Phone alerts can omit dates, wrap across lines or contain balances. The reader assumes one clear AUD amount per line and leaves uncertain fields for review. It has no background access to device notifications.

- [ ] Check cropped examples from different banks on physical phones, including dark screenshots, multiple payments, a subsequent matching statement and keyboard handling. Never commit real notifications or household data.
- [ ] Revisit dense Budget editing and the remaining Shares detail. Test the impact of the repeated-review rule on variable merchants before relaxing it.
