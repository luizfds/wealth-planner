# Household decision review after PR #661

Baseline 0f1d4a3, app version 3.458.0. The review uses synthetic data. Priority follows the risk of an incorrect decision, then how often a household encounters the issue. Mobile testing uses browser viewports. A physical phone and a production backup are outside this review.

## What changed

| Area | Baseline finding | Branch behaviour | Remaining risk |
|---|---|---|---|
| Bank import and transactions | Equal prices a day apart can pair two unrelated named merchants. A default match changes an existing entry. | A disagreement between merchant words requires an explicit choice. The user can match or import separately. | Descriptions sharing a generic word can still agree. This is a rule, not a probability. |
| Income, Budget and Monthly review | The regular target list excluded irregular receipts from money in. Using the irregular target total would count a full year. | Read dated irregular receipts for the month, keep regular targets intact, show the biggest category overrun and link to the breakdown. | Distributions remain in investment reports. A removed income target cannot supply a current label. |
| Bills and event budgets | Price checks and committed event payments already exist. A second entry screen would repeat work. | Reuse the recurring bill detector. Include commitments and protected savings in the offset suggestion limit. | Several partial payments can still be ambiguous. |
| Today and Kit | The weekly notice could pick a scenario observation and a large combined property exposure was called one property. | Keep scenarios out of that notice. Surface one eligible offset comparison or recurring bill increase. Compare modelled 12-month savings with the conditional annual price increase. | These annual figures are different kinds of impact. Neither is guaranteed. |
| Accounts, goals and property | Reserve coverage, repayments and rental results require jumping between tools. | Financial health groups current cover, projected room, scheduled property repayments and annual rental cash flow. Each opens its source. | Emergency cover uses gross cash and offsets. Protected room also accounts for goals and commitments. |
| Portfolio, retirement and tax | Useful measures already exist in specialist screens. | Reuse money-weighted returns, largest holding, simulated success at the saved age, and the ownership check. Withhold affected totals for missing conversions. | Fund holdings are not looked through. Ownership checks alone cannot validate tax returns. |
| Plan | A reduction in hours could be calculated but only a purchase could be saved. | Save the monthly take-home reduction, reopen it and compare modelled retirement results under identical paths. No transaction is created. | Salary-only taxes. Retirement uses the full purchase in year one and income changes until retirement. Timing, offset costs and alternative project scopes stay in the cash comparison. |
| Reports and data quality | A missing historical loan balance falls back to today's balance in the historical valuation. | Withhold the monthly wealth delta when the opening loan or offset observation is missing. Show recorded movements by component otherwise. | Last recorded values can be stale. Changes in holdings include contributions. |
| Navigation and settings | The landing screen already has controls for forecasts, goals and display preferences. | Keep the daily screen short. Load financial health only when requested. Keep detailed editing in the existing screens. | Check reachability and keyboard behaviour on a physical phone before release. |

## Review sequence

1. Open Today → Household overview → Financial health. Check the selected month on savings and open Retirement from the modelled result.
2. In Monthly review compare a month with a bonus and a month without it. Check the regular target and the list of dated receipts. Open the net worth disclosure and check whether records support the comparison.
3. In Plan simulate a 20% reduction on an existing salary. Check retirement assumptions, save and reopen. A salary that cannot be reconciled to employer contributions may yield a warning.
4. Import a synthetic debit for the same price at a different shop one day later. Confirm the old entry stays unchanged until a choice is made.

## Next decisions

1. Reconcile salary changes against actual employer components, other taxable income, HELP and household tax settings before presenting personal tax outcomes.
2. Let users choose between several possible historical transactions and review the effect on splits, attachments and refunds before saving.
3. Introduce an opt-in household baseline for changes between visits. Specify storage, deletion, backup and household-switch behaviour before persisting figures.
