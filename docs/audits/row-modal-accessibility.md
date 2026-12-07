# Row editor modal accessibility — #278

A row editor was a fixed card/sheet with a backdrop, but its background remained in keyboard and accessibility
navigation. The full-document expanded-editor scan exposed a partly obscured recurring-rule control behind it.

`lib/rowmodal.js` gives the live editor a named dialog role and `aria-modal`. It makes sibling branches inert on the
path from the row to body, leaving the editor's ancestors available. Only inert flags this controller owns are
restored; pre-existing inert state is preserved. The backdrop still closes the editor, and native questions above
it keep their top-layer focus and history. The header's close action retains its visible text in its accessible name.

Tab and Shift+Tab wrap around enabled, visible controls. Programmatic focus outside returns to the editor, and
page shortcuts stay inactive. Opening an existing row focuses its header rather than raising the phone keyboard;
adding a row keeps its existing first-field focus. Closing restores the row opener, or the Add control captured
before its handler replaced the DOM. Unchanged new rows still discard.

A child-list observer, active only while editing, reapplies the boundary after redraws and ignores attribute changes
it makes itself. It disconnects on close. If deletion removes the edited record, it releases the boundary and closes
the overlay instead of treating the next row at the old index as the edited record. This also covers positional rows
without ids; a replacement of an unidentifiable record closes its editor. Undo is then reachable.

Rows save edits immediately. Their new dialog role is excluded from the blanket open-dialog pending-work test;
the existing typed-field tracker still protects incomplete and button-saved inputs. Visible invalid row fields also
count independently, so an unrelated save clearing the typing set does not erase their protection. Thus an idle saved row
can adopt another tab's copy, while pending work, setup and native questions retain their existing protection.
An untouched new row remains provisional and blocks adoption until edited or discarded, preserving its discard identity.

## Verification

The `rowmodals` browser journey checks dialog naming, native accessibility-tree background isolation, actual
Tab/Shift+Tab at 320/390/1280px, shortcut isolation, redraw with a question open, nested Escape/Back, an unfinished
input retained through nested Back, Escape/Done/Back/backdrop closes, focus return, untouched Budget and Cash row
discard, and deletion/Undo for identified and positional records. Existing validation, two-tab and data-safety journeys remain.

Expanded timing/personal-claim/property-claim/invalid-amount axe checks now scan the **whole document**, restoring
the coverage that exposed #278. The original page states also remain full-document scans. A 320px light pass
supplements 390/1280px in both themes. Browser emulation is not actual screen-reader verification.

## Real-device screen reader checks

Use the sample household in a fresh private browser session. Enable the screen reader before opening the app.
Start with Groceries in Money → Budget and Alex’s salary in Money → Income. Use the same steps for the other
editors below. Switch to Advanced if a page is hidden. [Open the sample household](https://luizfds.github.io/wealth-planner/?mock=1)

| Editor | Field to try |
| --- | --- |
| Money → Budget → Groceries | Amount |
| Money → Income → Alex’s salary | Amount |
| Shares → Holding and its lots | Holding units and a lot’s Brokerage |
| Property → Property and its loans | Property value and one loan’s balance |
| Tax → People | Super cap. Enter a negative value to trigger the error. |
| Tax → Returns → Income statements | Gross on a sample income statement. Enter a negative value to trigger the error. |
| Plan → Goals | Target |
| Plan → Scenarios → Buying scenario → Calculators | Price |

1. Activate the editor’s opener. Record the name announced and where the screen-reader cursor lands.
   If the editor opens as a dialog, swipe or navigate forward and backward to check that the background cannot be reached.
2. Move to the field. Record its label and any help. On a phone, try reaching the help through touch exploration.
3. Clear the required amount, leave the field and return to it. Record the error as spoken, including whether it is
   announced automatically or on return. Re-enter the sample value and check that the error clears.
4. Close the editor or collapse the fold. Record whether focus returns to the control used to open it and what is
   announced. For an editor with a confirmation dialog, cancel that question and check that focus returns to its trigger.

### Physical-device results

| Device and browser | Screen reader | Results |
| --- | --- | --- |
| Android phone, Chrome | TalkBack | Pending |
| iPhone, Safari | VoiceOver | Pending |
| Windows desktop, Firefox or Chrome | NVDA or JAWS | Pending |
| Mac, Safari | VoiceOver | Pending |

Record the app, browser, OS and screen-reader versions, the editor and field, the observed announcement and
focus position, and the exact reproduction steps for each failure. Use the sample household in any recordings.
Attach observations to the issue and file a separate issue for each reproducible failure. [Issue #299](https://github.com/luizfds/wealth-planner/issues/299)

### Chromium baseline

In v3.416.4, Chromium at a 390px touch viewport exposed the Groceries and salary rows as named edit dialogs.
The accessibility tree showed the Amount label and its budget or income help. After clearing Amount, the field
was marked invalid and its description also included “Enter an amount — 0 if there isn't one.” Closing either
editor returned browser focus to its row opener. These observations come from Chromium’s accessibility tree and
browser focus. The table records physical-device announcements and screen-reader cursor behavior separately.
