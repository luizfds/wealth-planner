# Mobile entry review

Baseline 867729f (v3.457.0). The app's Chromium journeys used a demo household, 740 px high, without a software keyboard. These measurements describe layout and actions in this fixture. They do not measure real-world completion time.

## Repeat a purchase

From Money → Budget, the previous path used Log spend, a recent merchant, Use suggestion and Log spend. The new path uses Log spend, the repeat row and Save purchase. Counts exclude typing and focusing the amount. Picking the shortcut first focuses a blank amount. Change details retains the amount and makes the destination, date, account and category editable.

| Width | Previous sheet scroll range after suggestion | New range after picking a repeat |
| --- | ---: | ---: |
| 320 and 360 px | 336 px | 0 px |
| 390 and 430 px | 293 px | 0 px |

Both themes used two synthetic Marigold Fresh purchases on the same groceries line and account. The mobileCapture journey also checks editing and a single saved transaction. The two shortcuts come from recent consistent history. They are optional and never authorise a payment.

## Other paths

Distance from the bottom of the initial viewport to the bottom of the save button, before and after the sticky action. Zero means the button fits. The figures exclude scrolling to optional fields.

| Path | 320 px | 390 px |
| --- | ---: | ---: |
| Manual purchase | 272 → 0 px | 212 → 0 px |
| Refund | 138 → 0 px | 95 → 0 px |
| Event purchase | 228 → 0 px | 185 → 0 px |

The two shortcuts make the initial manual sheet about 150 px taller. Typing a merchant or selecting a budget line hides them. Review with a physical phone keyboard, large text and long merchant names before expanding suggestions. Keep the existing receipt, property and split flows separate from repeat purchases.

## Combined review on codex/mobile-capture

The measurements above describe the initial repeat-purchase change. The following pass also shortens the initial list to four budget lines for ordinary spending, with search and More for the rest.

| Screen | What to try |
| --- | --- |
| Budget | Compare the Lifestyle figure with Monthly budget. Expand the latter for spending across the household, excluding set-aside pots. |
| Log spend | Enter a merchant first or use a recent purchase. Check the selected account, change the line and verify the amount stays put. |
| Event budgets | On events with three or more items, search a store and filter by Part paid or Covered. Clear the filters to return to the original groups. The overall budget always covers the full event. |
| Accounts | Expand the cash and reserves summary for a breakdown. A funding gap means the model cannot maintain the reserves across the forecast period. |
| Property | Open Property overview. With multiple properties, select one to review its loans, equity and cash flow. |
| Plan | Compare a purchase and select a timing row. Save and reopen the comparison to check the selection. Half now models a smaller purchase with no second instalment. |
| Today | Use Log purchase beside a Kit routine. It opens an editable draft. Tap the routine itself for the evidence. |
| Settings | Open Preferences and use the shortcuts or search. One matching section opens automatically. |

### Follow-up checks for PR #661

- In Log spend, type three letters of a merchant with consistent recent purchases. Choose a suggestion and check the account and destination. Enter the new amount yourself.
- In Budget, open Over budget to see excess amounts in descending order. Each uses its own billing window. With the inbox closed, Kit highlights one current settlement, rate expiry, bill increase or savings pace issue when available.
- In Event budgets, use Shopping list to group by store, filter and edit. The Trips year link changes the household preference.
- In Accounts, open Allocate savings. Try assigning more than the balance to two linked goals, then correct the amounts and save. Check Undo. This sets reservations without transferring funds.
- Open a property section from its overview. On Today, use Compare options when the forecast has spare cash. In Plan, try a timeframe suggestion and change it before comparing.
