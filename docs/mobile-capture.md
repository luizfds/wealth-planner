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
