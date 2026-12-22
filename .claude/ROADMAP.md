# Roadmap

The agreed build order, from the September 2026 audit. **Keep the status markers current** — this
file is how a session that didn't run the audit knows what's already been done.

Status values: `[ ] To do` · `[~] In progress` · `[x] Done`

When you finish an item: flip its marker, note the version it shipped in, and strike anything in
"How to verify" that turned out to be wrong. When you start one, flip it to `[~]` in the *first*
commit of the work, not the last — two sessions picking up the same item is the failure this file
exists to prevent.

---

## Why this order

The first two items are **corrections** — the app currently states things that aren't true. The
rest are **capability**. Correct numbers first, because a wrong headline erodes trust in every
other figure on the page, and because items 3–6 all feed the same screens.

Every finding below was measured by driving the app against a household's exported backup at v2.75.0 — not
inferred from reading the code. The figures quoted are invented, round stand-ins that keep each finding's
proportions; the measured ones stay outside the repo (decision 0004).

---

## 1. `[x]` Fix what the FI panel counts — shipped v2.76.0

**Problem.** `renderFireProgress()` (`components/dashboard.js`) measures progress as
`totalNetWorthValue()` against a 4%-rule target. That net worth is *everything you own*:

| Component | Example | Can it fund early retirement? |
|---|---:|---|
| Super | $140,000 | Not until preservation age (60) |
| Vehicle | $10,000 | No |
| Shares + Cash | $20,000 | Yes |
| Property equity | balance | Only investment property |
| **Reported progress** | **20%** | overstated |

Super alone is about a third of the figure driving that percentage. Worse, `propertiesTotalEquityToday()`
(`calc/property.js`) sums **every** property regardless of `kind`, so switching to a Buy scenario
folds the equity in the home you live in into a number you'd supposedly live off.

**What to build.** Split the FI figure into what actually funds early retirement — shares, cash,
investment-property equity — and show super as a separate bar that unlocks at 60. In Australia the
gap between a target retirement age and preservation age is the whole planning problem; the app
can't currently see it.

**What shipped.** `calc/fire.js` — a pure module answering both questions rather than one: whether
the pot will ever be big enough (the 4% rule the app already had) *and* whether you can reach
preservation age on the money that isn't super. Two ages on the panel ("I'm 38 and want to stop
working at 50") drive a year-by-year simulation in **today's dollars** — a real return, which
sidesteps item 2a's nominal-vs-real mismatch for this panel entirely — with a timeline showing the
saving years and the bridge years, coloured by whether the bridge survives.

**Measured on a test backup:**

| | Old panel | Now |
|---|---:|---:|
| Figure driving the headline | $450,000 (total net worth) | $300,000 accessible |
| Super | counted in it | $140,000, shown separately as locked until 60 |
| Vehicle + home equity | counted in it | $10,000, shown as excluded |

At 40 targeting 50: passes, with a 10-year bridge costing $900,000. At 40 targeting 43: fails the
bridge, and the panel names 50 as the earliest age that works.

**A trap if you touch this:** `propertyEquityToday()` already folds in the offset balance and
`liquidAssetsValue()` counts offsets too, so combining them double-counts every offset dollar.
`fireWealthSplit()` uses `propertyIlliquidEquityToday()` for the property side for exactly this
reason.

**Deliberately still open:** only *investment* property equity counts as accessible — a PPOR is
excluded on the grounds that selling it means buying or renting another. If downsizing should ever
be modelled, that's the line to revisit.

---

## 2. `[x]` Make the projection honest about time — shipped v2.77.0

Three related changes to one model (`computeNetWorthSeries` in `calc/engine.js`), plus a fourth
the work uncovered. Done together because they interact and two of them masked each other.

### 2a. `[x]` Show the projection in today's dollars

**Scope changed once item 1 shipped.** The original finding was a nominal series measured against
an FI target frozen in today's dollars (year 9 reported vs year 12 like-for-like). Item 1 replaced
that panel with a real-terms model, so ~~that comparison~~ is gone.

What shipped is the other half: a `Today's dollars / Future dollars` segmented control on the
Projections page (`state.projection.realTerms`, defaulting to real), with the headline, the
chart's aria-label and the Dashboard's projected-net-worth tile all naming the basis. Callers can
pin it — the projection-accuracy panel passes `{ realTerms: false }` because it grades a stored
reference series against real logged net worth, which is nominal by nature.

### 2b. `[x]` Add an income growth rate

`incomeMonthly` was read **once, before the year loop**, and held flat for the whole horizon while
expenses inflated. For example: income $15,000/mo at 0%/yr against expenses $10,000/mo at 3%/yr —
the model had the $5,000/mo surplus **going negative around year 14**, then spent four years of a
20-year horizon assuming a drawdown.

`state.projection.incomeGrowthRate`, defaulting to 3 (matching the inflation default), with its
own number+slider pair on the Projections page. ~~The honest version derives a suggested default
from `item.history`~~ — not built; the rows record pay changes (v2.74.0) but nothing reads them
back as a suggestion yet. Worth doing, and cheap now that the field exists.

### 2c. `[x]` Let ledger rows end

Optional `item.endDate` per row, offered as "Ends (optional)" in the shared `timingFieldsHtml()`
so every ledger page (Income, Expenses, Scenarios housing, property income/expenses) gets it at
once. `calc/ledger.js` gained `isActiveOn` / `isActiveInYear` / `sumFieldActiveInYear`; blank
means "runs forever", which is what every pre-existing row carries and what the model assumed for
everything until now.

Honoured by `computeNetWorthSeries` and by `calc/cashflow.js`, which now sums its smoothed side
**per month** rather than once — otherwise a row ending in month eight would never free up cash in
month nine. A collapsed row carries an "Ends …" pill, red once the date has passed, because a row
still sitting in the list after it ended is still inflating every per-month total on the page.

### 2d. `[x]` The one this uncovered: a renting scenario was never charged rent

Not in the audit, found while verifying 2c — ending the rent row changed the projection by $0.

`scenarioInflatableMonthly()` dropped the `homeLoanRow` because with the purchase leg **on** that
row is the mortgage, which the model replaces with its own amortised repayment (counting both
would charge the same housing cost twice). But with the purchase leg **off**, the very same row is
the rent, and nothing else was paying it. On a test backup the projection assumed **$2,500/mo
more savings** than the Dashboard's own net-savings tile showed for the same scenario.

The decision now lives in one place, `scenarioInflatableHomeItems()` in `calc/property.js`, with
the invest-leg-beats-purchase-leg precedence `computeNetWorthSeries` uses. **If you touch the
homeLoanRow, this is the trap** — the row's meaning depends on the scenario's purchase leg.

**Measured at year 20 on a test backup** (20-year horizon, 7% / 5% / 3% / 3%). Only Renting
has an uncharged `homeLoanRow`, so only Renting moves:

| today's dollars | before rent fix | after |
|---|---:|---:|
| Renting | $5,000,000 | $4,000,000 |
| Buy a house | $4,200,000 | $4,200,000 |
| Buy a unit | $4,400,000 | $4,400,000 |

That **changes the headline's winner** from Renting to Buy a unit. "Renting comes out ahead"
was an artefact of not charging it rent.

On Renting, what v2.76.0 showed against what this ships: $6,300,000 (nominal, income flat) against
$4,000,000 (today's dollars, income growing 3%, rent counted) — the same figure in future dollars
is $7,200,000. 2a is optimistic and 2b pessimistic, so they partly cancel; the rent fix is what
actually moves the ranking.

---

## 3. `[x]` Month-over-month spending — shipped v2.78.0

Nothing in the app compared you against your own past. Every spending view was "this month", "this
cycle" or "this year" — so it could say you were over budget on groceries, but never that
groceries had climbed three months running.

**What shipped.** `calc/trends.js` (pure) plus a "Spending over time" section on the Spending tab:
a headline (this month against your own recent average), "up N months running" callouts, one bar
strip per category over six months, and the numbers behind it under a `<details>`.

Bar strips, **not** the category-by-month grid this item originally called for — six numeric
columns at 390px is a horizontal scroll you have to work at, and "is this climbing" is a shape
question. The table is still there, one disclosure away.

### The two ways this could have lied, and what it cost to find them

Both were only visible by running the panel against a test backup. Neither would have shown up
in a unit test written from the plan.

**1. An unlogged month looks exactly like a month with no spending.** Anyone who started logging
in August has $0 across every earlier month. The first working version reported *"Groceries up
3,124%"* and *"Car up 2 months running"* — confident nonsense, on the first day the panel is
visible. `coveredMonthCount()` now trims the window to the contiguous run of months that were
genuinely being logged, judged against the median of **this household's own** non-empty months
rather than a fixed dollar figure ("typical" is $600 for one person and $12,000 for another).

**2. A part-finished month can't be compared to whole ones.** Comparing raw reports a fall every
time — useless for three weeks of every month. *Scaling the partial month up to a full one looks
like the fix and is worse*: household spending is front-loaded (rent, power, insurance all land in
week one) and this app's own "Catch up on overdue" flow actively encourages logging in bulk.
A third of the way into a month, that projection turned **$2,000 actually spent** into
a confident **"on track for $6,000"** — a rise that never happened.

Every comparison now runs on a **month-to-date** series: this month so far against the *same days*
of earlier months. It never extrapolates, so there's no model of how spending is distributed to
get wrong. Whole months still drive the bars and the table.

### The limit that survived both fixes — read this before extending it

**The app cannot tell "spent more" from "logged more thoroughly."** Nothing short of a bank feed
can. On a test backup August was logged mostly in its last week and September mostly in its
first, so even a same-days comparison read *"515% more"*.

So deltas and streak alerts are withheld until **three** months are logged
(`TRENDS_MIN_MONTHS_FOR_COMPARISON`); below that the panel shows the bars and the numbers and says
plainly why it isn't comparing yet. Two points can't distinguish a trend from a difference. If you
ever loosen that threshold, this is the reason it exists.

### Smaller calls, each with a test

- A **flat** month breaks a streak rather than extending it, or an unchanged direct debit reads as
  a trend forever.
- Streaks run on **settled** months only — the current part-finished one can't support a claim
  about months.
- The average **excludes** the current month, so an outlier isn't partly compared against itself.
- `$0` this month reads **"none yet"**, not "new" — identical in the data (both have a null
  trend), opposite in meaning.
- Categories under **$50 across the window** are dropped, on the *window* total so a once-a-year
  line (car rego) keeps its place.

### Found while verifying this — fixed in v2.78.1

`navigator.serviceWorker.register("sw.js")` **and** the update check's `fetch("index.html?v=…")`
both used **document-relative** URLs, and `nav.js` has already rewritten the address bar to the
current route by the time either runs. One-segment routes resolved correctly by luck; two-segment
ones (`/expenses/*`, `/assets/*`) resolved to `/expenses/sw.js` and 404'd.

Measured on a fresh load of `/expenses/spending` (a shared link, a bookmark, or a reload):

| | before | after |
|---|---|---|
| Service worker | **none registered** — no offline support | registered, scope `/` |
| "Check for updates" | *"Couldn't read the deployed version"* | reports the real version |

Both now go through `appAssetUrl()` in `nav.js`. `tests/asset-urls.test.js` guards the spelling —
see `PROJECT_KNOWLEDGE.md` for why a source-level guard is the right shape here.

---

## 4. `[x]` Income overrides per scenario — shipped v2.79.0

`scenarioTotals()` called `effectiveIncomeItems()` — the same income rows for every scenario. On
a test backup all three scenarios differed only in housing rows (2 vs 5) and zero shared
overrides, so none of these were reachable: one partner dropping to three days, six months off, the
pay rise not arriving. The page was a housing comparison, not a what-if.

**What shipped.** Income rows carry the same sparse `scenarioOverrides` map `state.shared` rows do,
edited through the same "⇄ Vary" panel.

### Why this wasn't just a copy of the expense mechanism

**A Gross row's amount is an input to the tax engine, not a number you can vary at the end.** Change
it and the marginal rate, the Medicare levy, the SG, the concessional cap and Division 293 all move
with it. So the override is applied at the *bottom* of the chain — every read of a Gross row's
amount goes through `resolveSharedAmount` — and `personSuperRows` / `personIncomeBreakdown` /
`computePersonTax` all take an optional `opts` (`{scenario, includeRow}`). Omitted, each behaves
exactly as before, which is what leaves the Income page, `calc/fire.js` and the tax panels alone.

Measured: halving a $12,000/mo gross salary drops that scenario's income by **about $3,800/mo, not the
naive $6,000** — the brackets doing their job, which a net-side override could not have expressed.

`scenarioIncomeRows()` is the single definition of "what does this scenario earn", used by
`scenarioTotals`, `computeNetWorthSeries` and `calc/cashflow.js` alike. Storing a synthetic net row
per person *per scenario* in `state.income` was rejected — N×M computed rows in the Income list, and
those rows are a display artifact, not the source of truth for any total.

`opts.includeRow` exists because `computeNetWorthSeries` honours `item.endDate` year by year and the
filter has to reach **inside** the tax chain: a salary that ends in three years must stop being
taxed, not just stop being counted.

Verified byte-identical output (totals, 20-year series, 12-month cash flow, all three scenarios)
against the previous implementation on a test backup with no overrides set.

### Two pre-existing bugs fixed along the way

- **Renaming or deleting a scenario only walked `state.shared`.** An income override would have been
  silently orphaned: the map keeps the old key, `resolveSharedAmount` stops finding it, and the row
  reverts to its default with nothing on screen to say why. Both paths now walk one
  `overridableRows()` list — **add a third overridable array and this is the place to edit.**
- **`selectScenario()` re-rendered only the Dashboard.** The Expenses budget list pulls in
  `state.home[activeScenario]`, so switching scenarios left it showing the *previous* scenario's
  housing rows — three where the new scenario has five — and with them the budget total, the
  category charts and the Actual-vs-Planned panel. Confirmed on `main` before fixing. Every scenario
  mutation now goes through `refreshScenarioDependentViews()`.

### UI notes

The "⇄ Vary" panel is generalised from `state.shared` to a `(section, idx)` pair, and refuses
anything but `shared`/`income` **by construction** rather than by a check someone can forget —
housing rows already belong to one scenario, property costs are global. Computed rows get no button
at all, which matters more on Income (most of that list is computed) than it did on shared.

A collapsed row that varies carries a **"⇄ $6,000 in Buy a house"** pill naming the active
scenario's own figure. The list shows the *default* amount, so without it the Income page could read
$12,000 while the scenario on screen used half that.

---

## 5. `[x]` Financial year as a first-class period — shipped v2.80.0

A tax return is a **financial-year** document. The app gained the concept in v2.72.0 but only on
reserve budgets, one line at a time — so the *household* had no year: every spending view was "this
month" or "this cycle", the shares YTD timeframe was hardcoded to 1 January, and nothing could
answer "what did we spend this financial year".

**What shipped.** `state.yearBasis` — `"financial"` (default) or `"calendar"` — under a new
**Accounts → Preferences** tab, plus `householdYearBasis()` / `householdYearWindow()` /
`householdYearToDate()` / `householdYearProgress()` in `calc/ledger.js`.

`"rolling12"` is deliberately **not** offered at household level even though `reserveYearWindow`
supports it per line: a rolling window is a way of budgeting one lumpy line, not a year anyone else
recognises, and "what did we spend last year" has to mean something you could put in front of an
accountant.

### What follows it

| Surface | Before | Now |
|---|---|---|
| Spending tab | "this month" / statement cycle only | **"This year so far"** panel — total + category breakdown with shares |
| Exports | config snapshots only | `exportYearTransactionsCsv()` — dated, categorised, period in the filename |
| Reserve lines | unset fell back to a hard `calendar` | unset means **follow my year** |
| Shares timeframe | `YTD` hardcoded to 1 Jan | `FYTD` on the financial basis, measured from the day before the year opened |
| Tax & super | no period named | heading names the year being estimated |

**The year panel is year-to-*date*, never the whole year.** On 11 September an FY is 20% done, and
a figure that silently covers ten weeks while reading like a year is the same failure the spending
trends panel exists to avoid. Nothing is scaled up to a full year, and the panel says how far
through it you are.

**The transactions export is the first period document in this app.** Every other CSV answers "what
does my budget look like"; this answers "what did I spend between these two dates". The category is
resolved through the linked budget line — most transactions carry none of their own, so a raw
`t.category` column would be empty on exactly the rows it matters for.

### Two decisions worth not re-litigating

- **`householdYearWindow` relabels the calendar basis** from `"this year"` to the year number.
  `"this year"` reads correctly in the sentence `reserveYearWindow` was written for (a row's "$X
  actual / $Y planned this year") but as a household year it lands in "$4,000 logged in ___" and in
  an export filename. The per-line label is untouched.
- **A reserve line's explicit basis is never overwritten.** Migration blanks only lines stamped with
  the old *implicit* `calendar` default, so a deliberate choice survives a household change.

**Measured on a test backup:** a financial year so far and the same data on a calendar basis gave
different totals and counts, each naming its own period (figures kept outside the repo).

One bug caught by a test written first: `householdYearProgress` guarded with `nowMs <= startMs`, so
1 July — day one of 365 — reported 0% through the year for the whole of its first day.

`calc/ledger.js` now imports `state.js`. Leaf-ward, not a cycle: `state.js` imports only
`constants.js` and `lib/toast.js`.

---

## 6. `[x]` Tax: HECS first, then deductions — all six shipped, v2.81.0–v2.86.0

`calc/tax.js` covers brackets, Medicare levy, super caps, Division 293, and an honest split between
blended take-home and what lands on a payslip. Not yet modelled, roughly by how many Australians
they affect:

| Gap | Note |
|---|---|
| `[x]` HECS / HELP | **Shipped v2.81.0.** Per-person balance on the Tax & super card; a flat-rate (not marginal) repayment withheld from take-home, with the next threshold and what crossing it costs. Repayment income adds back salary sacrifice and any rental loss, so neither reduces it. On a test backup a $38k balance cuts household net savings **$7,020 → $5,660/mo**. |
| `[x]` Deductions | **Shipped v2.83.0.** Any budget line can be flagged work-related, with a **share** (a phone bill is rarely 100%) and a person. Reduces taxable income, so it cascades into the levy and the MLS tier — but *not* HELP, which is worked out on gross. The panel leads with what the deduction is **worth** at the marginal rate, not what it cost. The year's transactions CSV carries the flag, share and claimant. |
| `[x]` Dividends & franking | **Shipped v2.84.0.** Dividend **per unit** (so it follows the holding when units change) + franked %. Declared **grossed up**, credit as a **refundable** offset — so above a 30% marginal rate a fully franked dividend still costs a top-up, and at a low rate it pays more than the company distributed. Both stated on the card. |
| `[x]` Capital gains | **Shipped v2.85.0.** A sale event per holding (`asset.sales[]`) that reduces the units held, with the **12-month discount** — "more than" 12 months, exactly: 366 days, so a sale one day early costs half the discount. Losses are never discounted. Bounded to the household year, since a sale is a one-off rather than a rate. |
| `[x]` Medicare levy surcharge | **Shipped v2.82.0.** Household toggles for private hospital cover and family thresholds; flat-rate (not marginal) tiers, with the next tier and its step cost. Always states both directions — with cover it names what the cover is saving, so "is a policy worth it" is answerable. Family tiers are set by **combined** household income, then charged on each person's own. |
| `[x]` Property depreciation | **Shipped v2.86.0.** Capital works (2.5% of **construction** cost — not the purchase price; land isn't depreciable — for 40 years) and plant & equipment (straight-line over an effective life). Reduces the **taxable** result only; `propertyCashResultAnnual()` is the untouched cash figure. On a test backup $10,600/yr, taking the IP result from −$6,480 to −$17,080 and household net savings from $6,610 to $6,990/mo. |

---

## 7. `[x]` Bank CSV import — shipped v2.91.0–v2.93.0

**Problem.** Every figure on the Spending tab, and every claim the trends panel is allowed to make,
depends on transactions having been logged by hand, one at a time. Item 3 shipped with a
three-month coverage gate precisely because that's a burden most people don't sustain — the panel
refuses to compare months it can see were only partly logged, which is honest but leaves the whole
feature dark for a new user's first quarter.

The bank already has the data. Importing one statement replaces three months of tapping.

**What to build.** Three increments, one PR:

- **a. A parser that survives real bank exports** (`calc/bank-import.js`). No two Australian banks
  agree on a shape: some have no header row, some split Debit/Credit into two columns, some put
  spending as a negative Amount. Dates are `DD/MM/YYYY` here and `03/04/2026` is 3 April — getting
  that backwards silently moves a third of a year's spending into the wrong months. Duplicate
  detection matters as much as parsing: re-importing an overlapping date range must not
  double-count.
- **b. Rules that learn** (`state.importRules[]`). "WOOLWORTHS 1234 SYDNEY NS" should become
  Groceries once, not every month. The payoff isn't the first import, it's the second.
- **c. The review-and-confirm UI**, mobile-first, on the Spending tab — and the trends empty state
  pointing at it, since importing a year of history is now the fastest way past the coverage gate.

**How to verify.** Drive it with real bank-shaped files, not hand-written ideal ones: a headerless
CommBank-style export, a Debit/Credit-split export, and the same file imported twice.

**What shipped.** `calc/bank-import.js` (parse), `calc/import-rules.js` (learn),
`components/bank-import.js` (review). 51 new tests, 312 total.

**Measured, driving a 12-row headerless CommBank-shaped file against a test backup:**

| | Result |
|---|---|
| Rows → decisions | 12 transactions became **8 merchant groups**; Woolworths' three different store strings collapsed into one |
| First import | 1 of 11 placed automatically (a "Spotify" budget line matching SPOTIFY P2B3C4) |
| Same file again | "0 transactions to import. 11 already logged." No import button offered. |
| A *different* statement afterwards | **3 of 3 placed automatically**, all badged "learned" — zero decisions |

**Three things that turned out to matter more than the parsing:**

- **Group by merchant, not by transaction.** A month is ~40 rows and ~12 merchants. Being asked
  "where does WOOLWORTHS go" eight times is how a review screen gets abandoned halfway down.
- **Don't re-render on assignment.** The obvious implementation moves a row from "Needs you" to
  "Ready" the instant it's answered — reordering the list under the finger that just answered it.
  `patchBankImportPanel()` updates the badge and counts in place and leaves the row alone.
- **Learn from untouched suggestions too.** Confirming the import is confirming the suggestion, so
  a name match the user never opened still becomes a rule. That's what makes coverage climb with
  use instead of sitting wherever the budget line names happened to land it.

**The bug a review pass caught after shipping, worth knowing about before touching this again:**
a transaction logged *by hand* carries no description — `logExpenseTransaction()` leaves `what`
blank on purpose so the row shows its budget line's name. So duplicate detection, which keys on
date + amount + description, saw nothing in common between a hand-logged purchase and the same
purchase arriving in a statement. The person this feature is *for* — someone who has been logging
by hand and is now importing instead — would have re-imported their whole overlap and watched their
spending silently double. Those are now `possibleDuplicate`: matched on date + amount alone, which
is weaker evidence, so they're excluded by default, counted out loud, and opt-in-able. Fixed in
v2.94.0.

**A trap, and the one bug that got through to the browser:** `merchantKey` lives in
`import-rules.js`, not `bank-import.js`. Importing it from the wrong module passes `node --check`
*and* the whole test suite — the tests import the calc modules directly and never load the
component — and fails only when the page runs. Exactly the class of bug `CLAUDE.md` warns about.
Driving the app is not optional here.

---

## 8. `[x]` Finish what item 7 started — shipped v2.95.0–v2.97.0

Three things item 7 measured and left standing.

**a. The import can't create a budget line.** Importing 12 rows into an app with no budget set up
placed **0 of 11** — all 8 merchant groups in "Needs you", and the only options in the dropdown were
the seeded housing rows. So the importer works beautifully if you've already built a budget by hand
and does almost nothing if you haven't. It already knows the merchant, the category you pick, and
what you actually spend there, which is everything a budget line needs. Creating one from a group
turns a single statement into a working budget — the onboarding path this app has never had.

**b. Refunds are dropped.** Credits are parsed, counted and named in the review screen, then thrown
away on import. Return a $220 jacket and your spending should fall $220; right now it can't, because
a transaction has no way to be negative. The parser already identifies them — it's the model and
the UI that don't accept them.

**c. Mobile density, the half of the audit that didn't get fixed.** The Tax & super card is
**1,828px** on an 844px viewport (v2.89.0 fixed the legend, not the stacked wall of prose notes
below it), and the Expenses page is **4,852px**. Both measured at 390px against a test backup.

**How to verify.** Same as item 7: drive it. For (a), a genuinely empty app — the case that
motivated it. For (b), a statement containing a real refund, checking the category totals and the
month rollup both move *down*. For (c), re-measure the same two numbers rather than eyeballing.

**What shipped, measured at 390px against a test backup:**

| | Before | After |
|---|---:|---:|
| Empty-app import, rows placed | 0 of 11 | 3 budget lines created, one per merchant, each a monthly average |
| Tax & super card | 1,863px | **1,514px** |
| Expenses page | 4,958px | **2,100px** collapsed (4,973px expanded, one tap) |
| A refunded $420 booking | unrepresentable | line nets $200 |

**Three things worth knowing before touching this again:**

- **The amount on a created budget line divides by the months the *import* covers**, not the
  months that merchant appears in. Shopping somewhere in two of three imported months is still a
  three-month average; the other reading overstates the line by half, and this figure becomes a
  budget the user plans against.
- **A credit is ambiguous and the app must not guess.** It cannot tell a $220 refund from a $220
  salary instalment from a transfer between your own accounts. Money-in rows sit in their own
  section, default to "don't import", and only become a (negative) transaction once assigned to a
  budget line — which is the user saying "this is a refund".
- **A proportional bar cannot draw a negative slice.** A category that nets negative inverts its
  own width *and* shrinks the denominator, pushing every other slice past its true share — $300 +
  $150 − $40 rendered as 110% of a 100% bar. `categoryChartHtml()` builds the bar from the positive
  categories only; negatives stay in the legend.

**A dev-server trap, not an app bug:** the app uses real paths (`/expenses/budget`), and
`python3 -m http.server` has no SPA fallback, so reloading a deep link 404s locally. GitHub Pages
(`404.html`) and the service worker both handle it. Navigate to `/index.html` in a test rather
than calling `reload()`.

---

## 9. `[x]` Look at your data over time — shipped v2.98.0–v2.99.0

Measured from a test backup, the app captures far more history than it shows:

| | Holdings | With history | Points | Span |
|---|---:|---:|---:|---|
| **Super** | 2 | 2 | 7 | **2025-07-31 → 2026-08-31 (13 months)** |
| Cash | 1 | 1 | 3 | 13 months |
| Shares | 11 | 11 | 129 | 9 days |
| Property | 1 | 1 | 3 | — |
| Net worth log | — | — | 5 | — |
| Vehicle | 1 | 0 | 0 | never logged |
| Debts | 1 | 0 | 0 | never logged |

Shares — nine days of history — has a dedicated chart *and* a 1D/1W/1M/3M/6M/1Y/YTD/All
window picker. Super, with the longest history in the file, has a 56px row sparkline and a
share of one combined net-worth line. Transactions have no time control at all: the list is
the 10 most recent or all 53, with nothing in between, and every figure on the Spending tab
is either this-month or this-year.

**a. One time-range control, used in more than one place.** Extract the Shares window picker
into a shared lib and put it on Transactions.

**b. Value over time per asset category**, not just Shares — the same chart, driven by the
category subpage you are already on.

**c. Allocation over time.** A stacked area of Super / Shares / Cash / Property equity. A single
net-worth line cannot answer "am I getting more property-heavy".

**d. Income vs spending vs saved, by month.** 53 dated transactions and full income data exist;
the Dashboard only ever shows one month.

**e. Contributions vs growth.** Net worth rose — how much was money you added versus assets
appreciating? The highest-insight chart in a wealth tracker, and the one most easily made
dishonest, since the split is an inference and has to be labelled as one.

**How to verify.** Drive it. Colour is computed, not eyeballed: every categorical subset goes
through the dataviz validator before shipping (the existing 8-slot palette passes adjacent-pair,
but each chart's own subset needs `--pairs all`).

**What shipped, and the three things that only driving it caught.** All four charts were built,
run against a test backup, found to be lying, and rebuilt. The arithmetic was never wrong.

1. **"Kept $14,500/mo"** — the cash-flow panel subtracted *logged* spending from income. Logged
   averaged $500/mo against a $10,000/mo budget (5%), so it was measuring how little had been
   typed in and calling it thrift. The household keeps $5,000. `spendCoverage()` now gates the
   savings claim at 80% coverage; below that the panel says what it has.
2. **"$230,000 of growth"** — super and cash were logged from a year earlier, shares and the property
   only from the latest month, so most of that was assets that merely began being tracked.
   `fullCoverageFrom()` opens the window only where every asset tracked now was already tracked,
   and the panel names what it set aside.
3. **A property acquired over twelve months** — the stacked bands were linearly interpolated, so
   an asset first logged in the latest month ramped smoothly from a year before. Stepped now, which is
   what `valueOn()` always meant. The x labels were also picked by array position and, because
   observation dates cluster, overprinted four labels into a smear; they're spaced by time with a
   56px minimum gap.

The lesson worth keeping: a chart is not verified by its tests passing. Each of these three
produced correct numbers from correct inputs and still told a false story.

---

## 10. `[x]` Make the new charts readable — shipped v3.0.0

Found by driving v2.99.0's four charts against a test backup, in **both** colour schemes — the
first pass had only ever been looked at in light mode.

**What was wrong.**

1. **Every legend swatch was invisible.** `.rule-swatch` and `.rule-seg` set a background only for
   their four *named* variants (`.needs`, `.wants`, `.savings`, `.na`) and for `.cat-seg`. The new
   charts pass `series-color-N`, which sets `--series-color` and nothing else — so all nine
   swatches across the allocation, cash-flow and saved-vs-grown legends computed to
   `rgba(0, 0, 0, 0)`, and the saved-vs-grown bar drew two zero-alpha segments over an empty
   track. A stacked chart encodes identity in colour alone; its legend had no colour.
2. **The band separators were the wrong colour in both schemes.** They stroke `var(--paper)` —
   the page background — but every one of these charts sits inside a `.ledger` or `.panel` card,
   which is `var(--paper-raised)`. Invisible on white, a black hairline on dark.
3. **"Where your wealth sits" was 95% empty.** Thirteen months of x-axis for a dataset whose
   composition only exists in its last fortnight: one flat blue slab, and the actual mix crushed
   into a 20px sliver at the right edge.
4. **Three different net-worth numbers on one screen.** "Net worth over time" and "Saved vs grown"
   both label their total *net worth* while omitting `state.debts` — $460,000 against the
   $450,000 in the page header, a credit-card limit apart.
5. **"Today" wasn't today.** `categorySeries()` took the last logged snapshot over the amount
   currently typed in the app whenever any history existed, contradicting its own docstring.

**How to verify.** Assets → Summary and Dashboard → Insights, at 390px, in light *and* dark:
read `getComputedStyle(swatch).backgroundColor` rather than looking at it, and check the chart
totals against the page-header net worth.

---

## 11. `[x]` Fix the line chart the way the stacked one was fixed — shipped v3.1.0

Item 10 fixed `renderStackedAreaChart`. Its sibling `renderLineChart` — which draws "Net worth over
time", every asset category's history, the shares history, total property value and the projections
— still has the same defects, measured on merged main at 390px.

1. **Every label renders 6px tall.** A nominal 720-unit viewBox scaled uniformly into a 316px box
   paints an 11px font at 6px. Unreadable on a phone.
2. **It interpolates straight across gaps nobody logged.** On a test household's data the observations
   are two months a year ago, then nothing until this month — and the line draws net worth climbing
   smoothly from $130k to $500k across that year. What happened was flat super for twelve months
   and a jump in one week, when the property and shares were first entered. This is the same
   fabrication stepped geometry was introduced to stop in the stacked chart, and it is the same
   class of error as the "$230,000 of growth" and "kept $14,500/mo" claims already gated: the app
   asserting a shape that is an artifact of when logging started.
   Stepping is right for *logged history* and wrong for *projections*, which are a continuous
   model — so it is per-call, not global.
3. **No time-range control**, so the same 95%-empty framing with no escape hatch.

Plus, on the panel item 10 touched: **"Markets took $70,000"** is, on a test household's data, the
household's own revaluation of the house by about a tenth, within a fortnight. The arithmetic is
right; the word "markets" makes a manual valuation edit read as a crash.

**How to verify.** Assets → Summary at 390px in both schemes: measure `getBoundingClientRect()` on
the axis labels rather than looking at them, and check the line's shape across the unlogged year
against what was actually logged.

---

## 12. `[x]` Touch targets and accessible names — shipped v3.2.0

Measured across all eight pages at 390px, counting only controls a user can actually see and reach:
**261 under 40px tall against 53 at or above it.** On an app built mobile-first and used daily on a
phone, 83% of the interactive surface was below comfortable thumb size.

Two tiers, and they were not equally urgent. Failing WCAG 2.2 AA (2.5.8 wants 24x24 CSS px): the
edit-panel checkboxes at 13px, `.proj-slider` at 16px — a range control whose entire grabbable
height was 16px — `.proj-legend-item` and `.debt-what` at 21px, `.asset-log-btn` and
`.home-setactive-btn` at 22px, `.prop-kind` at 23px. Passing AA but well short of the 44pt/48dp
platform guidance: `.seg-option` at 26px (the time-range control shipped in items 10-11), `.btn` at
27px and 35px, and every form field at 29-31px — `.f-what`, `.f-amount`, `.f-freq`, `.f-account`,
the whole property and loan editing surface, the account manager.

**What shipped.** Two sizes, set on the shared control rules rather than patched per page: 44px for
something you tap on its own (`.btn`, `.m-add-row`, a checkbox's whole label row), 40px for controls
that come in runs — form fields down an edit panel, segmented options, chips, icon buttons — where
44 each would push a list well past a screenful for little gain. The slider keeps its 4px track and
14px thumb; only the box around them grew. Checkboxes went 13px -> 22px, and because each `<input>`
sits inside its `<label>`, the 44px row is the target (verified: clicking the label toggles it).

Result: **261 -> 7**, and the 7 are deliberate. `.proj-legend-item` at 32px (a chart legend toggle,
above AA, and 40px each would shove the chart down a row); `.calc-hint-link` at 24px (a link inside
a sentence — WCAG 2.5.8 exempts targets in a block of text, because growing them vertically overlaps
the lines around them); and the two 22px checkbox boxes, whose label rows are the real 44px target.

**Also: 19 inputs had no accessible name** — the five Projections fields and the super-guarantee
rate had visible `<label>` text with no `for`, and the per-person tax fields and per-property fields
had none at all. A screen reader announced "edit text, blank". The singletons got `for`/`id`; the
repeating ones got `aria-label` instead, since one id across several people or properties would
collide. The tax fields name the person, so several in a row are tellable apart.

**The cost, stated plainly.** Lists and edit panels are taller: on Projections the chart is pushed
noticeably further down, and Properties and Accounts fit fewer rows per screen. 40px on dense fields
rather than 44 was chosen to limit that.

**How to verify.** Drive all eight pages at 390px and count controls under 40px that pass
`checkVisibility()` — a before/after count is the acceptance test, not a visual impression.

---

## 13. `[x]` The first five minutes — shipped v3.3.0

Every audit so far has driven the app against a real exported backup. Nobody had ever driven it
*empty*, which is how every user starts. The empty state itself turned out sound — every page
renders, nothing shows NaN or undefined, and there are 1-12 empty-state notes per page — but the
path into the app has real problems.

1. **Both ways in are below the fold.** `onboarding.html` is 1374px tall on an 844px viewport.
   "Try it with sample data" sits at 1155px and "Start from scratch" at 1209px, so a first-time
   visitor must scroll 1.4 screens on faith before seeing any way to begin.
2. **The dashboard tells phone users to click a button that isn't there.** The intro copy reads
   'add your own numbers or click "Sample data" above'. Measured at 390px, `#mockDataBtn` computes
   as hidden and the mobile equivalent is inside the closed More menu — also hidden. At 1280px the
   button is visible (96x40). So the sentence is true on desktop and points at nothing on a phone,
   which is this app's primary surface, at the one moment a new user most needs it.
3. **`Go here instead ->` is 33px** with an empty `class` — inline-styled, so it slipped through
   item 12's touch-target pass.
4. **The empty projection chart draws a $0-$1 axis**, from renderLineChart's `yMax = yMin + 1`
   degenerate-range guard leaking into the axis labels.
5. **The FAB covers the last dashboard card** when the page is too short to scroll it clear.

**The product call** (the user delegated it): keep the intro, stop it gating entry. A stranger
following a link genuinely needs to know what this is — there are no accounts and no other
explanation anywhere. What it must not do is hide both CTAs behind a scroll. It is a once-per-device
screen (`hasSeenIntro`), so it should cost one glance: value proposition and both CTAs above the
fold, the feature detail below for anyone who wants it.

And for (2): don't fix the sentence. An empty dashboard should not describe where a control lives,
it should offer the action. Real buttons in the empty state remove the broken reference entirely and
are better on desktop too.

**How to verify.** Load `onboarding.html` at 390x844 with a cleared localStorage and assert both
CTAs have `top < 844`; then click through to an empty app and check the dashboard offers an action
rather than naming one.

---

## 14. `[x]` A thread through the eight pages — shipped v3.4.0

Five UI/UX suggestions were put up after item 13; the user asked for all five. **Two did not survive
checking, and were dropped rather than built:**

- *"The header shows $446,201 on one page and $446,200 on another."* It reads **$446,201 on all
  eight**, measured. The two figures came from screenshots taken at different points in this
  session's own chart work, not from disagreeing pages. There was no bug.
- *"The ⋯ overflow menu is doing too much, with no grouping."* Each page's menu holds three related
  CSV items under an explicit label ("Income import and export"), and the mobile More menu is
  already divider-grouped into navigation / data / danger / about. Both were already fine.

**What shipped.**

1. **`lib/setup.js` + the Dashboard setup panel.** The app is eight independent pages and nothing
   ever connected them: enter income and it says nothing about expenses. Every Dashboard figure is
   derived from data spread across four tabs, so until all four have something in them the page is
   a wall of zeroes with no hint which tab is the missing one. The panel names the five things its
   own figures depend on — income, expenses, housing, what you own, a second scenario — shows
   progress, and gives **one** button for the next step (five "do this" links is a chore; one is a
   next move). Not a wizard: every page stays reachable in any order, and it dismisses for good via
   a new persisted `setupDismissed`. Hides itself once all five are done.
   The housing step deliberately tests "a home row with an amount > 0", not "a home block exists" —
   `migrateState` seeds a block for every scenario, so the latter is true from first load and would
   tick the step before the user typed anything.
2. **The empty stat grid collapses.** Six tiles reading $0, $0/mo, $0 and an em-dash told a
   first-time user nothing except that they had entered nothing — which the panel above now says,
   with somewhere to go. One dashed card instead, spanning the grid (`grid-column: 1 / -1`, or it
   lands in a 150px column and wraps to ten lines).
3. **iOS no longer zooms on every field tap.** Safari zooms any text field under 16px and never
   zooms back out, so every tap into an amount left the app scaled up until pinched back by hand.
   16px at phone widths only, on text entry only — a `<select>` opens a picker, never triggers the
   zoom, and forcing it would blow out the badge-styled dropdowns (`.prop-kind` is 10.5px uppercase
   by design). `!important` is deliberate: every field is sized by its own component rule
   (`.m-edit-field input`, `.calc-field input`, `.acct-mgmt-name`), and a class selector beats a
   bare element one whatever the source order — the alternative is repeating it in a dozen rules the
   next new field would forget to join.

**How to verify.** From a cleared localStorage: the panel reads 0 of 5 and points at income; its CTA
navigates; entering income moves it to 1 of 5 and points at expenses; loading sample data hides it
and returns the five tiles; dismissing persists across a reload. Then count text-entry fields under
16px at 390px — it should be zero, with selects excluded.

---

## 15. `[x]` Tell people what the bank import reads — shipped v3.5.0

The feature's defining property is that there **is no template**: unlike the Income/Expenses/Assets
CSV imports, which each offer an "Import template" button because they expect this app's own column
layout, `parseBankCsv` works out the bank's layout instead — header aliases per role, column
sniffing for the headerless exports (CommBank's), DD/MM unless the file proves otherwise, and
`$1,234.56` / `(1,234.56)` / `-1234.56` all landing.

None of which was written down anywhere a user could see. The card said "Export a CSV from your
bank and drop it in here" and left the reader to discover the rest by being rejected.

**What shipped.**

1. **"What this reads — no template needed"**, a `<details>` in the card from load, before any file
   is picked. Rendered from the component that owns the parser rather than written into
   `index.html`, so the copy and the aliases it describes sit together — they drift apart the
   moment someone adds a header alias and forgets the help text exists.
2. **A failure message that names what was missing.** The old one said "Couldn't find a date column
   and an amount column" whatever was wrong, which is misleading for the commonest failure: a file
   with Merchant/Spend/Notes has a perfectly good amount column and no date, and being told both
   are missing sends the reader looking for the wrong thing. New `parseDiagnosis()` separates found
   from missing, and the panel also shows **the first row it read** — faster to recognise your own
   file than to check it against a rule about columns.
3. **Why rows were skipped.** `parseBankCsv` has always collected a row number and a reason for
   every unreadable row, and the panel has always thrown them away and shown a bare count. "3 rows
   couldn't be read" is not actionable; *"Row 3: Couldn't read \"Pending\" as a date"* is. Capped at
   three, with a note that skipped rows are usually statement headings, pending lines or a total.

**How to verify.** Spending tab: the help is present before picking a file. Feed it a
Merchant/Spend/Notes file and the message should name only the date as missing and echo the header
row. Feed it a file with a "Pending" date, a blank amount and a TOTAL line and all three reasons
should be listed.

---

## 16. `[x]` Reachable by keyboard — shipped v3.6.0

Three areas had never been driven: backup/restore round-trip, PWA offline, and keyboard navigation.
**Two came back clean and needed no work**, which is worth recording so nobody re-audits them:

- **Backup/restore is lossless.** Export -> clear -> import, compared key by key: 35 of 39 keys
  byte-identical, 53 transactions in and out, net worth matching. The four that differ are all
  correct — `lastBackupDate` restamped, `helpBalance: 0` seeded by migration, and two *computed*
  rows recalculated to today.
- **Offline works.** The service worker registers and activates, 45 files reach the cache, and a
  reload with the network cut renders the full app with correct figures and no errors.

**Keyboard had the defects.**

1. **Eleven controls had no visible focus ring.** `all: unset` is used on 36 controls to strip the
   browser's button chrome, and it takes the focus outline with it — each rule has to put a ring
   back by hand, and eleven didn't: the entire mobile bottom nav (`.mobile-tab`), the toast's Undo
   button, every mobile More item, the per-row Log buttons, the Dashboard card links,
   `.row-breakdown-toggle`, `.qlog-amount`, `.notif-mark-all-btn`, `.home-setactive-btn`,
   `.calc-hint-link`. A keyboard user could not see where they were.
   Fixed at the root — `button` and `summary` joined the shared `:focus-visible` rule — rather than
   per class, which would have left the next `all: unset` control with the same hole. Specific
   rules still win on specificity: `.quick-fab:focus-visible` (0,2,0) keeps its combined
   ring-plus-shadow over this rule's (0,1,1).
2. **No skip link, 22 tab stops before content.** The whole sidebar nav then the toolbar, on every
   page, every time. The link moves *focus*, not just scroll: an `href="#id"` alone scrolls a
   `<div>` into view and leaves focus where it was, so the next Tab returns to the nav — exactly
   what the user was trying to skip. `tabindex="-1"` makes the container focusable without joining
   the tab order, and `preventDefault` keeps `#appContent` out of the URL where nav.js's route
   parsing would have to reason about it.

**Also, found while verifying the round trip:** `recalcComputedItems()` rewrites the derived rows
(a vehicle's declining-balance value, the synthetic net-income rows) against today on every render,
and the result was never persisted. On a test household's data the Income page showed **$9,400/mo**
while localStorage still held **$9,600** for the same row. The screen was right and the stored
copy was behind it — harmless day to day, since it self-corrects on the next edit, but it meant an
exported backup and the browser's own copy could disagree, which is a bad property for the one file
standing between this app and losing everything. Now persisted, but only when the recalc actually
changed something: `persist()` on every render would write on every page switch for nothing.

**How to verify.** Tab once: the skip link is the first stop and slides into view. Enter: focus
lands on `#appContent`, the URL stays clean, and the next Tab is inside the content rather than back
in the nav. Then tab 30 stops and assert none has `boxShadow: none` with `outline: none`.

---

## 17. `[x]` A bar on the irregular rows too — shipped v3.7.0

Asked why "Work Related Costs", "Trips" and "Tolls" had no progress bar when every other budget row
does. They are all flagged **"no fixed timing (irregular)"**, and `budgetRowProgressHtml()` opened
with `if(item.irregular) return ""`.

The reasoning was sound as far as it went: a row bar compares spend against *that line's billing
cycle*, and an irregular line has no billing cycle — that is what the flag means. Judging $20,000 of
annual travel against "this month" would render an on-plan holiday as several hundred percent over.

But "no *monthly* comparison is honest" is not "no comparison is". Every one of these lines has a
reserve year the app already resolves (`reserveYearWindowFor` — calendar, financial, or the
household default), and "how much of this year's travel budget is left" has a real answer. Seven of
this household's 34 lines had a silent gap where every other row has a bar, with the figure
available only in the "Irregular / reserve budgets" panel further down and nothing on the row saying
where it had gone.

**What shipped.** `reserveCycleFor()` in `calc/ledger.js` — the same shape `budgetCycleFor` returns,
but over the line's reserve year, with the amount annualised (`periodsOf().yearly`, so "$300 a
fortnight, no fixed timing" is a $7,800 reserve rather than being compared against $300). Kept
separate from `budgetCycleFor` rather than folded in, because two of that function's callers —
`billedThisMonth()` and the Actual vs. planned row list — depend on it meaning *this month's bills*,
and a reserve year is not that. `dueThisMonth: false` for the same reason.

**Measured on the household's own data:**

| Line | Before | After |
|---|---|---|
| Trips | *(no bar)* | $0 of $12,000 this year |
| Work Related Costs | *(no bar)* | $140 of $800 FY26/27 |
| Tolls | *(no bar)* | $38 of $250 FY26/27 |
| Misc. | *(no bar)* | $505 of $900 this year |
| Car Maintenance | *(no bar)* | $0 of $900 this year |
| Gym classes | *(no bar)* | $60 of $2,400 FY26/27 |
| Dinners out | *(no bar)* | $0 of $6,200 FY26/27 |

Regular rows are untouched — Internet still reads "$0 of $85 this month", Gas "$230 of $230
Aug-Oct", Groceries "$760 of $1,400 this month x4". The grouped panel stays as the overview.

**How to verify.** Expenses -> Budget, expand every group, and read `.budget-progress-text` on each
row: the seven irregular lines should name a year window, the rest a billing cycle. Note that a
barless "Groceries" also matches a naive row query — that one is a *transaction* on the hidden
Spending subtab, not a budget row.

---

## 18. `[x]` The app scrolled sideways on a 360px phone — shipped v3.7.1

Not from the audit — found by sweeping every page at 300/320/360/375/390/412/430/768/1280px and
measuring `documentElement.scrollWidth` against `clientWidth`, rather than looking at screenshots.
At 320px the document laid out **368px wide inside a 320px viewport**: every Dashboard tile was
clipped and every page scrolled horizontally.

Three separate causes, two of which were hiding the third.

**1. The topbar metrics pill had a hard minimum that grew with your net worth.** `.global-metrics`
is a nowrap flex row whose `b` values are `white-space:nowrap`, so its intrinsic width is both
figures side by side: 352px at $446,100 / +$5,030/mo, **371px at seven figures**. So the breakpoint
was not fixed — it moved as someone's net worth grew. Broken at ≤360px on the household's real
data; at seven figures it also breaks a 375px iPhone SE. Now wraps onto two lines below 420px, and
the divider goes with it (a vertical rule between two *stacked* items is a stray tick, and CSS
cannot show it only when they sit side by side).

**2. Three of the eight pages were unreachable on a 360px Android phone.** `.mobile-tab` is
`flex:1 1 0`, but a flex item's `min-width` defaults to `auto` — its *min-content* width — so the
six tabs never shrank, they overflowed their own `position:fixed` bar. "More" was clipped to "Mor"
at 360px and gone entirely at 320px, and because the bar is fixed **you cannot scroll to it**.
Scenarios, Projections and Accounts are reachable only through that menu.

The fix is `min-width:44px` (not `0`) plus `flex:1 1 auto` (not `1 1 0`), and both halves matter:

| | Result |
|---|---|
| `flex:1 1 0` + `min-width:0` | equal widths, so the longest label sets the requirement 6× over — 6 × 69px = 414px, truncating "Dashboard" at 412px, a width with room to spare |
| `flex:1 1 auto` + `min-width:0` | full labels, but "More" sized to its own short word = a **34px** tap target, under item 12's 44px floor |
| `flex:1 1 auto` + `min-width:44px` | full labels at every real phone width, every tab ≥44px |

**3. The stat grid, which only became visible once (1) stopped masking it.** `#dashboardStats` uses
`repeat(2, minmax(150px,1fr))` — a *fixed* two columns with a 150px floor, so it does not collapse
the way an auto-fit track would. Two 150px tiles plus the 14px gap need 314px; a 320px phone has
288px between the gutters. Dropping the floor to `minmax(0,1fr)` keeps the two-column bento at
360px rather than doubling how far you scroll, and it goes single-column at ≤340px where a
seven-figure number at 21px genuinely stops fitting beside its own padding.

**The trap in (3):** `.stat-tile:first-child` carries `grid-column: span 2`. On a one-column grid
`span 2` asks for a column that isn't there and the grid creates an **implicit** one — putting the
overflow straight back. It has to be reset to `1 / -1`.

**Measured, `scrollWidth - clientWidth` across all eight pages, at both the real figures and a
seven-figure net worth:**

| Width | Before | After |
|---|---:|---:|
| 300 | 30px | 0 |
| 320 | 48px (67px at 7 figures) | 0 |
| 360 | 8px (27px) | 0 |
| 375 | 0 (12px) | 0 |
| 390 – 1280 | 0 | 0 |

Every width ≥421px is untouched: tile padding still `16px 18px`, the metrics pill still one row
with its divider, the same tile column counts.

**How to verify.** Measure, do not eyeball — this is exactly the class of bug a screenshot at 390px
never shows. Load a backup, then at each width read `documentElement.scrollWidth` against
`clientWidth` on all eight pages, and read each `.mobile-tab`'s rect plus whether its label's
`scrollWidth` exceeds its `clientWidth`. Below 320px labels truncate with an ellipsis by design —
that is the safety net, and every tab stays reachable and ≥44px.

---

## 19. `[x]` Drill into an irregular row too — shipped v3.8.0

The follow-up to item 17, reported the same way: *"Actual vs. planned — same issue, irregular
expenses does not allow me to see all transactions underneath it."*

Every regular row in that panel is tappable, expanding in place to list the transactions making up
its "actual" figure. `irregularBudgetSectionHtml()` built its rows by hand and gave them none of
it — no `data-budget-row-toggle`, no `role`/`tabindex`/`aria-expanded`, no caret, no list. The
click handler in `app.js` was already fully generic (it keys off `data-budget-row-toggle` alone),
so nothing was wrong with the wiring; those rows simply never carried the attributes.

**The part that isn't just copying the regular row.** A regular row's "actual" is this month's
spend, so its drill-down used `monthTransactionsForExpense()`. An irregular row's actual is
measured over its **reserve year** (`reserveYearWindowFor`). Listing this month's transactions
under a row whose figure covers twelve months would show a list that doesn't add up to the number
directly above it — which is worse than showing nothing. So `monthTransactionsForExpense()` is now
a thin wrapper over a range-based `rangeTransactionsForExpense(id, start, end)`, and each row
passes its own window.

That is also why these rows need the drill-down *more* than the regular ones: a regular line's
transactions are all in the current month, so the Transactions list below is a workable fallback
for finding them. An irregular line's actual can be one receipt from eleven months ago, and
nothing else on the page will tell you which.

**Measured on the household's own data** — listed transactions against the figure on the row:

| Line | Row reads | Expanded |
|---|---|---|
| Work Related Costs | $140 actual, FY26/27 | 3 txns, $140.20 |
| Misc. | $505 actual, this year | 7 txns, $505.10 |
| Gym classes | $60 actual, FY26/27 | 4 txns, $60.00 |
| Tolls | $38 actual, FY26/27 | 1 txn, $38.10 |
| Trips / Car Maintenance / Dinners out / Property Maintenance | $0 actual | no caret — nothing to open |

A `$0 actual` row stays plain and non-interactive, the same rule the regular rows already use.

**How to verify.** Expenses → Spending → Actual vs. planned, scroll to "Irregular / reserve
budgets", tap a line with spend against it. The transactions listed must sum to the row's own
"actual" figure — if they sum to something smaller, the window has regressed to the calendar month.
`irregularBudgetSectionHtml` is exported purely so `tests/render-smoke.test.js` can pin this;
those four tests fail if the toggle attributes or the year window come off.

---

## 20. `[x]` Accounts were a foreign key nothing maintained — shipped v3.8.1

From a full-app assessment (all 8 pages driven at 390px and 1280px with a test backup, plus the
brand-new empty state, junk-data injection, and all three of the household's backups spanning two
weeks of schema change). Almost everything came back clean — **zero** console or page errors
anywhere, no `NaN`/`undefined`/`[object Object]` in any rendered page, and no breakage from
negative amounts, `1e12`, zero, a missing `freq`, a future-dated transaction or a negative asset.

What it did find was one root cause with two faces. **An account name is a foreign key by string** —
nothing in the app stores an account *id* — so every rename or delete has to walk every array that
carries one. `everyCategorisableArray()` does exactly that for categories, `state.home` included.
The account side had no equivalent: it hand-listed its arrays, and both helpers missed the same one.

### a. Renaming an account skipped every housing row

`renameAccountEverywhere()` retargeted `state.income`, `state.shared`, the properties' income and
expenses, and `state.transactions` — but not `state.home`, which is one array per scenario whose
rows carry accounts just like shared expenses do.

Measured by renaming "Bank One" → "Bank One Savings" through the UI on a test backup:

| | Before | After (buggy) |
|---|---|---|
| shared rows | Bank One ×4 | Bank One Savings ×4 |
| transactions | Bank One ×4 | Bank One Savings ×4 |
| **housing rows** | **Bank One ×10** | **Bank One ×10 — dangling** |

Ten rows across two Buy scenarios left pointing at a name that no longer existed, with
no error and nothing on screen to show it.

### b. Deleting an account orphaned everything, silently

`deleteAccount()` spliced the account out and did nothing else — no reference sweep, and a toast
reading only "Deleted account", which did not even name it. Deleting "Credit Card" on the real
backup: **93 rows and transactions left dangling**, 64 of them transactions still claiming an
account that was gone.

The visible casualty is the statement-cycle panel, which keys off the credit account's own
statement day — so with the account deleted it renders *nothing at all*:

| | Before | After (buggy) |
|---|---|---|
| "This bill so far — by statement cycle" | Credit Card · 2026-09-08 – 2026-10-07 · 21 charges · **$1,095** | **section absent** |

The toast now names both the account and the blast radius, and the references are **kept, not
cleared** — see item 22, which revised this.

**What shipped.** `everyAccountBearingArray()` — the account-side twin of
`everyCategorisableArray()` — used by both helpers, so the two can no longer drift apart.

**How to verify.** `tests/account-refs.test.js` pins the rename (remove `state.home` from the
helper and two tests go red — checked). `deleteAccount` can't be unit-tested: it re-renders three
panels and raises a toast, so it needs the browser. Drive it, delete an account with references,
and read `state` back: nothing should still carry the deleted name, and the toast should say how
many rows moved.

**Still open from the same assessment, not fixed here:**
- The bell can show the same budget line twice — once inside the grouped "N budget lines need a
  fresh entry" and again as its own "Due" item. On a test backup that was Tolls and
  Extras, so 2 of 7 notifications were repeats.
- Irregular budget rows are still rendered by a hand-built path separate from the regular rows
  (`irregularBudgetSectionHtml` vs the main row builder). That split has now produced two
  user-reported gaps in a row — items 17 and 19. Converging the two builders is the fix that stops
  a third.
- `CLAUDE.md` says `src/app.js` is "~1,275 lines". It is **3,437**.

---

## 21. `[x]` The three loose ends from item 20's assessment — shipped v3.9.0

All three were listed as "left open" on item 20 and then asked for together.

### a. One line, one notification

The bell showed the same budget line twice — inside "N budget lines need a fresh entry" *and* as
its own "Due <date> · $50". On a test household's data that was 2 of 7 notifications being
repeats.

They were never independent facts: not having logged the last one is *why* `nextDueDate()` has
come around again. `dueBillPairs()` is now split out of `dueBillNotifications()` so the id set can
be shared, and `reviewDueNotifications(alreadyBilled)` stays quiet about any line already spoken
for. Two copies of "is this due soon" would have been how the two sources drifted back into
disagreeing, so the predicate is not duplicated.

**The trap, and why suppression alone would have been a regression:** dropping the line from the
review group loses the "you are behind on logging" signal, which was the only thing carrying it.
So it does not travel alone — the surviving due-bill notification now carries that fact:

> Tolls — Due 2026-09-22 · $50 **— the one before this still isn't logged**

with `severity: "bad"`. 7 notifications → 6, each line exactly once, and strictly *more*
information than before.

**A dead branch found on the way.** `dueBillNotifications()` computed `overdue = x.days < 0`, but
`nextDueDate()` loops forward until it is on or after today, so `days` is never negative — the
`"bad"` severity and the `"Overdue — was due …"` wording could not fire at all. The `behind` flag
is measured with `isOverdue()` instead, which is what that branch was always reaching for.

### b. One row builder for both kinds of budget line

Regular and irregular rows in Actual vs. planned were two hand-written builders drifting side by
side, and that split had produced two reported gaps in a row — no progress bar on irregular rows
until item 17, no drill-down until item 19 — each time because a change landed on one builder and
not the other.

Nothing about the *markup* ever depended on the kind of line. The only real difference is which
window it is judged over, and the calc layer already solved that: `budgetCycleFor()` and
`reserveCycleFor()` return the same `{start, end, label, target}` shape. So `cycle` is the entire
branch, and `budgetComparisonRowHtml(item)` serves both. The one deliberate difference is kept but
now keys off data (`cycle.reserve`) rather than which function built the row: a reserve line gets
no green for being under budget, because spending less than a *whole year's* travel allowance in
February is the normal state of affairs, not an achievement.

**This fixed a third, latent bug nobody had reported.** The drill-down now reads
`cycle.start`–`cycle.end` instead of the calendar month, so a multi-month cycle finally adds up.
Measured on a quarterly Gas line (cycle "Aug–Oct") carrying an August charge:

| | Row says | Drill-down lists |
|---|---|---|
| before | $278 actual | 1 txn, **$184.01** — does not add up |
| after | $278 actual | 2 txns, **$278.01** — reconciles |

All 26 rows on a test backup were re-checked: every expandable row's listed transactions sum to
its own "actual" figure. 0 mismatches.

### c. CLAUDE.md had drifted

It described an app that no longer exists. `src/lib/uimode.js` is **deleted**, and `state.uiMode`,
`buildTable`/`rowHtml`, `refreshAllUiModePages()` and `syncUiModeToggle()` all went with Classic
mode — yet the module map still listed `uimode` and the *first* entry under "A few things that
will bite you" was a `state.uiMode` gotcha. Also corrected: `app.js` "~1,275 lines" (it is 3,437),
"seven pages" (eight), and the `components/`, `calc/` and `lib/` lists, which were each missing
several modules. The retired `state.uiMode` bullet is replaced with the account-name-as-foreign-key
rule that item 20 turned up, which is a live hazard rather than a dead one.

**How to verify.** `npm test` (380). The notification dedupe is pinned three ways — both due and
behind → one notification carrying both; due but logged on time → no "behind" wording; behind but
not yet due → still in the group. The row convergence is pinned by a quarterly line whose charge
sits in the cycle but outside this month, and by the reserve-line green rule.

---

## 22. `[x]` A deleted account keeps its name on the rows that used it — shipped v3.9.1

Item 20 made `deleteAccount()` clear every `row.account` that named the deleted account, mirroring
`deleteCategory()`. That was raised as a judgement call at the time and the call went the other
way: **keep the name**.

The two links are not the same kind of thing. A category is a label the row owns — drop the label
and nothing true is lost. An account is a statement of fact about *where money actually moved*, so
blanking it destroys something the app cannot recover, and leaves the row claiming "no account"
long after the mistake. And because the link is by name rather than id, keeping it costs nothing
and buys the undo of last resort: re-add an account spelled the same way and everything re-attaches
by itself — in a later session, after a reload, long past the undo toast.

The toast says so rather than leaving it to be discovered:

> Deleted "Credit Card" — 93 lines still name it; re-add an account called "Credit Card" to relink them

### The part that makes it true rather than merely intended

Keeping the name means a row can name an account that is not in `state.accounts`, and every control
that offers accounts has to cope. The ledger rows' own `f-account` fields already did — they are
free-text inputs backed by a datalist. The transactions `<select>` could not: **a `<select>` whose
value matches none of its options does not render empty, it shows the first option**. So every
transaction on the deleted account would have silently read "— No account —", and the next edit to
any other field on that row would have saved that over a real fact — the very data loss this change
exists to avoid. `transactionAccountOptionsHtml()` now emits an explicit `Credit Card (deleted)`
option for an unrecognised name.

### Measured, full round trip on a test backup

| Step | Rows naming "Credit Card" | Statement-cycle panel |
|---|---:|---|
| before | 93 | Credit Card · 2026-09-08 – 2026-10-07 · 21 charges · **$1,095** |
| after delete | **93 — kept** | gone |
| after re-adding an account named "Credit Card" | **93** | still gone |
| after setting it back to credit, statement day 8 | **93** | **21 charges · $1,095 — identical** |

**The one thing a re-add does not restore** is the account's *own* settings — `type` and
`statementStartDay` lived on the deleted record, so a re-added account comes back as a debit
account and the statement panel stays away until it is set to credit again. The row links are what
relink for free; the toast promises those and nothing more.

**How to verify.** `transactionAccountOptionsHtml` is exported for `render-smoke` — three tests
cover a missing name (kept, selected, marked `(deleted)`, and the empty option *not* selected), a
known name (normal, no marker, credit still labelled), and nothing selected. `deleteAccount` still
needs the browser: delete an account with references and confirm `row.account` is untouched and the
toast names the count.

---

## 23. `[x]` Land tax for NSW, VIC and QLD — shipped v3.10.0

Asked whether the buy scenarios could simulate council rates, strata and land tax. The first two
already worked and needed nothing: housing rows are seeded from `HOME_CATEGORIES` but **`+ Add cost`
adds any row you like**, and those rows are inflated annually by the projection
(`scenarioInflatableHomeItems`). Council Rates ships as a default row; strata is just another one.

Land tax was the real gap, and the reason it could not be "add a row and type a number" is that it
is the one recurring property cost that is not a flat bill:

1. it is charged on **land value**, not market value;
2. it is assessed on your **aggregated** holdings per state — two $700k blocks in NSW are one
   $1.4m assessment;
3. there is a **tax-free threshold**, so most single holdings owe nothing;
4. your **principal home is exempt**, so it only ever bites investments.

A typed figure gets all four wrong, and drifts further every projection year as land value grows
while the number does not.

**What shipped.** `LAND_TAX_BRACKETS` in `constants.js` (NSW / VIC / QLD, general rates for an
individual resident, 2025 land tax year) plus `calcLandTax` / `landTaxByState` /
`landTaxDetailForProperty` / `totalLandTax` in `calc/property.js`, and a computed `Land Tax` expense
row per property built in `recalcComputedItems()` on the same footing as the Property Manager fee.
Properties gained `state` and `landValue`; both default to unset, and a property missing either is
left out rather than guessed at.

### Three things worth knowing before touching this

**Aggregation is the feature, not an implementation detail.** Two NSW properties at $700k of land
each owe **$0 apiece standing alone** and **$5,300 together**. `landTaxByState()` groups by state
and taxes the sum; each property's row carries an apportioned share (by land value) that adds back
to exactly the real assessment. A share is deliberately *not* what that property would pay alone —
the liability is genuinely joint and genuinely non-linear.

**Which is why the row's caption changes shape.** Captioning an aggregated share with the
property's own land value would name a figure that, by that description, is $0 — the first version
did exactly that and read "auto: NSW land tax on $700,000 land value" above $2,650. It now says
"share of NSW land tax on $1,400,000 combined land value across 2 properties" whenever more than
one property is assessed together. `landTaxDetailForProperty()` exists only to make that sentence
truthful.

**`calcLandTax` returns `null`, not `0`, for a state with no table.** "We don't have Tasmania's
scale" and "you owe nothing" are different answers and must not render the same.

**Measured:** NSW $1,575,000 → $8,100/yr ( = $100 + 1.6% × $500,000), matching by hand and in the
browser. PPOR with $2m of land → exempt, no row, and not aggregated with the investments. The row
reaches the Budget page as a real line ($220.83/mo at a $2,650/yr share).

**Deliberately out of scope:** absentee/foreign surcharges, trusts and companies (QLD companies use
a different threshold and scale entirely), and NSW's special-trust premium treatment. All of them
need an ownership-structure field the app does not have, and a subtly wrong number is worse than
plainly not offering one.

**These rates go stale every year** — same standing hazard as `STAMP_DUTY_BRACKETS`. The tests in
`tests/land-tax.test.js` are worked from the published scales by hand, so they double as the record
of what each bracket is meant to say: when a state revises its rates, they fail and name the
bracket that moved.

---

## 24. `[x]` Where the money in a line actually went — shipped v3.11.0

Asked: *"I don't have a way of knowing how much I'm spending on things like Amazon, Uber Eats,
DoorDash, cafés."* Measured on the household's own September logging, that was 14% of everything
they had logged, invisible:

| | | currently inside |
|---|---:|---|
| Amazon, 5 purchases in 13 days | $265.10 | *Misc.* |
| Running shoes (Kmart) | $237.70 | *Misc.* |
| Cafés — Harbour, Fern ×2 | $198.50 | *Eating Out* |
| DoorDash, 3 orders in 7 days | $163.00 | *Eating Out* |

**An earlier read of this said merchant tracking wasn't worth building.** That was measured against
an older export where 75% of descriptions merely restated the budget line they were linked to
("Groceries" logged against *Groceries*). The newer data is genuinely different — real merchant
names throughout — and the conclusion flipped. Worth remembering that the answer here is a property
of how a household logs, not of the feature.

**What shipped.** `calc/merchants.js` (`merchantGroupKey`, `merchantGroups`, `worthShowingMerchants`,
`recentMerchants`), a "Where it went" breakdown inside an expanded budget row, and tap-to-fill
recent-merchant chips in the quick-log sheet.

### Why this is NOT import-rules.js's merchantKey()

That function is tuned for bank export strings — it drops leading payment rails, stops at the first
token containing a digit, caps at three tokens. Aggression that is right for
`EFTPOS WOOLWORTHS 1234 SYDNEY NS` and wrong for anything a person typed: it turns
`"Dinners Out / Takeaway"` into `"out takeaway"`. Hand-typed text is already close to the
merchant name, so `merchantGroupKey` only folds case and accents, drops a trailing `(...)`, and
cuts at a slash. Nothing more: **under-grouping shows two rows where one would do, over-grouping
reports a number that is wrong.** The first is a blemish, the second is a lie.

### Why it lives inside a budget row, not as a page-wide chart

On a well-named line like "Internet" every transaction is the same bill, and a merchant chart there
would only restate the line's own name — which is exactly what made the page-wide version
worthless on the older data. It earns its place on a *catch-all*: five Amazon orders and a pair of
shoes inside one "Misc." row, with nothing anywhere saying so. Hence
`worthShowingMerchants()` — at least 2 merchants and 3 transactions, or no panel.

**Measured in the browser:** *Misc.* → Amazon $265 ×5 (41%), running shoes $238 (37%), Misc. $138 ×2.
*Eating Out* → DoorDash $163 ×3, Fern café $116 ×2, Dinners out $103 ×3, Harbour Cafe $82,
D'Arcy's $71, "3 others" $104. *Internet* → no panel, as intended. The capped list folds the
remainder into one "N others" row rather than dropping it, because a breakdown whose parts don't
add up to the line total is worse than no breakdown.

### Follow-up (v3.11.1): an undescribed transaction was silently dropped

`merchantGroups()` skipped any transaction with a blank description, so a line's breakdown could
quietly stop adding up to the line's own total — the exact failure this module elsewhere goes out
of its way to avoid, and invisible, since nothing on screen said a slice was missing. Found while
clearing a misleading label off four real transactions, which would have made $250 of a $424 line
disappear from its own breakdown.

They get an explicit `(no description)` bucket now, which is also the honest label: the app does
not know where that money went. The bucket does **not** count toward `worthShowingMerchants()` —
one real merchant plus two unnamed transactions is not a breakdown, it is the line's total with a
label on part of it. Verified across a real 40-line file: every breakdown's parts sum to its line.

### The chips are a data-quality feature, not just a speed one

Typed by hand the same merchant arrives as "Fern café", "Fern Cafe" and "fern cafe". Every spelling
`merchantGroupKey` has to fold is a guess it could get wrong; a chip reuses the exact string, so
there is nothing to fold. They fill the note and return focus to the amount rather than submitting
— a chip that logged on one tap would be an easy way to record a $0 spend by accident. Scoped to
the chosen line, so "Eating Out" offers places you eat. Capped at 150px: a real recent description
was "Fern Travel (Weekend away booking, two nights)", which uncapped takes a whole phone row.

---

## 25. `[x]` Alphabetical budget lists, and refunds that don't break the bars — shipped v3.11.2

Two questions in one turn: *"Can we order the needs, wants etc alphabetically?"* and *"How should
I handle returns/refunds?"* The second turned out to be a bug report.

### Alphabetical — but only where it means anything

Budget lines within a group and the category list both arrived in **insertion order**: the sequence
things happened to be created in, which carries no meaning and drifts further from useful with every
addition. A real Subscriptions group of eleven rows took genuine scanning to find "Spotify". Both
are sorted by name now (`localeCompare`, `sensitivity: "base"`, `numeric: true`, so "Café" sorts
beside "Cafe" and "Car 2" precedes "Car 10").

**The Needs / Wants / Savings / N/A sequence is deliberately left alone.** That order *is*
meaningful — needs before wants — and alphabetising it would open the list with "N/A". The existing
comment on `sharedGroupOrder()` warned against ordering by *amount* because cards would jump around
as you type into them; sorting by name is safe in a way sorting by amount is not, since a card only
moves when you rename it.

### Refunds: supported all along, but they broke the merchant bars

A refund is a negative transaction — the quick-log amount field says so, and bank import treats
"money in" assigned to a line as a refund. But `merchantGroups()` computed each merchant's share
against the group's **net** total, so a merchant that netted below zero (returned this cycle,
bought last cycle) produced nonsense:

| Line contents | Old share | Rendered |
|---|---:|---|
| Amazon +$100, Doordash −$99 | **10,000%** / −9,900% | `width:10000%` |
| Amazon −$50, Sneakers +$180 | 138% / −38% | `width:-38%` |

Share is measured against **positive spend only** now, so every share lands in [0, 1] whatever the
refunds do. A net-negative merchant gets a share of 0 — right for what the bar means, since it
shows which merchants are *eating* the line and one that handed money back is not eating any of it
— while its real negative total still shows in the amount column, because that money is real.

**How to verify.** `tests/merchants.test.js` covers an ordinary refund, a net-negative merchant, a
both-negative line and an all-zero line, asserting every share is finite and within range. The
ordering is verified by driving the app: Subscriptions should read Costco → Crunchyroll → GMAIL →
Google Play Storage → iCloud → Microsoft 365 → Prime → Prime Ad Free → Ring → Spotify → YouTube
Premium (note iCloud sorting case-insensitively between Google and Microsoft).

---

## 26. `[x]` Collapsed ledger rows were handing the keyboard their whole editor — shipped v3.11.3

From an assessment of the Expenses page. Most of it came back clean: no horizontal overflow at
390px or 1280px on either subtab, no `NaN`/`undefined` anywhere, no console or page errors, a
tidy empty state on both subtabs for a brand-new user, and no layout damage from a 120-character
budget line name. Two things were wrong, one of them badly.

### a. Every collapsed row exposed its hidden edit form to the keyboard

`.m-row-edit` collapses with the `grid-template-rows: 0fr → 1fr` technique and clips its content
with `overflow:hidden`. That hides the form perfectly well **to the eye**. What it does not do is
take it out of the tab order — a clipped form is still a focusable form.

So every collapsed row handed the keyboard its entire editor: name, classification, category,
amount, frequency, account, "More options", "⇄ Vary", **Done** and **Delete**. Roughly ten
invisible tab stops per row, each set ending in a Delete button for a row the user cannot see.

Measured by walking real `Tab` presses, then counting reachable controls inside collapsed rows
across the app:

| Page | Before | After |
|---|---:|---:|
| Expenses | **695** | 0 |
| Income | 116 | 0 |
| Scenarios | 24 | 0 |
| Assets, Properties | 0 | 0 |
| **Total** | **835** | **0** |

The fix is `visibility:hidden` on `.m-row-edit-inner`, flipped to `visible` when the row opens.
`visibility` is the right tool because it removes descendants from the tab order *and* the
accessibility tree; `display:none` would too, but it cannot be transitioned and would kill the
open/close animation. The `transition: visibility 0s linear .22s` with `transition-delay:0s` on
the open state is what preserves it: opening reveals immediately, closing holds visibility until
the height animation has finished so the content does not blink out early.

One CSS rule, five pages — Income, Expenses, Assets, Properties and Scenarios all share
`modernRowShellHtml`.

**This is exactly the gap item 16 ("Reachable by keyboard", v3.6.0) could not see.** That pass
checked that things *could* be reached. It never asked whether anything reachable *shouldn't* be.

### b. The one tappable row that was 18px tall

Rows in Actual vs. planned become tappable once they have transactions to drill into, and nearly
all are comfortably tall because they carry a progress bar under the figures. "Uncategorized
(one-off)" has no budget and therefore no bar: **18px tall on a phone, and still tappable** — a
quarter of the 44px minimum, with no visual hint it was smaller than its neighbours.
`min-height:44px` on `.budget-row.is-expandable` only ever grows the short one; the other 27 rows
already cleared it. Shortest tappable row is now 44px, none under.

**How to verify.** Neither is unit-testable — both are pure CSS cascade, which layers 1 and 2
cannot see by construction. Drive it: press `Tab` repeatedly from the first budget group and
confirm every stop is a `.m-row-summary` and never a field inside a closed row; then open a row
and confirm its name field still takes focus, its Delete is still visible, and an edit still
persists across a reload (it does — checked name and amount).

---

## 27. `[x]` Make picking a budget line a search, not a scroll — shipped v3.12.0

A household a year in has forty-odd budget lines, and every place that asks "which line is this?"
listed all of them flat and in creation order — which after a year is no order at all. Finding
"Spotify" meant reading the list.

**What shipped.** Three surfaces, one shape each: the transaction row's "Linked to" select and the
bank-import screen's per-merchant select now emit `<optgroup>`s, grouped by category and
alphabetical inside each group, built by the same `computeSharedGroups()` that builds the Budget
tab's cards — deliberately the *category* axis regardless of the Budget tab's own Group-by toggle,
since a Needs/Wants-grouped dropdown leaves the run under "Wants" as long as the flat list was.
Both selects also repeat the five lines logged against most recently in a "Recently used" group at
the top (suppressed on a budget short enough to fit on one screen). The quick-log sheet gets a
search box above its chips, shown once the lines outgrow the eight-chip cap — filtering matches a
line's name, category and type, and everything ever typed into a transaction logged against it, so
"uber" finds a line called "Rideshare & Taxi". Enter in the box picks the top match. Also:
categories are now offered alphabetically everywhere one is *picked* (state.categories is
insertion order).

**How to verify.** `tests/render-smoke.test.js` covers the optgroup grouping, alphabetical sort
within a group, the single-`selected`-even-when-listed-twice rule, and the short-budget suppression.
Drive the quick-log search box in the browser to confirm filtering patches in place without
dropping the caret or the typed amount.

---

## 28. `[x]` Make logging a refund possible on a phone — shipped v3.13.0

Reported from the Android install: the keyboard offers no way to type a negative amount, and
pasting one in doesn't save. Two separate bugs sitting on top of each other.

1. The quick-log sheet refused every negative amount outright (`amount <= 0` rejected a correctly
   pasted `-129.99` with "Enter an amount first."). A refund is a real transaction with a negative
   amount — every sum downstream already reads `s + (Number(t.amount) || 0)` rather than clamping —
   so the guard now only rejects zero.
2. There was no way to *enter* one: `inputmode="decimal"` gets the decimal keypad, which has no
   minus key on Android or iOS. The quick-log sheet gained a Spend/Refund toggle under the amount,
   and a transaction row gained a −/+ button beside its own Amount field; the toggle owns the sign,
   the field owns the magnitude, so typing "-45.50" on a keyboard that has a minus flips the toggle
   rather than disagreeing with it.
3. Pasting was broken for a third reason: `<input type="number">` silently reads back an empty
   string for anything that isn't a bare number literal (a leading "$", a thousands comma, the
   Unicode minus a bank app copies) — no error, no `badInput` flag, just a stored zero.
   `parseAmountInput()` (`lib/format.js`) normalises clipboard text before it reaches the field,
   including accounting notation `(24.99)`.

**What shipped.** The sign toggle (hidden on a fine pointer — a desktop keyboard already has a
minus key), `parseAmountInput()`, a global paste handler for the quick-log and transaction amount
fields, and a fix to the collapsed transaction row's own header figure on an amount edit (it was
never patched, so flipping a spend to a refund left the header showing the old sign).

**How to verify.** Verified in Chrome under Pixel 5 emulation: a refund logged entirely by thumb,
no keyboard minus anywhere, moves a budget line's actual spend and its "left" figure by the right
amount. 78 new `render-smoke` tests cover the toggle, the paste normalisation and the header patch.

---

## 29. Full app assessment (September 2026, post-v3.13.0) — nothing found

Requested as an open-ended "assess for bugs and improvements." Recorded here, with nothing shipped,
so the next session doesn't re-cover the same ground.

**What was checked.**

- **Every page and every subtab** (`.subnav-item` within each), at 390px and 1280px, against real
  generated sample data (income, expenses, assets, properties, three scenarios): zero console
  errors, zero page errors, zero `documentElement.scrollWidth` overflow, zero `NaN`/`undefined`/
  `[object Object]`/`Infinity` anywhere in rendered text.
- **The two most recently shipped features** (items 27 and 28, both under a week old at the time
  and the least likely to have had a follow-up audit pass): drove the quick-log sheet end to end —
  typed an amount, filtered chips by search, toggled Spend/Refund, picked a chip, submitted — and
  confirmed the resulting `state.transactions` row was correctly signed, correctly linked, and
  produced no console errors. Confirmed the amount and caret survive the sheet's in-place
  re-renders (More, filter, sign toggle) exactly as the shipping commits claimed.
- **Dark mode**, spot-checking the item-10 legend-swatch regression class (`getComputedStyle`
  against real elements, not eyeballing): every swatch sampled on Assets → Summary had a real
  computed background colour, none transparent.
- **Backup export → clear → import round trip**, via the real UI (not a direct function call): the
  only two `localStorage` keys that differed afterward were `lastBackupDate` (deliberately
  restamped) and two synthetic/computed income rows gaining default field values `migrateState()`
  fills in on import — the same class of harmless, self-correcting diff `PROJECT_KNOWLEDGE.md`
  already documented from item 16's version of this test, just with more fields now that
  Division 293, HECS, deductions and reserve-year scheduling all exist. No data loss, nothing a
  user would see.
- **Financial-math code review** of the areas with the most room for a subtle off-by-one: the FIRE
  bridge simulation (`calc/fire.js`) — contribution/withdrawal ordering, the terminal bankruptcy
  clamp, and the accessible/debt double-counting boundary with property equity; the capital-gains
  discount's "more than 12 months" boundary (`CGT_DISCOUNT_MIN_DAYS = 366`, i.e. day 366 qualifies,
  day 365 doesn't — correct); and land tax's per-property aggregation share. No defects found in
  any of them.
- **Keyboard/focus-visible** on the newest `all:unset` buttons (`.tx-sign`, `.qlog-sign-option`):
  both carry their own explicit `:focus-visible` rule, so item 16's root-level fix wasn't
  bypassed by anything shipped since.

**The one documentation gap found and fixed here:** items 27 and 28 (v3.12.0, v3.13.0) had shipped
without being added to this file — the exact kind of drift item 21c fixed once already. Recorded
above.

**Not re-covered:** anything already itemised 1-26 above, on the standing assumption that a shipped
and verified fix stays fixed unless a later item says otherwise.

---

## 30. `[x]` Let a refund point at the purchase it undoes — shipped v3.14.0

Raised against item 28/29: a refund being a negative transaction against a budget *line* is
enough for every total in the app to net out correctly, but doesn't say which purchase on that
line actually came back — worth having once a line carries more than one similarly-priced thing
(which pair of shoes, which Amazon order).

**What shipped.** Toggling Refund with a budget line already picked offers that line's recent
positive-amount transactions as tap-to-fill chips ("Refunding which purchase?"), the same shape as
the existing merchant-name chips. Tapping one prefills the amount with what was actually paid and
tags the new transaction with `refundOf`; the collapsed row then reads that back as "refund of
`<date>`'s `<amount>`" — a live lookup against the original transaction, not a snapshot, so
correcting the original's own date or amount later keeps the label honest rather than going stale.
`refundableTransactions()` (`calc/ledger.js`) is the pure piece behind the chip list: newest-first,
scoped to the one line, with refunds themselves excluded so a refund can never be offered as
something to refund.

**Deliberately just a pointer, never required or enforced** — the same restraint item 22 used for
a deleted account's rows: a refund for something never logged (a gift, a bank correction) still
works with nothing selected; the amount can still be hand-edited away from the matched figure
after picking a candidate (a partial refund is a real refund); and the candidate list is only
offered once a line is picked at all — a one-off has no bounded history to guess from, and
guessing wrong would be worse than not offering a list. Tapping the same chip twice clears the
link, same as changing the line or the sign back to Spend; `submitQuickLog` only ever attaches
`refundOf` in Refund mode regardless of what `quickLog.refundOf` happens to be holding, rather
than trusting every path that reaches it to have cleared it first.

**How to verify.** `tests/ledger.test.js` pins `refundableTransactions()` (order, the line
boundary, refunds excluded from their own candidate list, the limit). `tests/render-smoke.test.js`
covers the chip HTML (Spend mode renders nothing, a one-off renders nothing, an unlogged line
renders nothing), `submitQuickLog` tagging a refund and never a plain spend, and
`transactionSummaryText` staying silent when `refundOf` points at nothing (never set, or its
target since deleted). Driven end to end in Chrome at 390px: logging a spend, then a refund against
it — the chip appears only in Refund mode, tapping it overwrites a hand-typed amount with the
original's, tapping it again clears the link and leaves the field alone, and the submitted
transaction carries `refundOf` with no console errors.

---

## 31. `[x]` An accidental "+ Add" tap no longer sticks — shipped v3.14.1

Reported: tapping "+ Add" (an asset, an expense, a loan, …) by mistake and then just navigating
away left a "New item"/$0 record behind. Every "+Add" button pushed straight into state and
persisted immediately, before the row's modal even opened.

**What shipped.** Every one of these flows already routes through one function to open the row as
a modal (`openModernRow`) and one to close it (`closeActiveModernRowUI` — the single entry point
for Done, Escape, a backdrop tap, the back button, and switching straight to another row).
`openModernRow` now optionally takes the just-created item and snapshots it; `closeActiveModernRowUI`
compares the live object against that snapshot on the way out and — only for a row opened via
"+Add" — splices it back out, unpersisted, if nothing about it changed. Comparing against the
*current* object rather than a "was anything typed" flag means typing something and undoing it
back to the same defaults still discards, correctly — nothing about the row differs from one
nobody touched.

Covers assets, share holdings, vehicles, income, shared/housing/property expenses, property loans,
and the Transactions page's "Add with full details". **Deliberately not covered:** debts and a
property's acquisition costs, which use a simpler always-visible-row pattern with no open/close
step to hook — a smaller, lower-risk gap left for later if it turns out to matter.

**The trap, if you touch this again:** guarded by object identity, not just the row's index — if
the user instead taps the row's own Delete button (which doesn't close the modal), the array has
already shifted, and a later Escape/backdrop-close must not splice out whatever now happens to sit
at the old index.

**How to verify.** Not unit-testable — pure DOM/event wiring. Driven in Chrome across 10 scenarios:
add + abandon via Done/Escape/backdrop for assets, expenses, income, a manual transaction and a
property loan (all discarded); add + edit + Done (saved); an *existing* row opened and closed
untouched (must survive — the one regression this could plausibly cause); explicit Delete on a
fresh row followed by a further close (single removal, no double-splice, no crash).

---

## 32. `[x]` Manage property offset accounts from an Assets tab — shipped v3.15.0

Asked: offset balances already count as liquid wealth everywhere in the app's math
(`liquidAssetsValue()` adds them in alongside Cash and Shares), but the only place to see or change
one lived three levels deep on the Properties tab — a property, its Loans section, one specific
loan's editor. The loan editor's own Offset field tooltip already warned "Don't also add it as a
separate Cash asset on the Assets tab, or it'll be counted twice", a sign this number needed
somewhere more visible than it had.

**What shipped.** A new "Offsets" tab on the Assets page, listing every property loan with its
current offset balance and which property it belongs to. **Not** a sixth `ASSET_CATEGORIES` entry
— an offset balance isn't a thing you add or delete, it's a number that already lives on a loan the
Properties tab owns, so this list has no "+Add" and no Delete. Every row is a second window onto
`property.loans[i].offsetBalance`, not a copy of it: editing here writes straight back to the same
field, and a "View on Properties" button jumps to the loan's own card for anything beyond the
balance (rate, term, repayment type).

**The trap, if you touch this again:** both directions of the edit have to stay in sync without a
page switch, and the two patch functions involved cover different halves of the same page.
`patchPropertyCardComputed()` (existing) only patches *derived* figures on the Properties card —
badges, sub-lines, headline amounts — never the raw `.loan-offset` input itself, since that field is
normally the source of truth on that page and nothing else there ever needs to overwrite it. Editing
from the new Offsets tab is the one case that does, so it patches `.loan-offset`'s value directly as
well. The reverse direction needed the mirror: the existing `.loan-offset` handler now also patches
this tab's row and running total (`patchOffsetsRow`), which `patchPropertyCardComputed` doesn't
reach either. Both patches are guarded by `document.activeElement` so neither can fight someone
actively typing into the other copy of the same field.

**Also caught by measuring rather than eyeballing:** the row's fixed-width input and icon button
(110px and 40px) shrank under flex layout on a 390px phone once nothing protected them — the same
trap `.m-cost-row .row-del`'s own `flex:none` already exists to avoid. Fixed by giving both the same
treatment; confirmed 40×40 via `getBoundingClientRect()`, not by looking at it.

**Reused rather than special-cased:** the quick-action FAB's existing "no single obvious action on
this page" fallback (already relied on by Projections) covers a tab with nothing to add, so no FAB
changes were needed.

**How to verify.** Not unit-testable — DOM rendering plus two-way live patching. Driven in Chrome at
390px, light and dark: renders with real loans and with none; no horizontal overflow, including a
synthetic long property/loan name; editing from either page updates both pages' figures and both
running totals; the jump button reaches the right property card; Tab-key focus (not `page.focus()`,
which doesn't reliably trigger `:focus-visible` the same way) shows a real ring on both the input and
the jump button.

---

## 33. `[x]` Skip the Google Fonts request when offline — shipped v3.15.1

Asked: could the app check for internet before trying to download anything, given it's otherwise
fully static/offline-capable? The one thing it still reached out for unconditionally was Google
Fonts — a static `<link rel="stylesheet">` in `<head>`, fired on every load including fully offline
ones, where it's guaranteed to fail. The service worker's network-first fetch handler still had to
attempt it (and time out, which on a flaky-but-connected network can take real seconds) before
falling back to nothing, since this request was never cached to begin with.

**What shipped.** The stylesheet link and its two preconnect hints are now injected from an inline
script, only when `navigator.onLine` is true, in the same document position as the static tags they
replace — so the online path behaves exactly as before (same request, same timing) and the offline
path makes zero network attempts. Costs nothing visually either way: every font-family stack in
`base.css` already ends in `system-ui`/`sans-serif` (or `ui-monospace`/`monospace`).

**Deliberately not built:** a re-check mid-session (e.g. an `online` event listener that loads fonts
once a connection returns). Swapping the font under content already rendered with the fallback would
be a worse surprise than just keeping it for that visit — checked once, at load, and that's it.

**The honest limit, stated up front rather than found later:** `navigator.onLine` is a coarse signal
— a captive portal can report "online" with no real internet reaching `fonts.googleapis.com` — so
this is a best-effort skip for the common fully-offline case (an installed PWA used on a plane or
train), not a guarantee, and errs toward attempting the request whenever it isn't certain there's no
network.

**How to verify.** Not unit-testable — inline `<head>` script, no exported function. Driven in
Chrome: online, the font link and both preconnects still inject and the same request fires; offline
(`navigator.onLine` stubbed false via `addInitScript`), zero font-related requests fire, the app
still renders correctly on the system-font fallback, and load finishes faster with nothing to wait
on.

---

## 34. `[x]` Quick-log amount field was collapsing to ~17px on phones — shipped v3.15.2

Reported: "Adding expenses - the money input looks odd, too narrow in height." Confirmed via
`getComputedStyle`: `.qlog-amount` (the quick-log sheet's headline amount field) declares
`font-size:34px`, but at phone widths base.css's iOS-zoom-prevention rule —
`input[type="number"]{ font-size:16px !important }` — always won over it regardless of specificity,
since `!important` beats a plain declaration outright. With no padding on this field, font-size is
most of its box height, so losing that fight collapsed it from a 37px headline input to a ~17.6px
sliver, not just smaller text.

**What shipped.** `#quickLogAmount{ font-size:34px !important }`, in its own rule rather than folded
into `.qlog-amount`: an id selector is specific enough to out-rank the attribute selector once both
carry `!important` (id beats attribute+element on specificity alone), and this input's id is unique
to it, unlike its class.

**Checked while fixing it, worth knowing before adding another large phone-width input:** every other
font-size above 16px in the stylesheets belongs to a `h1`/`b`/`span`/`div` — display text, never an
`<input>` or `<textarea>` — so `.qlog-amount` was the only field the base.css rule was silently
fighting. A future field that deliberately wants a phone-width font above 16px will hit the exact
same collision and needs the same id-selector treatment (a class alone won't out-rank the attribute
selector even with `!important`, since `input[type="number"]` is more specific than a bare class).

**How to verify.** Not unit-testable — pure CSS cascade. Verified via `getComputedStyle` at 390px and
1280px, light and dark, Spend and Refund mode: field height restored from 17.6px to 37.4px
(font-size 34px), matching the intended design.

---

## 35. `[x]` Clone a scenario — shipped v3.16.0

Asked for directly: a way to copy a scenario rather than rebuilding its home costs, purchase
calculator and invest leg by hand every time a what-if is a small variation on one already set up
("what if Buy a house but with a 15% deposit instead of 20%").

**What shipped.** `cloneScenario(sourceName)` in `scenarios.js` prompts for the copy's name
(defaulting to "`<source>` copy"), then deep-copies `state.home`/`purchase`/`invest` for that
scenario under the new name via `deepClone()` — a helper that already existed in `state.js` but had
no caller until now. "Near-identical" has to include anything that currently makes the source
scenario behave the way it does: a shared/income row varied specifically for it via the "⇄ Vary"
panel is as much a part of that as its own home-cost rows, so any `scenarioOverrides` entry keyed to
the source carries into the clone too — the same reasoning `renameScenario`/`deleteScenario` already
use `overridableRows()` for.

A "Clone" icon button sits next to Rename on both surfaces that already have it — the Scenarios
page's own home-block header and the Dashboard's scenario cards — reusing the shared `icon-btn`
class and the existing `onScenarioControlClick` handler both already route through, so no new
click-wiring pattern was needed.

**The trap, if you touch this again:** ids inside the copied home rows are left exactly as they
were, not regenerated. `state.home` is keyed *by scenario name*, so every scenario already has its
own `"homeLoanRow"` by design — that sentinel id is what lets `patchHomeLoanRowIfSynced()` find it
regardless of which scenario it's looking at — and an id is only ever compared within one scenario's
own array, never across scenarios. Regenerating ids on clone would have been the bug, not the fix.

**Also decided:** the clone is inserted right after its source in `state.scenarios` (not appended to
the end) and becomes the active scenario, matching `addScenario()`'s own "a newly-created scenario is
what you want to look at next" call.

**How to verify.** Not unit-testable — DOM wiring plus state mutation across several maps. Driven in
Chrome: the clone's home/purchase/invest deep-equal the source but are separate objects (mutating the
clone's home row left the source untouched); a `scenarioOverrides` entry on a shared-expense row
carried to the clone while staying on the source; the clone lands immediately after its source and
becomes active; both the Scenarios-page and Dashboard-card buttons work; no horizontal overflow at
390px in light or dark; touch targets measured at 40×40; Tab-key focus shows a real ring.

---

## Tax return accuracy (October 2026 review)

Found by lodging a real FY25/26 return (two owners of one QLD investment property, an ASX share
sale, two iShares ETFs, crypto, a mid-year change of employer) and then reading this app against
every figure that went into myTax. The app's tax engine estimates a **rate** — "what does this cost
per year, right now" — while a return needs **the year's actuals, each on its ATO label**. The items
below close that gap, quiet wrong numbers first. Every fixture quoted is from the real return, so
each doubles as a test case with a known right answer.

## 36. `[x]` Deductions that stop or start partway through a tax year — shipped v3.16.1

`rowDeductionAnnual()` returned $0 for any row whose `endDate` had passed — including for the tax
year it ended in, which is the year anyone lodging is looking at — and had no way to say "the
expense carries on but stopped being claimable" (home-office rent once an employer office became
available on 1 Oct 2025). Fix: pro-rate by days within the household year, and add
`deductibleFrom`/`deductibleUntil`, separate from `endDate`. Fixture: $610/wk x 8% claimable to
30 Nov 2025 = **$1,063.71** for FY25/26.

**What shipped.** `deductionYearFraction(item, win)` in `calc/tax.js` — the days the claim covers
within the window over the window's days, where the claim ends at the earlier of `endDate` and
`deductibleUntil` — and `rowDeductionAnnual(item, win)` multiplies it in. `computePersonTax` passes
the same household-year window it already used for capital gains. "Claim from"/"Claim until" sit
with the other deduction fields under a row's More options. Day counts go through two new UTC
helpers in `calc/ledger.js` (`isoDayNumber`, `overlapDaysInclusive`) so a daylight-saving change
can't lose a day.

**Still open:** budget rows have no start date, so a line *added* mid-year with no "Claim from"
counts the whole year. **Measured:** in Chrome at 390px, light and dark, a $8,750 claim limited to
1 Jul–30 Sep became $2,205 on the Income card (92/365); no overflow; fields 158×40.

## 37. `[x]` Borrowing costs on investment loans (the 5-year rule) — shipped v3.17.0

LMI, the lender's establishment/settlement fee and mortgage registration had nowhere to go. Typed
into `acquisitionCosts` they inflated the CGT cost base *and* were never deducted. Fix:
`loan.settlementDate` + `loan.borrowingCosts`, apportioned by days over 5 years or the loan term if
shorter, exactly as the ATO's deductible borrowing expenses calculator does; $100 or less is
deductible in full in the year incurred. Fixture (invented): $9,800 settled
15/11/2024 → FY24/25 $1,223.66 · FY25/26 $1,958.93 · FY26/27 $1,958.93 · FY27/28 $1,964.29 ·
FY28/29 $1,958.93 · FY29/30 $735.26 (1,826 days). Out of scope for now: writing off the remaining
balance when a loan is refinanced or paid out early.

**What shipped.** `borrowingCostsSchedule(loan)` / `borrowingCostsDeduction(loan, win)` in
`calc/property.js`, following the ATO calculator (v1.04) line for line — including its rounding:
each year rounded on its own, the residual cent into the first year (hence $1,223.66, not
$1,223.65). `propertyTaxDeductibleResultAnnual` subtracts the year's share; the cash result is
untouched. Loan editor: Settled on, Borrowing costs (one total), Original term (only consulted
under five years — `termYears` is what's *left*), and a live note: "Deductible FY26/27: $1,958.93 of
$9,800 — spread to FY29/30." **Measured:** on sample data each 50% owner's taxable income fell
$1,332; persisted across reload; no overflow at 390px in light or dark.

**Not done:** moving costs already typed into Acquisition costs. Nothing distinguishes an LMI row
there from a stamp-duty row, and guessing would move someone's cost base; the field's tooltip says
where each kind goes.

## 38. `[x]` Second-hand plant & equipment isn't claimable — shipped v3.18.0

`plantDepreciationAnnual()` claims `plantValue / life` unconditionally. For residential property
bought second-hand under a contract after 9 May 2017 the claim is **$0** — the fixture's QS report
values $12,600 of plant the owner may not claim, which this app would have deducted at ~$1,260/yr.
Add a "bought new / second-hand" flag; keep the values (they become a capital loss on scrapping and
feed CGT on sale).

**What shipped.** `plantSecondHand` per property and `plantIsClaimable()`; a checkbox in the Depreciation section with the 9 May 2017 rule spelled out. The value stays for capital losses and CGT. Default false, so no existing figure moves.

## 39. `[x]` Capital works by component, from the QS schedule — shipped v3.19.0 (+ v3.20.1 layout fix)

One `constructionCost` + `constructionDate` can't represent the fixture: original 1993 building
($2,150/yr, ends FY33/34) plus a later renovation ($750/yr), and the first year pro-rated from the
purchase date (FY24/25 $1,810, not $2,900). Simplest correct shape: let the user enter the quantity
surveyor's year-by-year table (`depreciationSchedule: [{fy, capitalWorks, plant}]`), with the
formula as the fallback when there's no report.

**What shipped.** `depreciationSchedule` rows (FY select, capital works, plant) under the Depreciation section; `propertyDepreciationForFy()` takes a listed year verbatim and otherwise pro-rates the formula by days from the purchase date and to the day before the 40th anniversary of completion; `propertyDepreciationForWindow()` weights financial years across a calendar-year window. The section now shows this year's claim, not a full-year rate. **v3.20.1:** the phone-width `.m-cost-row` grid squeezed the row's second amount to 14px — schedule rows stay flex (80/72/72px measured at 390px).

## 40. `[x]` Property CGT cost base — shipped v3.20.0

`propertyCostBase()` must subtract capital works deductions claimed (property acquired after
13 May 1997) and must not include borrowing costs (item 37 gives them a home). Today it overstates
the cost base, so the gain on sale is understated.

**What shipped.** `capitalWorksClaimedToDate()` (whole years from purchase plus the elapsed share of this one; nothing before 13 May 1997 or without a purchase date) comes off `propertyCapitalGain()`'s cost base. The tile's title states the cost base and the reduction; the growth % stays against what was paid. Borrowing costs never enter `acquisitionCosts` now that item 37 gives them a field.

## 41. `[x]` Share lots (parcels), and the discount per parcel — shipped v3.21.0

A sale takes `avgCost x units` and one acquisition date. The fixture sold 3,000 units in two sales
from **six** purchase lots; discount eligibility is per lot. Store `asset.lots[] = {date, units,
price, brokerage}`, match sales FIFO by default (specific-ID optional). Fixture: FIFO gives cost
bases $2,947.78 / $2,681.72, gains $1,432.22 / $578.78 = $2,011.00, all discounted.

**What shipped.** A "Purchase lots" section per holding (date, units, price, brokerage). A sale with no typed cost base or date uses `fifoParcels()`, stores `sale.parcels` and marks `lot.soldUnits`; deleting the sale gives them back. `saleCapitalGain()` works parcel by parcel and reports discountable / other / loss splits. Avg cost follows the unsold lots. Adding a lot swaps only that section's markup — `renderAssets()` would close the editor mid-entry.

## 42. `[x]` ETF / managed fund annual tax statements (AMIT) — shipped v3.22.0

ETFs are modelled as dividend-per-unit + franked %. IVV's FY25/26 return was foreign income
($205.30), a foreign income tax offset ($30.80), a fund-discounted capital gain (18H $88.40 /
18A $44.20) and a cost base increase ($61.20). Add a per-fund, per-year statement record holding
13U/13C/13Q/18H/18A/20E/20M/20O and the AMIT cost base adjustment, applied to the holding.

**What shipped.** `asset.taxStatements[]` edited under "Annual tax statements" on a holding; `personFundStatements()` feeds taxable income (13U+13C+13Q+20M), refundable franking credits, a non-refundable FITO (20O) and fund gains into CGT; a statement year drops that holding's dividend estimate. AMIT adjustments (per unit held at 30 June) are added to a later sale's cost base. An unowned holding in a two-person household warns that it's on nobody's return.

## 43. `[x]` Capital losses: before the discount, and carried forward — shipped v3.23.0

`personCapitalGains()` discounts per sale (documented simplification). Real order: losses against
non-discount gains, then discount gains, then the 50%. Add `capitalLossCarriedForward` per person.

**What shipped.** `personCapitalGains()` rewritten in the CGT schedule's order; returns 18H (`totalGains`), the net gain, losses applied (current and brought forward) and `lossCarriedForward`. "Capital losses b/f" per person on the tax card. Note the old per-sale approach *understated* gains when a loss met a discounted gain (it took the loss at full value against a half-taxed gain).

## 44. `[x]` Deductions on their ATO labels, and the working-from-home method — shipped v3.24.0

Tag each deductible line D1/D2/D3/D4/D5/D10; add the fixed-rate method as an hours log x the
year's rate (70c in FY25/26) and warn when internet/phone/electricity lines are *also* flagged,
since the rate covers them. Fixture (invented): D2 $1,450, D5 $140 + a $1,063.71 rent share, D10 $330; working from home
1,240 h × 70c = $868.

**What shipped.** `deductionLabel` per line (D1-D5, D9, D10, D15; blank = D5); `deductionsByLabel()`; `WFH_FIXED_RATES` and per-person, per-FY `wfhHours`; `wfhOverlapRows()` names internet/phone/energy/stationery lines also claimed. The deduction checkbox now says "Tax deduction" (D9/D10/D15 aren't work-related). The transactions CSV gains a Return label column.

## 45. `[x]` Tax tables per financial year — shipped v3.25.0

`AU_TAX_BRACKETS`, `HELP_REPAYMENT_RATES`, `MLS_TIERS` are all labelled 2024-25; FY26/27 has the
16% rate at 15%. Key every table by FY and pick by the year being computed, so last year's return
and next year's projection both work. Add the private health insurance rebate tier by combined
family income — the fixture's $126-each clawback was predictable.

**What shipped.** `TAX_YEARS` in constants.js for FY24/25-FY26/27, every figure read off ato.gov.au in October 2026; `taxTablesFor(fy)` with `assumed`/`borrowedFrom` past the newest year (the tax card warns). HELP is marginal from FY25/26; surcharge tiers start a dollar above each published threshold ("$101,000 or less" is base). The old Medicare shade-in thresholds were approximate ($26,000/$32,500) — FY24/25's are $27,222/$34,027. Household premiums + the tier claimed with the insurer give `phiRebateAdjustment()`, split evenly across the two returns. **Every rate table goes stale each July** — add the next year's row when the ATO publishes it; the tests name the year they check.

## 46. `[x]` A tax-year record and a myTax worksheet — shipped v3.26.0

Per person, per FY, **actuals**: income statements and PAYG withheld, interest per account with
ownership share, the fund statements (42), the rental schedule split into rent / other rental
income / each expense line with total and own share, actual loan interest from the statement
(overriding the balance x rate estimate), CGT events, deductions by label. Output: one page per
person laid out in myTax's order, an evidence checklist, a refund estimate (withheld − tax), and a
"why it moved since last year" breakdown.

**What shipped.** `calc/taxyear.js` (`state.taxYears[fy]`: income statements, interest with share, recorded deductions, per-property rental actuals, evidence ticks, lodged snapshots) and `components/taxyear.js` (the "Tax return worksheet" ledger on the Income page). `computePersonTax(person, {fy})` uses that year's record and rates, line by line falling back to the model, and returns `refund`. The engine was checked label by label against a lodged return (myTax's on-screen estimate appeared not to gross up one trust franking credit; the engine follows the law and grosses it up). `tests/taxyear.test.js` now rebuilds two invented returns end to end, with taxable income rebuilt by hand from its parts. **Still open:** per-employer reportable super contributions, ages for the rebate (under-65 rates only), and a PDF/print layout.

## 47. `[x]` Borrowing costs: write off the rest on refinance or payout — shipped v3.27.0

A loan paid out or refinanced inside its five-year spread makes the undeducted balance deductible
in that year. Add `loan.endedOn`; the schedule stops there and that financial year takes the rest.
The replacement loan's own costs start their own schedule on the new loan.

**What shipped.** "Paid out on" per loan; `borrowingCostsSchedule()` gives the payout year everything not yet claimed (flagged `writtenOff`) and stops. Fixture: refinanced 1 Mar 2027 → FY26/27 deducts $6,617.41. A payout date after the spread ends changes nothing. Interest and repayments on a paid-out loan are not stopped by this date — set the balance to 0 or delete the loan.

## 48. `[x]` Reportable employer super and fringe benefits on income statements — shipped v3.29.0

Income statements carry reportable employer super contributions (RESC) and reportable fringe
benefits (RFBA). Neither is taxable income, but both count for the surcharge/rebate tiers, the
HELP repayment income and Division 293. Add both fields to the worksheet's income statements and
route them into those three figures for that year.

**What shipped.** RESC and RFBA columns on worksheet income statements. With statements entered, HELP repayment income, surcharge/rebate income and Division 293 income are taxable income + RFBA + RESC + any net investment loss — the ATO's definition, and the first time the app adds a rental loss back for the surcharge. Model mode (no statements) keeps its simpler forms. Phone layout: payer / three amounts + delete / RESC · RFBA.

## 49. `[x]` Print the worksheet — shipped v3.31.0

A print stylesheet and a "Print / save as PDF" button: one person per page, every section expanded,
no app chrome.

**What shipped.** `taxYearPrintHtml()` builds a static copy into a top-level `#printRoot` only while printing; the print stylesheet hides every other body child. Verified by printing to PDF and rasterising: the first attempt was near-invisible from a dark-mode browser (table cells inherit the theme's light `--ink`) — every descendant is forced black.

## 50. `[x]` Move borrowing costs out of Acquisition costs — shipped v3.28.0

Costs typed into Acquisition costs before item 37 existed can't be told apart by the app. A
"Move to loan's borrowing costs" button on each row, with rows whose names look like loan costs
(LMI, mortgage registration, loan/application/establishment fee, valuation, broker) highlighted —
nothing moves without a click, because moving one changes the CGT cost base.

**What shipped.** `looksLikeLoanCost()` and `moveAcquisitionCostToLoan()` (adds to the earliest-settled loan, dates an undated loan from the purchase date, undo restores all three fields). Suggested rows: tinted, labelled button; others: a 32px ↪ icon with an aria-label, so stamp duty doesn't carry an invitation to move it.

## 51. `[x]` Age-based private health rebate — shipped v3.30.0

The rebate is higher when the oldest person on the policy is 65-69 or 70+. Add a date of birth per
person; the rebate uses the oldest person's age at 1 July of the year. Rates from ato.gov.au for
FY24/25-FY26/27.

**What shipped.** `dateOfBirth` per person (tax card, Adjust); `phiAgeBand(fy)` from the oldest person's age at 1 July; `TAX_YEARS[fy].phi` rates per band (`u65`/`a65`/`a70`). With no dates the note says under-65 is assumed. Simplification: everyone with a tax card is taken to be on the policy, and the age is fixed for the year rather than switching on the birthday.

## 52. `[x]` Budget lines in financial years — shipped v3.32.0

Three gaps found auditing budget lines against the household year: a line can end but not START
(so a cost beginning next month counts from today, everywhere); a reserve ("no fixed timing")
line that starts or ends inside its reserve year still targets the full yearly amount; and the
"this year so far" panel has actuals but nothing planned to compare them to. Add `startDate`,
honoured everywhere `endDate` is (totals, projection, cash-flow forecast, deductions); pro-rate a
reserve's target by its active days in the window; and show planned-to-date against actual per
category for the household year.

**What shipped.** `startDate` on every ledger row ("Starts (optional)" beside "Ends"), honoured by `isActiveOn`, `isActiveInYear` (same anchor date as the end), the cash-flow forecast (counts the month it starts in) and `deductionYearFraction` (the later of the line's start and the claim's); the row says "Starts …" until then. `activeShareOfWindow()` pro-rates a reserve line's target. `plannedToDateByCategory()` gives each category's planned spend for the year so far (share of the WHOLE year each line ran, so a yearly bill isn't front-loaded), shown against actual in This year so far, over-plan in --bad, with a note that lumpy bills are smoothed. **Not changed:** a non-reserve line's month target (`budgetCycleFor`) still ignores dates, and the projection's year 0 counts a line starting later in the year as not running (symmetry with end dates).

---

## App assessment (October 2026, post-v3.32.0)

An open request after PR #83: "a full app assessment — all current features and the layout/UX/UI
improved, new features welcome". Every page and subtab was driven at 390px and 1280px, light and
dark, against generated sample data. There were zero page errors and zero sideways overflow, so
everything below came from looking at the result rather than from the console.

### Wrong or misleading

## 53. `[x]` Net worth over time started from a partial total — shipped v3.32.1
The Assets chart summed whatever had a value on each date. Before 17 Oct only three Shares holdings
had history, so the line read ~$12k for six weeks and then leapt to $625k — a "growth" that was
just the day logging began.

## 54. `[x]` USD holdings were added as AUD with no rate set — shipped v3.32.1
`toAudAmount()` passes USD through unconverted when `state.fx.usdAud` is empty (deliberately, so
nothing is zeroed). Nothing said so: the Shares total, the 1D gain glance and net worth silently
added US$2,170 as A$2,170.

## 55. `[x]` "Property equity" meant two things — shipped v3.32.1
Assets' tile excludes the offset (it's already in Liquid), Properties' tile includes it. Both were
captioned "net of offset" and differed by exactly the offset balance.

## 56. `[x]` Scenario names cut to "Buy …" on the Dashboard — shipped v3.32.1
At 1280px each card spent its header on three icon buttons, leaving the name ~40px. The edit
pencil also sat on top of the Current situation badge.

## 57. `[x]` The floating buttons covered figures — shipped v3.32.1
The + and back-to-top buttons are fixed over the content column's right edge, covering monthly
totals and the FI card's values on both widths.

## 58. `[x]` The stale-assets banner couldn't tell two people's super apart — shipped v3.32.1
"Superannuation (never logged), Superannuation (never logged)".

### Layout and UX

## 53–58: what shipped (v3.32.1)

- **53.** `coverageStart()` (`calc/history.js`) finds the first date every asset, property and debt
  held today had a value; the net worth line and the mix chart start there and say what started
  late. A record never logged pushes the start to today, and the empty state names what to log.
  A blank row (no amount, no history) doesn't hold the chart back.
- **54.** A red note above the Shares list, with a `1 USD = [ ] AUD` field (`setUsdAudRate()`), the
  same two fields the price-sheet paste sets. The pass-through itself is unchanged, by design.
- **55.** Assets: "N properties · offset counted in Liquid". Properties: "incl. $X in offset".
- **56.** Rename / Clone / Delete behind a ⋯ on each card (the page-overflow pattern). Enter on the
  card only selects it when the card itself has focus, so Enter on the ⋯ reaches the ⋯.
- **57.** A 92px right gutter on `.app-content` above 880px. The secondary fab used an up-chevron,
  which read as scroll-to-top; it is three dots now.
- **58.** `staleAssets()` adds a `label` with the person; the banner lists three and "N more".

## 59. `[x]` Explanations behind an ⓘ, not in front of the content — shipped v3.33.0
Explanatory paragraphs carry class `help`. `lib/help.js` hides them (body class `help-hidden`)
and puts an ⓘ in the nearest `<details>` summary, or inline before the paragraph when there is
none, via a MutationObserver — renderers don't have to know. Accounts → Preferences →
Explanations turns them all back on (per device, `wealthPlanner.showHelp`). Tag new explanations
with `help`; leave dynamic notes and empty states untagged, they are content.

## 60. `[x]` A consistent header toolbar; Sample data and Reset in a menu — shipped v3.33.0
Search, notifications, status, Theme, Export backup, then a ⋯ with Share, Import backup, Load
sample data and Reset everything… (red). Ids unchanged, so every handler and the mobile mirrors
work as before. `.page-overflow-menu .btn[hidden]` needed its own rule (the CLAUDE.md gotcha).

## 61. `[x]` Summary tiles that fit the screen — shipped v3.33.0
Every `.stat-row` is two-up under 700px, an odd last tile spanning the row. The Dashboard gains a
Financial independence tile (accessible money against 25× spending, super left out) that opens
Insights.

## 62. `[x]` Insights cards sized to their content; steady forecast months collapsed — shipped v3.33.0
`.detail-grid{align-items:start}`. The forecast groups runs of item-free months with the same net
into one row. **Found on the way:** the Monthly expenses by account bars had never drawn — the
fill was an inline `<span>`, so its `width` did nothing. A whole-app scan for a %-width element
measuring 0 inside a non-zero parent found no other case.

## 63. `[x]` Smaller polish — shipped v3.33.0 / v3.34.1
Asset classes keep one colour across Allocation and Where your wealth sits. The property Log
button is a real button ("Log today's value"). More detail and Expand/Collapse all share a row on
each property card (v3.34.1). The empty-looking "N/A $0" budget group was left alone: it holds real
$0 rows (scenario housing lines not filled in).

## 64. `[x]` A "This tax year" card on the Dashboard — shipped v3.34.0
`lodgementStatus(today)` (`calc/taxyear.js`): Jul–Oct it is the year just ended (days to 31 Oct,
the worksheet's refund estimate, documents ticked, "Lodged" once every person is); otherwise this
year's running estimate. The tile opens the worksheet on that year.

## 65. `[x]` Projection milestones and a year-by-year table — shipped v3.34.0
`calc/milestones.js`: the first year each scenario reaches the next three round amounts above
today, when its loans are gone, and who overtakes whom. A CSV of every year with investments,
property equity and loans owed (points from `computeNetWorthSeries` now carry those parts).
**Found on the way:** the existing milestone table under the chart was never visible — the chart
redraws when its hidden page is first shown, and the redraw emptied the container the table had
been appended to. The chart has its own host now.

## 66. `[x]` Tax-time reminders — shipped v3.34.0
`taxCalendarReminders(today, opts)` (`lib/notifications.js`): super cap room per person in May and
June (over $1,000), "start the worksheet" in July until an income statement is entered, and the
31 October countdown (warn, then bad in the last week) until the year is marked lodged.

---

## Benchmarks (October 2026)

Asked for after PR #84: "what about adding benchmarks features?" — all four kinds offered were
wanted. They share one place, Dashboard → Benchmarks (`components/benchmarks.js`), each section an
HTML builder over a plain data object plus a gather function, registered in page order.

## 67. `[x]` How you compare — shipped v3.35.0
Super per person against the ATO median and average for their age band (30 June 2023, via ASFA's
October 2025 paper); combined super against the ASFA Retirement Standard lump sums at 67 (March
2026: comfortable $630k single / $730k couple, modest $110k / $120k); household net worth against
the ABS 2019-20 mean for the oldest person's band (still the latest — no wealth outputs from the
2023-24 survey); savings rate against the ABS household saving ratio (6.5%, June quarter 2026);
housing cost share against ABS Housing Occupancy and Costs 2019-20 (renters 19.9%, mortgage
15.5%). Tables in `constants.js` `BENCHMARKS`, each with source and period, printed under every
row. **Refresh yearly** — the ASFA balances paper and Retirement Standard, and the national
accounts saving ratio, all update; the ABS wealth table won't until a new survey.

## 68. `[x]` Your shares against the market — shipped v3.35.0
Lots and sales become dated cash flows (`calc/performance.js`). The same flows go into an
ASX-listed ETF (IOZ default; VAS, IVV, VGS, NDQ, VDHG or any ASX code) and compound at a fixed
rate (7% default); money-weighted returns (bisection XIRR) for all three. Index prices are per
date, typed or pasted: `IOZ@2024-03-01` / `IOZ@NOW` rows, with GOOGLEFINANCE formulas in both the
Shares price template and the tab's own copy button, routed by both paste boxes to
`state.benchmark.prices[symbol]`. Price only on both sides — distributions aren't logged.
Holdings without lots are listed as left out.

## 69. `[x]` Your own targets — shipped v3.36.0
`state.goals`, `calc/goals.js`: savings rate, emergency fund (months), super combined, net worth
(optionally by a date — on track when the active scenario's projection reaches it), and a monthly
cap per spending category paced through the month.

## 70. `[x]` Each property against its suburb — shipped v3.37.0
Growth a year since purchase (`cagr()`), gross yield and weekly rent against suburb medians typed
in with source and month, on `property.market`. Nothing fetched.

---

## Money tools (October 2026)

"Do all" of the six offered after PR #85.

## 71. `[x]` Distributions received, as cash flows — shipped v3.38.0
`asset.payouts[] = {date, cash, credit}` on each share holding. In a named tax year they replace
the per-unit estimate (a tax statement still wins); with no per-unit figure, the last twelve months
of payments are the rate (`payoutsBetween()`, `personDividends(person, win, {yearMode})`). The
Benchmarks tab adds a with-income return beside the price-only comparison.

## 72. `[x]` If you sold — shipped v3.39.0
`calc/sale.js` `saleScenario()`: sale price (or today's value grown at the Projections rate),
agent % and other costs, loans paid out at their scheduled balance, cost base less capital works
claimed to the sale, the discount over twelve months, and each owner's share taxed as the extra
tax and Medicare on today's taxable income in the sale year. Collapsed section on IP cards;
inputs on `property.saleWhatIf`.

## 73. `[x]` Load the real FY25/26 return — shipped v3.40.0
A tax year file (`kind: "wealth-planner-tax-year"`) merges one year — income statements,
interest, deductions, WFH hours, the rental schedule (matched by property name, ownership if
unset), fund statements and sales (matched by symbol and person; a sold-out holding is added) —
and can mark the year lodged. Worksheet → Import a year, or the main Import. `mergeTaxYearFile()`.
The household's own FY25/26 file was handed over, not committed. Because the repo is public, the
tests that rebuild that return now use placeholder names, employers and address (git history still
has the originals).

## 74. `[x]` Loan strategy, and paid-out loans that stop — shipped v3.41.0
`loanPaidOut()` / `loanBalance()`: past its Paid out on date a loan has no balance, interest or
repayments anywhere (equity, LVR, mortgage total, cash flow, projection from that year; a past
year's model interest apportioned to the date). `calc/loanstrategy.js` runs the loan month by
month for extra repayments, more offset, a rate change and a refinance break-even.

## 75. `[x]` Super top-up calculator — shipped v3.42.0
`calc/supertopup.js`: cap room (cap + carry-forward − SG − sacrifice), tax back at the marginal
rate and Medicare, 15% contributions tax and any Division 293, out-of-pocket and net gain. On each
tax card while there's room.

## 76. `[x]` Checks on every pull request
`.github/workflows/checks.yml`: `npm test`, and `scripts/smoke.mjs` — every page and subtab
headless at 390/1280, light and dark; fails on page/console errors, an empty page, sideways scroll,
NaN/undefined text, zero-width %-bars. Verified against a deliberately re-broken account bar.

## Tax page, people and linked data (October 2026)

"Do it all" after a review of how budget lines, income, transactions and the tax worksheet relate.
One PR for the set — they share the new Tax page and the links between them.

## 77. `[x]` Tax gets its own page — shipped v3.43.0
Income keeps the income rows; a Tax page has This year (the estimate, super, sacrifice, top-up),
Returns (the worksheet) and Documents (checklist, Import a year), at `/tax/<year|returns|documents>`.
Opens on Returns 1 July–31 October, This year otherwise (`defaultTaxSub()`). Phone: under More.
(The seasonal swap into the tab bar in place of Assets was taken back out in v3.54.2 — Assets is
opened far more often than Tax, even in lodgement season.)

## 78. `[x]` People, in one place — shipped v3.44.0
Accounts → People: name, date of birth (age), HELP, concessional cap, carry-forward, capital losses
b/f, WFH hours for four years, and where each person is used. `calc/people.js`
`renamePersonEverywhere()` now also moves holdings, every budget line's `deductiblePerson` and each
tax year's records and lodged snapshots. + Add person makes a Gross income row. The tax card keeps
only manual sacrifice and the top-up.

## 79. `[x]` A budget line can belong to a property — shipped v3.45.0
Claimed by lists investment properties (`item.claimProperty`). The line goes on that property's
rental schedule and comes off its tax result (split by ownership) but stays in the household
budget's cash flow, where it's paid from — not a personal deduction as well. `calc/claims.js`;
the property card lists what's claimed against it.

## 80. `[x]` Rental schedule line chosen, not guessed — shipped v3.45.0
`item.rentLine` on property costs (Return line) and property claims; `rentLineFor()` falls back to
the name guess. Property costs no longer offer the personal Tax deduction tick.

## 81. `[x]` Income received — shipped v3.46.0
`state.incomeLog` (`calc/received.js`), kept out of `state.transactions` so it can't count as
negative spending. Targets: take-home per person (against their net row), Net rows, rent (less the
computed agent fee), and holdings (written to `asset.payouts`). Income → Received shows actual vs
planned (irregular lines over the year). Logged from the panel, the Log income quick action, or a
bank import's money-in groups.

## 82. `[x]` The worksheet pre-filled from the plan — shipped v3.47.0
An income statement can name its Gross row; `expectedGrossForYear()` follows pay history, start/end
dates and super-included rows, and the worksheet says how far the statement is from it. Fill from
income rows. Deductions merge line by line (`yearDeductions()`): flagged lines listed with a tick
each, typed claims added; a year typed before this keeps "typed only" (`usesBudgetLines()`). The
mid-year withholding check was left out: without year-to-date payslip figures the refund line
already is that check.

## 83. `[x]` Private health premiums from the budget line — shipped v3.47.0
`state.tax.phiLineId`; `phiPremiumsAnnual()` grosses the line (what you pay, after the insurer's
rebate) back up at the claimed tier.

## 84. `[x]` Close the year — shipped v3.48.0
`calc/closeyear.js`. Tax → Returns, for a finished year: typed rental lines and logged budget lines
against the plan; ticked lines set the rows (old amount kept in history), missing rental lines get
a row, derived lines (interest, borrowing, depreciation, a computed fee) are shown only. Budget
actuals scaled to a year only for weekly/fortnightly/monthly lines. Property costs are closed through
the rental schedule, not as budget lines (`householdBudgetLines()`).

## 85. `[x]` Data health — shipped v3.48.0
`calc/health.js` `dataHealthChecks()` → Accounts → Checks, worst first, each with a way there; one
bell notification while anything needs fixing.

## Keeping itself up to date (October 2026)

"Do all of them" after PR #87. One PR: each builds on the Received/Checks/Close-the-year work.

## 86. `[x]` A monthly review — shipped v3.54.0
Dashboard → Review (`calc/monthreview.js`): money in (Log into that month), card statements closed
in the month against the typed statement total, Checks, and the month against the plan (reserve
lines kept out and reported separately). `state.monthReviews[ym]`; a bell notification days 1–10
until last month is marked reviewed.

## 87. `[x]` Bank import learns income — shipped v3.49.0
Rules carry `incomeTarget`; credits only take income rules, debits only spending rules
(`suggestFor(…, direction)`); a learned group shows "learned · money in".

## 88. `[x]` Projections from actuals — shipped v3.52.0
Plan / Actuals on Projections (`state.projection.source`). `calc/actuals.js`: the plan plus the
monthly differences measured on regular lines with evidence, each from its first logged month;
lumpy lines left out; three months of each needed. The FI date uses the same corrections.

## 89. `[x]` Before 30 June — shipped v3.51.0
Tax → This year (`calc/junemoves.js`): super room, losses against this year's gains (re-run with
the loss as a prior loss), prepaying deductible lines and investment-loan interest; real savings
before timing ones; open by itself in May–June.

## 90. `[x]` Mid-year withholding check — shipped v3.50.0
Payslip date, gross and withheld so far on each tax card (`tax.settings[p].ytd`,
`calc/withholding.js`): the rest of the year at the average rate so far, against the year's tax and
HELP.

## 91. `[x]` Interest rate changes on property loans — shipped v3.53.0
`loan.rateHistory` [{date, rate}] via Record change; `loanRateOn()`, `loanInterestForWindow()` (the
rental schedule's interest model runs across the rates that applied); history and the last change's
effect on the loan; one notification per change in the last 60 days.

## Professional structure (October 2026)

From a full assessment: the features work but each page grew its own controls and its own copy of
related data. "Let's do all of them" — one PR, a version per step.

## 92. `[x]` One period selector, in the header — shipped v3.55.0
Replaces six separate period controls (Preferences year basis, Transactions 1M–All, Shares range,
the Tax year dropdown, Received's fixed month, Review's month stepper). Every page reads it. Plus a
check for a debt that is a credit limit rather than an amount owed.
Shipped as: a year (and optional month) button beside the page title; `calc/ledger.js` owns the
selection (`selectedYearWindow`, `selectedMonth`, `periodAnchorDate`), and `householdYearWindow()`,
the month defaults, reserve windows, Received, Returns/Documents, the transaction list
(Month / Year / All) and the Review follow it. Session-only, so the app always opens on today. The
share-price and chart ranges stayed — they're zoom levels on a chart, not the period being reported.

## 93. `[x]` Accounts with balances — shipped v3.56.0
Each account has a type (everyday, savings, credit card, offset, loan) and a balance with history.
Cash assets, offsets and debts become account balances; an offset links to its loan.
Shipped as: `account.link` points at the record that already holds the money ("asset:<id>",
"debt:<id>", "offset:<loanId>", "loan:<loanId>") so net worth and the engine are untouched —
`calc/accounts.js` reads and writes through it, `components/accounts.js` groups the page (bank
accounts / cards / loans, plus "balances with no account yet"). A card's `limit` lives on the
account and is never counted. Migration (state.js `migrateAccounts`) maps "debit" → "everyday",
gives Cash assets and debts ids, and links by name once (`accountsLinked`).

## 94. `[x]` Navigation by job — shipped v3.57.0
Home, Cash flow, Accounts, Investments, Property, Tax, Plan, Reports, Settings.
Shipped as: page ids kept where a page carried on (dashboard = Home, expenses = Cash flow, assets =
Investments, properties = Property); Income moved into Cash flow as a subpage, Scenarios and
Projections into a new Plan page, People/Categories/Preferences/Checks into a new Settings page.
`nav.js` ALIASES send the old ids (and old URLs/remembered pages) to their new subpage, and
showPage's deferred apply drops a navigation superseded in the same tick. Phone bar: Home, Cash
flow, Accounts, Investments, More (Property, Tax, Plan, Settings). Reports lands with item 98.

## 95. `[x]` Home, and Review as a guided flow — shipped v3.58.0
Home: net worth, the period's money in and out, bills due, a to-do list. Review: one step at a
time with progress, plain questions, first-time explanation, the summary last.
Shipped as: `components/home.js` — four cards above the tabs (net worth with change and trend, the
selected month's money in / out / kept, bills in the next two weeks, a to-do list linking to where
each is done). The scenario comparison became the "Scenarios" tab. The Review is a five-step
stepper (money in, card statements, balances, checks, the month against the plan) with step dots
showing done / to do / nothing to do, Back / Next / Skip, and an explanation before the first one.


## 96. `[x]` Cash flow — shipped v3.59.0–v3.60.0
One budget (income and expenses), one transaction list (money in and out) with filters, transfers
between own accounts, splits, bulk edit, an import-rules editor, a bills calendar.
Shipped as: v3.59.0 — "Your month, planned" (income in, spending groups out, running total), the
Spending list joins state.transactions, state.incomeLog and the new state.transfers
(`calc/cashflowlist.js`; transfers are never spending) with direction/account/category/line/person/
search filters and In/Out/Net totals; splits are ordinary transactions sharing `splitGroup`;
Select → bulk re-link/re-account/delete. v3.60.0 — Settings → Import rules (`components/rules.js`:
edit, add, delete, test a description) and Cash flow → Bills (`calc/bills.js`: each regular line's
dates in the month from its last payment, paid/overdue, never-logged lines listed apart).


## 97. `[x]` Property as tabs; investments additions — shipped v3.61.0
A summary header and tabbed sections per property; portfolio performance, distribution history,
super contributions per year.
Shipped as: each property card keeps its summary tiles and gets tabs (Overview, Loans, Income &
costs, and for an IP Tax and Sale) — every panel rendered, switching toggles `hidden`. The Tax tab
leads with `propertyTaxResultBreakdown()` (the year's rental result line by line) and each owner's
share with its rough tax effect. `calc/investments.js`: portfolio performance (cost, value, gain,
distributions, realised, total return) and distributions by financial year on Investments → Shares;
concessional contributions against each person's cap for the period's year on Investments → Super.


## 98. `[x]` Reports — shipped v3.62.0
Monthly cash flow, category trends, net worth statement, property P&L, tax summary — following the
period selector, printable and exportable.
Shipped as: a Reports page (nav between Plan and Settings) — `calc/reports.js` builds five
same-shaped tables (monthly cash flow, spending by category × month, net worth statement that
reconciles to `totalNetWorthValue()`, property P&L per IP, tax summary per person) over the
header's period; `components/reports.js` renders them, prints through the shared #printRoot and
downloads CSV via `exportTableCsv`.


## 99. `[x]` Polish — shipped v3.63.0
One meaning per verb, one number format, empty states that say what's next, nav badges, backup
reminders and folder export, optional passcode.

---
Shipped as: "Log" kept for money (spend, money received); values and balances say "Record value",
"Update balance", "Record change". A Checks count on Settings (sidebar, More tab, More item).
Settings → Preferences → Keeping your data safe (`lib/safekeeping.js`): last backup and Back up
now, weekly automatic backups into a chosen folder (File System Access API, Chrome/Edge desktop;
the handle kept in IndexedDB), and an optional passcode lock (salted SHA-256 in localStorage, per
device, never in a backup — a lock screen, not encryption, and it says so). Migrations for items
92–98 run in `migrateState` with no action needed (account types and links, transfers,
lastFolderBackup).


## 100. `[x]` Bank import that understands accounts — shipped v3.64.0
The import picks which account the statement is for, recognises payments between the household's
own accounts as transfers (a card repayment, a top-up to savings) instead of spending, and can set
that account's balance from the statement's closing balance.
Shipped as: `bankImport.account` (guessed from the file name, else asked), `detectTransfer()` and
transfer rules (`transferAccount` + `transferDirection`) in calc/import-rules.js, transfers written
to `state.transfers` on import, `closingBalance()` from the parsed `balance` column (headerless files
too) set through `setAccountBalance` with undo restoring the previous balance.

## 101. `[x]` Savings goals tied to accounts — shipped v3.65.0
A goal (house deposit, emergency fund) follows real account balances, shows progress, what's needed
per month to hit its date and whether the month's surplus covers it.
Shipped as: `state.savingsGoals` (separate from the benchmark `state.goals`), `calc/savegoals.js`
(balance from linked accounts, needed per month, pace from balance history over ~6 months,
projected month, status), a Savings goals card on Accounts and a strip on Home. Account renames
update goal accounts.

## 102. `[x]` Recurring payments and subscriptions — shipped v3.66.0
From logged/imported spending: payments that repeat but have no budget line (offer to add one), and
lines whose real charge has risen (offer to update).
Shipped as: `calc/recurring.js` — `cadenceOf()` (median gap within 25% of weekly…yearly, 70% of
gaps agreeing), `unbudgetedRecurring()` (unlinked charges by merchant key, steady amounts, still
active) and `risingLines()` (last three charges' median >5% and $2 over the line). A "Recurring
payments" card on Cash flow → Budget with Add to budget (creates the line and links the charges) /
Update to $X, both undoable; "Not now" hides one for the session.

## 103. `[x]` Account and net worth history — shipped v3.67.0
A chart per account from its recorded balances; net worth over time from the snapshots; the net
worth report compares with a month and a year earlier.
Shipped as: an open account card draws its balance history (`accountChartPoints`); `calc/nwhistory.js`
`netWorthOn(date)` (same rules as the Investments chart, loans from their recorded balances where
present) feeds Today / A month ago / A year ago on the net worth statement, leaving a column's total
blank when something held today wasn't recorded yet. Home's net worth card links to the chart.

## 104. `[x]` Year-end pack — shipped v3.68.0
One place at 30 June: close the year, print the tax summary and property P&L together, and export
the year's transactions and the documents checklist for an accountant.
Shipped as: Reports → Year-end pack (`components/yearend.js`) for the period's financial year —
steps (year over, months reviewed, close the year, documents kept, returns lodged) each linking to
where it's done, and Print the pack (five statements, one per page), the year's transactions CSV
and the documents checklist CSV.

## 105. `[x]` One number format — shipped v3.69.0
Money looks the same everywhere: one font, whole dollars in summaries, cents only on individual
transactions and tax figures.
Shipped as: a `--font-num` token (Inter) replacing every IBM Plex Mono figure in the stylesheets and
inline styles (a paste-in textarea keeps it), tabular figures on body, and the Income and Budget
page totals moved to whole dollars. Rule recorded in base.css: whole dollars for totals and
summaries, cents for single items (a transaction, a budget line, a tax figure).

## 106. `[x]` Using it on two devices — shipped v3.71.0
Restore from the backup folder as well as write to it: open the newest backup there, with a warning
when this device's copy is newer, so a phone and a laptop stay in step without emailing files.
Shipped as: `state.savedAt`/`savedBy` stamped on every save (device id in localStorage); folder
backups named with time and device so two devices never overwrite each other; `newestFolderBackup()`
reads the folder (newest by savedAt) — on load it offers a newer copy from another device and holds
the automatic backup; "Open the newest from the folder" and "Open a backup file" (phones, via the
Files app); every restore says which copy changed last, and warns loudly before an older one
replaces a newer.

## 107. `[x]` Property beyond the numbers — shipped v3.72.0
Rent reviews and vacancy weeks (planned against actual), fixed-rate expiry dates with a "what if it
rolls to X%" view, and insurance/strata/rates renewal dates feeding the bills calendar.
Shipped as: `calc/propertylife.js` — `fixedRateView()` (balance at expiry, repayments at the rate
after or a what-if), `rentSummary()` (expected with vacancies vs logged rent), `recordRentReview()`.
Loans get Fixed until / Rate after; the Loans tab shows "When fixed rates end" with a what-if; the
Income & costs tab a Rent panel (next review, record a review, vacancies). Budget lines get a Due
day, so a renewal with a due month lands on the bills calendar before its first payment. Home
to-dos for a rent review within 30 days and a fixed rate ending within 90.

## 108. `[x]` Retirement plan — shipped v3.73.0
One Plan page joining financial independence, super against the cap, savings goals and
projections: when can we stop working, and what changes it, with a few sliders.
Shipped as: Plan → Retirement. `calc/retirement.js` puts levers (age, retirement spending, extra
saving, extra super after contributions tax) on calc/fire.js's bridge-then-4% simulation and works
out each lever's worth in years; `components/retirement.js` shows the earliest workable age, the
bridge and pot tests at the chosen age, "what changes it", and links to super cap room and goals.

## 109. `[x]` First-run setup
A guided setup for a new person: accounts, income, budget, first bank import.

Shipped as v3.74.0: a five-step sheet offered once to an empty app (and from Home's setup card as "Guided setup") — people and age, accounts with balances (through the accounts model, so cards owe), pay before tax, rent or loan plus common monthly costs, then Finish or Finish and import a statement. Nothing is written until Finish; closing it marks it skipped. `calc/firstrun.js` (`applyFirstRun`, `shouldOfferFirstRun`), `components/firstrun.js`.

## 110. `[x]` Check-up on real data
Go through a real backup page by page outside the repo; fix what's wrong in the app, hand data
fixes back as a file.

Done outside the repo against a real backup: every page and subtab at 390/1280px, no console errors, no NaN/undefined, no sideways scroll. One fix shipped as v3.74.1 — Plan → Retirement's check rows stack on a phone, since seven-figure amounts squeezed the label into a one-word column. The rest were data, not app, and went back to the owner directly.

## 111. `[x]` Share prices from a published Google Sheet, with backfill
Pasting prices is the only way they move, so a holding's history only grows when someone remembers.
Read the price sheet's published link on load instead (prices, USD → AUD, benchmarks), and give the
template a weekly-close block per holding so history before the first logged price is filled in.

Shipped as v3.75.0: Investments → Shares → Prices from Google Sheets. The template adds a weekly-close block per holding (from its first lot, or a chosen date); a sheet shared as "anyone with the link" (or a Publish-to-web CSV link) is read once a day on open. Backfill only fills weeks before a holding's first recorded price and never overwrites one. The service worker leaves Google Sheets requests alone so an offline copy can't be applied as today's prices. `calc/pricesheet.js`, `components/pricesheet.js`.

## 112. `[x]` Updates never mix old and new script files
A page can load new while one module is still an old cached copy (seen with the price template).

Shipped as v3.76.0: `npm run stamp` writes an import map into index.html (every module → `?v=<version>`) and versions the stylesheet imports; tests/stamp.test.js fails if a bump forgets it.

## 113. `[x]` Statement import flags what was logged by hand
Same amount within a few days on the same account, whatever the description.

Shipped as v3.77.0: any transaction with the same amount within 4 days (same account when both say) is a possible duplicate; the review lists what each matched.

## 114. `[x]` Card repayments as transfers
Payments to a card, on either statement, suggested as a transfer between the two accounts.

Shipped as v3.77.0: card payments recognised on both statements (the card's own "payment thank you", the bank's "… Cards" BPAY), payer from earlier transfers or the one card; BPAY/Pay Anyone receipts no longer collapse every bill into one merchant.

## 115. `[x]` Trips as date ranges
Spending inside a trip's dates files to the trip's line, on import and for what's already logged.

Shipped as v3.78.0: Cash flow → Spending → Trips. Import files trip-window spending to the trip's line (bills, home and property lines excepted; no rule learned); "Move N here" re-files what's logged.

## 116. `[x]` A property manager's statement in one step
Rent, fees, water and other costs from one statement entered together.

Shipped as v3.79.0: Property → Income & costs → Log a property manager statement. Writes rent received (net) and bills paid from rent, keeps the statement, sums the year; warns if that rent was already logged.

## 117. `[x]` Bonuses and tax refunds land in their month
A yearly bonus was folded into each person's monthly take-home, so pay looked short every month and
far over in the bonus month, and the forecast spread it evenly. Split each irregular gross row's
after-tax amount out of the monthly net; place it in its month; give refunds somewhere to be logged.

Shipped as v3.80.0: `personOneOffSplit()` (tax.js) — each irregular Gross row's after-tax amount is take-home with it less take-home without it; the parts sum to the year's take-home, so yearly figures don't move. A synthetic yearly row per bonus (`syntheticOneOffFor`), "oneoff:<rowId>" and "refund:<person>" received targets (the refund planned at last finished year's estimate), the forecast places bonuses in their month, the header's Monthly cash shows a normal month (average in its tooltip), and Income vs spending puts each bonus in its month.

## 118. `[x]` Month in detail
Pick any past month: money in against money out, set against your own usual month (the median of
the six before it), with what was different — categories that moved, one-off spends, new payees,
one-off income, trips, bills that didn't come — and the transactions behind each.

Shipped as v3.81.0: Reports → Month in detail (and every month in Monthly cash flow links to it). `calc/monthdetail.js`: baseline = median of up to 6 earlier months with at least 10 transactions; findings ranked by dollars; regular-bill lines are never news by themselves; the running month is compared with a usual month up to the same day. `components/monthdetail.js`.

## 119. `[x]` Did net worth add up?
Each month, what you kept (money in − out), plus value changes that aren't saving (investments,
super, property and other assets), less loan interest, against how much net worth actually moved;
the gap is what the logging or the balances don't explain.

Shipped as v3.82.0: `calc/nwcheck.js` — compared like for like (only records held at both month ends; anything first recorded mid-month is listed, not counted), interest from what was owed less the offset at the rate then, "adds up" within 5% of money in (at least $500), and the cash-side balances with no record within a week of either end listed. Month in detail gains "Did net worth add up?"; Reports gains Net worth check (12 months, each linking to its month).

## 120. `[x]` Bills calendar: bills, not spending; card bills on the card payment
The calendar treated every regular line as a bill, so a weekly groceries budget showed four times
a month. A line is a bill when its payments come about once a period; a spending budget is many
varying purchases — told apart from what's logged, with a per-line override. Bills charged to a
credit card are grouped under the card repayment, which is what actually leaves the bank.

Shipped as v3.83.0: `calc/bills.js` `inferredLineKind` (last 12 months of payments: ≥2.5 a period of varying size, or a spread ≥35% with >1.3 a period or an uneven rhythm, is spending; quarterly-and-longer lines need ≥2 a period) with `line.billKind` overriding; a bill's card is the account of its latest payment; `cardRepaymentDay` is the median day of the last six transfers to the card; `cycleFor`/`repaymentFor` from `statementStartDay`; `cardPaymentsForMonth` is the logged repayment or, until then, the closed cycle's charges. Cash flow → Bills: what leaves the accounts, card bills under the card, spending budgets as bars, and a per-line Auto/Bill/Spending select.

## 121. `[x]` Bills calendar: ended and stopped bills; what the card payment pays for
A line's end date was ignored, so a cancelled membership showed as overdue every week. A bill with
no payment for a while is asked about once instead. The card payment says what it covers.

Shipped as v3.84.0: `billsForMonth` skips lines ended before the month or not yet started, and drops dates outside `isActiveOn`; a line with no end date whose last payment is more than 2.5 periods + 7 days before today drops its later dates and is listed under "Stopped?" with "It ended then" (sets `endDate` to the last payment). `cardPaymentsForMonth` takes `kindOf` and splits the cycle's charges into bills, spending budgets and other.

## 122. `[x]` Loan purpose: claim only the deductible share
What a loan's money was used for decides whether its interest is deductible, not the property that secures it. Each loan records the share used to invest; Tax claims only that share of the interest, and a split drawn for your own home stops counting.

Shipped as v3.85.0: `loan.investPct` (blank = 100), `loanInvestShare`/`loanDeductibleInterestMonthly` in `calc/property.js`; the tax result, its breakdown, a past year's rental schedule (`taxyear.js`) and Before 30 June claim only that share; the cash result still pays all of it. Loan editor: "Used to invest %".

## 123. `[x]` Checks for missing deductions
Settings → Checks flags deductions the data says are being missed: a post-1987 build with no construction cost and no depreciation schedule, borrowing costs not entered, a split with no purpose.

Shipped as v3.86.0 in `calc/health.js`: `dep-missing:<property>` (no schedule rows, no construction cost, built after 15 Sep 1987 or date unknown), `loan-purpose:<property>:<loan>` (settled after the purchase, `investPct` unset), `loan-borrowing:<property>:<loan>` (info; loans from the purchase with no borrowing costs). All dismissable as usual.

## 124. `[x]` Update the plan from pay received
When the pay logged for a person has sat clearly above or below the plan for three months, offer to set the plan to what's actually arriving.

Shipped as v3.87.0: `calc/takehome.js` `takeHomeDrift` (the last three whole months all logged and all beyond max($150, 4%) the same way); `tax.settings[person].takeHomeAdjust` ($/mo) is added to the regular take-home row (engine recalc and `scenarioIncomeRows`), the tax figures untouched. Cash flow → Income shows the card with "Plan take-home at $X/mo", and "Use the tax estimate" to undo; Checks lists it.

## 125. `[x]` Can we buy?
For each Buy scenario: the deposit taken from the offsets, stamp duty (no first-home concessions once a property is owned), the investment-loan interest that rises when the offset empties, and the new monthly position.

Shipped as v3.88.0: `calc/canbuy.js` — cash drawn from Cash assets, then own-savings offsets (cheapest loan first), then an offset on a loan settled after the purchase ("borrowed money": its extra interest isn't deductible if spent on a home); tax back at each owner's marginal rate + Medicare on the deductible part; a normal month from `scenarioTotals().regularNetMonthly` against the first non-buying scenario; flags first home buyer ticked while owning. Plan → Scenarios → Can we buy?.

## 126. `[x]` Card payment reminder
A notification a few days before a card's repayment, with the amount from the closed statement cycle.

Shipped as v3.89.0: `lib/notifications.js` `cardPaymentReminders` — 0–5 days ahead (warn from a day out), and up to 7 days after with nothing logged; opens Cash flow → Bills.

## 127. `[x]` Rule suggestions for catch-all lines
Payees that repeat inside Misc-type lines are suggested as an import rule or their own line.

Shipped as v3.90.0: `calc/recurring.js` `catchAllSuggestions` — lines named misc/extras/other/sundry/general; payees of one kind grouped (alcohol, home & garden, household, pharmacy, kids & play); ≥3 purchases and ≥$100 in the last year. Cash flow → Budget → Recurring payments: "Make it a line" (or "Move to" an existing line of that name) moves the purchases and learns an import rule per payee; undoable.

## 128. `[x]` Broker trade import
A broker's trade history CSV (CommSec, Stake, or any file with date, code, buy/sell, units and price) into each holding's purchase lots and sales.

Shipped as v3.91.0: `calc/brokertrades.js` — `parseTrades` (CommSec Details "B 100 IVV @ 41.25" with brokerage from Debit/Credit; otherwise header-matched columns, a negative quantity reads as a sell), `planTrades` (per code: which holding — a choice when several share a symbol, or leave out; skips trades already there; says when the lots won't match the units held), `applyTrades` (buys → lots; sells → FIFO sales by date, units held untouched). Investments → Shares → Import trades from your broker; undoable.

v3.96.0: `lib/xlsx.js` reads an .xlsx (zip directory + DecompressionStream, every sheet) so Stake's Investment Activity reports import directly, several files at once; a GST column is added to brokerage; a sale already recorded whose parcels aren't tied to a lot uses up the lots the file brings (its recorded cost base stands) instead of being counted twice; avg cost follows the lots only when they cover every unit held.

## 129. `[x]` PDF statement import
Bank, card and property manager statements read from the PDF in the browser, into the same import flow as a CSV.

Shipped as v3.92.0: pdf.js vendored under `vendor/pdfjs/` (Apache-2.0, loaded only when a PDF is chosen); `lib/pdftext.js` rebuilds positioned lines; `calc/pdfstatement.js` `statementFromLines` (header columns matched by right edge; a transaction starts with a date in the date column and takes up to three lines below; yearless dates from a month heading or the statement's range, nearest the previous row; opening/closing/brought-forward lines skipped; a margin note glued to the date is split off) → `statementCsv` → the normal bank import. `agentStatementFromLines` fills Property → Log a property manager statement from the manager's PDF (Money In/Money Out columns; the form is filled, not logged). Checked outside the repo against real bank, card and property-manager statements: every running balance chains, and a card listing matched an earlier parse row for row.

## 130. `[x]` Share a statement to the app
Installed on a phone, the app is a share target: a statement shared from a banking app opens in the import screen.

Shipped as v3.93.0: `manifest.webmanifest` `share_target` (POST multipart, file field `statement`: CSV, PDF, text) → `sw.js` parks the file in the `wealth-planner-share` cache (kept across activations) and redirects to `./?shared=1` → `app.js` picks it up once into `importBankFile()` (the same path as choosing a file: PDF or CSV) on Cash flow → Spending. Supported where the platform has share targets for installed web apps (Android Chrome, ChromeOS); not iOS.

## 131. `[x]` Emergency fund
How much to keep aside for 3, 6 or 12 months without pay, sized on essentials only (Needs lines,
the home, what the investment property costs beyond its rent), against cash and offsets.

Shipped as v3.94.0: `calc/emergency.js` `emergencyFund` — Needs lines (scenario-resolved) + the active scenario's home lines not marked Wants + each IP's costs and repayments beyond its rent; a line counts at max(plan, the last 12 months' actual) once 6+ months are logged; available = Cash assets + offsets (shares left out); per person, what the others' take-home leaves to find if that one's pay stopped. `state.emergency.months` (3/6/12, default 6). Accounts → Emergency fund, with "Track it as a savings goal".

## 132. `[x]` What the app notices, and Ask Claude
The analysis an adviser would do, from the app's own data: rules that read purchases, loan structure, tax, super, spending and investments and say what they found with a dollar figure, on the page each belongs to and together on Home → Insights; plus an optional written review from Claude using the person's own API key, with the household anonymised and the text previewable before anything is sent.

Shipped as v3.98.0: `calc/advice.js` `adviceFor` — rules for a purchase that leaves little room (with pay as it lands and rates +2 points), borrowed money in a deposit, moving cash to a home loan's offset after buying, a PAYG withholding variation for the rental's loss, concessional super room, concentration in property, tiny holdings, the savings rate, Wants share of spending, the emergency fund and pay off the plan; each {area, kind, impactYearly, go}. `components/advice.js`: Home → Insights "What the app notices" and a strip on Scenarios, Budget, Income, Tax, Investments and Accounts. `calc/aisummary.js` builds the anonymised summary (people → Partner A/B, property, loans, scenarios and accounts → labels, holdings → tickers) and maps labels back for display; `components/askclaude.js` keeps the key in localStorage only (never in state or backups), previews the exact text, and calls the Messages API from the browser.

v3.99.0: Copy for any AI — `copyPrompt` puts the instructions, a standard answer layout (`REVIEW_FORMAT`: In short, Priorities, Buying, Tax and super, Debt and cash, Spending, Investments, Protection, Questions) and the anonymised summary in one paste for any assistant; the answer is pasted back, saved on the device and shown like a Claude review, labels mapped back to names. No key needed.

## 133. `[x]` Trim: padding in the plan, flexible lines, lean scenarios
Lines budgeted well above what's spent (they make every scenario look worse), the lines that could be paused or cut, and a scenario run lean to see what that does to a purchase.

Shipped as v3.100.0: `calc/trim.js` — `trimReport` (lines ≥$300/yr and 25% over their last-12-months actual once 6 months are logged; flexible lines — `line.flexible`, else irregular Wants; similar subscriptions by family), `setLeanLevel`/`leanLevel` (keep/half/pause per scenario through `scenarioOverrides`, the budget untouched), `leanEffect`. Cash flow → Budget → Trim; What the app notices gains plan-padding and buy-lean findings.

## 134. `[x]` Property manager accounts
Bills the agent pays out of the rent (water rates, repairs) were logged with no account, so nothing could tell them from a direct debit: the bills calendar listed them under "From your accounts" and could flag them overdue.

Shipped as v3.101.0: account type `agent` ("Property manager") linked `property:<id>`, no balance (`accountBalance` returns null,
`setAccountBalance` refuses). `logAgentStatement` tags statement bills with `agentAccountFor(st, propId)`; `fillAgentAccount`
backfills blank ones when the account is set up. `billsForMonth` marks a line whose latest payment is on an agent account
`agent` — its own calendar group, never overdue, out of `upcomingBills` and `directTotal`.

## Professional grade (late October 2026 assessment)

From [`ASSESSMENT-2026-10.md`](ASSESSMENT-2026-10.md) — every page driven at v3.101.0 and compared with
PocketSmith, Frollo, Sharesight, Monarch, ProjectionLab and Copilot. The calculations are ahead of all of
them on AU tax, super and property; what's behind is the first impression, how much has to be typed, one
thing living in several places, and reports. Phases are in order; items inside a phase can go in any order.
Nothing here may send data off the device — "type less" comes from deriving, estimating and importing, not
bank feeds.

### Phase A — first impression

## 135. `[x]` The headline follows the current situation
The header's Monthly cash (every page) is `scenarioTotals(state.activeScenario)` — whichever scenario is
*selected*, so picking a Buy scenario to look at it changes the household's headline to a what-if. Found on
a real backup where the selected scenario wasn't the current one. It is also a different figure from the
same scenario's card (a normal month vs averaged with bonuses) with nothing on screen saying so. Header,
Home and goal dates read the current-situation scenario; the selected one is labelled as a what-if
wherever it's shown; one definition of "monthly", the other in a tooltip.

Shipped as v3.102.0: `calc/engine.js` `currentScenario()` (the baseline, else the selected one). The header's
Monthly cash, Home's This month (planned) and bills, goal dates (Home, Accounts, Retirement) and the emergency
fund read it; `budgetLineItems(scenario)`/`loggableBudgetLineItems(scenario)` take one. The header tooltip names
the selected scenario and what it would leave when it isn't the current one, and is redrawn on selection.
Scenario cards and the Scenarios net-savings tile show a normal month (as the header does), the year carrying
bonuses ("incl. $X bonuses"); the tile says "(what-if)" when it isn't the current situation. Left as is on
purpose: the Budget page and Insights still follow the selected scenario and say so. **Still open:** tax
deductions read `budgetLineItems()` (the selected scenario's home lines) through `setDeductibleItemsProvider`,
so a deductible home line can differ by which scenario is selected.


## 136. `[x]` Trend lines that agree with their numbers
Home's net worth card says "+X since <date>" (today's live figure against the last log) beside a sparkline
of logged points only, which can fall — green text, red falling line. Value histories logged by hand a few
times (property, super) draw as steps and zoom in to the range, so one revaluation looks like a crash. Add
today's figure as the last point; draw sparse logs as marked points; zoom with a visible baseline.

Shipped as v3.103.0: `calc/history.js` `trendToToday(log, current, today, max)` — the last logs before today
plus today's figure; Home's net worth card draws that and prints the change from its first point, so the
text and the line always agree. `renderLineChart`: a stepped series of ≤24 points marks each reading
(`.series-pt`); the `baseline: "auto"` zoom spans at least 10% of the top value, centred on the data, so a
3% move uses about a fifth of the height instead of all of it; the legend toggle hides every element of a
series. Correction to the problem above: on re-check, the real backup's property chart showed a fall of more
than 10% across its readings — the chart was honest; the 10% floor matters for genuinely small moves.
Round axis ticks are still item 138.


## 137. `[x]` A full, fixed demo household
`loadSampleData()` is random (a property 60% of the time) and has no transactions, balances or money
received, so the demo shows `$0` almost everywhere and Reports are empty. Build one deterministic,
invented household: two people, a home loan and an investment property with a statement history, 18 months
of transactions and income received, account balances with history, holdings with lots, a closed tax year.
Every page and report should look in use. Test: every Reports table has a non-zero total on sample data.

Shipped as v3.104.0: `calc/demo.js` — `demoHousehold(today)` (a seeded generator; same household on every load,
dates counted back from today) and `demoReceipts(state, today, incomeTargets())` (pay, a September bonus and
rent received, run after recalc has made the take-home rows). Alex and Sam (Employer A/B), renting with two
Buy scenarios, 18 budget lines with invented merchants, eighteen months of spending, card repayments and
monthly savings transfers, five accounts linked to their balances, two ETFs in lots, two super funds, a car,
1 Example St (IO loan with offset, borrowing costs, quarterly revaluations) and a net worth log from the same
figures. Settings → Checks is all clear on it. The random generator and its pools (which used real employer
names) are gone from `app.js`. Not included: a lodged tax year — the FY return still shows as to do.


## 138. `[x]` Polish pass
Round axis ticks (`$3M`, not `$2,911,689`); one date format in the UI (no ISO dates); Checks' "Looks right"
button laid out beside its text; the net worth statement leaves a column's total blank when not every item
has a value then; no "N/A" budget group card; Theme and Export backup off the header into the ⋯ menu.
Measure with `getBoundingClientRect`, per the usual rule.

Shipped as v3.105.0: `lib/charts.js` `niceScale()` — gridlines on 1/2/2.5/5 × 10ⁿ steps, line and stacked charts.
`lib/format.js` `fmtDate()` ("26 Oct", the year when it isn't this one) on every date shown as text; checked by
scanning every page's rendered text for YYYY-MM-DD with the demo and with a real backup (outside the repo) —
none left (date inputs keep the browser's own format). Checks: both buttons in one `.hc-actions` cell (they
were two children of a three-column grid, so "Looks right" wrapped into the dot column); measured 84×40 beside
its partner at 1280px, below the text at 390px. Net worth statement: an earlier column's Total owned/owed is
blank when the snapshot is partial. Budget: the N/A group is labelled "Other" and $0 groups leave the bar's
legend. Export backup and Theme moved into the header's ⋯ menu.


## 139. `[x]` Less prose, clearer hierarchy
Page intros and card paragraphs behind ⓘ (item 59's pattern); each page gets a fixed layout — headline
figures, one main chart, one main list — with secondary panels collapsed or moved to detail pages (item
151). Empty states become one line and one button. A simple logo mark. Things you own read as a summary
first, with an Edit button — today a property's Overview is a wall of input fields.

Shipped as v3.106.0 (everything but the last sentence, which is now 139b): the 20 static page intros carry
`.help` (behind an ⓘ, or shown with Settings → Preferences → Explanations); Home's stays visible while the app
is empty, where it is the instruction. Seventeen card notes that explain how a figure is worked out rather than
state one also went behind the ⓘ. Measured on the demo at 390px, visible paragraph text across every page and
subtab: 16,948 → 10,226 characters (−40%); on an empty app 8,741 → 7,909. Empty cards: a "nothing yet"
paragraph carries `.section-empty` and `details.ledger:has(.section-empty)` hides the card, so an empty
Property page is one line and one button. Sidebar: the app icon's mark beside the name instead of a coloured W.

## 139b. `[x]` Things you own as a summary, with Edit
A property's Overview opens as a wall of input fields. Show the property as a read-only summary first (value,
purchase, loans, rent, costs, yield) with an Edit button that opens today's fields; same for a holding and an
account when item 151's detail pages land.

Shipped as v3.107.0 for properties: `propertySummaryHtml(p)` — value (and its last recorded change), bought,
land, loans (balance, rate, type, offset, repayments), rent and gross yield, costs, owners — on the Overview tab
with "Edit details"; the header shows the name and an Investment/Home pill. Both views are rendered and the
card's `is-editing` class picks one (`propertyEditing`, session-only), so nothing typed is lost; Done
re-renders so the summary shows the edit; a new property opens in editing. Holdings and accounts wait for
item 151's detail pages.


## 140. `[x]` Render edit forms on open
Collapsed rows stop pre-rendering their editor (936 controls on Cash flow with sample data; well over 1,500
with a real year of data). Build the form the first time a row opens.

Shipped as v3.108.0: `lib/ledger-table.js` `rowEditSlot(isOpen, editHtml)` puts a closed row's form in a
`<template class="m-row-edit-tpl">` (inert: not laid out, focusable or matched by querySelectorAll, gone with
the row); `materializeRowEdit(row)` unpacks it at the top of `openModernRow`. Used by the shared row shell
(budget lines, transactions) and the income, asset (three kinds) and loan rows. The string is still built —
the saving is DOM, not CPU. One caller patched closed rows' fields (`patchLinkedTransactionNames`); it now
reaches into the template. Form controls across every page: demo 1,859 → 616 (−67%); a real backup (outside
the repo) 3,524 → 970 (−72%). Driven: budget line, transaction, income, holding and loan rows open with every
field and close; "+ Add" opens the new row with focus in it.


## 141. `[x]` Long lists show the top, not everything
With a real year of data, Cash flow → Spending runs to several screen-heights on a desktop (Actual vs
planned and This year so far list every line), and Settings → Import rules is one unsearchable list
tens of thousands of pixels tall on a phone. Show the lines that matter (over, under, biggest) with
"Show all"; give rules search, sort by last used and paging.

Shipped as v3.109.0: `components/expenses.js` `capList(entries, n, showAll)` — over-plan first (most over
first), then by size; 8 shown, "Show all (N more)" / "Show fewer" (session-only `listsShowAll`), no button when
it would hide two or fewer. Applied to Actual vs. planned, its irregular/reserve list, This year so far and
Spending over time. Import rules: `rulesShown()` finds by words, line, category or account; sorts Most used /
Newest first / A–Z (rules don't record when they were last used — newest stands in); pages 25 at a time.
Measured on a real backup (outside the repo): Spending 6,724 → 5,112px at 1280 and 10,134 → 7,158px at 390;
Import rules 9,646 → 2,804px and 29,165 → 7,636px. The transaction list keeps its 25 most recent.

### Phase B — type less

## 142. `[x]` Balances from statements
An imported statement's closing balance sets the account's balance on that date; imported transactions
roll it forward until the next one. Manual "Update" stays for accounts with no statements.

Shipped as v3.112.0. The first half was already there: v3.64.0 sets an account's balance from a statement's
closing balance (`closingBalance`), and PDF statements carry their Balance column through `statementCsv`. New:
`calc/accounts.js` `rolledBalance(account, { today, accountOf })` — the last recorded balance plus what's been
logged against the account since (spending and refunds, money received, transfers in and out; a card or debt
owes, so spending adds and a repayment subtracts). Loans and property-manager accounts stay as recorded. The
Accounts page shows it ("18 Oct balance + 19 since"), prefills Update with it, works "available" on a card from
it, and `accountsOverview` totals use it. Net worth still reads the recorded balances — rolling those forward
changes a headline figure and is left for a decision. Checked on a real backup (outside the repo): a card with
19 purchases since its statement and an everyday account with 2 now show today's figure.


## 143. `[x]` Bills post themselves
A planned bill on its due date becomes a pending transaction; an import that matches it replaces it;
otherwise one tap (or "Confirm all") makes it real. "Catch up on 17 overdue" becomes "17 to confirm".
Pending rows count in forecasts, not in spending totals.

Shipped as v3.113.0, not as pending transactions: a pending row would have had to be kept out of every spending
total in the app, and the import already flags a hand-logged entry when a statement brings the same payment (item
113). Instead: `calc/bills.js` `billsToConfirm(items, transactions, today, { accounts, transfers })` — the bills
calendar's own unpaid occurrences from up to 62 days ago to today, paid from an account (a card's or the
manager's come with their statements), never before the line's first logged payment, once per missed month.
"Catch up on N overdue" (every line overdue against its frequency, groceries included, one card at a time with
an amount and date to type) became "N bills to confirm": one list, each ticked at its expected date and planned
amount, editable, Confirm all. On a real backup (outside the repo) and the demo nothing is outstanding, so the
button is hidden where it used to show a count. **Still open:** `lib/notifications.js` `reviewDueNotifications`
still groups "lines that need a fresh entry" on the old per-frequency test.


## 144. `[x]` Estimates between logs
Super = last balance + SG from pay + assumed return; property = last value indexed by growth (or the suburb
benchmark); vehicle = depreciation. Shown dated and tagged "estimated" until a real figure is logged. The
stale-assets banner only asks when an estimate is old *and* a real figure is due (a super statement period).

Shipped as v3.114.0: `calc/estimates.js` — `superEstimate` (last statement + employer super since, after the 15%
contributions tax, + growth at the projection's return), `propertyEstimate` (last recorded value grown at the
projection's rate, to the thousand), `dueAfterDays` (Super 190, Cash/Shares 35, Other 120 days; never for a
computed vehicle or shares priced from the sheet in the last week). `staleAssets` uses it, and the banner reads
"due a fresh value". Super rows show "≈ $X today, estimated from $Y on <date>" once a statement is a month old;
a property's summary adds the estimate once its value is 90+ days old. Net worth still uses recorded values
(same open decision as item 142). On a real backup (outside the repo) the banner, which had flagged a super fund
and a car, is gone.

## 145. `[x]` Share prices with no setup
A scheduled GitHub Action writes a daily price file for a fixed broad list (ASX 200, common ETFs, a short
US list) to the Pages site; the app reads it before falling back to the user's own Sheet. **Never a list
built from anyone's holdings** — the repo is public.

Shipped as v3.132.0 and v3.133.0. Once a day on open (`components/autoprices.js`, `calc/autoprices.js`, on by
default, each source can be turned off on Investments → Shares → Prices): ASX and US holdings from the app's own
`prices/latest.json` (weekly closes from `prices/weekly.json` fill in history before the first recorded value),
crypto from CoinGecko (only the coins' ids are sent; common tickers mapped, or the CoinGecko id as the symbol) and
USD → AUD from Frankfurter (ECB rates; only the pair is sent). The person's own Google Sheet, when set, is read
afterwards and wins; it's now "for anything the above doesn't cover". The file is written each weekday at 22:31 UTC
by `.github/workflows/prices.yml` running `scripts/prices/fetch.mjs` over `prices/universe.json` (315 ASX shares and
ETFs, 90 US): Stooq weekly CSV for US, Twelve Data weekly series for ASX (needs the `TWELVE_DATA_KEY` secret; free
plan, paced at 8 a minute), five years kept, a failed ticker keeping its last price for up to ten days. The push
checks ignore `prices/**`. Not verified against the live services from the build environment (they're unreachable
there); the parsers are tested on their documented formats and the whole run on mocked answers.


## 146. `[x]` A budget from history
After 3+ months imported, propose budget lines (amount, frequency, Needs/Wants, account) from what was
spent, using `calc/recurring.js`; accept all, or line by line.

## 147. `[x]` Common Australian merchants pre-categorised, and clean names
A built-in map of large public brands (supermarkets, fuel, telcos, utilities, insurers, transport) to
categories, applied before learnt rules, so a first import is mostly categorised. Lists show a cleaned
merchant name (store numbers, suburbs and card refs stripped, as `import-rules.js` already does for
matching) with the bank's text underneath — on real data about one transaction in seven still shows raw
bank text.

Shipped as v3.111.0: `calc/merchantbook.js` — `KNOWN_MERCHANTS` (about 120 large public brands → a default
category; short keys only where the merchant starts, longest key wins), `knownMerchant()`, `cleanMerchantName()`
(a known brand by its name; bank text — all capitals, a 4+ digit run or a `*` — cut to its merchant words in title
case; typed names untouched). `suggestFor` falls back to a known brand after rules and line names: your one line
in that category, else the category itself if you have it, else nothing; source "known", badge "known shop",
counted in coverage. Lists show the clean name (transactions, money in, the import review with the bank's text
underneath; the row's tooltip and its Description field keep the bank's text). Measured on a real backup (outside
the repo): a first import with no rules leaves 931 rows unsuggested instead of 1,355; of the 424 newly suggested,
364 match where they were actually filed (86%) — the rest are the household's own category choices (a "Home"
category for hardware and homewares). Bank-text names shown: 972 → 37. (The assessment's "one in seven" used a
narrower test for raw text.)


## 148. `[x]` Rules that generalise
On a real backup most learnt import rules had matched exactly once: a rule is learnt per exact
description, so each new store of the same chain teaches another. Match on the cleaned merchant key, offer
"all <merchant>" when a second variant appears, and merge duplicate rules.

Shipped as v3.110.0 in `calc/import-rules.js`. Measured on a real backup first (outside the repo): the store
number was never the problem — 85 of 109 keys were three words, the third usually the suburb, and payment
processors (Square, PayPal) put many shops under one key. So: processors join the dropped leaders
(`merchantKey`); `commonMerchant(a, b)` — shared leading words, never one common or short (<5) word;
`learnRule` merges the new rule into one filing to the same place under the same merchant;
`mergeSimilarRules(rules)` does the same for existing rules (Settings → Import rules → "Merge similar rules",
undoable). A merged rule is `starts: true` — it only claims a description whose merchant (or the description
itself) starts with it; without that, one rule that had shrunk to a common word misfiled 55 rows in replay.
Measured: merging the backup's rules 109 → 97, no past transaction changes line, 15 more filed by a rule.
Replaying the whole history from no rules: 412 asks vs 438 before, 975 filed right vs 959, but 66 filed wrong
vs 56 — fewer questions, slightly more to correct. Offering "all <merchant>" as a choice wasn't built: merging
happens only when both answers already agree.

Shipped as v3.115.0: `calc/budgetfromhistory.js` `proposeBudget(transactions, lines, today)` — spending of the
last 12 months on no live line, once 3 months are logged: subscription-steady payees (`cadenceOf`, within 5% or
$2 four times in five) get their own line at their usual amount and rhythm; everyday spending is grouped by
category (the known-merchant category from item 147, else the transaction's) into one monthly-average line per
category not already budgeted; an uncategorised merchant costing $300+ a year gets its own; the rest is summarised
as left out. `applyBudgetProposals` adds the lines and links their transactions (undoable). Budget tab → "Build
from what you've spent" (hidden when there's nothing to propose). Simulated on a real backup (outside the repo) as
a household with no budget: 35 lines (12 steady, 18 categories, 5 merchants) covering its actual spending, against
the 46 it built by hand; 3 small one-offs left out.


## 149. `[x]` Payslip import
A payslip PDF → gross, tax withheld, super, sacrifice and YTD, into income lines and the withholding check.

Shipped as v3.116.0: `calc/payslip.js` `parsePayslip(lines)` — each line matched by the label that comes first on
it (Gross, Tax/PAYG, Net, Super, Salary sacrifice); of its amounts the first is this pay and the last, when there
are two or more, year to date; period and pay dates read from the text after their own labels (several on one
line); anything not found stays null. `payFrequency` from the period's length. Tax → This year → each person's
"Refund or bill?" panel: Read a payslip (PDF, through the same `pdfLines` as statements) or paste its text; shows
what was read; "Use the year-to-date figures" fills the withholding check; when this pay differs from the plan's
salary row by more than 2%, "Set <row> to $X <frequency>" (undoable). Driven with an invented payslip pasted as
text. The PDF path is the statement import's, not separately exercised with a real payslip PDF.


## 150. `[x]` A transaction grid
Keyboard-first entry and multi-select editing in a table layout on wide screens; cards stay on phones.
First run offers "drop in three statements and a payslip" as the main path.

Shipped as v3.117.0: `components/cashflow.js` `txGridHtml` — Cash flow → Spending gets a List / Table switch
(remembered on the device; hidden at ≤720px, where the list is always used, re-rendered on crossing that width).
The table has every spending row's date, description, line, account and amount editable in place, with the same
`tx-*` classes and `data-tx-index` as the row form, so the existing handlers save them; money in and transfers sit
read-only beside them; Enter moves down a column; an entry row at the top adds a transaction on Enter (amount from
the line when only a line is picked) and returns focus to itself; select mode adds the checkbox column for the
existing bulk bar. First-run's last step leads with "Finish and import statements". Driven on the demo: an edit
saves, Enter moves down, a new row is added, the table fits, phone width falls back to the list.

### Phase C — one thing, one place

## 151. `[x]` A detail page for every thing
Account, holding, property, loan, budget line, merchant, person: one route each, with history chart,
transactions, related items and the edit form. Every list links to it; search lands on it.

Shipped as v3.128.0: a Details page (`components/detail.js`, route `/detail/<kind>/<id>`, in no menu) for an account,
a holding (any asset), a property, a loan, a debt, a budget line, a merchant and a person: what it is as a row of
figures, its value or balance history drawn (stepped, from what's been logged), and what's behind it — an account's
spending month by month, its transactions and transfers, and the record its balance comes from; a holding's returns,
purchase lots, distributions by year and sales; a property's yields, growth, loans and owners; a loan's interest by
year, deductible share and payoff; a budget line's plan against the last 12 months, month by month, with its
transactions; a merchant's spending, the categories and lines it's filed under; a person's tax, income, super and
property shares. Each links on to the others, and "Edit on …" goes to its edit form where it lives (page, subtab,
row scrolled to). Search lands on it for holdings, properties, loans, debts, accounts, budget lines and people (new
in search); accounts (a Details button), property cards and holding names link to it; a merchant in any detail
page's transactions links to the merchant. Every asset now has an id (migrated). Deep links work through the 404
redirect. Checked at 390 and 1280px on the demo and a real backup (outside the repo); a refund-heavy month no longer
draws a negative column. The edit forms themselves stay where they are rather than being duplicated here.


## 152. `[x]` Navigation by what you own
Accounts + Investments + Property become **Net worth** (one list grouped Cash · Investments · Super ·
Property · Debts, each to its detail page); debts in one place (cards, personal loans, property loans);
Scenarios only in Plan (Home links to it); a **Goals** tab in Plan for savings goals, emergency fund, FI and
Can we buy?; person tax settings move from Settings → People to Tax; Checks moves to Home's to-do and
Review. Old ids keep working through `nav.js` ALIASES.

Shipped as v3.129.0. **Net worth** replaces Accounts, Investments and Property in the menu: an overview
(`calc/networthlist.js`, `components/networth.js`) lists everything owned and owed in one place — Cash (offsets
included) · Investments · Super · Property · Other things · Debts (cards, personal loans and property loans
together) — with group totals, a bar of what makes up what you own, and every row opening its detail page; its total
is the header's net worth. One rail of tabs (Overview · Accounts · Investments · Property) sits on all four pages, and
the menu entry stays lit on each. On a phone the bar is Home · Cash flow · Net worth · Plan · More (Tax, Reports,
Settings). Home's first tab is Overview; the scenario cards moved to Plan → Scenarios, with a link from Home. Plan
gains **Goals**: the emergency fund and savings goals (from Accounts), Can we buy? — which had no place on the page
and so had never rendered — and where financial independence stands, linking to Retirement. People (the facts the
tax estimate runs on) moved from Settings to Tax → People; Checks moved to Home → Review, and its badge to Home.
Every old name still lands: `showAccountsSubpage("people"|"checks")`, `/settings/people`, `/settings/checks`. The
smoke check covers the new pages and tabs and every report. Checked at 390 and 1280px on the demo and a real backup
(outside the repo).

### Phase D — reports

## 153. `[x]` One report frame
Range (month, quarter, FY, calendar year, last 12 months, custom), compare to (previous period, same period
last year, budget), group by (category, group, merchant, account, person, property), a chart over every
table, and any figure clicks through to its transactions. Existing eight reports move onto it. Today a
report can only show the header's FY, so a household with over a year of data can't see its last 12 months
in one view.

Shipped as v3.118.0: `calc/reportframe.js` — `RANGES` (the header's year, last 12 months, calendar year, quarter,
month, custom dates), `COMPARES` (the period before, the same dates a year earlier, the budget), `GROUPS`
(category, Needs/Wants, budget line, merchant, account, person), `rangeWindow`, `compareWindow`, `monthsIn` (any
window, not only twelve months), `spendingByGroup`, `change`. `lib/reportcharts.js` `reportChartHtml` — inline SVG
"bars" (one per group, a tick for the comparison) and "columns" (in/out per month), so charts print. Reports gain a
frame bar (`components/reports.js` `reportFrame`, session-only): Monthly cash flow (range + compare row + columns
chart), Spending (range, compare incl. budget for category/needs-wants/line/account, group by, bars chart; a row
opens its transactions), Net worth statement (as at the window's end). Property P&L, Tax summary, Net worth check,
Month in detail and Year-end pack keep their own periods. Driven on a real backup (outside the repo): last 12 months
across two financial years, every grouping, budget and year-earlier comparisons, drill-down, no errors.


## 154. `[x]` Cash flow Sankey and household income statement
Gross pay → tax / super / take-home → Needs / Wants / saved / invested, for a month or a year; and the
year month by month with a budget column and savings rate.

Shipped as v3.119.0: two reports on the frame. Income statement (`incomeStatementReport`) — pay received, rent and
other money in (by the income log's target), spending by its line's Needs / Wants / other, total in and out, kept
and the savings rate, month by month with a Total and a Plan column (expected income + the budget for the same
months), in/out columns chart. Where the money goes (`moneyFlowReport`) — a Sankey (`lib/reportcharts.js`
`sankeyHtml`, inline SVG): pay with the employer's super into tax, super and take-home (tax and super from the plan,
scaled to the pay actually logged as received), then take-home, other money in and anything drawn from savings into
Needs, Wants, other spending and kept, each source shared across the uses in proportion. Checked on the demo and a
real backup (outside the repo) for the last 12 months: both draw, no NaN, no errors.


## 155. `[x]` Budget vs actual and spending trends
Lines × months variance heat map; 12/24-month trends with year-on-year per category and merchant.

Shipped as v3.120.0: two reports on the frame. Budget vs actual (`budgetActualReport`) — every budget line against
its plan month by month, each cell spent less planned and shaded red over / green under (heat −3..3, against the
larger of the monthly plan and $20); lines billed quarterly, half-yearly or yearly, or with no fixed timing, show what
was spent each month unshaded and are judged on their total; Spent, Planned and Over columns, biggest differences
first. Year on year (`trendsReport`) — the last 12 months against the 12 before by the frame's grouping (category,
merchant, account…), with a bars chart and the prior year's marks; the percentage is left out when fewer than 10 of
the earlier 12 months were logged, since it would mostly measure when logging began. Checked on the demo and a real
backup (outside the repo): both draw, no NaN, no sideways scroll, no errors.


## 156. `[x]` Investment performance, income and CGT
Per holding and total: capital gain, income, currency, annualised return, against a benchmark;
distributions and franking by FY; realised and unrealised CGT by parcel with the discount.

Shipped as v3.121.0: three reports from `calc/investreports.js`. Investment returns (`holdingReturns`) — per holding
and in total: cost still held (lots with brokerage), value, unrealised, income (distributions with franking),
realised, total return, a money-weighted yearly rate with cash income and a price-only one, beside the benchmark on
the same dollars and dates (the index from Investments → Performance when its prices are loaded, else the fixed
rate) and how far ahead; USD holdings shown as such and converted. Distributions (`distributionYears`) — cash and
franking credits by financial year, holding by holding, with a columns chart. Capital gains (`cgtParcels`) — every
parcel sold, by financial year, with the 12-month discount and the year's net capital gain (losses off undiscounted
gains first, then halved; any loss carried); every parcel still held with what it would make if sold today and the
date its discount starts. The demo's ETFs now pay distributions. Checked on the demo and a real backup (outside the
repo): all three draw, no NaN, no errors.


## 157. `[x]` Property, debt and super reports
Property: gross/net yield, after-tax cash flow, equity growth, total return per property per year. Debt:
balances, interest by year, deductible share, payoff dates. Super: contributions against caps by year,
carry-forward room, balance history.

Shipped as v3.122.0: three reports from `calc/assetreports.js`. Property returns (`propertyReturns`) — per property:
value, paid with costs, loans, equity with offsets, LVR; a year at today's rates (rent, expenses, gross and net
yield, cash after interest, after repayments, the tax effect at the owners' marginal rates, cash after repayments
and tax); the last 12 months' value and equity growth and total return (growth + cash after interest + tax); growth a
year since purchase; value at each 30 June from the logged history. Loans and debts (`debtSchedule`) — each loan and
debt: owed now and a year ago (logged balances), rate, repayment, interest this year so far and last year across the
recorded rate changes, the deductible share, and the month it's paid off at today's repayment and offset
(`loanPayoff`; "Interest only" or "Not at this rate" otherwise). Super — per person, concessional contributions
(employer, sacrifice and personal) against the cap, room left or over, balance at each 30 June; earlier years only
while the balance was tracked (before that the tax model would replay today's plan), and the unused room in the
years shown, blank once the balance passed $500,000. Checked on the demo and a real backup (outside the repo): all
three draw, no NaN, no errors.


## 158. `[x]` Lender pack and year in review
A printable one-page 12-month summary of income, spending, assets and liabilities for a refinance or
purchase; a narrative one-pager each 30 June.

Shipped as v3.123.0: two reports. Lender pack (`lenderPackReport`) — one page for a refinance or purchase: the last
12 whole months' income (salary before tax from the plan, and every kind of money received), living expenses split
into essentials and discretionary, loan repayments as commitments, then assets and liabilities today and the net
position (which matches the header's net worth); a year and a month column. Year in review (`yearInReviewReport`) —
the last finished financial year (or the header's year, once it's over) in sentences: net worth start to end, money
in, spent and the share kept, the three biggest categories and the biggest rise and fall on the year before (only
when that year was logged for 10+ months), distributions and franking, net capital gain, concessional super against
the cap, each property's revaluation and its loan's paydown; with the figures beside the year before. A report can
now lead with sentences (`rep.narrative`, `.rp-story`), on screen and printed. Checked on the demo and a real backup
(outside the repo): both draw, no NaN, no errors.


## 159. `[x]` Saved reports and a proper printout
Pin a report with its settings; print with a title block, household, period, page breaks and charts.

Shipped as v3.124.0: the picker of twenty reports is in three labelled groups (Money in and out / What you own and
owe / Tax and the year). Pin keeps the report on screen with its frame (period, custom dates, comparison, grouping)
as a chip above the picker, named for what it shows ("Spending · Last 12 months · by merchant"), stored in
`state.savedReports` (in backups; old saves migrate to an empty list); a pinned chip opens it with those settings, ×
unpins, pinning the same view twice says so. The printout opens with a title block — the household, the report, its
period, the date printed and the app version — repeats the table header on every page, keeps charts and sentences
whole, prints the heat map's shading, and shrinks wide month-by-month tables to fit. Checked by pinning, reloading,
opening, unpinning and printing to PDF in a headless browser.

### Phase E — planning depth

## 160. `[x]` A range of outcomes
Historical-sequence (or Monte Carlo) runs: a 10th–90th band on the projection and a probability on the FI
and retirement answers.

Shipped as v3.125.0: Monte Carlo runs (`calc/outcomes.js`), from a fixed seed so the result doesn't shift on every
redraw. Returns are lognormal around the rates on Plan → Projections with a spread set beside them ("Investment ups
and downs", default 12%; "Property ups and downs", default 6% — `state.projection.investVolatility` /
`propertyVolatility`, migrated in). Projections: 300 runs of the scenario being looked at
(`computeNetWorthSeries` now takes a per-year `investReturns` / `propertyReturns` path and a `cache` of the per-year
income and costs, so a run costs little), the 10th–90th percentile shaded behind the lines (`renderLineChart`
`opts.band`), and a sentence under the headline: 8 in 10 runs end between $X and $Y, half above $Z. Retirement:
`simulateRetirementAt` takes a real-return path and an age to spend down to; 1,000 runs give the share in which
stopping at the chosen age bridges to preservation and lasts to 95, where the worst tenth runs out, and the age for 9
in 10 (`retirementOdds`, `ageForOdds`). On the demo, the steady plan says 50 works; the runs give it about even odds
and put 9 in 10 at 56. Checked on the demo and a real backup (outside the repo): band drawn, odds shown, no errors.


## 161. `[x]` Life events on a timeline
Children, career breaks, a sale, a downsizer contribution — dated events that change income, spending or
assets, shown on the projection; an age axis instead of "Yr 7".

Shipped as v3.126.0: `state.lifeEvents` (`calc/lifeevents.js`) — a child (a yearly cost for some years), a career
break (income down by a yearly amount), a cost for some years (or, negative, a saving), and a one-off amount in or out
(a sale's proceeds, an inheritance, a downsizer, a big purchase), each dated by calendar year, in today's dollars, for
every scenario. `computeNetWorthSeries` takes them off (or adds them to) each year's savings inflated to that year,
and adds a one-off at the start of its year; the range of outcomes carries them too. Plan → Projections gets a Life
events card (add by kind, edit what / from / for years / amount, remove; the age each starts at once your age is
known); the chart marks each with a dashed line and its name, and its axis reads "Age 45" instead of "Yr 7" when the
Retirement page has your age. Checked in a headless browser at 390 and 1280px: events change the headline, markers
and ages draw, saved, removable, no errors.


## 162. `[x]` Retirement drawdown and the Age Pension
Account-based pension drawdown with minimum rates and tax, and the Age Pension under the assets and income
tests, in Plan → Retirement.

Shipped as v3.127.0: Plan → Retirement gains "After you stop" (`calc/agepension.js`), year by year in today's dollars
from the chosen age to 95: money outside super is spent first while super is locked; from preservation age super is
an account-based pension paying at least its minimum by age (4% under 65, 5%, 6%, 7%, 9%, 11%, 14% from 95), tax-free,
with anything not needed saved again outside super; from 67 the Age Pension pays first, for a couple or a single
person, homeowner or not, under the assets test ($3 a fortnight per $1,000 over the free area, the home excluded) and
the income test (financial assets deemed at 0.75% / 2.75%, 50c per dollar over the free area), whichever pays less —
rates from 20 September 2025, thresholds from 1 July 2025, held flat in today's dollars. A table at the ages that
matter (stopping, preservation, 67, then every five years) shows the pot, the super minimum, the Age Pension and the
income; a sentence says whether spending lasts to 95, when the pension starts and what share of spending it carries;
super above the $2m transfer balance cap is flagged. Checked on the demo and a real backup (outside the repo).

### Phase F — platform

## 163. `[x]` Optional encrypted sync to your own drive
Client-side-encrypted state to the user's own cloud drive, building on item 106's folder backups, so a
cleared browser is no longer data loss. Off by default; nothing readable leaves the device.

First way shipped as v3.134.0 — sync through a synced folder (`calc/syncfile.js`, `lib/foldersync.js`, Settings →
Preferences → Keep your computers in sync): one `wealth-planner-sync.json` in the backup folder, always AES-GCM
encrypted with a key from the passphrase (PBKDF2, the file's own salt, so the same passphrase opens it on every
computer; the key is kept per device in IndexedDB as a non-extractable CryptoKey, the passphrase nowhere). Only the
revision, time and device are readable. Rewritten 8 seconds after a change and when the tab is hidden; read on
opening, before the day's price check. One copy is the truth: same revision and no change here → nothing; a newer
file and no change here → loaded; a change here → written as the next revision; both changed (or a computer that has
never synced meeting a file) → the person chooses which to keep. "Changed" is the content, not every save (a hash
leaving out save stamps and price-check bookkeeping), so opening the app doesn't count. With sync on, the
unencrypted weekly folder backup stops. Checked by two headless browsers passing the file between them: encrypted
at rest, loaded on the other, a change there carried back, a wrong passphrase refused. Computers only (Chrome, Edge).
Second way shipped as v3.136.0 — through Dropbox (`lib/dropbox.js`), for phones as well as computers: sign-in
with OAuth PKCE (no secret, no server), access to the app's own folder only, the same encrypted file (the sync core
in `lib/foldersync.js` now writes through a "transport": the folder or Dropbox). Writes use Dropbox's own revision,
so a write that lost a race to another device fails and the round reads again. Tokens are per device in
localStorage and revoked on Turn off. The app key isn't secret: `DROPBOX_APP_KEY` in `lib/dropbox.js` is the one to
set once the site is registered; until then Settings takes a key pasted per device. (Set in v3.136.1: the site's registered key is built in, so devices just Connect.) Checked against a mocked Dropbox
with two browsers (one at phone width): connect, passphrase, encrypted upload, loaded on the other, a change carried
back, and a lost race retried.

## 164. `[x]` Screenshot comparison in CI
`scripts/smoke.mjs` saves each page and subtab; a PR shows what changed visually.

Shipped as v3.130.0: `scripts/smoke.mjs` takes `SHOTS_DIR` (save a full-page screenshot of every view, light, at
390 and 1280px, with the clock fixed so the same code takes the same pictures — two runs of this branch compared
98 views and found 0 changed) and `SMOKE_ROOT` (serve another checkout); in that mode a view the checkout lacks is
skipped and failures are noted rather than fatal. `scripts/shotdiff.mjs` compares two folders of screenshots pixel by
pixel in headless Chromium (no image library), and writes a `summary.md` (views changed, by share of pixels, new and
gone) and an `index.html` with base, PR and the difference marked in red side by side. The Checks workflow gains a
`screens` job on pull requests: base and head photographed with the PR's script, compared, the summary added to the
job summary and the pictures uploaded as the "screens" artifact. Informational — it never fails the check.


## 165. `[x]` CLAUDE.md and PROJECT_KNOWLEDGE.md brought up to date
`app.js` is 5,801 lines, not ~3,400; the page list and IA change with item 152.

Done alongside v3.131.0 (docs only, no version of its own): CLAUDE.md's page map is the one after item 152 (Net
worth over four pages, Plan → Goals, Tax → People, Checks in Home → Review, the Details page and the moved-settings
redirects), app.js is ~5,800 lines, the new calc modules are listed, and the screenshot job is described along with
"a new view goes in the smoke script's VIEWS". PROJECT_KNOWLEDGE.md gains a section on what items 135–165 leave for
the next person: the report frame contract, projection paths and life events, detail pages and `goToPlace()`, the
Net worth group, the Can we buy? container that never existed, the Age Pension rates' date, and the local-only tags.

## 166. `[x]` Net worth on what's been logged since
The headline net worth reads each account's balance rolled forward by the transactions logged since it
was recorded (item 142's `rolledBalance`), and shows "about $X including estimates" (item 144's super and
property estimates) as a second line rather than folding guesses into the headline.

Shipped as v3.135.0. `loggedSinceRecorded()` (calc/accounts.js) is, for every account, what's been logged
against it since its balance was recorded — spending, money received, transfers, with a line's default account
counting (the app registers `transactionAccount`) — signed as it moves net worth, by the record it belongs to.
`totalNetWorthValue()` adds it, so the header, Home and the Net worth overview (whose rows carry it too) all read
the rolled-forward figure, and the projection starts from it. Nothing is written back: the records keep the recorded
balance. `estimatesUplift()` (calc/estimates.js) gives super a month or more past its figure and a property 90 days
or more past its value; the Net worth overview shows "about $X with estimates for …" under the headline, never in
it. On the demo the headline moved by a couple of dollars (its balances are recorded today); on a real backup
(outside the repo) the header, the Home tile and the overview agree, the groups add up to it, and the estimates
line appears.


## 167. `[x]` Price history thinned as it ages
A holding's history gains a point every day the prices update. Nothing needs that detail for long: the charts'
1D and 1W read recent days, everything else reads weeks or months. Automatic price points (those that carry a
`price`) are kept daily for 90 days, then the last of each week to two years, then the last of each month; values
someone logged by hand are never touched.

Shipped as v3.137.0. `thinPriceHistory(history, today)` (calc/pricesheet.js) runs inside `applyPrices` for every holding
it prices and after `applyBackfill` (which now takes `today`), so the daily update, a paste, a Google Sheet and the
weekly backfill all leave a thinned history, and a save made before this is thinned on its first price update. It keeps
the last point of each week or month, so a value read on a week-end or month-end date is unchanged. On the demo, a
holding seeded with 1,246 daily points came out with 201 and its typed value intact; on a real backup (outside the
repo) history is already mostly weekly, so few points went, with no week-end value or chart range start changed.


## 168. `[x]` A polish pass
What made the app look less finished than it is, from a look at every page at 390 and 1280px:
- **Words that are no longer true:** the sidebar's "nothing is sent anywhere" (sync and prices now do, by choice),
  and text still naming pages by their old names (Dashboard for Home, …).
- **Layout:** a lone ⓘ on its own row at the top of most pages; Home showing net worth three times and its cards
  again under Overview; the floating buttons covering content on a phone; names cut short with room to spare;
  the net worth bar with no labels.
- **Spending:** three rows of toggles and five dropdowns before the first transaction; no day headers; a delete
  cross on some rows and not others.
- **Feel:** undo for deletes, empty pages that say what to do, a first-load splash, an accessibility pass and
  keyboard shortcuts.
- **Under the hood:** a lighter first load without a build step, and a warning before the browser's storage fills.

Shipped as v3.138.0, in one PR with the Income "Show as" switch the user asked for along the way. Words: the sidebar's
privacy note and page names in text. Layout: each page's ⓘ and ⋯ beside its title (lib/help.js moves them there),
empty intro rows folded away, Home's net worth once, the net worth bar's legend. Spending: one toolbar with a Filters
button, chips, rows by day, a bin for money-in and transfers. Undo in place of confirm() for scenario, trip, statement,
share-sale and bulk deletes (`withUndo` snapshots the state). Empty Investments says where to start. Accessibility:
standards mode (a doctype and lang — every view compared, tables a couple of pixels taller a row), a main landmark,
heading order, `--good-ink`/`--bad-ink`/`--warn-ink` for coloured text (axe-core's contrast failures 194 → the
white labels on coloured chart bars). Keyboard: / n g+letter ?. The saved chip is a dot from 881 to 1360px so the
header keeps one row. modulepreload for every module (2.0s → 1.3s first load at 200ms latency over HTTP/2). A storage
gauge and notification (lib/storageuse.js). Income: Show as year/month/fortnight/week/day/hour, per hour by each
person's hours a week (Tax → People, 38 until set; calc/showas.js). Not done: the ⓘ buttons inside <summary> are
still interactive-inside-interactive (axe "nested-interactive"); moving them out of the summary is its own change.


## 169. `[x]` Loose ends from the polish pass
- The ten ASX tickers Yahoo no longer knows (taken over, merged or renamed) out of the price list, renamed ones
  under their new codes.
- The ⓘ in a section's header out of its `<summary>` — a button inside the header's own toggle is one control
  inside another, which screen readers announce as one.
- The percentage labels inside coloured chart bars readable on every colour.

Shipped as v3.138.1. The ten ASX tickers: five gone (BKW, now in SOL, IFL, ITW, JLG, NSR), three renamed (IPL → DNL,
SLR → VAU, SQ2 → XYZ); QUB and SVW stay — the next run says whether that was a bad day or something more. The
section ⓘ lives after the <summary> (lib/help.js) and is drawn beside the title with CSS anchor positioning; it
shows while the section is open. The scenario cards' dot and the home blocks' caret became the real controls,
and the in-bar percentages sit on a chip. axe-core over 16 views, light and dark: no violations left.


### Phase G — from a review against a real household (October 2026)

Found by running the app on a real backup (outside the repo). One PR for all nine.

## 170. `[x]` A card paid by direct debit
A card whose repayments are never logged as transfers shows its payment overdue every month. A card can say it is
paid in full by direct debit from an account; the reminder then knows it's paid, and a bank statement's repayment
line can be recognised as that transfer.

Shipped as v3.139.0. A card carries `autoPayFrom` (Accounts → the card → Paid in full by direct debit from) and `payDay`; `cardPaymentsForMonth` takes a direct-debit card as paid once its day has come (`assumed`) until the real repayment is logged, so it is never overdue for want of logging. Renaming the paying account renames it here too. On the real backup the repayments were in fact being logged — October's simply hadn't been yet — so the review's first reading of this was wrong; the setting is for a card nobody logs.

## 171. `[x]` Net worth history that keeps itself
The net worth trend rested on a handful of points recorded by hand. Record net worth by itself (once a day at
most, when it changed), fill earlier weeks from what each record already knows, and say what moved it.

Shipped as v3.139.0. `calc/nwauto.js`: the day's net worth recorded after each save (`auto`), the weeks before rebuilt once on open from `netWorthOn` (`derived`) back to the first week some record has no value, thinned like price history but never a point recorded by hand. Home's net worth card says the biggest change since its line began. On the real backup: five weeks rebuilt, rebuilt and live net worth within 0.2% of each other today.

## 172. `[x]` One surplus, explained
"Left over each month" on the Budget tab spreads the year's bonuses over twelve months; the header and Home show a
normal month. Show both, labelled.

Shipped as v3.139.0. Your month, planned: regular income and spending to "Left over in a normal month" (the header's and Home's figure), then the bonuses "once a year, averaged over twelve months" to "Left over a month across the year".

## 173. `[x]` Retirement leads with the age that holds up
The headline age assumed steady returns; the page's own odds said later. Lead with the age that works in 9 runs
in 10, the steady-returns age beside it.

Shipped as v3.139.0. The headline is the age that lasts in 9 runs of 10, with the steady-returns age beside it; if 9 in 10 isn't reached by 75 the steady age is shown as that, on a neutral background.

## 174. `[x]` Sold holdings out of the way
A holding sold to nothing stays in Net worth and Investments at $0. Sold-out holdings move to a Sold list that
keeps their history for capital gains.

Shipped as v3.139.0. `isSoldOut` (calc/networthlist.js): no units and sales recorded. Out of Net worth and Shares' list and glance; under Shares → Sold, folded.

## 175. `[x]` Names that tell things apart
Two offsets on one property had the same name. Name an offset by its loan, and Checks flags two things sharing a name.

Shipped as v3.139.0. An offset is named by the account linked to it, else its loan. Checks: account names used twice (warn — they're how transactions find an account) and names shared by holdings, properties, loans or debts (info).

## 176. `[x]` LVR with the offset
The property card's LVR badge counts the full loan while its equity counts the offset. Show both.

Shipped as v3.139.0. `propertyNetLVR`: each loan less its offset, never below nothing. The badge reads "X% LVR · Y% net of offset" when they differ.

## 177. `[x]` Holdings first on Shares
The Prices panel opened above the holdings. Once automatic prices work it folds to one status line.

Shipped as v3.139.0. The Prices panel counts as settled when the automatic read worked and a Google Sheet that read fine covers the rest; its summary carries one status line.

## 178. `[x]` The last lone ⓘ
A card's own ⓘ (Insights → What the app notices) sat on a row of its own; it moves beside the card's heading.

Shipped as v3.139.0. lib/help.js: a help paragraph right under a heading gets its ⓘ in the heading. The inline ⓘs left are footnotes under a card's figures, not lone rows at the top.

## 179. `[x]` A phone header like an app's, and an avatar menu
On a phone the app spent about a quarter of the screen before any content: a "Wealth Planner" bar with its
icons, then the title, period and net worth pill. The page title becomes the header (large, shrinking to a slim
bar on scroll) with search, notifications and an avatar; the avatar's menu holds Settings, backup & sync,
import/export, theme, updates, Reports and the version — on desktop too, in place of the ⋯. The bottom bar is
Home · Cash flow · Net worth · Tax · Plan; More goes. The saved chip becomes a dot on the avatar when something
needs attention.

Shipped as v3.140.0 (with v3.139.2's field styling, in the same PR). The phone's sidebar bar and the More tab are
gone: the page header carries search, notifications and the avatar, and shrinks once the page scrolls (`is-compact`);
the period chip sits under the title and the net worth pill and saved chip stay off a phone. The avatar menu keeps
the old buttons' ids (exportBtn, importBtn, shareBtn, themeToggleBtn, mockDataBtn, resetBtn), so their wiring is
unchanged; `data-avatar-go` opens Reports, Settings, Settings → Preferences (backup & sync, with its on/off) and
Check for updates. Its initial is the first person's; its dot replaces the saved chip on a phone. The smoke script's
navigation step taps the Tax and Net worth tabs and avatar → Reports.


### Phase H — less to do by hand (October 2026)

## 180. `[x]` Pay a card from the + button
A card repayment is a transfer, but the quick-add menu had no way in: it was Spending → + Transfer, with both
accounts to pick. "Pay a card" opens the transfer form with the card (or the only card) as To, and From as the card's
direct-debit account or the everyday account.

Shipped as v3.141.0. Quick actions → Pay a card opens Cash flow → Spending with the transfer form filled in: To the first
credit card, From its direct-debit account (item 170) or the first everyday account, the amount the bills calendar
expects (the soonest unpaid repayment from last month on) and a note. `transferForm.preset` carries it for one render.


## 181. `[x]` Statements from the Dropbox folder
Drop a bank, card or property-manager statement (CSV or PDF) into the app's Dropbox folder, from any device; the
app picks it up on open, runs it through the importer and its rules, and asks only about rows it can't place.

Shipped as v3.142.0. A `Statements` folder — in the app's Dropbox folder (made the first time it's listed) and inside
the backup folder when the browser still has permission for it — is listed once the app has opened and synced
(`lib/inbox.js`, rules in `calc/inbox.js`). Anything waiting gets a toast and a note in Spending → Import from your
bank; each file, oldest first, goes through the same `importBankFile` as a chosen one (rules, transfers, duplicate
check), and moves to `Statements/Imported` once confirmed. Cancelling leaves it for next time. With nothing waiting,
the card says where to drop one.


## 182. `[x]` Merge, not choose, when two devices both changed
When two devices both edited since they last synced, the app made you keep one copy. Combine what doesn't
overlap — rows added, removed or changed on one side only — and ask only about a row changed on both.

Shipped as v3.143.0. Each write or load of the sync file keeps that copy in IndexedDB as the one both sides agreed on;
on a conflict, `lib/foldersync.js` hands back the file's copy and that one, and `calc/syncmerge.js` merges three ways:
rows by `id` (by `date` for the net worth log, by content for the few with neither), settings field by field. A change on
one side only is taken; the same thing changed both ways goes into one dialog, a choice each, this device's ticked. View
settings stay per device, the app's own bookkeeping (prices, automatic net worth points, computed rows) never asks,
and "last done" dates take the later one. A device whose last sync was before this version has no agreed copy yet, so
its first conflict is still the old choice. Checked on a real backup (outside the repo): nothing to ask when nothing
changed, separate edits combined, about 0.1s.


## 183. `[x]` A review on the new layout
The phone header, avatar menu and bottom bar, against a real household (outside the repo), at phone and desktop width.

Done as v3.144.1, on a real household's backup outside the repo, at 390 and 1280px: twelve views, the scrolled header
and the avatar menu, with sideways scroll, controls past the edge, small tap targets, clipped labels and NaN text
measured rather than eyeballed. No sideways scroll, no console errors; the avatar menu fits; the header goes slim once
scrolled. Fixed: on a phone the header's ⓘ, ⋯, period, bell and avatar were 28–34px targets — each now catches a tap
6px further out (an invisible `::after`), looking the same; and a rail of tabs with more past the edge (Investments,
Property) fades there, by scroll position (`lib/scroll-shadow.js` now watches `.subnav` too), since a tab ending right at
the edge looked like the end of the list. The same review found a card repayment logged from a loan — v3.144.0's
grouped account list, warning and Check.


## 184. `[x]` A simpler read, page by page
A default-state review of every page at phone width found the same things more than once: settled notices
("on track") as loud as the ones to act on, a panel shown on two pages, explanations printed in full, settings
above the figures they set, and headers squeezed onto three lines. Each fix keeps the feature; it moves or folds it.

Shipped as v3.154.0. Insights: what's on track folds into one "N things holding up" line under what to act on, and a
page's own strip leaves it out (on Budget it was half the strip); the Upcoming bills panel is gone — Home → Overview
heads with the same list and Bills has the month; Saved vs grown says how to read it in one line, the reasoning behind
its ⓘ. Tax → This year: the people come first and Household settings (super guarantee, hospital cover, rebate tier,
the rental's result) fold below them, open across re-renders; on each person the notes come before the top-up and
the payslip check, so a surcharge note no longer sits under the payslip fold. On a phone a section's title keeps its
line and the figure beside it moves under it ("Your month, planned" was three lines). This year so far drops its
stacked category bar — Actual vs. planned above draws the same one. Home dates from another year carry the year
("since 30 Nov 2025").


### Phase H — against the apps people compare it with (October 2026)

Compared with what people use instead: Monarch Money, Copilot Money, YNAB, PocketSmith, Frollo and WeMoney (AU),
Sharesight (AU shares) and ProjectionLab (planning). On depth this app is already ahead of all of them for an
Australian household: tax and super worked out per person, property with loans and the rental's schedule,
scenarios, a return worksheet, Age Pension. Where it falls behind is how it *feels*. Those apps look like one
product, explain themselves in a few words, and put the next thing to do first.

The default view of eleven pages, measured at 390px with the demo household at v3.154.0:

| | This app | What the others do |
|---|---|---|
| Text styles (size and weight) | **57**, from 9.5px up | about 8, nothing under 12px |
| Different-looking buttons | **32** | 4–5 (primary, secondary, ghost, link, danger) |
| Spending, default view | 7.5 screens, 724 words | one list, its filters and a chart |
| Tax → This year | 3.4 screens, 437 words | — (none of them go this deep) |
| Category colour or icon on a row | none | every row (Copilot, Monarch, PocketSmith) |
| New transactions to review | the import screen only | a standing review queue: swipe to approve (YNAB, Copilot) |
| Bank feeds | CSV / PDF import, Statements folder | open banking (all but YNAB in AU) |

The order is deliberate. Looking professional (185–190) is cheap and touches every page, so it comes first, and
it makes every later item look finished on arrival. Ease of use (191–198) is next. New capability (199–206) comes
last. Items are written so that one item is one PR. **Non-goals**, said once so nobody re-proposes them: credit
scores, bill negotiation, ads, and anything that sends the household's data to a server by default.

## 185. `[x]` One type scale
57 size and weight combinations are why pages look assembled rather than designed. Text as small as 9.5px fails
on a phone.

Do: about eight text styles as tokens in `base.css`: page title, section title, card figure, body, body strong,
label, caption and number. 12px is the smallest. Every `font-size` in `src/styles/` goes through a token, and so
do inline `style="font-size…"` in the components. Uppercase micro-labels (`11px/650`) become the one label style.

Done when: the audit script (scratchpad pattern: count computed size/weight pairs on each page's visible text)
finds ≤ 10 combinations across all pages and nothing under 12px; a test fails on a raw `font-size:` px value
outside `base.css`.

Shipped as v3.155.0. Seven sizes as tokens in `base.css` — 12 · 13 · 14 · 17 · 20 · 26 · 32px (`--fs-xs` … `--fs-3xl`) —
and two weights, 400 and 600; every `font-size` in the stylesheets, components and `index.html` goes through a token,
print sizes in pt aside. `b`, `strong`, `th` and headings are 600, so bold inside a semibold label no longer goes to 900.
Measured over eleven pages at 390px: 57 size/weight combinations before, 11 after (two of those are the ⋯ and + glyphs),
nothing under 12px. What the larger small text needed: chart date labels spaced by their own width (two "May 2025"s
had printed on top of each other), the Show-as switch's options sharing the track, a share row's trend line giving up
width below 420px and stepping aside below 380px so units · price keeps its digits, and the year's category names and
the take-home legend allowed a second line. Text clipped by an ellipsis, measured on every page at 360/390/1280px:
10 / 7 / 4 before, 11 / 9 / 4 after (one account name at 360px; the rest were already clipped). `tests/typescale.test.js`
fails on a raw px size or another weight.


## 186. `[x]` One button system
32 different-looking buttons: outlined, ghost, link-styled, pill, uppercase `<summary>`s acting as buttons, and
primary buttons in four sizes.

Do: `btn` (secondary), `btn-primary`, `btn-ghost`, `link-btn` and `btn-danger`, each in two sizes. One primary per
card at most. The `calc-hint-link`, `review-cta` and other one-offs map onto these. Folded sections inside a card
(`tax-advanced`, `ps-manual`) get one disclosure style: sentence case with a chevron, not uppercase text.

Done when: ≤ 6 computed button looks across the smoke views; screens diff reviewed page by page.

Shipped as v3.156.0. Five kinds of button, two sizes, one 8px radius: `.btn` (secondary), `.btn-primary`, `.btn-ghost`
(turns ink on hover, no longer red), `.btn-danger` (all 27 deletes, which had been ghosts that happened to hover red)
and `.link-btn` — which had no style at all, so "See the figures →", "Paste an answer back →", "1 more →" and
"Tax → People" were the browser's grey box; it's now the accent colour, underlined on hover and always inside a
sentence. The one-offs follow: Catch up is primary, Breakdown and Set active are small secondary buttons rather than
pills, "Max out cap", "Edit rent/home loan…" and Home's card links are links. Fold-outs inside a card
(`.tax-advanced`, `.row-more-options`) are sentence case in the body's colour, not uppercase grey. Measured over
18 views at 390px: the action buttons and fold-outs come in 8 looks (the five, the fold-out, a card-footer link and
an in-sentence link), and nothing shows the browser's default button. `tests/buttons.test.js` fails on a delete that
isn't `.btn-danger`.


## 187. `[x]` Colour and an icon for each category
Every competitor makes a list readable at a glance with a category colour and icon on each row. Here, a
transaction row, a budget line and a chart segment for the same category share nothing.

Do: each category gets a colour (from a fixed, contrast-checked palette) and an icon (a small hand-drawn SVG
set, no emoji, no icon font from a CDN). Settings → Categories picks them, with sensible defaults by name
(groceries, fuel, insurance…). They show on transaction rows, budget lines, Spending's charts and the Sankey.
A merchant shows as a round avatar: its initials on the category's colour.

Done when: the same category looks the same on Budget, Spending, Reports and Home; axe passes on every colour in
light and dark.

Shipped as v3.157.0. `calc/categorylook.js` gives each category a colour (twelve, `--cat` via `.cat-c-0`…`11`, light and
dark) and an icon (24 hand-drawn SVGs in `lib/caticons.js`, no font, no CDN), worked out from its name — groceries a
cart, fuel a pump, the investment property a building — unless the household picked its own: Settings → Categories,
tap a category's badge for twelve colours and 24 icons, "Back to the default" to undo. Picks live in
`state.categoryLooks` by name; a rename carries them, a delete drops them (and undo puts them back). Shown on every
transaction row, the Budget tab's cards when grouped by category, Actual vs. planned's lines and both category charts,
whose slices and swatches are now the category's colour rather than the next colour in the series. Merchant initials
avatars were left for later: the category badge already marks each row. Found on the way, not fixed here:
transactions that carry their own category (from a bank import) aren't reached by a category rename.


## 188. `[x]` Half the words on screen
Explanations were moved behind ⓘ once (v3.33.0), but the visible text kept growing: notes under figures, sentences
in summary lines, paragraphs in notices. The others say one short line and link to more.

Do: a copy pass, page by page. A visible note is one sentence. Anything longer goes behind the section's ⓘ or into
the item's detail page. Summaries say a figure, not a sentence. Start with Spending (724 words), Tax → This year
(437) and Plan → Projections (327).

Done when: the visible words on those three pages are down by at least 40%, and no visible paragraph runs over 30
words. Nothing explained before is unexplained after (each moved sentence is listed in the PR).

Shipped as v3.158.0. Visible words on the default view at 390px: Spending 718 → 428 (−40%), Tax → This year 437 → 258
(−41%), Projections 327 → 193 (−41%); the longest visible paragraph on them is now 28 words. What moved where:
Spending shows its 10 latest transactions before "Show all" (was 25) and six small trend charts (was eight), with one month
axis on the first; Actual vs. planned lines read "$1,095 of $1,200" (the left/over is the figure beside it; the full
sentence is the tooltip); the two headlines and the card-statement and "tap a line" notes are shorter. Tax: the super
top-up is one line of figures, how it works behind the section's ⓘ; the cap line, the surcharge note and the gross /
taxable line are shorter; "Check a payslip" replaces "Refund or bill? Check against your latest payslip"; each person's
details link is one line; and the Tax notices strip leaves out the super-room notices the cards' Top up boxes already
show. Projections: the assumptions and life events fold under one line that states them ("20 years · 7% return · …"),
so the chart comes first; the headline, the range line, the Actuals note (its line counts moved to the button's
tooltip) and the life-events notes are shorter, the life-events footnote behind the ⓘ.


## 189. `[x]` One card, one chart style
Cards differ in header layout (title left, figure right, or figure under), padding and how actions are placed.
Charts differ in axes, gridlines, legends and whether they have tooltips.

Do: one card anatomy: title, optional figure, optional ⋯ menu, body, footer actions. One chart style in
`lib/charts.js`: the same axis font, light gridlines, a legend under the chart, and a tap or hover tooltip on every
point. Loading shows a skeleton in the card's shape, not a blank.

Done when: every Home, Insights, Investments and Plan card uses the shared card markup (render-smoke asserts it);
every chart has a tooltip.

Shipped as v3.159.0. Cards: one set of tokens — `--card-radius` 14px, `--card-py`/`--card-px` 18/20px (16/16 under 700px),
`--inner-radius` 10px for a card inside a card — used by every top-level card (`.panel`, `details.ledger`, `.stat-tile`,
`.home-card`, `.home-goals`, the scenario `.card`, `.nw-group`) and the inner ones (`.m-card`, `.sgl`, `.cb-card`,
`.calc-panel`, `.home-block`). Measured before: six paddings (10–18px) and three radii on top-level cards. A card's title
(`.panel h3`) is now the section title's 17px, not 14; stat cards keep their small uppercase label over a figure — the
two kinds of card, each always the same. Charts: `wireChartTooltip` is the one crosshair-and-tooltip, used by the line
chart and now the stacked-area chart (each band's value at the nearest date and the total), on pointer events so a tap
works on a phone (it stays until a tap elsewhere; one page-wide listener, not one per redraw). Both charts already
shared the 12px axis labels and the recessive gridlines. Not done: the line chart's legend stays above it (it's the
series toggles), and there is no skeleton state — nothing on these pages loads late enough to need one.


## 190. `[x]` Figures that read at a glance
Long figures crowd small cards on a phone ("$4,499,450", "$1,889,000").

Do: compact figures in cards and charts ($4.5M, $1.89M, $673.8k), with the exact one in the tooltip and on the
detail page. Ledgers and tax keep whole dollars. Up and down always as arrow plus colour, never colour alone.

Done when: no card figure wraps or truncates at 360px (measured); a test pins the compact formatter.

Shipped as v3.160.0. `fmtCompact` (lib/format.js): whole dollars under $10,000, then $45.2k, $673.8k, $1.89M, $12.5M —
trailing zeros dropped, a minus sign, rolling over at the edges ($999,960 is $1M, not $1000k). It replaces four compact
formatters that each rounded differently (Benchmarks, Home's FI tile, Projections' milestones, report charts). Every chart
axis in dollars uses it ($2M, $575k — the gutter that held "$8,000,000" gives the plot the room back); tooltips keep the
exact figure. Home's Projected net worth tile reads $4.5M with the exact figure as its tooltip. Measured at 360 and
320px with the demo household: no card figure wraps or is cut off (it was already true at the default size; the card
figures that had room kept whole dollars). Up and down: the one figure shown in colour alone — a category over plan in
This year so far — now carries ▲ (and "Over plan" for a screen reader). `tests/compact.test.js` pins the rule.


## 191. `[x]` Only the parts you use
A renter with no shares still sees Property, Investments, Tax → Returns and a dozen cards about them. Monarch and
Copilot simply don't show what you don't have.

Do: Settings → Preferences → "What this household has": property, shares, super, a business, a partner. The
answers are worked out from the data by default and can be changed. Navigation, Home cards, notices and Checks
leave out what's off. Nothing is deleted, and turning a part on brings it back as it was.

Done when: the first-run answers set it; with property off, no page, card, notice or check mentions one (driven
in the browser); the smoke script runs both all-on and a minimal household.

Shipped as v3.161.0. Two parts, `calc/parts.js`: a property and shares (super is in every Australian household's
picture, a partner is a second person with nothing to hide, and there's nothing for a business yet). A part is on when
the household has one — a property, a holding filed under Shares — or as answered: Settings → Preferences → What this
household has (From my data / Yes / No, saying what "from my data" comes to now), and two ticks in the first-run setup's
home step (ticked turns it on; unticked leaves it to the data, so adding one later shows it). Off hides — the Property
tab on all four Net worth rails and Investments' Shares tab (`data-part`, `body.no-part-*`), the property and share
reports, the two Benchmarks sections, and the notices and Checks about them (`partAllows`, by id) — and deletes nothing;
anything there still counts in net worth. While a part is hidden, Net worth says "Own a property or shares too? Add a
property · Add shares", which turns it on and opens it. Driven with an empty household, the first-run tick, the Settings
switch and the demo household (everything on); the smoke script now runs an empty household too.


## 192. `[x]` A first ten minutes that ends somewhere
The first-run setup asks good questions, then leaves you on a full Home. Monarch and Copilot finish setup with
your own numbers on screen and one next step.

Do: setup ends on a "Your first month" Home. It shows the take-home it worked out, the budget it proposed (from
`budgetfromhistory.js` if a statement was imported), and one next step at a time: import a statement, check the
budget, add an account. The setup checklist becomes that one step, not a list. The demo household is offered
first, as a way to look around.

Done when: a new device can get from opening the app to a budget from a real statement in under ten steps,
counted in a driven run.

Shipped as v3.162.0. Home's "Set up your plan" checklist (five steps, the rest listed) is now "Your first month": the
month as set up so far — comes in, planned out, left a month — and one next step with one button that goes straight to
the place (the tab, and the card on it opened). Four steps, in the order a new household does them (`lib/setup.js`):
add your pay; import a bank statement; check the budget the spending suggests (`proposeBudget` — "import 2 more months"
until there are three, then "N lines suggested", done when none are left); add what you own. Housing left the list (the
first-run setup asks it) and so did a second scenario (planning, not setting up). The setup sheet's first step offers
"Start with a statement instead", and a first statement with three months in it and nothing budgeted goes straight on
to the budget it suggests. Counted in a driven run with an invented four-month CSV, from a new device opening the app:
Start from scratch → Start with a statement instead → choose the file → Import → Add the suggested lines — five steps
to six budget lines from 57 transactions; Home then shows step 3 of 4, Add your pay. The demo household was already the
intro page's first offer; the panel's own offer now reads "Look around with sample data".


## 193. `[x]` A review queue for new transactions
Imported rows are reviewed once, on the import screen, and anything waved through is never looked at again. YNAB
(Card Mode, 2026) and Copilot keep a standing "to review" queue.

Do: every imported or Statements-folder row lands as `reviewed: false`. Home and Spending show "N to review". The
queue is one row at a time: swipe right to keep, left to change the category, with the budget line it counts
against shown. Correcting a category offers "Always do this for Fern Café?", which writes an import rule.
Desktop gets the same with keyboard keys.

Done when: a statement import shows its rows in the queue; a correction made there creates a rule that the next
import applies; the swipe is driven on a phone width.

Shipped as v3.163.0. Every imported row (a statement chosen by hand, a PDF, or one from the Statements folder) lands
with `reviewed: false`; rows saved before this count as reviewed. Home's To do says "N new transactions to review" first,
and Spending's list has a banner with a Review button. The queue (`calc/reviewqueue.js`, `components/reviewqueue.js`)
goes one row at a time, oldest first: the shop, the bank's words, the amount, the date and account, and what it counts
against (its budget line, or its category, or "Not filed yet"). Keep — the button, → or K, or a swipe right — or Change
— ←, C, or a swipe left — to a budget line or a category; a change then asks "Always file <shop> under <that>?": Always
learns the import rule the way a confirmed import does (`learnRule`) and files every other row from that shop still
waiting; Just this once files this one. "Keep all N" clears what's left as filed; Esc closes. Driven at 390px with an
invented four-month statement and touch swipes: right kept (57 → 56 to go), left opened Change, Eating out + Always saved
a "fern cafe" rule and filed the other waiting Fern Cafe rows, and the next statement's Fern Cafe row arrived filed under
Eating out (and waiting in the queue). Driven at 1280px with the keys, from Home's To do.


## 194. `[x]` A flexible budget as well as a detailed one
Thirty budget lines is a lot to keep. Monarch's flex budgeting works with three numbers: fixed bills, one
flexible amount, and non-monthly costs set aside.

Do: Budget can be shown as Fixed / Flexible / Non-monthly, built from the same lines (a line's frequency and the
needs/wants type decide where it goes; you can override per line). Flexible shows one amount left for the month.
Each category can roll an unspent balance into next month. Nothing about the detailed lines changes.

Done when: both views total the same; rollover carries over the period picker's months; tests over `calc/`.

Shipped as v3.164.0. Budget → Group by → Flexible regroups the same lines into Fixed bills, Flexible and Non-monthly
(`calc/flexbudget.js` `flexKindOf`): yearly, quarterly or irregular lines are non-monthly; housing, utilities, insurance,
subscriptions, phone, school, childcare, loans and landlord costs are fixed whatever their frequency (a weekly rent is
as fixed as a monthly power bill); Wants are flexible; any other Needs line is a bill if it's monthly and spending if
it's weekly or fortnightly. A line says otherwise under More options → Counts as. Because it's a grouping of the same
lines, the three cards total what the detailed view does (on the demo household both come to $6,887 a month, rounded).
Above the cards: the three totals, and "Flexible this month: $X left" (or ▲ over) for the period picker's month —
spending logged against a flexible line or against no line (a one-off) counts; a fixed bill doesn't — then each
flexible category's spent of planned and what's left, with a Roll over tick: from the month it's ticked, each month's
unspent (or overspent) carries into the next (`state.rollover[category]` = the starting month; `flexMonth`). Tests over
the classification, the totals and rollover across months.


## 195. `[x]` A Home you arrange
Home's cards come in a fixed order. Monarch lets you choose what's on the dashboard.

Do: Home → Overview gets "Edit" to reorder and hide its cards (net worth, this month, bills, goals, runway, FI, tax
return, scenarios) and to add any Insights panel. The arrangement is per device, like the theme.

Done when: the order survives a reload; a hidden card's notice still reaches the bell.

**Done (v3.165.0).** Home → Overview has an **Arrange** button beside the page title. Its sheet lists the four cards, the
goals strip and the six figure tiles, each with a Show tick and ↑/↓ (cards move among cards, figures among figures; the
goals strip can be hidden but always sits under the cards), and every Insights panel with a tick to bring it onto Home.
`lib/homelayout.js` keeps the arrangement in localStorage (`wealthPlanner.homeLayout`) — per device, never in `state` or
the sync file — and `applyHomeLayout()` runs after each render of the cards and tiles (`data-home-card` keys): it reorders,
hides, and moves a pinned panel's own element into `#homePinned`, so the renderer that fills it by id keeps filling it,
and puts it back where it was in Insights when it's unpinned. On wide screens the card row is flex boxes with each card's
own width, so the others close up over a hidden one. Hiding is only hiding: the bell counts the same with Bills hidden
(driven). Tests over normalising a saved layout and moving within a group; driven: order, hidden cards and pinned panels
survive a reload at 390 and 1280px.


## 196. `[x]` Your week, in one card
The app only speaks when opened. Copilot and Monarch send a weekly recap.

Do: once a week (the first open from Monday), a "Your week" card: spent against your usual week, the biggest
three, bills next week, rows to review, and one notice. It goes out as a local notification if notifications are
on. It can be dismissed and is kept for four weeks.

Done when: the figures match Spending for the same dates; it doesn't appear twice in a week across two devices
(synced dismissal).

**Done (v3.166.0).** From Monday, Home → Overview opens with **Your week** about the week just finished (Monday to Sunday):
what was spent and how many transactions, against your usual week (the median of the eight weeks before that had spending
logged, once there are three); the biggest three; bills in the next seven days (the bills calendar's own reading); a
Review button for rows waiting; and one notice — the most pressing of What the app notices. ‹ › step back through the
last four weeks. ✕ puts it away until next Monday: `state.weekRecaps[monday] = "dismissed"`, kept four weeks, so it
syncs (keyed by week, so two devices' dismissals merge without a conflict — tested through `mergeStates`). The bell has
"Your week: $X spent" until then. It isn't shown for a week with no spending logged (a statement not imported yet would
read "$0 spent"), and it's in Arrange to hide. `calc/weekrecap.js` counts spending as Spending does — every transaction
dated in those days, refunds netted; driven against the demo, the card's figure is the sum of Spending's rows for the
same dates.


## 197. `[x]` Feels like an app on a phone
Editing a row opens a centred modal, and lists have no swipe actions. Totals scroll away.

Do: on a phone, row editors and pickers open as bottom sheets (drag to close). Rows get swipe actions (edit,
split, delete with undo). A list's total sticks under the header. Pull to refresh runs prices and sync. Tap
targets are at least 44px.

Done when: measured tap targets ≥ 44px on the smoke views at 390px; bottom sheets driven open and closed; no
change on desktop.

**Done (v3.167.0).** Phone only (≤880px) — the 49 desktop views were compared against main with the screens script: 0 changed.
- **Tap targets.** Measured on every smoke view at 390px: 2,017 controls under 44px before, 0 after. A block at the end of
  `projections.css` sets floors: buttons, tabs, chips, segmented options, fields, summaries and row bars are at least 44px;
  small marks (ⓘ, ⋯, ✕, swatches, icon pickers, links under cards, chart bars) keep their look and catch taps in an
  invisible 44×44 `::before` centred on them (the old 6px header reach folded into it). `scripts/smoke.mjs` now fails on a
  target under 44px at 390px — it reports 98 failing views against main's code, none here.
- **Bottom sheets.** A row's editor (it was a full page sliding in from the right) and every `.review-panel` dialog rise from
  the bottom with a grip; dragging the head down past 110px, or a quick flick, closes it through the same path as ✕ and
  Back, and a short drag springs back. Driven: row editor and Arrange opened, dragged short (stays), dragged long (closed).
- **Swipe actions.** A transaction swiped left shows Edit, Split (Merge for a split) and Delete — Delete has the usual undo;
  a tap elsewhere puts the tray away. The page's swipe-between-tabs now ignores a swipe that starts on a transaction.
- **Totals stay.** An open section's header (title and total) sticks under the page header while its list scrolls
  (`--topbar-h`, kept by a ResizeObserver as the header goes slim; `overflow:clip` instead of hidden so sticky works).
- **Pull to refresh.** From the top of a page, pulling down runs share prices (when there are holdings) and sync (when on);
  the browser's own pull-to-reload is turned off on a phone so the two don't fight.


## 198. `[x]` Saved views of your transactions
Search and filters exist but are lost when you leave. Monarch saves filtered views.

Do: a filter set on Spending (account, category, person, trip, amount, text, dates) can be saved and named, and
appears as a chip above the list. The views travel in the backup and sync. "Show me in Spending" from a report,
notice or budget line opens a filtered list.

Done when: a saved view's total equals the same filter set by hand; it survives a reload and a sync.

**Done (v3.168.0).** Spending's filters gained a trip, an amount range (the amount's size, so a refund counts by it) and
dates, beside account, category, line, person, direction and search. **Save view** names the filter set; saved views
(`state.txViews`, `calc/txviews.js` — so they're in the backup and sync, merged without a conflict when two devices each
add one) are chips over the list, the one you're on marked, with Delete view (undo). A filter with its own dates, or a
trip, replaces the header's period ("Dates from the filter"). **Show me in Spending**: a button with `data-sv` and
`data-sv-<filter>` attributes opens Spending filtered — on a budget line's drill-down (the line, over its own cycle), a
Categories report's opened row (the category over the report's period), Your week (its seven days) and the
savings-rate notice (twelve whole months; `go.filter` on any notice). Driven at 390 and 1280px: a view's total equals
the same filters set by hand ($3,535 over 13 entries on the demo), after a reload too; the Groceries line opens at its
$1,367 actual and Your week at its $1,259.


## 199. `[x]` OFX, QFX and QIF, and how to get them
PocketSmith takes OFX, QFX, QIF and CSV. Here it's CSV or PDF, and finding a bank's export button is left to you.

Do: parse OFX/QFX (SGML and XML) and QIF in `calc/bank-import.js`, so they go through the same review, rules and
duplicate check. The import screen gets short "Where's the export?" steps for the major Australian banks and card
issuers, written generically (no account details), and says which formats each offers.

Done when: invented fixtures in each format import the same rows as the matching CSV; render-smoke covers the help.

**Done (v3.169.0).** `calc/bank-import.js` reads OFX 1.x (SGML) and 2.x (XML), QFX (OFX with Intuit's tags) and QIF:
`statementFormat` tells them from CSV by content or name, `parseOfx` reads each `<STMTTRN>` (bank or card; the name joined
with the memo when the memo adds to it; entities decoded; YYYYMMDD dates; signed amounts), `parseQif` reads D/T/P/M
records (the apostrophe year and stray spaces tidied, the date left for the CSV path's DD/MM-unless-proven reading), and
`statementTextToCsv` turns either into the Date/Description/Debit/Credit CSV the importer already reads — so review,
rules and the duplicate check are the same. `startBankImport` calls it, so a file chosen, shared to the app or dropped in
the Statements folder (which now lists .ofx/.qfx/.qif) all go one way. The import card's help names the formats and has
**Where's the export?**: CommBank, NAB, ANZ, Westpac and everyone else, in general terms (no account details) with the
formats each says it offers, and the advice to take the longest range and OFX where offered. Tests: one invented statement
as CSV, OFX SGML, OFX XML, QFX and QIF imports the same rows; a re-import in another format is caught as a duplicate;
render-smoke covers the help. Driven: an .ofx and a .qif chosen through the file picker give the same review.


## 200. `[x]` Decide: bank feeds or not
Bank feeds are why people pick Frollo, WeMoney, PocketSmith or Monarch. Under Australia's Consumer Data Right they
come through an accredited aggregator, which needs a server, an agreement and the household's data passing
through someone else's hands. That runs against this app's first promise.

Do: write up the options and choose one: (a) stay import-only and make it as easy as possible (199, and 181's Statements
folder fed from a phone's share sheet); (b) let a household bring its own aggregator key and run a tiny proxy it controls; (c) an
optional hosted feed with plain consent screens. Each option says its cost, risk and what changes on the privacy
page. This item is the decision, not the build.

Done when: the decision is recorded here with its reasons, and the privacy copy is checked against it.

**Decided (v3.169.1): (a) — stay import-only, and make importing as easy as possible.**

| | (a) Import-only | (b) Your own aggregator key + your own proxy | (c) Optional hosted feed |
|---|---|---|---|
| Cost | Nothing ongoing; small UI work | Per-connection aggregator fees, plus hosting and looking after a proxy | A company, an arrangement with an accredited CDR provider, a server, support and compliance — ongoing |
| Risk | None new | Bank data passes through the aggregator and the proxy; the household owns a key and its security | Someone holds many households' financial data |
| Privacy page | Unchanged | A new section: with feeds on, transactions arrive from the aggregator through your proxy | Rewritten: no longer browser-only for anyone who opts in |
| Catch | A statement to download every month or so | Aggregators sign up businesses, so a household may not be able to get a key at all | Changes what the app is |

Why (a): the app's first promise is that the household's data lives in its browser and leaves only when it chooses
(encrypted sync, ticker names for prices, an anonymised summary for Ask Claude). A bank feed under the Consumer Data
Right can't keep that promise: it needs a server and an accredited third party between the bank and the browser.
What a feed saves — a download every month or so — is already small: CSV, PDF, OFX/QFX/QIF (199) all import, the
Statements folder (181) picks files up by itself, the review queue (193) files what's new, and rules learn as it goes.
What's left to do under (a) is shortening that last step; v3.169.1 lets a phone's share sheet hand an OFX, QFX or QIF to
the app (the manifest's share target listed only CSV and PDF).

Privacy copy checked against it: the sidebar ("Your data lives in this browser. It only leaves when you choose: sync
carries it encrypted, price updates ask only for ticker names, and Ask Claude sends an anonymised summary") and the
page description ("no account, no server") both stay true — no change needed. Revisit only if the Consumer Data Right
opens a way for a household to connect its own bank directly from the browser, without an intermediary holding the data.


## 201. `[x]` Receipts on a transaction
Monarch and Copilot attach a photo or PDF to a transaction. For an Australian return, a deduction needs its
receipt.

Do: attach images or PDFs to any transaction, budget line or tax-year document, stored in IndexedDB (not
localStorage) and included, encrypted, in the backup and sync file. Tax → Documents lists every deduction with or
without its receipt. A size cap per file, with images shrunk on the device.

Done when: a receipt survives backup → restore and a sync to a second browser; storage use counts it.

**Done (v3.170.0).** A photo or PDF can be attached to a transaction (its editor's Receipt field), a budget line (Receipts,
for an annual invoice), a deduction typed on the worksheet, and each document on Tax → Documents' checklist. The file
lives in IndexedDB on the device (`lib/receipts.js`, its own database) — a photo shrunk there to 1,600px as a JPEG (a
23 MB test photo kept as 890 KB), a PDF kept as it is under 4 MB, anything else turned away. The row carries only the
reference (`receipts: [{ id, name, type, size, added }]`, `calc/receipts.js`), so lists draw without waiting and the
references sync and merge like any other field. **Backup and sync carry the files**: Export, Share, the backup folder and
the sync file pack them as `receiptFiles` (base64, only those still referred to); restoring a backup or pulling or
merging a synced copy unpacks them into IndexedDB, and state never holds them (the sync's agreed copy doesn't either, so
receipts can't conflict). Removing one has undo; files nothing refers to go at the next start. **Tax → Documents** lists
every deduction for the year — spending on a deductible line (covered by its own receipt or one on the line) and worksheet
deductions — missing receipts first, "N of M" with one. Settings → Preferences says how much the receipts take, beside
localStorage's use. Driven: attached on one browser; a backup restored into a second carries both files and opens them;
the sync copy, applied in a third browser the way a pull is, keeps both through a reload. (Folder sync itself can't be
driven headless — choosing an OPFS folder closes the page, on main too — so the sync path is tested through the same
pack/unpack functions it calls, and `mergeStates` keeps receipts attached on two devices.)


## 202. `[x]` Who changed what
YNAB's "Who moved the money" (2026) shows each change with the person who made it. Two people syncing here can't
see what the other did.

Do: each device names its person (once, in Settings). Edits are written to a short activity log: what changed,
from what, by whom, when. Kept for 90 days and synced. Each entry can be undone where an undo exists. The sync
merge (182) names the other person in its question.

Done when: an edit on device A shows on device B with A's name after a sync; the log stays under a size cap.

**Done (v3.171.0).** Settings → Preferences has **Who changed what**: "This device is used by" (kept on the device,
`lib/activity.js`; suggests the household's people) and the changes from every device, newest first by day — what
changed and from what ("Car insurance: amount 95 → 132"), where (Budget, Spending…), who and when — with **Undo** where it
can be undone (a field back to what it was, an added row removed, a removed row put back when it's small enough to keep).
The log is `state.activity`, so it syncs and is in the backup; kept 90 days, at most 400 entries and 120,000 characters
(`calc/activity.js`). It isn't written by each edit handler: a moment after a save, if someone touched the page in the
last few seconds, what changed since the last look is diffed and summarised (`diffForLog` → `entriesFor`; a burst like an
import is one entry, computed rows and this device's view settings aren't changes). A copy loaded from sync, a backup or
the sample data only moves the look (`onStateReplaced`), so it's never logged as this device's edit; nor is a price
refresh nobody pressed. Each save carries `savedByName` inside the data — so inside the encrypted sync file, never in its
readable envelope — and a sync merge now asks "This device and Alex's device both changed…", with "You and Alex changed
the same…" in its dialog. Driven on two browsers: Alex edits Car insurance on A; on B, after a pull, it shows under Alex's
name and nothing is logged as B's; Sam undoes it on B (logged as Sam's change, Alex's entry marked Undone). Tests cover
the diff, bursts, every undo, the caps, and two devices' logs merging without a conflict.


## 203. `[x]` Investments against a benchmark, and a target mix
Sharesight compares a portfolio with an index and gives a money-weighted return; Empower and Copilot show
allocation against a target and what to buy to rebalance.

Do: return per holding and overall, money-weighted (IRR over buys, sells and distributions), beside the simple
gain. "Against the ASX 200 / S&P 500" from the daily price file's index series. A target mix (by asset class,
optional) with the gap in dollars and "next $X goes to…". A distributions calendar for the year ahead from past
dates.

Done when: IRR matches a hand-worked invented portfolio to the cent in tests; the benchmark line is driven on
Investments.

**Done (v3.178.0).** On Investments → Shares (`calc/investreturn.js`, `components/investreturn.js`):
- **Money-weighted return** — an XIRR (actual/365) over every dated purchase lot, sale and distribution (cash and
  franking, as the Performance card counts them), with today's value as the last flow — overall in the Total return
  tile and per holding under its total return. Holdings without dated lots are named as left out.
- **Against the market** — every dollar in or out put into the ASX 200 (priced by A200) or the S&P 500 (IVV on the
  ASX, in A$) on the same day, from the price file's weekly series (read once a session, only when this card shows),
  with each index's dividends added back at a stated yield (4% and 1.3%) because the series is a price. Today's value
  both ways, each as a yearly rate, and a chart of your recorded holding values against the index line (dashed).
- **Target mix** — optional target % by kind (Australian shares, international shares, cash, crypto, other; super left
  out), the gap in dollars, and where the next $X goes (to the classes furthest under target, in proportion). A
  holding's kind comes from its market unless set on its row (an ASX-listed fund of US shares is international).
  `state.targetMix`, synced and in the backup.
- **Distributions in the year ahead** — each payment in the last year, a year on, scaled to the units held now.
Tests: a hand-worked invented holding returns 10% a year ($3,607.69 to the cent; the rate is `calc/performance.js`'s `xirr` since v3.179.1 — 203 first shipped its own, now gone); the same money in an index
that also grew 10% ends level to the cent; the mix gaps and next-dollar split; the year ahead. Driven at 1280 and 390px
on the demo household with the real price file (both benchmarks drawn), the mix set from its inputs.


## 204. `[x]` What-ifs you can drag
ProjectionLab's plans move as you drag a slider. Here a what-if means editing a scenario's fields and switching
tabs.

Do: Plan → Projections gets a what-if strip: retire age, return, inflation, extra saved a month, a rate rise. Each
is a slider redrawing the chart live against the saved plan (dashed). "Keep this" writes it into a new scenario.

Done when: dragging redraws within a frame on a mid-range phone (measured); "Keep this" makes a scenario equal to
the preview.

**Done (v3.177.0).** A **What if…** strip on Plan → Projections (`calc/whatif.js`, `components/whatif.js`): retire at,
investment return, inflation, saved more a month and rates up. Moving one redraws the chart as the household's saved plan
(dashed) against the what-if, with a sentence on how far apart they end; nothing is saved. **Keep this as a scenario**
makes it one, named from what moved ("Retire at 58, Save $1,500 more"). A scenario can now carry its own assumptions — an
`assume` change (return, inflation, rate rise) read through `projectionFor(scenario)` — and a `retire` change (pay stops
from the year of that age; living costs come out of savings), so the kept scenario projects exactly as previewed. Retire
needs an age (Plan → Retirement); without one the slider says so. Speed: while dragging only the chart and headline
redraw, and each year's income and costs and the saved plan are worked out once per drag — measured at 4× CPU slowdown
(standing in for a mid-range phone) 5–9 ms a redraw after the first (~75 ms, which fills the cache), against ~200 ms
redrawing everything. Tests: untouched sliders equal the saved plan; each slider moves the end the right way; a kept
what-if's series equals the preview's year by year. Driven at 1280 and 390px.


## 205. `[x]` Every subscription in one list
Rocket Money and Monarch list every subscription with what it costs a year. `recurring.js` already finds repeating
payees and rising charges, but only on Budget, mixed in with bills.

Do: Cash flow → Bills gets a Subscriptions view: each repeating charge with its yearly cost, last price rise,
next charge and a "cancel by" reminder you set. A charge that stops shows as stopped, not overdue.

Done when: the list agrees with `recurring.js` on an invented statement; a reminder reaches notifications.

**Done (v3.179.0).** **Subscriptions** on Cash flow → Bills (`calc/subscriptions.js`, `components/subscriptions.js`):
every payee charging on a steady rhythm, budgeted or not, from the same detector Budget's "repeating, not budgeted"
uses (`repeatingPayees` in `calc/recurring.js`, which `unbudgetedRecurring` is now a filter of). Each with its latest
charge, what that comes to a year, the rise to today's price (from what, when), the next charge (month ends kept;
charges the statement hasn't caught up to skipped), and a **cancel by** date — a reminder in notifications from a week
before, while it's still charging. One that stops charging shows as "Stopped — last charged …" for a year, never as
overdue. Not counted: home costs (rent, the home loan — lines marked as where you live, or Housing) and payees that
come close but never charge the same amount twice (fuel, top-ups); "Not a subscription" sets one aside.
`state.subscriptionNotes`, synced and in the backup. Tests over an invented statement: everything Budget calls
repeating and unbudgeted is in the list with the same rhythm; the yearly cost, the rise, the next charge and the
stopped one; a cancel-by date reaching the reminders a week ahead and not once set aside. Driven at 1280 and 390px: a
cancel-by date set on the demo household's list, and the reminder read back from notifications.


## 206. `[x]` Balance forecast by the day
PocketSmith's headline is an account's balance projected day by day, with each bill and pay landing on its date.
The 12-month forecast here is monthly and household-wide.

Do: for each everyday account, a 90-day balance line from today's balance, pay days and bills on their dates, and
the usual spending spread across the days. It warns when the lowest point falls below a buffer you set. It shows
on the account's detail page and as a Home card when a warning is due.

Done when: tests over an invented month land each bill and pay on its day; the warning shows in a driven run.

**Done (v3.180.0).** **The next 90 days** on an everyday account's detail page (`calc/dailyforecast.js`,
`components/dailyforecast.js`): today's balance (rolled forward from the last recorded one), then day by day — pay on the
rhythm it has landed in this account before (`state.incomeLog`, at its latest amount), the bills calendar's bills paid
from this account and the card repayments it usually makes, each on its day, and the account's day-to-day spending (its
last 90 days, bills left out) spread evenly. A line chart with the buffer dashed, the lowest point, what lands when, and
a "Warn me below" buffer (`account.buffer`). When the balance heads under it, Home shows a **Balance ahead** card
(`data-home-card="lowbal"`, arrangeable) that opens the account. Tests over an invented month: each pay, bill and card
repayment on its own day, today's events already in today's balance, the lowest point (the day before pay) and the first
day under the buffer, and no warning without a buffer. Driven at 1280 and 390px on the demo household: the forecast
drawn, a buffer set from the page, the warning there and on Home.


### Phase I — scenarios as sealed sandboxes (October 2026)

Asked for: "what if I buy an investment property and rent a new, more expensive house to live in?" — which the
scenarios can't express — and that scenarios stop reaching into the rest of the app. Today a scenario is spread over
four pages: the one picked on Plan changes Home's tiles, Income, Budget, the FI figures and the forecast; budget and
income lines carry per-scenario amounts edited on their own pages; and where the household lives today is stored
inside the "Current situation" scenario. The principle from here: **the household is the only truth, shown everywhere;
a scenario is a sandbox on Plan → Scenarios that reads the household and never writes to it**, except through one
explicit "Make it real". Built in one PR with 203–206, an item per commit pair, at the owner's request.

## 207. `[x]` Reality everywhere
Do: today's home costs (the Current situation's rent or loan, rates, insurance…) become ordinary Budget lines; no page
outside Plan → Scenarios reads the selected scenario (Home's tiles, Income, Budget, FI, the cash-flow forecast,
Benchmarks, search show the household as it is); per-scenario amounts on budget and income lines become changes inside
their scenario. Existing data converts on load.

Done when: an invented household with scenarios, per-scenario overrides and home rows converts with every scenario's
monthly figure unchanged (tests); picking a scenario on Plan changes nothing on Home or Cash flow (driven).

**Done (v3.172.0).** A scenario no longer reaches into the rest of the app. `calc/scenariochanges.js` keeps what a scenario
does differently in the scenario, `state.scenarioChanges[name]` — `{ kind: "amount", rowId, amount }` (a budget or income
row's amount there) and `{ kind: "home" }` (it lives elsewhere: its own home rows replace today's home lines) — and
`resolveSharedAmount` reads them first. On load, once (`state.scenarioModel = 2`), every row's `scenarioOverrides` becomes an
amount change in its scenario, today's home rows (the baseline's) become Budget lines marked `homeCost` under their own
ids (so logged rent stays linked; untouched $0 placeholders go), and every other scenario gets a "home" change; a baseline
that is itself buying keeps its rows. Every scenario calculation reads the household's lines through
`scenarioSharedItems(name)`. Home, Insights, Budget, Income, Benchmarks, the forecast, FI, search, the CSV export, the
first-run setup and the header read the household (`currentScenario()`), never the scenario picked on Plan; "Active on
Home" and "Set active" are gone. The per-row "Vary" on Budget and Income is replaced by **Changes from today** in each
scenario's block on Plan (a line, its amount there in the line's own frequency, remove with undo; add one from any budget
line or pay); today's block says it's the household and lists today's home lines with a link to Budget. Lean (Trim) and
the expenses CSV import write the new way. Tests: the invented sample household with per-scenario amounts on a line and a
salary converts with every scenario's monthly income, costs, net and 20-year net worth identical; converting twice is a
no-op; changes carry through rename, copy and delete. Driven at 1280 and 390px: picking another scenario on Plan leaves
Home's tiles and the header unchanged; a change to Groceries in Buy a house moves that card only.


## 208. `[x]` A scenario as a list of changes
Do: a scenario is the household plus changes, each from a chosen year: rent a new place ($/week); buy a home to live in
(the purchase calculator); buy an investment property — price, deposit, loan, rent per week, vacancy, management,
costs, growth, depreciation — as a hypothetical property in the shape of a real one, so the same rent, cost, interest,
depreciation and tax maths applies, in that scenario only; sell a property you own; invest instead; an income change;
a spending change. The projection runs the household with the scenario's changes.

Done when: "rent at $X/week + buy an investment property" on an invented household gives a monthly result and a tax
effect matching a hand-worked figure (tests); built and edited in the browser at 390 and 1280px.

**Done (v3.173.0).** A scenario is the household plus a list of changes, each from now or a later year
(`calc/scenariolegs.js`): **rent somewhere new** (today's home lines stop in that scenario), **buy an investment property**
(price, deposit, rate, interest-only or P&I, term, state, rent a week, weeks vacant, management %, costs, depreciation,
growth, owner), **a new cost or saving**, **sell a property you own** (its equity — less selling costs and, for an
investment property, capital gains tax on half the gain — becomes cash that year, and its rent, costs and loan stop), and
**a line costs a different amount** (207). The investment property is priced like a real one: rent less vacancy and
management, its costs and loan, and the tax effect — the year's result (rent less management, costs, interest,
depreciation) at the owner's marginal rate plus Medicare (shared evenly: the people's average); a loss comes back as a
refund. `scenarioTotals` adds a scenario's changes once they've all happened (and reports the cash needed at settlement);
`computeNetWorthSeries` adds them year by year — cash at settlement out of savings in the year bought, the property's
value and paid-down loan from then, rent and costs growing with inflation, the tax effect recomputed each year as the
loan's interest changes; a sold property drops out of equity and debt from its year. On Plan each change is a sentence
with its effect a month that opens into its form (the investment property's shows rent less costs and loan, the tax
effect, after tax and cash at settlement); "+ Rent somewhere new / Buy an investment property / A new cost or saving /
Sell a property you own" add them. A new scenario now starts as today (no changes, nothing bought); one lives elsewhere
only when it rents elsewhere, has its own home rows or turns on the purchase calculator, and only then shows its home
rows. Tests: a hand-worked investment property to the cent (interest $28,800, a $9,900 loss, $3,168 back at 32%, −$408.33
before tax, −$144.33 after), P&I, a purchase in year 3, and "rent a bigger place + buy an investment property" on an
invented household equal to the household's month less today's rent, less the new rent, plus the property after tax.
Driven at 1280 and 390px: a new "Rentvest" scenario with rent $780 a week and a $620,000 investment property; Home unchanged.


## 209. `[x]` Start from a question
Do: "What are you weighing?" — buy a home; buy an investment property and keep renting; rent somewhere else; upgrade
the home; invest instead; pay the loan down faster. Each asks four to six questions and fills sensible defaults (stamp
duty for the state, typical costs, a rent guess from price and yield), then opens the scenario.

Done when: each template produces a valid scenario (tests); one is driven start to finish on a phone.

**Done (v3.174.0).** "Add scenario" opens **What are you weighing?** (`calc/scenariotemplates.js`): buy a home to live in;
buy an investment property (staying put, or renting somewhere new); rent somewhere else; move to a bigger home (sell the
one you own and buy, or rent bigger); invest instead; pay the loan down faster. Each asks four to seven questions with
defaults from the household (its state; the rent an investment property would earn guessed at 4% of its price a year;
typical owning costs — rates, insurance, maintenance — from the price) and builds the scenario from the same changes and
calculators as by hand, then opens it. "Or start from today, blank" is still there. A new change kind, **pay a loan down
faster** (`extra`): each month's extra comes out of savings and into the loan at its rate, kept as equity up to what the
loan owes. Tests: each choice's defaults build a valid scenario, the rent guess, selling and buying for an owner and
renting bigger for a renter, and a built "buy a home" running through the engine (the loan and owning costs replace the
rent). Driven on a phone: Add scenario → Buy an investment property → $600,000 in VIC, rent somewhere new at $820 a week
→ the scenario appears open with both changes, and its card.


## 210. `[x]` Side by side
Do: each scenario against "stay as we are": cash needed at settlement against cash available; money left a month
before and after tax; the lowest cash gets; net worth in 5, 10 and 20 years; a stress test (rates +2%, a month vacant,
rent −10%); the year it overtakes staying put; a one-line verdict.

Done when: the figures match the projection for an invented household (tests); the comparison is driven at both widths.

**Done (v3.175.0).** **Side by side** under the scenario cards on Plan → Scenarios (`calc/compare.js`): a column per
scenario, "as we are" first, and rows for the cash needed at settlement (the purchase calculator's, an investment
property's, a lump sum invested) against the cash available, with how much short; what a month leaves before and after an
investment property's tax effect; the month under stress (purchase and investment-property loans and the household's own
investment loans 2 points dearer, an extra month vacant, rent down a tenth); the lowest cash gets over the projection; net
worth in 5, 10 and 20 years with the difference from staying put; and the year it's ahead of staying put for good (one
that's ahead for a stretch and falls back says so). Under the table, a one-line verdict per scenario, deal-breakers first
("…— but needs $41,930 more cash at settlement than there is"). Every figure is read off `scenarioTotals` and
`computeNetWorthSeries`. Tests: on the invented sample household plus a rentvest scenario, net worth at 5 and 20 years,
the lowest cash and the month after tax equal the projection's and the card's for every scenario; the verdict's wording.
Driven at 1280 and 390px after making the scenario from the question sheet; no sideways scroll on the page.


## 211. `[x]` Make it real
Do: when a scenario happens, one button shows exactly what it will add to the household (a rent line, the property
under Property with its loan, an income change) and applies it on confirm, with undo.

Done when: applying the investment-property scenario gives a household whose figures equal the scenario's (tests);
driven with undo.

**Done (v3.176.0).** **Make it real…** at the foot of each scenario on Plan → Scenarios (`calc/makereal.js`,
`components/makereal.js`): a sheet lists what will happen — today's home lines ended (the day before, not deleted, so
their payments stay linked), the new rent or the new home's costs and loan repayment added to Budget as where you live, a
home bought or an investment property added under Net worth → Property with its loan, rent, costs, management fee and
depreciation, a line's different amount made its amount, a new cost added — and what's left for later and why (a change
from a later year, a sale, extra repayments, investing instead). On confirm it's applied, the scenario removed if ticked,
with Undo. An investment property's tax effect in a scenario is now the owners' tax worked out in full with and without it
(`taxEffectFor` in `scenarioLegContext`, `computePersonTax`'s `extraIpResult`) rather than the marginal rate plus 2%, so the
Medicare levy surcharge and the brackets count — on the invented test household ($110k, no private cover, a $600k unit at
$600 a week) the refund goes from $264 to $356 a month, the surcharge the property's loss takes away. Tests: the plan's
wording, and made real, the household's month equals the scenario's within $5. Driven at 1280 and 390px: made a rentvest
scenario from the question sheet, made it real, undone.


## 212. `[x]` A scenario on its own page
Asked for after Phase I shipped: Plan → Scenarios held every scenario's controls in one long page, and each change
redrew the app.

Do: the scenario cards are the list; Edit opens the scenario on its own page with only what it changes — its changes,
the purchase / invest calculators, its home costs — and what it comes to against today. Edits go to a draft that
nothing else reads; Save writes it back and updates the rest once; Cancel drops it.

Done when: a draft is a copy that leaves the saved scenario alone until Save (tests); open, change, save and cancel are
driven, and the smoke script opens, changes and saves one.

**Done (v3.181.0).** The cards on Plan → Scenarios are the list (the long "Your home" section with every scenario's
controls is gone); each card's **Edit this scenario →** opens it on its own page (`page-scenario`, in no menu): a
sticky head with ← Scenarios, Cancel and Save; the scenario as it would be against today (a month after tax, cash at
settlement, net worth in 10 years, the verdict); and only its controls — changes, the purchase and invest
calculators, its home costs. Edits go to a draft (`calc/scenariodraft.js`: a copy under `Draft · <name>` in the same
maps, so every control works on it unchanged, kept out of `state.scenarios` and of the activity log); while the page
is open a change redraws only the page. Save writes the draft back and updates the cards, the comparison and the
projection once; Cancel (asking first if anything changed) drops it. A draft left behind — the page closed, the app
reloaded — waits, and its card says "Unsaved changes · Continue editing". Rename and delete carry it; drafts' loan rows
follow their calculator. Make it real moved into the card's ⋯ menu; a scenario made from "What are you weighing?"
opens straight in its editor. Tests: a draft leaves the saved scenario alone until Save, Cancel drops it, a rename
carries it, and its edits aren't logged as anyone's change. Driven at 1280 and 390px: open, change a change, the
purchase price and a home row, Save, edit again and Cancel; the smoke script opens one, changes it and saves.


### Phase J — scenarios, from what other planners do (November 2026)

Looked at ProjectionLab (milestones, compare mode), Boldin (the odds a plan works, a bad start), PocketSmith (scenarios
as layers on an account's forecast) and the Australian rentvesting calculators (CGT on sale, what a lender allows).

## 213. `[x]` The scenario against today, drawn as you edit
Do: the editor page draws the draft's net worth over 20 years against today's (dashed), redrawn on each change.

Done when: the line follows a change in a driven run, and the page stays quick (measured).

**Done (v3.182.0).** The editor page draws the draft's net worth over 20 years against today's (dashed), under its
three figures, redrawn with them on every change (`renderScenarioEditorChart` in components/scenarios.js; both series
in the projection's dollars). Driven at 1280 and 390px: a $3,000-a-month cost added and the draft's line drops below
today's; adding a change paints in ~190 ms at 4× CPU slowdown.


## 214. `[x]` Changes that happen when something is true
ProjectionLab's milestones: "buy when the deposit's there", not "in year 3".

Do: a change can start in a year, at an age, or when cash reaches an amount; the projection finds the year, and the
editor, the comparison and the list say which ("buys in year 4, when cash reaches $150,000").

Done when: tests put a cash-triggered purchase in the year the hand-worked cash first reaches it; one that never
does says so.

**Done (v3.183.0).** A change (rent, an investment property, a cost, extra repayments, a sale) starts **in a year**, **at an
age**, or — all but a sale — **when cash reaches** an amount (`when`, `whenAge`, `whenCash` on the change). An age becomes
its year in `scenarioLegChanges` (none known: it never starts). Cash is decided in `computeNetWorthSeries`: the change joins
the first year whose opening cash — cash, shares and offsets as "cash at settlement" counts them, followed beside the
portfolio, so super never pays a deposit — reaches the amount; `points.triggers[id]` says which year, or null. The change's
row says "— year 5" or "— cash doesn't reach it in 30 years"; Make it real leaves one waiting on cash or an age for later and
says why. Tests: the purchase lands in the first year the same household's cash starts at $150,000, identical to today
until then; $400,000 of super doesn't move it; a target never reached leaves it out; an age gives its year.
Driven at 1280 and 390px: an investment property set to "when cash reaches $250,000" starts in year 5.


## 215. `[x]` The odds it works, and a bad start
Boldin's chance of success; its market-risk explorer.

Do: the comparison gets, per scenario, how many runs of 10 keep cash above zero (returns that rise and fall, as the
projection's range), and the month and net worth after a bad first year (shares −20%, property −10%).

Done when: tests: a scenario with no slack fails more runs than one with plenty; a bad start lowers year 10.

**Done (v3.184.0).** Two rows in Side by side: **Cash lasts** — in how many runs of 10 the scenario's cash stays above zero
for 20 years, from 60 runs with returns rising and falling (`cashLastsOdds` in calc/outcomes.js, the projection's spread, one
seed for every scenario so they're measured on the same luck; filled in a scenario a tick after the table draws, so a click
never waits on it); and **After a bad first year** — net worth in 10 years against the usual with shares −20% and property
−10% in year 1 and the scenario's own return after (`badStartSeries`), and whether cash runs out. The verdict says "cash
runs out after a bad first year" when that's the deal-breaker. Tests: a household spending a little more than it earns
keeps its cash in fewer runs than one with slack (42 of 60 against 60), the same seed gives the same answer; a bad start
lowers year 10 by no more than the loss would have grown. Driven at 1280px: the table draws in ~12 ms, the odds after.


## 216. `[x]` Try a scenario on an account
PocketSmith's scenarios are layers on an account's daily forecast.

Do: the editor page can lay the draft over an everyday account's 90 days (206): settlement on a date, the new rent
or repayments, the property's rent and costs on their days — with the lowest point against the buffer.

Done when: tests land a scenario's settlement and first repayments on their days in an invented month; driven.

**Done (v3.185.0).** **Try it on an account** on a scenario's page (`calc/scenarioaccount.js`, `components/scenarioaccount.js`):
pick an everyday account and a settlement day, and its next 90 days (206) are drawn as they are (dashed) and with the
scenario laid over them from that day — a new rent or cost on its rhythm, an investment property's rent each week (less
vacancy and the manager) and its loan and costs each month, a home bought's repayments and costs, money invested each
month — with today's home bills stopping from the day it moves (bill events now carry their line's id), and the lowest
point against the account's buffer. The cash at settlement isn't taken from the account unless ticked ("Pay the $X at
settlement from this account") — a deposit usually comes from savings, and Side by side says whether there's enough.
Changes from a later year, an age or a cash target wait. Tests over an invented month: the old rent on 3 November and
gone from 3 December, the new rent and settlement on the 14th, the unit's rent a week later and its loan ($1,600, interest
only) and costs a month later, under the buffer from settlement; unticked, the settlement is reported, not taken.
Driven at 1280 and 390px on the demo household.


## 217. `[x]` Tax on a sale, and what a lender allows
The rentvesting calculators: CGT with the main-residence exemption; a lender's serviceability buffer.

Do: selling in a scenario works out CGT with the owners' tax in full (the discount after a year, nothing on the home
lived in, a former home rented out exempt for up to six years); the comparison says whether a lender would likely
lend each purchase (repayments at the rate plus 3 points against income after living costs).

Done when: tests on hand-worked sales (an IP, the home, a former home rented four years and eight years) and on a
loan that passes at the rate but fails with the buffer.

**Done (v3.186.0).** `calc/salecgt.js`. **Selling in a scenario** now works out CGT as the rentvesting calculators do: the gain
(sale less selling costs less the cost base), halved when held over a year, at the owners' tax in full (`taxEffectFor`, the
sole owner or shared evenly); nothing on the home; a former home rented out exempt if sold within six years of moving out,
past that taxed for the share of time owned beyond the six years. The sale change asks how it was used ("As its kind says",
never, our home throughout, our home then rented out + the move-out date). An estimate, said on the form: the cost base
resetting to market value when first rented isn't applied. **A lender would likely** (Side by side): every loan — the new
purchase or investment property and the household's own — at its rate plus 3 points, principal and interest, against
take-home pay plus 80% of rents less living costs (the scenario's budget without loan lines, its own home's costs, the
properties' costs); "Lend — $X a month to spare" or "Say no — $X a month short", and a no goes into the verdict. Tests
(hand-worked): an IP sold after ten years ($280,000 gain → $140,000 → $54,600 at 39%), the home (nothing), a former home
four years away (nothing) and eight years away (731 of 3,653 days → $10,925.98); a $600,000 loan passing at 6% but $327.74
short at 9%; in the engine the same property pays the CGT as an investment and not as the home; a lender passes a modest
purchase and fails a large one. Driven at 1280 and 390px.


### Phase K — the scenario page, easier to use (November 2026)

From driving the editor at both widths, and the household's own ask: calculators of their own, which a scenario opens.

## 218. `[x]` Results beside the controls
Do: on a desktop the editor is two columns — the controls, and the results (figures, chart, the account) held in view
beside them; on a phone the two figures that matter stay in a strip, the rest folded under it.

Done when: driven at 1280px (the results stay in view while the controls scroll) and 390px.

**Done (v3.187.0).** The editor is two columns on a desktop: the controls, and beside them the results (the three
figures, then the verdict, the chart and "Try it on an account") held in view while the controls scroll
(`.sc-edit-layout` / `.sc-edit-aside`, sticky under the editor's head, which now sticks too). On a phone the results come
first: the figures, and the rest folded under "The verdict, the chart and an account" (`editorUi.moreOpen`, kept while the
page redraws; the charts draw when it opens). Driven at 1280px (the column stays in view scrolled down the controls)
and 390px.


## 219. `[x]` Save where your thumb is, and never lose a draft
Do: on a phone, Save and Cancel sit in a bar at the bottom; leaving with unsaved changes (a tab, the back button, closing
the app) asks first; Ctrl/⌘+S saves and Esc cancels on a desktop.

Done when: driven: a tab tapped with unsaved changes asks; the shortcuts work.

**Done (v3.188.0).** On a phone, Save and Cancel (and "Unsaved changes") sit in a bar just above the tab bar
(`.sc-savebar`; the quick-add button steps aside on this page). Leaving a scenario with unsaved changes — a tab, a menu, the
back button — asks first (`setLeaveGuard` in nav.js; the Calculators page excepted, it's part of editing); leaving keeps the
draft for later, staying puts the address back. Closing or reloading the app gets the browser's own warning. On a desktop
Ctrl/⌘+S saves (the field being typed in lands first) and Esc cancels when no field or sheet has it. Driven at 390 and
1280px: the bar above the tabs, a tab tapped with unsaved changes asking (stay, then leave with the draft kept), Ctrl+S
saving, Esc closing.


## 220. `[x]` Calculators
Do: a Calculators page in the avatar menu — stamp duty, LMI, loan repayments and what you could borrow — and the
scenario's purchase and invest calculators open there from the editor, which shows just their results with "Change in
the calculator"; Done comes back.

Done when: tests on the borrowing-power arithmetic; driven: a scenario's purchase changed in the calculator shows in
the editor.

**Done (v3.189.0).** **Calculators** — a page in the avatar menu (`page-calc`, `components/calculators.js`, `calc/calculators.js`):
stamp duty (with a first home buyer's saving), LMI (and the deposit that avoids it), a loan's repayments (monthly,
fortnightly, interest over the term) and what a lender might lend (the repayment run backwards at the rate plus 3, from
the household's own take-home and budget). On a scenario's page, buying or investing is now a summary — price, deposit,
loan, repayments, stamp duty, LMI, cash at settlement, or what's invested — with "Change in the calculator", which opens
the Calculators page working on that scenario's draft (its purchase and invest calculators drawn there by
`renderCalcScenario`, every control as before); Done comes back. Tests: the stamp duty and LMI are the purchase
calculator's, $600,000 at 6% over 30 years is $3,597.30 a month, and $4,827.74 spare borrows $600,000 at 9%. Driven at
1280 and 390px: a scenario's price changed in the calculator shows in its summary, unsaved; the tools on their own.


## 221. `[x]` Adding a change
Do: one "+ Add a change" opens a sheet of the kinds with a sentence each; a scenario with no changes offers three to
start from.

Done when: driven at 390px.

**Done (v3.190.0).** The five "+ …" buttons are one **+ Add a change**, opening a sheet of the kinds with what each is for
(`addChangeSheetHtml`; a kind that can't apply yet — a sale with no property, extra repayments with no loan — is shown
off, with why). Its buttons are ordinary `[data-sc-new]`, so the handler that adds a change adds it; the sheet closes.
A scenario with no changes offers three starters (rent somewhere new, an investment property, a new cost). Toasts sit
above the phone's save bar on this page. Driven at 390px: a blank scenario opens with the starters; the sheet adds an
investment property and closes.


## 222. `[x]` What changed since you opened it
Do: the editor's figures read saved → now; the chart adds the saved scenario faintly; a changed field is marked, and each
change can go back to as saved.

Done when: tests on reset; driven.

**Done (v3.191.0).** While editing, the page measures against the scenario as saved too: each figure adds "saved: $X"
once it differs, the chart adds the saved scenario (dashed) beside today's and the draft, a change reads **New** or
**Changed** with **Take out** / **Back to saved**, a changed field carries a dot, and the buying or investing summary says
Changed with its own Back to saved (`changeStatus`, `changedFields`, `resetChange`, `buyInvestChanged`, `resetBuyInvest`
in calc/scenariodraft.js). Tests: a change's status and fields, a changed one put back, a new one taken out, buying put
back, the draft then equal to saved. Driven at 1280px: a saved cost's amount changed (badge, dot, the saved figures, three
lines), then back to saved ("No changes yet").


## 223. `[x]` A timeline of when things happen
Do: above the chart, each change at its year — bought when cash reaches it, sold in year 2, retire at 58.

Done when: render test; driven with a cash trigger.

**Done (v3.192.0).** Above the chart, a strip of each change at the year it lands (`calc/scenariotimeline.js`): as set,
at an age (from today's), or when cash reaches an amount (the year the projection found — "Not within 30 years" last
when it never does), with buying or investing now and retiring at an age. With it, **cash at settlement** on the page and
in Side by side counts only what's bought now: an investment property waiting for cash, a later year or an age is paid
for then, from what's there then. Tests: the order and years (a cash trigger's, an age's, a year's, the unreached last);
settlement leaves out a property bought later. Driven at 1280 and 390px with "when cash reaches $250,000".


## 224. `[x]` Forms that explain themselves
Do: an investment property's fields grouped (price and loan, rent, costs and tax, more), its figures first; plain hints
on the harder fields; values out of the usual range flagged, not refused.

Done when: render test; driven at 390px.

**Done (v3.193.0).** An investment property's form leads with its figures, then groups its fields — Price and loan, Rent,
Costs and tax — with growth, owner and when it's bought folded under "More" (open when one of those is set or changed).
Harder fields carry a plain hint (the deposit in dollars and the LMI line, rent as a gross yield, typical vacancy and
management, what depreciation is and what it usually comes to, what counts as cash for a trigger, selling costs) and a
value outside the usual (a deposit under 5%, an interest rate under 1% or over 15%, a yield under 1.5% or over 10%, more
than 12 weeks vacant…) is flagged "unusual — check it", never refused (`HINTS` / `ODD` in components/scenariochanges.js,
for every change's fields). "When" reads In a set year / At an age / When cash reaches…, with "Which year". Driven at
390px: a 2% deposit flagged, the groups and hints shown.


## 225. `[x]` The scenario's own header
Do: renamed in place; a note on why you're looking at it (on its card too); "lives somewhere else" said in the header
with what it costs, not as a change you can't edit.

Done when: driven: a rename while editing keeps the draft; the note shows on the card.

**Done (v3.194.0).** The scenario's page has its own header: the name renamed in place (`renameScenarioTo`, which the
old prompt now goes through too — the draft, its changes and its note go with it, and the page keeps editing it);
under the pinned head, a note on why you're looking at it (`state.scenarioNotes`, synced, kept as typed, shown on its
card) and, for a scenario that lives elsewhere, what living there costs a month — instead of the "Lives somewhere else"
row that couldn't be edited. Driven at 1280 and 390px: renamed mid-edit with the draft kept, a note written and read
back on the card after Save.


### Phase L — checked against real data, and money that moves on its own (November 2026)

## 226. `[x]` The scenario work, checked against a real household
Everything since 207 was built on invented and demo households.

Do: load a real backup outside the repo; check the scenarios (sandboxing, Make it real, triggers, the odds, CGT on a sale,
the lender check, Calculators) and how fast Plan → Scenarios is on it; fix what's wrong — reported without figures.

Done when: each finding is fixed or listed with why not; timings on the real data recorded (no figures from it).

**Done (v3.195.0).** Checked against a real household's backup, in a scratch directory (no figures here): the move to
sealed scenarios (v3.172.0) and everything since leave every scenario's month, net worth today and in 5, 10 and 20
years exactly where the app before it put them. One regression found and fixed: after today's home moved into Budget
(`homeCost` lines), the household's own "Home cost / mo" and Benchmarks' housing read $0 — `scenarioTotals` now counts
those lines as the home's cost (the total is unchanged); `tests/scenariochanges.test.js` pins it. Every page, the
editor of each scenario, Side by side, the Make it real plan and the Calculators showed no NaN, undefined or console
error. Speed on that household: a scenario change redraws in about 20ms (90ms at 4× CPU slowdown), Side by side about
10ms (40ms).


## 227. `[x]` Combine scenarios
Do: a scenario can include others ("Rentvest" + "Second car"): their changes counted together, without copying, on the
card, the comparison, the projection and an account.

Done when: tests: a combination equals the same changes made by hand; a change to an included scenario flows through.

**Done (v3.199.0).** A change of kind `include` ("Include another scenario" in + Add a change) counts another
scenario's changes with this one's — read from where they live (`effectiveChanges`, calc/scenariochanges.js), so
editing the included scenario changes this. Its own come first and win where both say something about the same
line, assumptions or retirement; each included scenario counts once however it's reached, a loop stops, and what's
set up outside the list of changes (its own home rows, a home bought in the calculators) stays with it — the row
says so. The card, Side by side (the lender check included), the projection, the timeline, an account and Make it
real all read through it; renaming an included scenario follows it, deleting it takes the include out.
`tests/scenariocombine.test.js`: a combination equals the same changes made by hand (month, 20 years, lender), and
an edit to an included scenario flows through. Driven at 1280 and 390px.


## 228. `[x]` A former home's market value when first rented
Do: selling a former home asks for its value when it was first rented out and uses it as the cost base where the rules
do (the home first used to earn income), instead of the original cost.

Done when: hand-worked tests with and without it.

**Done (v3.197.0).** A sale change for a former home ("Our home, then rented out") asks for its value when first
rented. Past the six years, `saleCgt` takes it as the cost (the home first used to earn income) and counts the time
owned — for the taxed share and the year for the discount — from moving out, and says so (`marketValue`); left
empty, the original cost over all the years owned, as before. `tests/salecgt.test.js` has both worked by hand, and
a scenario's net worth with and without it. Driven: the field appears for a former home, saves in the draft and
moves the 10-year figure.


## 229. `[x]` The lender check's living-cost floor
Do: lenders take the higher of declared living costs and their own benchmark for the household (HEM-like, by income and
dependants); the check does too, and says which it used.

Done when: tests: a frugal household is assessed at the floor; a big spender at their own figure.

**Done (v3.198.0).** `livingFloor` (calc/salecgt.js) — a benchmark of the kind lenders use, by one adult or two,
dependants and take-home (an approximation, not HEM's licensed tables) — and `assessedLiving`, the higher of it and
the household's own figure. Side by side's lender check uses it for the household's living costs (a property's
running costs come on top either way) and says when it's at the floor; the Calculators' "What a lender might lend"
asks for adults and dependants (`state.dependants`, kept) and says which figure it used. Tests: the floor worked by
hand, a frugal household assessed at the floor and a big spender at their own figure, in the calculator's arithmetic
and in Side by side's check. Driven: the calculator with a low living-cost figure and two dependants.


## 230. `[x]` The scenario editor's wiring in its own module
Do: the editor's, the calculators' and the comparison's event wiring move out of app.js into their own module, as the
pages' render code already did — nothing a person sees changes.

Done when: smoke and drives unchanged; app.js shorter by the moved lines.

**Done (v3.200.0).** `components/scenariowiring.js` — the event wiring for a scenario's changes, the "start from a
question" sheet, a scenario on its own page (draft, Save / Cancel, the leave guard, "+ Add a change", the Calculators
round trip) and Make it real, moved out of app.js as it was (about 280 lines). app.js calls `wireScenarioEditor()`
where that code sat, so listeners are added in the same order; it hands over the four helpers that stay in app.js
(`pushActiveOverlay`, `requestCloseActiveOverlay`, `withUndo`, `renderAll`) and gets back the three it still calls.
Moved mechanically (acorn: the moved statements' free names became the module's imports or those four), with the
imports nothing else used dropped from app.js. No visible change: the tests, the smoke run, and the same drive (a
scenario from a question, a change, Save, Make it real, the Calculators and back) against the commit before it.


## 231. `[x]` Automatic repayments and transfers, confirmed on the day
Asked for: a loan repaid by direct debit from one account to another, confirmed on the day it should happen.

Do: a loan or any account can have an automatic payment (from, to, amount, how often, the day); on the day the bell and
Home ask "paid?" — Yes records the transfer, a different amount records that (and can be the amount from now on, for a
rate change), Skipped records nothing; until then it shows on the bills calendar and an account's 90 days.

Done when: tests on the days it falls due and on each answer; driven: confirmed on the day, an amount changed for good.

**Done (v3.196.0).** `calc/autopay.js`: `state.autoPayments` — from, to, amount, how often, a day it comes out
(the rhythm) and, optionally, the Budget line it stands for. Set up on any account's card (Net worth → Accounts →
"+ Add an automatic payment"; a loan or card starts as the "to", anything else as the "from"). On the day — and for a
month after, until answered, never for days before it was set up — Home's "Did these go through?" card and the bell
ask: **Yes** records the transfer (tagged `autoPay`), **A different amount** records that and, ticked, makes it the
amount from now on (a rate change), **It didn't** records nothing; each has Undo. A transfer between the same two
accounts within three days (a statement import) answers it on its own. The bills calendar shows it (ticked once
paid, outlined until), and an everyday account's 90 days count it out of one account and into the other — in place
of its Budget line, so nothing's counted twice. Account renames walk both ends. `tests/autopay.test.js` covers the
days it falls due and each answer. Driven at 1280 and 390px: set up on the loan's card, asked on Home and in the bell
on the day, a different amount recorded and kept for good, the calendar ticked.


### Phase M — engineering practice (November 2026)

Guardrails that catch whole kinds of bug before anyone opens a page, and a structure that stays fast as the app grows.
One pull request per item, in this order: the cheap checks first, then the tests that make the big refactors safe, then
the refactors. Nothing here changes what anyone sees, except speed. The app stays a static site with no runtime
dependencies and no build step: anything installed is a dev-only check, run in CI.

## 232. `[x]` Lint and type-check, with no build step
Do: ESLint (no-undef, no-unused-vars, import checks), `tsc --checkJs --noEmit` over `src/` with JSDoc types where
inference needs them, stylelint over `src/styles/` (no `!important`, no broad element selectors in components) — all
dev-only, run by `npm run check` and in CI's checks workflow. Fix what they find.

Done when: `npm run check` passes and CI runs it on every PR; a deliberately undefined name or wrong import fails it.

**Done (v3.201.0).** `npm run check` — ESLint (`eslint.config.js`: undefined names, unused imports and variables, code
that can't run), TypeScript's checker over JSDoc (`jsconfig.json`: `src/calc/`, `state.js`, `constants.js` — the maths;
components wait for 237, when their DOM code is small enough to type) and stylelint (`stylelint.config.js`: unknown
properties, units and selectors, broken syntax). Dev-only, pinned in `devDependencies` with a lockfile; `npm test`
still needs nothing installed. CI's checks workflow runs it as `lint`. What it found, fixed: a CSS comment closed
early in dashboard.css, which silently dropped the ≤380px rule for Home's figure tiles; 60-odd unused imports;
names declared twice in one function; a duplicate key; useless escapes; two invisible characters in regular
expressions written as escapes. No undefined names in the app. `!important` is still allowed until 238. Checked: a
deliberately undefined name and a misnamed import each fail it.


## 233. `[x]` Releases on merge, and the browser locked down
Do: a workflow that, on a merge to main, bumps the version from the PR (minor for features, patch for fixes — a label or
the commit titles), runs `npm run stamp`, commits and tags — so no hand-written bump commits and no unpushed tags. A
Content-Security-Policy `<meta>` (self, the price file, Dropbox, the font host); a lint rule that every `innerHTML` built
from data goes through `escapeAttr`/`escapeHtml`; an app error log kept locally and shown in Settings.

Done when: a merged PR produces a tagged, stamped release with no manual step; the CSP blocks an injected inline script
in a test page; the error log records a thrown error.

**Done (v3.202.0).** Releases: `.github/workflows/release.yml` + `scripts/release.mjs` — after a merge to main, a
`release: minor/patch/none` label (else: nothing shipped → none, all "Fix …" commits → patch, otherwise minor) picks
the release; the workflow bumps, stamps, tests, commits `Bump version to …` and pushes it with its tag, then asks
Pages to rebuild. This PR is its first run — it releases itself as v3.202.0. CSP: a `<meta>` in index.html, inline
scripts by hash (`npm run stamp` rehashes), network only to the services the app names; driven: every page loads
with no violation, an injected inline script is blocked. Escaping: ESLint rule `local/no-unescaped-text` (row
fields joined into markup raw) with its own self-test — nothing a person types reached HTML unescaped. Error log:
`lib/errorlog.js`, imported first; Settings → Keeping your data safe lists the device's errors with Copy and Clear;
driven with a thrown error and a rejected promise. CLAUDE.md's version rule now says: label the PR, never bump by hand.

## 234. `[x]` Journeys and a speed budget in CI
Do: Playwright journey tests on invented data — log a bill and confirm it, save a transfer with balances (and Undo),
answer an automatic payment, edit and save a scenario, Make it real, import a CSV and a PDF — run in CI beside the smoke
script; coverage reporting for `npm test`; a speed budget: a full render and each journey's slowest step on a large
invented household, failing past a set time at 4× CPU slowdown.

Done when: the journeys pass in CI; reverting v3.200.2's transfer fix fails the speed budget.

**Done (v3.203.1).** `scripts/journeys.mjs` (CI job `journeys`): six journeys at 390px on the sample household with
the date fixed — bills confirmed, a transfer with balances and Undo, an automatic payment answered with a new amount
kept, a scenario edited and saved (its card moves; no bottom tabs while editing; Make it real shows its plan), a CSV
and a PDF statement imported (both invented, `scripts/journeys/fixtures.mjs`; the PDF written by hand). Speed budget
on the sample household's spending copied six times back (about 3,200 transactions) at 4× CPU: startup, a transfer
and a scenario change against limits about twice today's times, and a transfer as a share of a full redraw in the
same run — about half today, 99–112% with v3.200.2's fix reverted, so the revert fails it (checked). `npm run
coverage` in CI's tests job, totals in the summary: `calc/` 97% of lines, `src/` 75%. Found on the way: on that
household a transfer still costs about half a full redraw — the notification count and Home — which is 236's to fix.

## 235. `[x]` State changed through actions; accounts by id
Split into three PRs (each its own review), in this order:

### 235a. `[x]` Migrations as numbered, tested steps
Do: `migrateState`'s 450 lines as an ordered list of numbered steps (`MIGRATION_STEPS`, each `{ n, name, run }`), the
same code in the same order — every step idempotent and run on every load, as now.
Done when: every step has a test from the shape before it; running all of them twice equals once; the output is
identical to the old `migrateState` on the sample household, an empty save and old-shape saves (checked outside the repo
on a real backup too).

**Done (v3.203.2).** `MIGRATION_STEPS` in `state.js`: `migrateState`'s blocks moved verbatim, in order, into 22 numbered,
named steps, each run on every load as before; `migrateState` runs them. `tests/migrations.test.js`: a test per step from
the shape before it (the file fails if a step has none), and every step run twice equals once. Checked outside the repo
with the same id sequence: the old and new `migrateState` give identical output on an empty save, the sample
household, an invented old-shape save (the single investment property, property assets, a portfolio-wide ownership
split, a lump-sum acquisition cost) and a real backup.

### 235b. `[x]` Accounts by id
Do: rows link accounts by id, names kept for display (a migration step); renames become a one-line change.
Done when: a rename reaches every row through its id (no list of arrays to remember at rename time); a deleted
account's rows still say its name; real data unchanged.

**Done (v3.204.0).** `calc/accountlinks.js`: every account link carries the account's id beside its name (rows'
`accountId`, transfers' and automatic payments' `fromId`/`toId`, a card's `autoPayFromId`, a rule's
`transferAccountId`; goals' `accountIds`, saved views' `filter.accountId`, month reviews' `statementsById`). The name
stays as the copy everything reads: `renameAccount` writes the new name onto every link by id; migration step 23
(`linkAllByName`) links what's written by name — an account picked from a list moves the link, a deleted account's
rows keep its name and an account re-added with it picks them back up. Chosen over rewriting every read to resolve
ids (about 180 reads in 35 files): the copy is always current, so reads stay as they are, and nothing is matched by
name at rename time. Tests: each link kind followed through a rename, an edit by name not undone by a later rename,
delete and re-add, step 23. Checked on a real backup outside the repo: all 558 transactions and 34 transfers linked,
every account's balance and every scenario's figures identical before and after. Driven: an account renamed letter by
letter on its card — transactions, budget lines and transfers follow.

### 235c. `[x]` State changed through actions
Do: every change to `state` goes through an action function that records what it touched (transactions, transfers,
accounts, a scenario…), which 236 uses to redraw only what reads it.
Done when: no component assigns into `state` directly (a lint rule).

**Done (v3.204.1), as a ratchet.** `commit(touched)` in state.js: saves and tells `onCommit` listeners which
top-level keys an edit touched (`["*"]` when it doesn't say). The flows that matter most say it now: transfers
(with what moving balances touches), automatic payments, saved views, Spending's edits, accounts (their editor,
balances, add and delete), categories, the year basis, budget grouping, the bank import and its undo, and every
scenario edit. `local/ratchet` (eslint-rules/ratchet.js, with ratchet.json): a file may not gain a bare `persist()`
or a direct write into `state`, and the baseline has to come down when the file's count does — 241 bare persists
became 207; 198 direct writes remain. Moving the rest is part of 236, view by view, as each view is made to redraw
on what it reads.

## 236. `[x]` Views that follow the data, drawn when seen
Two PRs:

### 236a. `[x]` Pages drawn when seen
Do: a full redraw (`renderAll`) draws the page on screen and what's on every page (the header, badges, sheets); every
other page is marked stale and drawn when it's opened. Startup draws one page.
Done when: startup and a full redraw draw one page (the speed budget's numbers drop); the smoke script, journeys and
screens are unchanged.

**Done (v3.205.0).** `lib/views.js`: the full redraw's 45 parts are views, each with the pages it draws into —
measured, by running each under a MutationObserver and recording which pages its writes landed in. `renderAll()`
keeps the data work (parts, derived rows) and draws the page on screen plus what's on every page; the rest are
stale until nav.js shows their page (`drawStale`). The transfer's own redraw goes through `redraw(names)` the same
way. Speed budget, large invented household at 4× CPU: startup about 3.0s → 1.4s, a full redraw about 1.5s → 0.9s,
saving a transfer about 1.0s → 0.4s. Smoke, journeys unchanged; driven: a transfer saved on Spending, then Accounts
and Home opened — each drawn with it.

### 236b. `[x]` Edits redraw what they touched
Do: each view declares what it reads; a commit redraws only the views that read what it touched, on the page that's
open, and marks the rest stale. Hand-written redraw lists (`refreshAfterTransfer`…) go; each view's edits move to
`commit(touched)` as it goes (235c's ratchet counts down).
Done when: a transfer, a scenario change and a budget edit redraw only what reads them; the speed budget's edit
numbers drop on a phone; smoke and journeys unchanged.

Done (v3.206.0): `defineView(name, pages, draw, reads)` — the keys of `state` each view reads (`["*"]` for the ones
that read everything: Home's figures, the reports, Tax); `onCommit(redrawTouched)` redraws the views reading what a
commit touched, on screen now, the rest when opened. A transfer touches `transfers` and, when it moved money,
`balances` — a key of its own, read by the views that show balances, so the Cash flow lists that read accounts for
their names stay put; the bills calendar is its own view. Gone: `refreshAfterTransfer`, the automatic payment's and a
transaction edit's lists, the scenario refresh after a change (the draft's editor and the projection still drawn
there). A budget line typed into leaves Home's cards and detail stale instead of redrawing them on every keystroke
(not a commit — that would redraw the list being typed into). The bell and the Checks badge are `later`: drawn once,
just after the edit. Speed budget, large invented household at 4× CPU: saving a transfer about 0.4s → 0.23s, about a
third of a full redraw (the journey's limit tightened from 90% to 60%); a scenario change unchanged at about 0.5s
(already only the editor). Smoke, journeys unchanged; driven: a transfer, a scenario saved and a budget amount typed,
then each other page opened — drawn with it, nothing left stale.

## 237. `app.js` down to a bootstrap
Split in two, one PR each.

### 237a. `[x]` Each page's wiring in its own module
Do: each page's event wiring in its own module (as the scenario editor's is, 230).
Done when: `app.js` is under 500 lines; no visible change (smoke, screens, journeys).

Done (v3.206.1): `app.js` 6,953 → about 320 lines — the theme, the overlay stack, the providers, the starting route,
then each page's `wire…()` in the order its listeners were always added, `renderAll()` and the first page. Twenty-three
modules took the rest (`components/*wiring.js`, `rows.js`, `redraw.js`, `overlays.js`, `notifpanel.js`, `updates.js`),
moved mechanically: a script read app.js's scopes (eslint-scope), moved each contiguous run of listeners into a
`wire…()` called where it was, moved functions by name, turned what moved code still needed from app.js into
`app.<name>` (`lib/appctx.js`, registered before any listener can fire) and imports between modules. Checked: ESLint
(`no-undef` sees a lost name), `tests/appctx.test.js` (an `app.<name>` nobody registered), smoke, journeys, a
click-and-type sweep of every view against main (the same), and every `addEventListener` recorded at startup on main
and the branch — the same 360 listeners in the same order with the same handlers.

### 237b. `[x]` Sections as a registry
Do: the dispatch-by-section-name helpers (`rerenderTableFor`, `getArrayForSection`, … in `components/rows.js`) become a
registry each page adds itself to; the overlay stack and the `app` context shrink as modules import what they need.
Done when: rows.js names no page's sections; `app.<name>` used only for what app.js must hold; no visible change.

Done (v3.206.2): `lib/sections.js` — each page registers its row kinds from its wiring module (`defineSection`: Cash
flow's income, Budget lines and add-by-category; Plan's `home:<scenario>`; a property's `propinc:` / `propexp:` /
`loan:`; Investments' assets, holdings and vehicles; Spending's transactions) with what rows.js used to know by name:
where the rows live, how the list redraws, whether it shows in the Budget, a new row's defaults and editor, and what
else an edit, an add or a removal redraws. Income's breakdown, "Record a pay change" and a line's scenario override
are row actions (`defineRowAction`), tried in the old order. rows.js names no section. The overlay stack moved to
`lib/overlaystack.js`, the theme to `lib/theme.js`, the pending spreadsheet imports into importwiring.js and the
scenario editor's actions to `scenarioActions` — so app.js holds nothing a module needs and `lib/appctx.js` is gone
(app.js 318 → 264 lines). The 237a split also lost line breaks between consecutive statements; restored. Checked:
the same 360 listeners at startup in the same order (two handlers' bodies changed, as meant), a script adding,
editing, discarding and deleting rows in every kind (income, a pay change, Budget lines by type and by category,
a property's income and costs, an asset, a holding, a vehicle, a transaction) giving the same results on main and
here, Back closing a row and the theme button the same, smoke, journeys and the sweep.

## 238. `[x]` CSS in explicit layers
Do: `@layer base, layout, components, pages, phone;` — every stylesheet in its layer, so which rule wins is declared,
not the result of `@import` order and specificity (the bills-to-confirm bug, v3.200.1). The phone floors in their own
layer; overrides that needed doubled selectors or `:where()` tricks simplified.

Done when: reordering the `@import` lines changes nothing (screens diff empty); the "import order is load-bearing"
warning leaves CLAUDE.md.

Done (v3.207.1): `styles.css` declares `@layer base, layout, components, pages, utilities, phone` (pages per file) and
imports each stylesheet into its layer; the phone floors moved to `phone.css`, the ⓘ's room in a section header to
`utilities.css`. Putting files in layers changes who wins wherever a rule in a later file had lost on specificity to
one in an earlier file: found by reading, in Chrome (DevTools protocol), every rule matching each of ~5,900 distinct
elements on main and listing the pairs the layer order would flip (`all:unset` and shorthands included) — about 20,
each fixed by moving the overriding rule after what it adjusts, deleting a declaration that never applied, or
stating a value that used to be inherited from a losing rule (the quick log amount's font and focus ring). Checked
by every element's full computed style against main: 200 views (every page and subtab, 390/1280px, light/dark), 64
open states (row editors, quick log, search, menus, the bell, money received, the scenario editor and its sheet, a
property being edited, an ⓘ open) and 50 views printed — all identical; with the `@import` lines reversed, identical
again. The base text-field floor's `!important` and the quick log's id trick became layer order.

## 239. `[x]` Documentation that stays short
Do: CLAUDE.md cut to an architecture overview and the rules that still need a person to remember them; the rest as
short decision records in `docs/decisions/` (no build step, scenarios as sandboxes, accounts by id, layers); gotchas the
guardrails above now catch, removed.

Done when: CLAUDE.md is under 150 lines and every decision it used to explain has a record.

Done (v3.207.1, with 238): CLAUDE.md 409 → 99 lines — the shape of the app, the rules that always apply, what to do
when adding something, the traps no check catches, and how to run and test. The why moved to fourteen records in
`docs/decisions/` (no build step, releases, local-first data and migrations, no real data, scenarios as sandboxes,
accounts by id, redraws, the bootstrap and sections, CSS layers, the design system, one place for each sum, sync and
receipts, testing, security); the module and feature map to `docs/architecture.md`. Gone: the warnings guardrails now
catch (a lost name after a move — `no-undef`; import order — layers). `tests/docs.test.js` keeps CLAUDE.md under 150
lines, its links resolving and every record indexed.


## 240. `[x]` Rent statements where you'd look for them
Do: a property manager's statement PDF dropped into the main import (Spending, the Statements folder, a shared file) is
recognised and opens that property's statement form filled in, as a payslip opens the payslip check; an investment
property's Overview tab shows its last statement and a "Log a statement" button; the + menu offers "Log a rent
statement".
Done when: the same PDF through any of those three doors lands in the filled form; with several investment properties
it asks which; a bank statement is never mistaken for one; driven.

Done (v3.208.0): `isAgentStatement` (rent in the money-in column and an agency fee or a "you received" line) routes a
statement from the main import to `components/rentstatement.js`, which opens the property's form on Income & costs,
filled; `propertyNamedIn` picks the property from its name in the text, else the only one, else a sheet asks. The
Overview tab shows the last statement with "Log a statement"; the + menu has "Log a rent statement" when there's an
investment property. Driven with a real statement (outside the repo): the import, the Overview and the + menu all land
in the form, filled and in view, at 390 and 1280px; two properties ask, and the chosen one gets it; an empty household
has no + entry. A `rentstatement` journey does it with an invented statement; a bank statement with Money In / Money
Out columns and rent is tested not to be taken for one.

## 241. `[x]` A property's financial year so far, actual
Do: under the plan's rental result on an investment property's Tax tab, the financial year so far as it actually went
— rent from statements and money received, costs from statements and payments logged against its lines, interest,
depreciation and borrowing costs worked out to today — beside the plan for the same days.
Done when: the figures reconcile with what's logged (statements, rent received, transactions); a past year shows the
whole year; nothing logged says how to start; driven.

Done (v3.209.0): `calc/propertyactuals.js` `propertyYearActual` — statements' rent, water recovered and fees, rent
received with no statement behind it, payments against the property's lines (and the bills its statements paid, and
household lines claimed against it) from 1 July to today; interest from the loans' rates and depreciation and
borrowing costs pro rata for the same days; the plan × the share of the year gone beside it. A finished year shows
the whole year; nothing logged says how to start. Tested on an invented property (statements and their payments
counted once, last year's left out); driven at 390 and 1280px, the columns aligned.

## 242. `[x]` The rental schedule from what's logged
Do: Tax → Returns' rental schedule shows, beside each return line, what's logged for the year — rent and agent fees
from statements and rent received, council rates, insurance, repairs and the rest from payments against the property's
cost lines (by the return line each maps to), interest, depreciation and borrowing costs worked out — and "Use logged
figures" fills them in as the year's actuals. Lines with nothing logged keep the plan and say so.
Done when: the logged figures reconcile with the year-so-far section and with what's logged; a typed figure still wins;
driven.

Done (v3.210.0): `rentalLogged` (calc/propertyactuals.js) — statements' rent → Rental income, water recovered → Other
rental-related income, fees → Agent fees; payments against the property's lines → their return line (`rentLineFor`);
bills a statement paid without a line → by their words; claimed household lines at their deductible share (now also
in the year-so-far section, which had counted them in full). Each schedule line shows "Logged $x (so far)"; "Use
logged figures" sets those lines' actuals in one undoable step; lines with nothing logged keep the plan. Tested
against the year-so-far totals; driven at 390 and 1280px (fill, the figures, Undo).

## 243. `[x]` Loans as the bank charged them
Do: a loan account's statement (an account of type Loan linked to a property's loan) is read as loan activity, not
spending: interest charges and fees are recorded on the loan, a drawdown sets when it settled, repayments are matched
to the transfers already logged, and the closing balance updates the loan. Interest wherever it's used — the
year-so-far section, the rental schedule, the debts report — is the bank's charges for the days they cover, worked out
only for the days after; no interest before the loan settled. When the bank's repayment differs from the worked-out
one, the loan offers to use it.
Done when: a loan statement imports with nothing landing as spending; the year so far and the schedule show the
charged interest and say how far it runs; undo removes it all; driven.

Done: `calc/loancharges.js` — `loanRowKind` / `splitLoanStatement` read a loan account's statement (interest charges
and fees onto `loan.charges`, a drawdown sets `settlementDate`, repayments stay in the review as transfers, already
recorded charges are skipped); `loanInterestCharged` is the charges for the days they cover (a month-end charge covers
its month) plus `loanInterestForWindow` — now never before settlement — for the rest, used by the year so far, the
rental schedule (and its logged figures: interest, fees by their words) and the debts report; `bankRepaymentOf` /
`bankRepaymentNudge` offer "Use the bank's" repayment on the loan. Migration step 24 gives every loan `charges`.
Tested; journey `loanstatement`; driven at 390 and 1280px (import, Undo, re-import, switching the account, the
loan's note and nudge, the year so far).

## 244. `[x]` One property ledger, and its Activity list
Do: every logged thing about a property — statements, rent received, bills against its lines, household lines claimed
against it, its loans' interest and fees — comes from one function (`propertyLedger`), each entry with its date,
amount, return line and source. The year so far, the rental schedule's logged figures and the reports add that list up
instead of each walking the stores themselves. An investment property gets an Activity tab listing it by date, with the
return line, a way to remove an entry or move a payment to another line, and a way to type a loan interest charge.
Done when: the year so far and the schedule reconcile because they read the same list; every entry can be found and
removed from the property; driven.

Done: `propertyLedger` / `ledgerCounts` / `removeLedgerRecord` (calc/propertyactuals.js); `propertyYearActual` and
`rentalLogged` are now sums over it (every existing test unchanged). Activity tab (components/propertyactivity.js) on
investment properties: records newest first with their return lines and shares, Remove (undoable), a payment moved to
another of the property's lines, "Type a loan interest charge". Driven at 390 and 1280px.

## 245. `[x]` Loan statements without setting up an account
Do: a statement with interest charges whose account isn't a linked loan asks "This looks like a loan statement — which
loan?"; picking one creates the Loan account linked to it (or links the one picked) and reads the statement as a loan's.
Done when: a loan statement imported with no loan account set up lands on the loan in one step; driven.

Done: `looksLikeLoanStatement` (interest charged, and 80%+ of rows loan activity — a card's purchases fail it);
the review asks "This looks like a loan statement — which loan?"; `loanAccountFor` (calc/accounts.js) finds or makes
the linked Loan account. Journey `loanguess`.

## 246. `[x]` A tax pack per property
Do: Reports gets a per-property tax pack for a financial year: each rental schedule line with its figure, where it came
from (logged, typed, worked out, the plan), how far the logged figures run and how many entries make them, printable and
as CSV for an accountant.
Done when: its totals equal the rental schedule's; prints and downloads; driven.

Done: `taxPackReport` (calc/taxpack.js), Reports → Tax and the year → Rental tax pack: per property, each schedule
line's figure for the return and where it came from (typed, the plan, worked out, the bank's charges to a date), beside
what's logged, how many entries and the latest; the total is the schedule's net. In the smoke views; driven.

## 247. `[x]` Where a month's savings come from
Do: the Home card's net savings opens a breakdown that adds up to it — regular money in by source, the budget, where you
live, each property's running costs and loan repayments, then the bonuses and refunds that make the yearly average. The
Income statement's Plan counts the property loan repayments (and its months show what was transferred to those loans),
so its planned "Kept" equals the Home card's. The Budget shows each investment property's loan repayments as a
read-only line in that property's group, so the Budget total is everything that comes off a month.
Done when: the breakdown's lines sum to the card; the Income statement's Plan "Kept" equals the card × months; the
Budget total equals the money out; benchmarks and the runway unchanged; driven.

Done: `savingsBreakdown(scenario)` (calc/engine.js) — scenarioTotals' parts, named, with any remainder as "This
scenario's changes", so they add up for every scenario (tested). Home → Net savings → "How it's worked out" opens it
(`savingsBreakdownHtml`, the Budget plan's statement layout) with links to where each line is changed. The Budget's
loan card moved into the list as a read-only group, one row per loan, counted in the Monthly total; the pointer line
and the bottom card are gone. The Income statement has an "Investment loan repayments" row: plan from each loan,
months from transfers into a loan-linked account (a transfer out of one isn't a repayment). Its Plan also now
resolves budget lines for the household's scenario and leaves out the property manager's fee, which the planned
rent is already net of — both were overstating planned spending. Struck: the Plan "Kept" isn't exactly the card × months —
the plan expects last year's tax refund and distributions (incomeTargets), Home this year's estimate; the report's note
says so. Benchmarks and the runway read sharedMonthly/homeMonthly/expensesMonthly, unchanged. Journey `savings`;
driven at 390 and 1280px.

## Phase N — scenarios that hold up (November 2026)

Found while running a real household's buy-or-wait question through Plan → Scenarios: a purchase looked
~$1,100/mo better than it was, rates typed into scenarios went stale after an RBA rise, and four things had to be
worked out by hand. One PR — the six change the same scenario figures and cards together.

## 248. `[x]` A deposit taken from an offset costs interest
Do: when a scenario's purchase (or an investment property it buys, or a one-off cost) is paid from cash, draw it in
the same order "Can we buy?" does — cash, own-savings offsets, borrowed money last — and count the interest the
drawn offsets stop saving as money out each month, and the tax back on the deductible part as once a year.
Done when: the scenario's normal month and the breakdown include it; "Can we buy?" and the scenario agree; tested.

Done: `calc/cashdraw.js` (moved from canbuy.js) — `drawFor`; `scenarioTotals` adds `cashOut`, `draw`,
`drawInterestMonthly`, `drawTaxBackYearly`; the savings breakdown names the offset's interest and the tax back.
"Can we buy?" counts the purchase only; a scenario also counts what its changes buy — they agree on a purchase alone.

## 249. `[x]` Rates that follow the RBA
Do: a scheduled job reads the RBA's cash rate decisions into a file on the site (like the price file); the app reads
it, says when the cash rate has moved, and offers to record the move on each variable loan. A scenario's purchase or
investment property can follow the cash rate (its rate is the cash rate plus a margin) instead of a typed rate.
Done when: a new decision shows once; recording it adds the rate change to the loans picked; a following scenario's
rate moves with the cash rate; the job fails loudly if the RBA's file changes shape; tested.

Done: `scripts/cashrate/fetch.mjs` + `cashrate.yml` (A2, falling back to F1.1; fails loudly), `rates/cash-rate.json`
starting at the 3 Nov 2026 decision; `calc/cashrate.js`; `state.cashRate` (migration 25, SKIP in the activity log);
the bell and a panel on Net worth → Property; "Moves with the RBA cash rate" on a purchase and an investment
property change. Journey `cashrate`. The RBA's CSV layout couldn't be fetched from the build session — the parser
was written to the published layout and tested on a copy of its shape; the first scheduled run confirms it.

## 250. `[x]` One-off costs in a scenario
Do: a change for a cost that happens once — moving, furniture, a second move — in a given month; it comes out of cash
then (drawn like a deposit) and shows on the card, not as a monthly cost.
Done when: the projection takes it in its year; the card and "cash needed" show it; tested.

Done: change kind `once` (`legsInYear` lump in its year; `legsMonthly` upfront), in the Add a change sheet.

## 251. `[x]` Changes in a given month
Do: a change starts in a month from now, not only at the start of a year; rent and costs can stop in a month; the
scenario's purchase can happen in a month from now — so "rent for six months, then buy" is one scenario.
Done when: the projection counts part-years; the editor sets months; tested.

Done: "In a set month" (`fromMonth`), "Until" (`untilMonth`) on rent and costs, "When you buy" (`buyMonth`) on the
purchase calculator; the projection counts shares of years and owns nothing before the purchase month.

## 252. `[x]` Break-even growth on a buying scenario
Do: a scenario that buys says what yearly price growth it needs to match the household over ten years.
Done when: the card shows it, found by the same projection the chart uses; within the speed budget; tested.

Done: `breakEvenGrowth` (calc/scenariostress.js; `homeGrowthPct` option on `computeNetWorthSeries`), on the card.

## 253. `[x]` Rate rises on the card
Do: each scenario card with a loan says what a normal month leaves at +0.5% and +1%, every variable loan included.
Done when: the card shows both; tested.

Done: `rateStress` (calc/scenariostress.js), on the card.

## 254. `[x]` Purchase costs as a broker quotes them
Do: LMI estimated by loan size as well as LVR (premiums rise with the loan), with a box for an actual quote that
replaces the estimate everywhere; NSW transfer duty and land registry fees at their 2026–27 figures; Victoria's
transfer fee worked out from the price (it isn't a flat fee) and its 2026–27 mortgage fee; the government fee rows
of a purchase follow its state and price until someone types their own figure.
Done when: a $1.3M NSW purchase at 88% matches a broker's funding summary to within a few hundred dollars (duty and
fees exactly); a quote typed in replaces the estimate in the calculator, the scenario and the projection; tested.

Done: `calcLMI` scales each LVR band by loan size (`LMI_SIZE_FACTORS`, calibrated at the top: within $30 of a broker's
$20,254 on $1,144,000 at 88%); `purchaseLMI` takes `cfg.lmiQuote` ("Your quote" in the calculator) over the estimate in
`recalcPurchase` and the projection. NSW 2026–27 duty ($52,787 at $1.3M, as the broker's) and fees ($182.73 each);
`governmentFee` — Victoria's transfer fee from the price, its mortgage fee $129.20; fee rows carry `fee` and follow
the state and price (migration 26 tags rows still at an old default; typing a figure makes the row the person's).
The cash needed for the broker's $1.3M case: $212,052 against the broker's $212,652 — the rest is their legal fees.

## 255. `[x]` One subscription however the bank names it
Do: payments filed to the same budget line that follow on from each other — the bank's description changed, it moved
from a direct debit to a card, someone renamed the transaction — are one subscription in Bills' list, with one cost a
year and one history; two that charge over the same months stay two (two services filed to one line).
Done when: a bill paid under three descriptions in a year shows once, its price rise included; two overlapping ones
on one line still show apart; a cancel-by date set under the old name stays; tested.

Done: `repeatingPayees(…, { mergeByLine })` joins payee groups filed mostly to one budget line when one starts no more
than 20 days before the other's last charge (calc/recurring.js `mergeFollowOns`); the joined one takes the newest name
and keeps every name (`keys`), so a note set under an old one still applies; it's steady when each name was. Bills'
Subscriptions uses it. Also: `lastRise` passes over a day with two charges (an adjustment beside a bill read as the
old price), and the list's Cancel by / Not a subscription row wraps at a phone's width instead of running off it.

## 256. `[x]` An emptied offset on a P&I loan slows the paydown; it isn't money out
Do: item 248 counted the interest an emptied offset stops saving as money out every month. On a principal-and-interest
loan the bank takes the same repayment either way — more of it goes to interest, less to the loan — so the month's cash
doesn't change; the loan just shrinks slower. Only an interest-only loan's repayment (its interest) rises. A scenario's
monthly figure counts the interest-only part; the P&I part is said beside it as "paid down $X a year slower"; the tax
back on the extra (deductible) interest stays once a year, either way.
Done when: a deposit from a P&I loan's offset leaves the month unchanged and says the slower paydown; from an
interest-only loan's offset it's money out; rate rises the same; tested.

Done: `drawFor` marks each draw `interestOnly` and splits the extra interest into `cashInterestYearly` and
`slowerPaydownYearly`; `scenarioTotals` takes only the cash part out of the month (`drawSlowerPaydownYearly` beside it);
the savings breakdown lists an interest-only loan's as a line and a P&I loan's as a note; `rateStress` adds the drawn
amount only for interest-only loans. "Can we buy?" still states the whole extra interest — it's what the purchase costs.

## 257. `[x]` What a scenario changes each month
Do: a scenario's page says, against the household as it is, what it adds each month and what goes — each line marked
fixed (a loan, rates, insurance, a lease), partly fixed (water, energy) or budgeted (maintenance, a new cost), with how
often it's actually paid — and the net extra spent; how much of a new loan's repayment is principal (kept, as equity)
and so what owning costs above renting; and what isn't in the month (an offset's loan paying down slower, tax back).
Its card says the net in one line that opens it. A maintenance figure under 0.5% of the home's value a year is flagged.
Done when: the lines add up to the difference in the scenario's spending; driven on the page and the card; tested.

Done: `scenarioMonthlyChange` (calc/scenariodiff.js) — its home's lines (the synced repayment as "Loan repayment"),
today's home lines gone when it lives elsewhere, budget lines it costs differently, its changes, an interest-only
offset's interest; "Other changes" takes any remainder so the lines always add up to the difference in
`expensesMonthly`. `costKind` reads fixed / partly fixed / budgeted from the name. The scenario page shows it under its
figures (`scenarioMonthlyChangeHtml`); its card says the net and opens the page at it.

## Code review and owner's notes — December 2026

From Muse's December 2026 code review of the repo, and from Luiz's notes of 5 December 2026. Two fixes
from that review already shipped and are not listed here: the Low Income Tax Offset (v3.390.0) and pay
stopping at retirement instead of all income (v3.391.0).

### From the code review

## 258. `[x]` Retirement modelling counts the wrong money
Do: `cashLastsOdds` (calc/outcomes.js) treats the whole investments balance as spendable cash, but the
portfolio also holds super (calc/engine.js) — split the cash bucket so super only counts from preservation
age. The retirement drawdown (calc/agepension.js) treats investment-property equity as cash it can draw on
and ignores rent — components/retirement.js passes `otherIncome: 0`. Feed net rent into the drawdown and
only count property equity when the property is sold.
Done when: a household whose wealth is mostly super and property shows lower odds than the same amount in
cash; the drawdown's income includes rent.

Implemented in the cash survival simulation and Retirement. The simulation checks monthly spendable
balances. Retirement uses current net rental cash flow until an active-scenario sale, adds that sale's
net proceeds once and keeps unsold rental equity in the Age Pension assets estimate. Regression tests
cover the preservation boundary, a cash gap before that boundary, and sale timing.

## 259. `[x]` HELP repayment income on the same basis in both modes
Do: in model mode the repayment income is gross plus any positive property share (calc/tax.js), leaving out
dividends, interest and capital gains that the year mode includes from the statements. Build it the same way
in both modes.
Done when: the same household repays the same HELP amount in model mode and in year mode.

Both estimates now start from taxable income with the existing super, rental loss and statement
add-backs. Recorded bank interest for the selected financial year feeds both views. A parity test
covers salary sacrifice, net rental loss, dividends, fund income, capital gains, interest and deductions.

## 260. `[x]` The projection agrees with the purchase calculator on LMI
Do: the purchase calculator capitalises LMI into the loan when asked (calc/property.js), but the projection
(calc/engine.js) never reads `lmiCapitalized` — so a capitalised LMI shows a smaller loan and more upfront
cash than the purchase page. Carry it into the projection's loan balance and upfront cash.
Done when: a capitalised-LMI purchase shows the same loan balance in the projection as on the purchase page.

The projection now reads opening debt and settlement cash from the purchase calculator. Repayments and
equity follow that debt, including when the purchase starts later or the projection tests a higher rate.

## 261. `[x]` The rate tables stay honest

Blank Super Guarantee settings use the financial year's ATO rate across estimates, payslips and tax-year
worksheets. Land-tax estimates show the assessment year, check date and official source for NSW, VIC and
QLD, with a reminder for newer assessments. Tests pin the general rates and thresholds, including the
NSW exemption at exactly $1,075,000.

## 262. `[x]` The remaining small tax corrections

The CGT discount uses a shared calendar eligibility date across sales and parcel reports. Tax estimates
apply the family Medicare levy reduction when enabled, using assessed taxable income and eligible child
counts. Excess concessional super is included in assessable income and its 15% non-refundable offset is
shown. Blank cap settings use the statutory cap for the selected year. Tests pin the three calculations.

## 263. `[x]` Automatic folder backup protection

Folder backups pause until a protection choice is made. Encrypted backups use the existing JSON and
attachment archive formats. Their passphrase is held in memory while the tab is unlocked. Plain
folder backups require an explicit confirmation and show their protection status. Older backups use
the same restore flow. The browser journey verifies both modes and restores an encrypted folder copy
with the original attachments.

## 264. `[x]` Small hardening fixes

Device passcodes use salted PBKDF2 and Web Crypto verification. Old passcodes upgrade after a
successful unlock. Pending shared files expire after seven days, with an initial grace period for
files already waiting. The welcome page restricts scripts with a Content Security Policy, and
`escapeAttr` covers all five HTML special characters. Safekeeping explains that Dropbox keeps
connection credentials in unencrypted browser storage to persist the connection across restarts.

## 265. `[x]` Document how the local store is protected

Safekeeping explains that the passcode locks the app screen and household data in browser storage remains
unencrypted. Passphrases protect encrypted backups and synced copies. Encrypting the local store is deferred.

## 266. `[x]` Recovery for a damaged or full local store

An unreadable household or failed upgrade opens recovery before normal startup. Restore a backup or a Dropbox
copy, or explicitly start an empty household. The original stays in place until the user confirms recovery and the
replacement saves. Recovery keeps a copy of the original and pauses automatic sync so the restored and cloud
copies can be compared when sync is re-enabled. A failed save keeps the last saved copy and offers to download
in-memory changes and retry. Browser journeys cover a damaged load, a failed upgrade, and a full browser store.

## 267. `[x]` Faster ledger edits and safer saves across tabs

Ledger typing validates immediately and commits one batch after a pause or when leaving the field.
Navigation, reload and closing the editor flush valid edits. The editing row stays in place while
other views update through the commit. The bare saves allowed by the lint rule fall by one.

The tab conflict banner offers a three-way review. Changes to different fields combine, and fields
changed in both tabs require a choice. If the app cannot identify the shared starting copy, the current
tab's edits can be downloaded and the saved household can be reloaded. Browser journeys cover large
household typing, immediate reload, conflicting and independent edits, and a full browser store.

## 268. `[x]` One shared number/date parser for every import
Do: every import parses numbers and dates its own way, and each has a quiet failure: a decimal-comma amount
reads 100× wrong in bank imports, "12.3.4" truncates to 12.3, row imports flip an accounting negative
`(45.20)` to +45.20, broker trades always read DD/MM so a US file swaps month and day, an unclosed quote
swallows the rest of a CSV, PDF statements drop whole-dollar amounts and payslips need cents. Build one
parser and use it everywhere. CSV exports need the same care: a cell starting with `=` or `+` opens as a
formula in a spreadsheet.
Done when: the same file parses identically in every import; a round-tripped export reads back; a
`=SUM(...)` cell opens as text.

## 269. `[x]` The remaining import rough edges — shipped v3.416.0
Bank, broker and row imports detect semicolon and tab separators and explain when the file's encoding was
guessed. Confident near-duplicate rows can be reviewed during import. When a PDF statement omits the year
from dates and the preview inferred one year for those rows, the preview shows the year and lets the user
change it. Date-styled Excel serials read as dates, with workbook tests covering the import. [PR #605](https://github.com/luizfds/wealth-planner/pull/605)

## 270. `[x]` Accessibility follow-ups
The app has a native main landmark and ledger dialogs that keep keyboard focus inside and return it to
the opener. Transaction rows have visible Edit, Split or Merge, and Delete actions alongside swipe.
Today names urgent items in its navigation control and the Needs you heading and rows.

## 271. `[x]` Tests that would catch a wrong table
Independent expected amounts exercise the NSW and Victorian general stamp-duty schedules and first-home
thresholds. AI summaries, retirement, net-worth history, event budgets, split purchases and the rental tax pack
have dedicated tests. The suite also checks crypto quote mapping, Dropbox conflicts and expiry, receipt
references, PDF statements decoded from bytes and Excel workbooks with shared strings and multiple sheets.

## 272. `[x]` Untangle the calc layer's coupling
PR #604 removed the scenario/state cycle and split the Money page into eight modules. Bills and automatic
payments now share calendar helpers, receipts and backups share byte conversion, and Reports owns year-end
printing. Household loading and saving use purchase payment and receipt helpers that operate on the supplied
copy. Merchant naming supplies keys to import rules through a one-way dependency.

PR #609 separated household state from loading, archiving and receipt storage in v3.416.3.
The final refactor puts renderers in their view modules and routes notification actions through app setup.
The redraw coordinator can refresh views without importing their edit handlers. The static import graph
under `src/` has no circular dependencies.

### From Luiz, 5 December 2026

## 273. `[x]` The addflow wizard for the forms that still use the plain form
Do: adding something one question at a time already exists (calc/addflow.js, components/addflow.js) for a
person, a budget line, an account, a holding and a property — one question a screen, Skip on what can wait,
a check screen at the end. The forms still added through the plain floating-label form are the income line,
a standalone loan, a property cost, a tax-year record, a scenario change, a goal, a transfer, an
auto-payment, a subscription and a life event. Bring them into the wizard a flow at a time, starting with
the income line (person, type, amount, frequency, super, sacrifice — the fields people trip over), then a
standalone loan and a property cost. Open question, not a commitment: a chat-like variant with set options
to choose — try it on one flow and judge whether it reads well.
Done when: adding an income line, a standalone loan and a property cost each asks one question at a time like adding a budget line does.

## 274. `[x]` Catch up asks about card bills too
Do: Catch up only offers bills paid from an account — a bill on a card is excluded by design (calc/bills.js,
`billsToConfirm`), on the grounds it arrives with the card's statement. Offer card bills in Catch up as
well: confirming one logs a transaction on the card, linked to the budget line, so the card balance and the
month's repayment forecast include it. The bank import already flags a hand-logged payment when the
statement brings the same one in.
Done when: a card bill confirmed in Catch up shows on the card and in the month's repayment.

## 275. `[x]` The manager's fee is a transaction, not just a computed line
Do: logging a property manager's statement writes the bills paid from rent as transactions on the
property's cost lines (calc/agentstatement.js), but the manager's fee is only a computed line — it shrinks
the net rent paid to you and never appears as a transaction, nor in the tax-year rental schedule's
agent-fees line (calc/taxyear.js matches deductions from budget lines by name). Log the fee as a transaction
against the property's cost line when a statement is logged, and reconcile the rent entry so the fee isn't
counted twice.
Done when: a logged statement's fee shows as a transaction on the property and in the rental schedule; a
short month's rent explains itself.

## 276. `[x]` Wages and rent, predicted
Do: a payslip can be imported and a manager's statement can be logged, but nothing predicts what should
have been paid. The plan already knows the expected take-home (the synthetic net income in calc/engine.js)
and the property page already shows expected against actual rent. When a pay or rent is due, offer the
expected amount in the received form and flag it when the actual differs.
Done when: logging a pay offers the expected take-home; a short rent month names the reason from the
statement.

## 277. `[x]` M1 — Projections never add future super contributions
Do: High — the projection in `src/calc/engine.js` only compounds today's super balance (`superBalance`, lines 305/449) and has no `superNet` reference, while `src/calc/fire.js:163` adds `superContrib` yearly, so the two calculators disagree. A $120k salary over 10 years leaves $122,400 missing from the projection, ~$300k+ over 20 years, and the Plan/retirement projection understates super at retirement by six figures while the FIRE page shows a larger number for the same household. Thread the yearly concessional contribution (SG on salary, capped) into the projection loop the way `fire.js` already does, and add a test asserting the two paths agree.
Done when: the projection and the FIRE page agree on super at retirement, and a test pins it.

## 278. `[x]` M2 — Maximum Super Contribution Base is year-blind
Do: High — `MAX_SUPER_BASE = 270830` (`src/constants.js:71`) is used unconditionally in `src/calc/tax.js:1144–1145`, but that value is correct only from 1 Jul 2026. For FY2025 at a $300k salary the code scales SG to $32,499.60 instead of the correct $30,000, fabricating a $2,499.60 concessional-cap excess the user never incurred — a phantom excess-contributions warning/tax figure for any high earner in an earlier financial year. Make the base year-dependent (a per-year table like `SUPER_GUARANTEE_RATES`) and test FY2025 vs FY2027.
Done when: FY2025 and FY2027 each use their own base, with tests at both.

## 279. `[x]` M3 — NSW first-home-buyer concession uses the wrong formula
Do: High — `src/calc/property.js:44–56` tapers the duty itself: `standard × (price − 800,000) / 200,000`. Duties Act 1997 (NSW) s78A(2) is `Duty = N − [(1,000,000 − V) / 200,000 × D]` — the concession tapers, not the duty. Verified against published Revenue NSW examples: at $900k the code gives $17,343.50 vs the correct $19,593.50 (understates by $2,250); $850k and $950k each understate by $1,687.50. The test pins the wrong formula, so the suite is green while the figure is wrong. Implement the s78A(2) formula and correct the test to the Revenue NSW worked examples.
Done when: the NSW first-home-buyer duty matches Revenue NSW's worked examples at $850k, $900k and $950k.

## 280. `[x]` M4 — NSW premium transfer duty missing entirely
Do: High — residential property over $3,870,000 attracts $194,137 + 7% on the excess, but the code has no premium band. At $5m the duty is understated by $16,950. Add the premium band to the NSW table with a test at $5m.
Done when: a $5m NSW purchase quotes the premium duty correctly.

## 281. `[x]` M5 — VIC principal-place-of-residence duty concession not modelled
Do: Victoria gives a concession on PPR purchases ≤$550,000 (up to $3,100 off), but the code applies the standard VIC scale only, so a Victorian first-home/PPR buyer overstates duty by up to $3,100. Add the VIC PPR concession band with a test at $500k and $550k.
Done when: a VIC PPR purchase at $500k and $550k quotes the concession.

## 282. `[x]` M6 — cashLastsOdds super handling and debt compounding
Do: `src/calc/engine.js:449` — the "cash lasts" odds path still treats super the old way (review 1's T3) and compounds debts at the investment return rate rather than the loan rate. The odds that money lasts are computed on a super balance that never grows from contributions (see M1) while debts grow at the wrong rate — the two errors partly cancel, which is why no single figure looks absurd. Fold this path into the same corrected projection as M1, with debts at the loan rate.
Done when: the cash-lasts odds use the corrected projection with debts at the loan rate.

## 283. `[x]` M7 — Retirement rent frozen with today's full loan repayment to age 95
Do: `src/calc/fire.js:85–104` — after retirement the rent figure stays at today's level and the full loan repayment keeps being deducted until age 95, even after the loan term ends. The retirement forecast is too pessimistic for anyone whose mortgage ends before 95 — the "you run out at age X" date comes too early. Stop repayments at the loan's end date and index rent with the rent-growth assumption.
Done when: the retirement forecast stops loan repayments at the loan's end date and indexes rent.

## 284. `[x]` M8 — SAPTO Medicare levy thresholds not modelled
Do: seniors and pensioners get higher Medicare levy thresholds (single $43,500 for 2025–26), but the code applies the standard $26,000 threshold to everyone. At $40,000 taxable income the code charges $800 levy vs $0 correct — a retiree/pensioner is told they owe $800 Medicare levy they don't owe. Add the SAPTO threshold when the household flags a senior/pensioner, with a test at $40k.
Done when: a senior/pensioner at $40,000 taxable income owes $0 Medicare levy.

## 285. `[x]` M9 — FY2027/28 legislated 14% rate not in the tables
Do: the 15% → 14% cut to the $18,201–$45,000 bracket (legislated, from 1 Jul 2027) is absent, so FY2027/28 tax is overstated by $268/yr for anyone earning ≥$45k. Add the FY2027/28 bracket; test the $45k boundary.
Done when: FY2027/28 tax at $45k reflects the 14% rate.

## 286. `[x]` M10 — Division 293 ignores net investment losses in model mode
Do: the Div 293 calculation uses income plus concessional contributions but does not subtract net investment losses in the modelled (what-if) path, so a negatively-geared investor can be flagged for Div 293 tax they wouldn't pay — a spurious $2,500-ish extra-tax warning on a modelled scenario. Apply the same net-investment-loss adjustment the live path uses.
Done when: a modelled negatively-geared scenario no longer flags Div 293 tax the live path wouldn't charge.

## 287. `[x]` M11 — LMI capitalisation: investment-property leg has no option
Do: `src/calc/scenariolegs.js:92–93` — the purchase leg can capitalise LMI into the loan; the IP leg cannot, so an investor modelling LMI-on-loan for a rental gets the LMI as an upfront cash cost instead, and the IP scenario's upfront cash is overstated by the LMI amount. Offer the same capitalise toggle on the IP leg.
Done when: the IP leg offers the LMI capitalise toggle and uses it in the upfront cash.

## 288. `[x]` M12 — Land-tax projection uses today's table forever
Do: the display staleness flag exists, but the projection applies the current land-tax table to every future year, and NSW's 3-year average land value is not modelled at all. Long-horizon land-tax figures drift from reality as thresholds move and as NSW averages in new valuations. Index thresholds (or flag the projection as today's-table) and model the NSW 3-year average from the valuation history.
Done when: the land-tax projection no longer silently applies today's table to every future year, and NSW averages land values over 3 years.

## 289. `[x]` D1 — Three-way merge misattributes edits when a row is deleted
Do: High — reproduced in node against `src/calc/syncmerge.js`: base has two identical-identity budget rows (same what/freq/category, amounts 800 and 100); ours deletes the first, theirs edits the second 100→120. The merge returns `[100]` with 1 conflict on the positional `#2` key. Picking "ours" (the default) drops the edit — wrong amount 100, should be 120; picking "theirs" resurrects both rows (`[100, 120]`, double-count). Root cause: the `#2` suffix is positional, so deleting a row renumbers survivors and breaks identity matching. It affects id-less rows matched by `identityKey` (budget lines, income, property rents) in both the two-tab review (`src/components/datawiring.js:199`) and folder sync. Give merged rows stable identities (e.g. match by content + amount, or assign ids at creation) instead of positional suffixes.
Done when: deleting one row and editing its neighbour merges to the edited row only, with no wrong choice on offer.

## 290. `[x]` D2 — Shared parser: a 3-decimal amount imports 1000× wrong
Do: verified by execution — `parseAmount("0,123")` → 123, not 0.123: a single comma followed by exactly 3 digits is read as a thousands separator. A European decimal-comma amount with exactly 3 decimals therefore imports 1000× wrong and looks plausible in the preview (an imported €0.123 fee becomes $123.00 in the ledger). When a single comma is followed by exactly 3 digits and there is no other group separator, ask in the preview (as the parser already does for ambiguous dates) instead of guessing (`src/calc/importparse.js:38`).
Done when: a 3-decimal comma amount is flagged in the preview instead of importing 1000× wrong.

## 291. `[x]` D3 — PDF year fallback is the current calendar year when no dated rows exist
Do: `src/calc/pdfstatement.js:216` uses `new Date().getFullYear()` when the statement has no dated rows. Mitigated by item 269's stated/correctable year control — the user can see and fix it — so this is a paper cut, not a silent error. Default the year control to blank / "unknown" instead of the current year when nothing dates the statement.
Done when: a yearless PDF with no dated rows shows the year as unknown instead of the current year.

## 292. `[x]` D4 — UTF-16 without BOM falls back to Windows-1252
Do: a UTF-16 CSV with no byte-order mark is decoded as Windows-1252, so descriptions come out garbled. Visible, not silent — the user sees the mojibake in the preview — but the import is unusable until re-saved. Sniff for UTF-16 (null bytes) alongside the existing encoding detection from item 269.
Done when: a BOM-less UTF-16 CSV reads its descriptions correctly.

## 293. `[x]` D5 — Near-duplicate suppression flags same-cents/same-direction within ±4 days regardless of description
Do: `src/calc/bank-import.js:360–372` — the near pass matches on amount, direction and date window only, so two genuinely different same-price purchases 3 days apart are flagged as possible duplicates. The preview shows them with an include control (`setIncludePossibleDuplicates`, `src/components/bank-import.js:380`), so it is a visible trade-off, not a silent drop. Require a description similarity signal before flagging, or label the flag "same amount, different shop?" in the preview.
Done when: two different same-price purchases 3 days apart are not flagged as possible duplicates without a description match.

## 294. `[x]` D6 — Still open from review 1: Dropbox tokens, persist() allowances, direct state writes
Do: three leftovers from the first review. (a) Dropbox tokens sit in plaintext localStorage (`src/lib/dropbox.js:19–20, 69`) — the same accepted-trade-off class as the plaintext household store, but tokens are the more sensitive half; move them to the same encrypted store as the passcode-protected backups, or document the trade-off. (b) 168 bare `persist()` allowances in `eslint-rules/ratchet.json` across 39 files; 179 state writes — the ratchet is holding the line, not shrinking it. (c) 45 direct `state.*` writes outside `state.js` (was 52) — still the main coupling risk for the store.
Done when: Dropbox tokens are no longer in plaintext (or the trade-off is documented), and the `persist()` allowance and direct state-write counts are falling, not just held.

## 295. `[x]` P1 — A date written as "the 10th" / "December 2nd" is swallowed into the shop name
Do: High — `src/calc/moneyquestions.js:18,21,25,57`: `explicitDay` only matches a day with a year (12 December 2026, 02/11/2026); `writtenDay` (:631) and `bareDay` (:642) know the most-recent-date convention but are only called from `continueDate`, never from the direct path. `unclearDate` (:25) flags "on 12" but not "on the 12th" ("the" intervenes), so the date falls through to the merchant regex (:1134) and becomes part of the shop name. "How much did I spend at Fern Grocer on the 10th?" → "No spending logged · Fern Grocer on the 10th" for 1–6 Dec 2026, while the ledger has Fern Grocer, 10 Nov 2026 = $277.33. The line version is wrong the other way: "How much did I spend on Groceries on the 12th?" → "$311.01 spent · Groceries" (1–6 Dec) when Groceries on 12 Nov 2026 = $0.00. Extend `dateWords`/`singleDay` to parse "the 12th", "December 2nd", "2nd December", "2nd of December" with the existing most-recent-date rule, and make `unclearDate` flag `on the \d+` so at worst it prompts instead of inventing a shop.
Done when: "at Fern Grocer on the 10th?" answers with the 10 Nov figure ($277.33 in the demo), and "on Groceries on the 12th?" answers $0.00 for 12 Nov — never a shop named after a date.

## 296. `[x]` P2 — Unrecognised period words are silently ignored
Do: High — `src/calc/moneyquestions.js:57,995,1078`: after `dateWords`, leftover words in `rest` are never validated, and with no month/window the window defaults to the current month's bounds, so the whole-month total is presented as the answer. "How much did I spend on groceries in 2025?" → $311.01 (1–6 Dec 2026) against ledger Groceries 2025 = $6,951.95. "This financial year?" → $1,638.32 (1–6 Dec) against Pip's own FYTD $32,732.79. "This quarter?" → $1,638.32 against Oct–Dec $13,142.76. "In November and December?" → $5,418.65 (Nov only) against Nov+Dec $7,056.97. "On groceries on December 6, 2026?" → $311.01 (1–6 Dec) against $0.00 on 6 Dec. After date extraction, reject/prompt when `rest` still contains a bare year (`\b\d{4}\b`), "quarter", "financial year", a second month name, or a comma date — the same "restate, don't guess" stance as :1037.
Done when: each of those five questions either answers with the right period's figure or asks for a restatement — never December's total for a different period.

## 297. `[~]` P3 — "Monday and Tuesday last week" answers this week's Monday/Tuesday
Do: Medium-high — `src/calc/moneyquestions.js:621,1078`: `weekdayPairWindow` ignores any explicit window, and `window = pairWindow || dates.window` lets the pair win. "How much did I spend on Groceries on Monday and Tuesday last week?" → $311.01, detail "30 Nov to 1 Dec 2026", while ledger Groceries 23+24 Nov = $255.23. The detail states the (wrong) period, so a careful reader can spot it, but the figure answers a different week than asked. When `dates.window` exists alongside a pair, shift the pair into that window, or refuse ("I can't combine those two yet — try 'from 23 Nov to 24 Nov'").
Done when: "Monday and Tuesday last week" answers with 23+24 Nov's figure, not this week's.

## 298. `[~]` P4 — Balance recorded today ignores today's spending
Do: `src/calc/accounts.js:189,206` — `rolledBalances` counts a movement only if `date > since` (snapshot date), so same-day movements are excluded; `src/calc/moneyquestions.js:413` `answerBalances` then says "Balances use recorded snapshots and any later transactions logged here." Probe: snapshot $7,000.00 recorded 6 Dec + $50 spent 6 Dec → Pip shows $7,000.00 (control with the snapshot dated 5 Dec → $6,950.00). On the day a balance is recorded the balance is stale by that day's spending, and the detail sentence is false that day. Count movements with `date >= since` when the snapshot date is today, or record/keep the snapshot time and count only later movements; at minimum, don't claim same-day transactions are included.
Done when: a balance recorded today reflects today's spending, and the detail sentence is true on the day.

## 299. `[~]` P5 — A past month's budget answer uses today's plan, not that month's plan
Do: `src/calc/moneyquestions.js:312`, `src/calc/budgetsplit.js:56` — `monthlyFigures`/`monthSplit` apply the current `monthlyOf(line)` to whatever month is asked, and the app stores no line-amount history, so there is nothing else it could read. "How much is left for Groceries last month?" → $81.82 left with Groceries at $260/week; change the line to $900/week and the same question gives $2,855.15 left for the same November spending ($1,044.85). The answer is a function of today's amount, not November's plan. Store per-month planned amounts (or a line-amount history) and use it for past months; until then, label past-month budget answers "at today's plan" so the figure isn't taken as November's.
Done when: a past month's budget answer uses that month's plan — or says plainly it is at today's plan.

## 300. `[~]` P6 — Income by source is refused, and "receive" isn't an income word
Do: `src/calc/moneyquestions.js:1087–1089` — the income branch rejects any question containing `from|on|for|in + word` as a supposed account qualifier, so "How much did I earn from my job this month?" and "How much income did I receive from rent last month?" both fall back. Separately, `incomeWords` (:1057) matches `received` but not `receive`: "How much did I receive this month?" falls back, while "How much income did I receive this month?" works. Narrow the guard to actual account names/types (reuse `accountQualifier`'s selection instead of a bare preposition test); add `receive` to `incomeWords`. (Income amounts couldn't be verified from the demo fixture — `incomeLog` is empty there — so this is parse-level.)
Done when: "How much did I earn from my job this month?" and "How much did I receive this month?" both answer instead of falling back.

## 301. `[~]` P7 — "When is my next payday?" gets a date prompt that can't answer it
Do: `src/calc/moneyquestions.js:25,1037` — "payday" matches `unclearDate`'s `[a-z]*day`, so the question is treated as a bad date range: "Can you restate the date range?" Replying with a date starts a fresh question, never a payday answer. "When is rent due?" falls back. The ledger already knows the answer (`nextPayDate`, used by bills-before-payday). Add a payday/due-date intent answering from `nextPayDate` / `upcomingBills`, or refuse plainly instead of prompting for a date.
Done when: "When is my next payday?" answers with the next pay date, and "When is rent due?" answers or refuses plainly.

## 302. `[~]` P8 — Unknown qualifiers are answered as a plain total
Do: `src/calc/moneyquestions.js:1055` — the `biggest` regex knows largest/heaviest/most expensive/top, but not smallest/cheapest/average; leftover qualifier words are ignored (same root as P2). "What was my smallest purchase this month?" → "$1,638.32 spent" (the month total; smallest Dec purchase = $40.51). "What was my cheapest purchase this month?" → the same $1,638.32. "How much did I spend each day this month?" → $1,638.32. "How much did I spend per week on groceries?" → $311.01 (the Dec total, presented as a weekly figure). Add a smallest/cheapest intent (mirror `largestPurchases`) and an average/per-day computation, or reject leftover qualifier words as in P2.
Done when: "smallest purchase", "cheapest purchase", "each day" and "per week" each answer with the right figure — never the month total dressed up as something else.

## 303. `[~]` P9 — Weekend / "since payday" / "last Christmas" have no parser support
Do: "How much did I spend this weekend?" / "last weekend?" / "since payday?" / "since last Friday?" / "last Christmas?" → "Can you restate the date range?" (`needsDate`, no clarification state — replying "Saturday and Sunday" starts a fresh question and falls back). "What bills are due next week?" / "this weekend?" → "Choose a number of days for bills" (guided, but "next week" is the natural phrasing). "This fortnight" → generic fallback (`fortnight` is explicitly refused at :~1040). Also: bills and balance answers carry no `context`, so follow-ups can't continue them — "And next week?" after bills → restate prompt; "And my savings?" after a balance → generic fallback. Add Sat–Sun weekend and fortnight windows to `dateWords`; carry `context` on bills/balance answers so follow-ups work.
Done when: "this weekend", "next week" for bills, and "this fortnight" answer, and "And next week?" / "And my savings?" continue the previous answer.

## 304. `[~]` P10 — A few plausible questions have no intent at all
Do: clean refusals, not wrong answers. "How much is my rent?" / "What is my rent?" → fallback (the line's planned amount is answerable, unlike "how much is left"). "How much money do I have?" → fallback (cf. "What's my total balance?" works). "What is my net worth?" → fallback (deliberately excluded; computable via `accountsOverview` but a product decision). "How many times did I shop at Fern Grocer this month?" → fallback (no count/frequency intent). "Can I spend 90 dollars on dinner this month?" (no `$`) → the budget trial returns null and the fallback offers "Did you mean Eating out?" with no resumable state; "Can I spend $90 on food this month?" → "Which budget line should I use?" (trial regex needs `$` and an exact line name). Small intent additions (line planned amount, count of matching transactions); accept "90 dollars" in `answerPipBudgetTrial` (:326).
Done when: "How much is my rent?", "How many times did I shop at Fern Grocer this month?" and "Can I spend 90 dollars on dinner this month?" each get an answer or a resumable prompt.

## 305. `[~]` P11 — "12/6/2026" is read day-first with no warning
Do: a note, not a defect. "How much did I spend on 12/6/2026?" → $58.57, 12 Jun 2026 — correct under the app's AU day-first convention, but a month-first typist silently gets June's figure. "12/25/2026" is caught (invalid month → restate). The import parser (item 268) asks when a date is ambiguous; Pip doesn't. Decide whether Pip should flag `dd/mm` vs `mm/dd` ambiguity, or state the day-first convention in the answer.
Done when: an ambiguous slash date is either flagged to the user or the day-first convention is stated in the answer.

## 306. `[x]` A1 — Review-panel sheets don't trap Tab
Do: High — `src/components/expenses-quicklog.js:442-464` (`.qlog-panel`, `role="dialog"`, no `aria-modal`), `src/components/nav.js:482-484` (`.qfab-panel`), `src/components/notifpanel.js:65` (`.notif-panel`). None is a native `<dialog>`; the background is not made `inert` and there is no Tab handler anywhere in the panel files. Measured: with Log spend open, Tab from its last control went OUT:BODY → skip link → Search → Ask Pip → bell → avatar → Budget tab (34 Tabs, 7 OUT stops); the + sheet leaked the same way (25 Tabs, 12 OUT stops); the notifications panel leaked on 12/12 Tabs. A keyboard user can Tab out of the sheet and activate controls behind the overlay, and a screen-reader user is told "dialog" but can browse straight past it. Convert these sheets to native `<dialog>` + `showModal()` (the row-modal/search pattern), or add the repo's existing containment pattern — inert siblings on open, restore on close (`src/components/spendingwiring.js:333-334`, `src/components/tourwiring.js:123-124`) plus a Tab wrap. Same treatment needed for the unmeasured siblings in the same family: Bills panels (`expenses-bills.js:217,226,233`), Log income (`received.js:119-120`), asset-person picker (`assets.js:532-533`), scenario-override panel (`expenses-budget.js:216`).
Done when: Tab stays inside an open Log spend sheet, + sheet and notifications panel, and the same holds for the Bills, Log income, asset-person and scenario-override panels.

## 307. `[x]` A2 — Keyboard shortcuts fire while a sheet is open
Do: High — `src/components/chromewiring.js:610-626` (`wireShortcuts`): the guard only returns early when `document.querySelector("dialog[open]")` or `.row-dialog[open]` exists. Review-panel sheets are not `<dialog>`s, so they don't match. Measured: Log spend open on Money → Spending, pressed `g` then `p` → page changed to Plan, sheet closed, focus left on `BODY`. Same hole lets `/` open Search over a sheet and `n` re-trigger logging. In the same guard, also return early when `overlayOpen()` (`src/lib/overlaystack.js`) or when any `[data-qlog-backdrop]`, `[data-qfab-backdrop]`, `.notif-panel`, `[data-review-backdrop]` panel is present.
Done when: no keyboard shortcut navigates or opens anything while a sheet is open.

## 308. `[x]` A3 — Seven aria-modal="true" panels promise modality they don't enforce
Do: High — `src/components/cashrate.js:75`, `src/components/makereal.js:30`, `src/components/scenariotemplates.js:40`, `src/components/scenariochanges.js:236`, `src/components/reviewqueue.js:35,67`, `src/components/propertymoney.js:333`, `src/lib/homelayout.js:135` — all `<div role="dialog" aria-modal="true">` with no inert background and no Tab trap. This is worse than A1: the semantics tell a screen reader the background is unavailable while keyboard focus can leave freely. Only `firstrun.js:64` and the tour do containment correctly. Same fix as A1; audit each of the seven rather than assuming the Escape handlers elsewhere cover them.
Done when: each of the seven `aria-modal` panels traps Tab and makes the background inert.

## 309. `[ ]` A4 — Closing Log spend with Escape drops focus to <body>
Do: measured — focused `#quickLogBtn`, Enter opened the sheet, Escape closed it, `document.activeElement` was `BODY`. Cause: `src/components/cashflowwiring.js:225-231` — `openQuickLogSheet`'s `pushActiveOverlay` close callback restores focus only if an `opener` was passed, but the button handler (`cashflowwiring.js:561`) and the `n` shortcut pass none. Contrast: the + sheet correctly returns focus to `#quickFab`. Pass `document.activeElement` (or the clicked button) as `opener` at every `openQuickLogSheet` call site; audit the Bills/received sheets for the same opener-less pattern.
Done when: closing Log spend with Escape returns focus to the button that opened it.

## 310. `[ ]` A5 — Delete's Undo toast is ~19 Tab stops away and expires in 6 seconds
Do: measured — deleting a transaction via ⋯ → Delete shows "Deleted transaction [Undo]" (`src/lib/toast.js`, `showUndoToast`, 6 s timer, never focuses the button) and focus sensibly lands on the next row's ⋯ toggle — but Undo is 19 Tabs away (toast is last in DOM order) and its existence isn't announced (the `role="status"` wrap, `index.html:1262`, announces the text only). A slow keyboard user can miss the window and the delete becomes permanent — there is no other undo. Move focus to Undo when the toast appears (returning focus afterwards), or keep the undo toast until dismissed like `showPersistentToast`.
Done when: a keyboard user can reach Undo before the delete becomes permanent.

## 311. `[ ]` A6 — Main navigation landmarks have no accessible name
Do: `index.html:166` `<nav class="app-sidebar">` and `index.html:1218` `<nav class="mobile-tabbar" id="mobileTabbar">` carry no `aria-label`; a probe listed the sidebar as "(no label)" and the tab bar only by id. Screen-reader users hear repeated unnamed "navigation" landmarks. Add `aria-label="Sections"` / `aria-label="Pages"`. (Breadcrumb, At-a-glance and More-on-Today are already labelled.)
Done when: both nav landmarks carry an accessible name.

## 312. `[ ]` A7 — JS smooth scrolling ignores prefers-reduced-motion
Do: 29 `scrollIntoView({ behavior: "smooth" })` call sites (e.g. `src/components/nav.js:728`, `src/components/chromewiring.js:76,225,248`). The CSS kill-switch (`src/styles/base.css:169-171`) and the view-transition skip (`src/components/nav.js:675-677`) don't cover explicit smooth scrolling. One helper that uses `behavior:"auto"` when `matchMedia("(prefers-reduced-motion: reduce)")` matches, used at all 29 sites.
Done when: no smooth scroll runs while `prefers-reduced-motion` is set.

## 313. `[ ]` A8 — Badge-count changes are silent
Do: checks badge (`src/components/redraw.js:256-264`: badge `aria-hidden="true"`, text `"!"`, button `aria-label` updated to "Today, N urgent items…") and notification bell (`src/components/notifpanel.js:16-17`: label updated to "Notifications, 6 unread") change with no live region — a screen-reader user already on the page is never told a new urgent item arrived. Announce count changes through the existing `role="status"` toast wrap or a visually-hidden live region.
Done when: a new urgent item or notification is announced to a screen reader already on the page.

## 314. `[~]` T1 — src/calc/purchasepayments.js has no test at all
Do: High — 7 exports; only `nextDepositPayment` / `syncLinkedPurchaseDeposits` are reached indirectly via `tests/propertymoney.test.js`. `depositBalance` feeds the deposit-held figure (`src/calc/propertymoney.js:233`, `src/calc/integrity.js:225`). A wrong deposit-held figure would ship with a green suite. Write a direct test file for the module, starting with `depositBalance` against hand-computed cases.
Done when: `purchasepayments.js` has direct tests, including `depositBalance` against hand-computed cases.

## 315. `[~]` T2 — Two payslip tests go vacuous after 31 Dec 2026
Do: `tests/payslipcheck.test.js:28,90` early-return when real today passes 2026-12-31 — within weeks of this review. The suite will stay green while the payslip check goes unexercised. Pin the tests to a fixed clock instead of real today.
Done when: the payslip tests run their assertions whatever the real date is.

## 316. `[ ]` T3 — One remaining import cycle: 24 UI components around redraw.js
Do: no calc cycles remain (the 272 work held), but 24 components in `src/components/` form one SCC with hub `redraw.js`. `state.js` has 159 importers but is in no cycle. Nothing the user sees directly — this is the next refactor's starting point, and the reason a UI change can still ripple unpredictably. Break the hub the way the calc cycles were broken — pass redraw in, or split the hub's responsibilities.
Done when: the import graph under `src/components/` has no cycle around `redraw.js`.

## 317. `[~]` T4 — Typed vs imported decimal commas disagree
Do: verified by execution — `parseAmount("12,50")` → 12.5 (`src/calc/importparse.js:38`) but `parseAmountInput("12,50")` → 1250 (`src/lib/format.js:100`, strips all commas). The typed/pasted path is live in `chromewiring.js:404`, `cashflowwiring.js:409`, `spendingwiring.js:625`, `receiptinboxwiring.js:135`, `taxyear.js:274`, `purchaseinvoice.js:23`. `tests/render-smoke.test.js:407–424` pins the thousands-comma behaviour, so this is a deliberate-behaviour question, not an accident: a European user typing 12,50 gets $1,250. Decide one convention for typed money and document it, or warn when a typed comma looks like a decimal.
Done when: typing 12,50 and importing 12,50 agree — or the typed path warns when a comma looks like a decimal.

## 318. `[ ]` T5 — merchantmodel.js still tested but not wired
Do: 0 `src/` importers; tests still pass against it. Dead weight that looks alive. Delete it (and its tests) or re-wire it; don't leave a tested module nothing calls.
Done when: `merchantmodel.js` is either wired in or deleted with its tests.

## 319. `[ ]` T6 — Dropbox receipt upload has no test or journey
Do: the upload path is untested end-to-end (contrast: Dropbox tests are otherwise substantive, 61 lines). A broken receipt upload ships silently. Add a test + a journey covering the upload.
Done when: a test and a journey cover the Dropbox receipt upload.

## 320. `[ ]` T7 — Duplicated date helpers
Do: `addDays` in 4 files, `addMonths` in 2, `iso` in 3. Same class as review 1's duplicated sums; the risk is the copies drifting (one already differs in edge handling). One shared date helper module, as the import parser (item 268) did for amounts/dates.
Done when: `addDays`, `addMonths` and `iso` each live in one place.

## 321. `[ ]` T8 — UTC "today" in two live paths
Do: `src/calc/networthlist.js:47` counts a loan ending today as still owed until ~11am Sydney time; `src/calc/activity.js:123` (`pruneActivity` default). On the day a loan ends, the net-worth page shows the debt until late morning. Use the local date in both.
Done when: a loan ending today drops off net worth at local midnight, not ~11am.

## 322. `[ ]` T9 — Thin tests on money paths
Do: `reports.js` (781 lines) → a 76-line test; `fire.js` 5 of 7 exports untested directly; `health.js` 3 check ids untested (`card-from-loan`, `ded-gone`, `plan-budget`); `expenses-accounts.js` zero test references; no journey uploads a real `.xlsx`. The money findings above (M1–M12) are the cost of this thinness. Direct tests for the M1/M2/M7 paths first, then the rest.
Done when: `reports.js`, `fire.js`, `health.js` and `expenses-accounts.js` have direct tests, and a journey uploads a real `.xlsx`.

## 323. `[ ]` T10 — Weak determinism assertions
Do: 3 tests assert a function against its own output (recomputing the expected value with the code under test). They pass by construction and catch nothing. Replace with literal expected values, as the stamp-duty tests were fixed to do.
Done when: no test computes its expected value with the code under test.

## 324. `[ ]` T11 — 19 dead exports
Do: exported names nothing imports. Harmless but misleading — they suggest API surface that doesn't exist. Remove or re-export deliberately.
Done when: no exported name in `src/` has zero importers (or each is deliberately kept).

## 325. `[ ]` T12 — Oversized components remain
Do: `bank-import.js` 1,996 lines, `assets.js` 1,847, `properties.js` 1,374, `income.js` 1,214, `propertieswiring.js` 1,054; `tax.js` 1,393, `moneyquestions.js` 1,230. The expenses split (item 272) showed the pattern works; these are the next candidates. Split along the same section boundaries.
Done when: the largest components are split along their sections the way `expenses.js` was.

## 326. `[ ]` T13 — Flaky-prone areas mostly guarded
Do: journey timing and async-save races are largely guarded (debounce + explicit waits). No flaky failure was reproduced in this review. Noted for the record; no action beyond keeping the guards when touching those areas.
Done when: no action — keep the timing guards when touching journey or save code. (Record only; close as no-change if nothing reproduces.)

## Conventions for whoever picks this up

Read `CLAUDE.md` and `.claude/PROJECT_KNOWLEDGE.md` first — in particular the version-and-tag rule
and the one-PR-per-coherent-piece rule, both of which apply to every item here.

- **One item, one PR.** Sub-items (2a/2b/2c) may share a PR where they interact; say so in the body.
- **Verify by driving the app**, not by reasoning about the code. This project has no test framework
  for UI; `npm test` covers `calc/` only. Several findings in the audit were only visible because
  the app was run against realistic data.
- **Anything that changes a headline figure** gets the before-and-after in the PR body. These items
  move numbers the user has already read and formed expectations about.

## GitHub acceptance audit — issues #214, #215, #216

`[x]` Verify the three acceptance checklists against main; consolidate confirmed recurrence,
report freshness/setup and CI test-gate defects with synthetic regression journeys.
Evidence and release decision: `docs/audits/issues-214-216.md`. Keep issues open until
verification on main. PR #250 was subsequently merged by the owner, post-merge checks passed,
and issues #214–216 were closed.


## Usability and accessibility follow-up — v3.227.1

`[x]` Walk through onboarding, comparisons, recurring rules and reports with synthetic data. (Done: the accessibility
job runs on every PR; what's left — real screen readers on real devices — is issue #299.)
Fix confirmed keyboard, landmark, table, mobile layout and contrast defects; add a repeatable
accessibility CI job and browser regression. Evidence: `docs/audits/usability-accessibility-v3.227.1.md`.
Draft PR only; physical device and actual screen-reader validation remain separate limitations.

## Full assessment follow-up — November 2026

`[x]` One PR: protect local saves across reloads and tabs; isolate sample data; unify settlement funding;
record successful backups; clarify annual tax and planned/actual money; handle interrupted transitions;
fix accessible controls; simplify Home, comparisons and primary actions; add data-quality context and explicit
report download/share choices. Cover changed calculations and flows with synthetic unit and browser regressions,
then run all unit, lint/type/style, page smoke, journey, accessibility and performance checks.

Assessment follow-up implemented on `codex/assessment-reliability-ux`; validation and behaviour changes
are recorded in `docs/audits/assessment-followup-2026-11.md`. One PR; not merged or deployed.

## UX assessment backlog — issue #253

The accepted work from the v3.227.2 UX assessment, in the agreed order. The numbers below are **GitHub
issues**, not items in this file (items 253–257 above are unrelated). Each step is its own reviewable PR,
or a small series; no merge or deployment until reviewed. Issue #267 (regression coverage) goes with every step.

1. `[x]` **Issue #257: 320px reflow for Home and Benchmarks, plus a 320px smoke pass.** Single-column grids
   declared `1fr` (`minmax(auto,1fr)`) let content set the column's floor: an open "Compare monthly trade-offs"
   table took Home to ~850px, and the Benchmarks "Compare with" select took it to 344px. `scripts/smoke.mjs` gains
   a 320px light pass, which also caught the Accounts card toggles squeezed to 0–30px wide.
   Completed in PR #268, shipped v3.227.3.
2. `[x]` **Issue #256: app dialogs instead of native `confirm`/`prompt`/`alert`** (~31 calls). Start from the
   `<dialog>`/`showModal()` already in `safekeepingwiring.js`.
3. `[x]` **Issue #254: a shared-field foundation** (foundation shipped, PR #272; families migrate later), kept tight: the field, its label/help/error states and
   tokens, so issue #263 isn't held behind a large redesign.
4. `[x]` **Issue #263: inline validation before persisting financial inputs** — every family shipped (PRs #274,
   #285–#297); rules and what was left alone in `docs/design/validation.md`.
   `[x]` Then page migrations (all closed): issue #255 (page structure — design pass first, as the issue asks), #261,
   #258/#259/#260 (shared mobile patterns) and #266.
5. `[x]` **Issues #264 (search) and #265 (import)**: a separate design pass each, agreed before implementation. Both done: #264 earlier, #265 with the backup restore slice (`docs/design/imports.md`).

Also tracked in issue #267: the Transfer journey that failed once under concurrent load and passed alone. Find
the cause; don't retry it into a pass.

## Two tabs: adopt another tab's save, keep work in progress — issue #269

`[x]` Shipped v3.228.1 (PR #270). v3.228.0's save guard refused every save in a tab once any other tab wrote, and every tab writes on its
own (startup, prices, the cash rate). Adopt another tab's saved copy when this tab has nothing pending; when it
has (a typed field not yet saved, an open scenario editor, an open dialog or setup), keep the work and offer an
explicit choice. The guard stays as the backstop. Saves that change nothing aren't written, and a background
refresh catches up with the stored copy before it writes. Journeys: a second tab doesn't block the first; an idle
tab adopts; work in progress survives; refreshes in either tab; near-simultaneous saves are never a silent overwrite.

Issue #256 implementation: shared asynchronous decision/text/password dialogs, explicit non-mutating cancellation,
focus/keyboard/mobile behaviour, and migrations of native dialogs. Preserve two-tab pending-work protection.
Shipped v3.229.0 (PR #271); inventory and validation notes: `docs/audits/shared-app-dialogs.md`.
The shared-field foundation shipped in PR #272; family migrations continue under #254 / #261.

## Navigation transition timeout — issue #273

`[x]` Distinguish a skipped page animation from a failed page update. `pageTransitionDone` classifies AbortError/TimeoutError only after a successful DOM update; rendering failures still reject navigation and other animation errors stay reported. Five unit cases and a deterministic browser journey cover the distinction and alias routing. Shipped v3.231.1 (PR #275).

## Cleared-amount validation reliability — issue #276

`[x]` A same-tab price refresh bypassed pending-work checks and rebuilt a cleared amount from its saved value. Check pending work before the storage-revision shortcut, including for cash-rate and Sheet refreshes. The validation journey forces a price read during the invalid edit, keeps its input/message/storage assertions, and verifies prices resume after closing the editor. Cancelling an invalid number resets its saved baseline so the pending-work tracker clears it. Shipped v3.231.2 (PR #277).

## Shared ledger editor fields — issues #254 / #261

`[x]` Generic budget/cost rows and shared timing/deduction fields now use labelled shared fields with visible help. Stable ids distinguish Budget/Property surfaces; reserved errors are reused; phone date controls span the row. Browser coverage checks label activation, conditional claims, validation, focus and 320/390/1280px reflow; accessibility includes expanded/editor error states. Shipped v3.232.0 (PR #279). Subsequent families are tracked below; holdings, property/loan and other editors remain under #261.

## Row editor modal accessibility — issue #278

`[x]` Row editors are named modal dialogs. Sibling branches are inert while editing, with Tab containment and focus return, including after redraw/discard/delete. Native questions keep their own focus and history. Idle autosaved rows remain adoptable; unsaved fields still guard against adoption. Full-document expanded-editor checks restored. Shipped v3.232.1 (PR #280).

## Income editor shared fields — issues #254 / #261

`[x]` Income-specific controls now use shared labels/help/error styling, conditional sacrifice and pay-schedule fields, and a named pay-change group. Account/anchor dates get room; pay-change fields stack on phones. Income redraws retain focus and open sections. Calculation, save and history rules stay unchanged. Browser/render/a11y coverage added; shipped v3.233.0 (PR #281).

## Basic asset and vehicle shared fields — issues #254 / #261

`[x]` Cash/Super/Other and Vehicle now use shared labelled fields and visible help. Fixed asset open-key mismatch/snapshot focus, safe category movement, blank depreciation display and nested Details actions; valuation/save rules remain unchanged. Browser/render/a11y coverage added on `codex/shared-asset-fields`, awaiting review/release. Holdings/lots and debt/offset forms remain separate families.

## Goals editor shared fields — issues #254 / #261 / #263

`[x]` Shipped (PR #285). Plan → Goals: the savings-goal editor on shared labelled fields with help; its target validated before saving
(blank saved 0, a negative was clamped to 0); its saves are commits, so the redraw keeps focus (Tab out of a field
dropped focus to the page body). Home → Benchmarks: the price-history paste box gets a visible linked label (it had a
placeholder only), and each price field says what it is ("IOZ close on 30 Jun 2025").

## Tax forms: labels and help — issue #261

`[x]` Shipped (PR #286). Tax → This year, Returns and People. The payslip paste boxes get visible labels (placeholder only). Help that lived
in title tooltips (date of birth, HELP, carry-forward, capital losses, gross so far, manual sacrifice, a blank rental
line, renaming a person) shows under its field and describes it. Visible labels become the labels, so a field's
accessible name starts with what's on screen ("Payslip date", not "Payslip period end"). The accessibility scan covers
these tabs and Plan → Goals; it found the June moves' person headings skipping a level (h4 under h2).

## Holdings and purchase lots: labels and help — issue #261

`[x]` Shipped v3.235.2 (PR #287). Investments → Shares. A holding's editor and its sale form on the shared field adapter (ledgerFields): labels tied to
their fields and names that start with them ("Qty" was named "Quantity", "Sold on" "Sale date"); help that was title-only
shows under its field — dividend per unit, franked %, proceeds after brokerage, the 12-month CGT discount on Acquired on,
cost base. Purchase lots and distributions keep their compact grid, with each lot numbered in its fields' names and the
title help in the notes they're described by. The price paste box gets a visible label (placeholder only).

## Property and loan editors: labels and help — issue #261

`[x]` Shipped v3.235.3 (PR #288). Net worth → Property, editing. 35 visible labels aren't tied to their fields (purchase price and ownership have no
accessible name at all), and the most consequential tax help is in title tooltips: the state (land tax), land value
(not market value), construction cost and completion date (capital works), plant and equipment (the 2017 rule),
effective life, purchase price, a loan's settlement date (the five-year borrowing-cost clock), the PM fee. One pure
string pass over the card (lib/labelfields.js) ties each label to its control, shows the help under it, described.

## Debts: focus, names, validation — issues #261 / #263

`[x]` Shipped (PR #289). Net worth → Investments → Summary → debts. The debt's name field had no visible keyboard focus (an inline all:unset
removed it); fields are named for their debt ("Balance of Card one"), not all alike; clearing a balance saved $0 — now
it says so and saves nothing, with #263's readNumberField. A negative balance (a credit) is still allowed.

## Category names: no lost categories, deletes that say which — issues #261 / #263

`[x]` Shipped (PR #290). Settings → Categories. A rename ran on every keystroke, so clearing a name to retype it left every line in that
category uncategorised — and the renamed category with none. A blank name, or one another category has, is now said
and not applied (the lines keep their category until a valid name renames them). Each row's delete is named for its
category ("Delete Groceries", not "Delete category" on all 15), and the name field is described by its usage.

## Investments: no blank or out-of-range figure saved — issue #263

`[x]` Shipped (PR #291). Net worth → Investments: asset amounts, holdings (units, price, average cost, dividend, franking), lots,
payouts, tax statements, vehicles, offset balances and the target mix. A cleared field saved 0, and franking or a
target share outside 0–100 was quietly clamped; each now says what's wrong beside the field and saves nothing.

## Property: no blank or out-of-range figure saved — issue #263

`[x]` Shipped (PR #292). Net worth → Property: value, loans (balance, rate, term, repayment, investment share, borrowing costs, offset),
management fee, ownership shares, depreciation schedule, construction and plant values, land value, purchase price and
purchase costs. A cleared field saved 0, and an ownership or investment share outside 0–100 was quietly clamped.

## Tax and people: no blank figure saved — issue #263

`[x]` Shipped (PR #293). Tax → people's settings (salary sacrifice, concessional cap and carry-forward, HELP balance, capital losses,
top-up, year-to-date pay, work-from-home hours, private health premiums), the SG rate and the tax year's rows. A
cleared field saved 0, and a negative one was quietly clamped to 0.

## Calculators: no blank figure saved — issue #263

`[x]` Shipped (PR #294). Calculators → property purchase (price, deposit, rates, term, stamp duty, LMI quote, growth, purchase costs) and
investment (initial amount, growth, monthly contribution). A cleared field saved 0 (a $0 price, a 0% rate), and a
deposit outside 0–100% or a term under a year was quietly clamped.

## Plan: projection assumptions and life events, no blank figure saved — issue #263

`[x]` Shipped (PR #295). Plan → Projection: horizon, return, growth, inflation and income-growth rates, the rate shock, volatility, and
life events' year, length and amount. A cleared rate saved 0% (redrawing the whole plan on it), a horizon outside 1–50
or a negative shock or volatility was quietly clamped, and a life event's cleared amount saved $0.

## Cash flow: a transaction's amount and per-scenario amounts, no blank figure saved — issue #263

`[x]` Shipped (PR #296). Cash flow → Spending: a transaction's cleared amount saved $0. (The "Vary by scenario" override panel also reads
with `|| 0`, but nothing has opened it since item 207 replaced per-row Vary with Plan's changes — dead code, left for a
separate cleanup.)

## The rest: fields that dropped or clamped a figure without saying — issue #263

`[x]` Shipped (PR #297). The last family. Accounts' card limit and repayment day, the retirement ages, the benchmark's fixed rate, Home's
goal targets, a property's suburb figures, a loan's strategy and "If you sold". Blank already meant "none" for each;
what's left is a figure out of range, which was dropped (a negative goal target erased the target), ignored (the field
kept it, the plan didn't) or clamped (an age of 120 became 99) without a word.

## Tabs and choosers: keyboard and focus — issue #262

`[x]` Shipped (PR #302). A property card's tabs get the full ARIA tab pattern (arrow keys, Home/End, one tab in the Tab order, each tied to
its panel). Reports' 21-report picker isn't tabs (it has group headings a tablist can't hold): it becomes a labelled
chooser whose shown report is `aria-current`, and switching a report or its period keeps focus (its redraw goes
through `keepUi`). Page subtabs say which is current (`aria-current`), not only by colour.

## Home's scenario comparison, opened — issue #266

`[x]` Shipped v3.236.10 (PR #303). Opened, "Compare monthly trade-offs" takes the whole row of Home's tiles instead of a 174px column 2.6 screens tall
at 390px (with the Tax tile beside it stretched to match); its risk notes stay; each scenario's name opens its page and
a link goes to Projections for the horizon and rates.

## Simplify and finish — November 2026 review (v3.236.10)

A review of main at v3.236.10 with the demo household, at 390×844 and 1280×800 in the default state (nothing forced
open). The numbers below are **GitHub issues**. It re-orders what is still open from issue #253 and adds six issues
(#304–#309) for what that backlog doesn't cover. The aim is fewer things on screen, not more features: nothing here
changes a calculation or stored data.

What the review measured: the floating buttons and the phone tab bar take the bottom 188px of an 844px screen, over the
column where amounts sit; Shares' first holding starts at y=871 on a phone (below the first screen) behind two tab
rails and six rows of tools; notices reach people through six separate surfaces; and text fields still come in three
corner radii, three text sizes and six heights at 1280px (issue #254 is not finished).

Each step is its own reviewable PR or small series, in this order. Issue #267 (regression coverage) goes with every one.

1. `[x]` **Clear the chrome.** Issue #304 (floating buttons cover figures) with issue #255's first two steps (header
   and one primary per view; add/delete wording), since the page's add action moves into the header slot. The four
   review questions in `docs/design/pages.md` are answered (its "Decisions from review"): the period chip is hidden where
   nothing follows it; Net worth's rail becomes a back link on Investments; Tax → Returns' primary is the open year's
   next step; "+ Add" always names the thing.
   - `[x]` **Issue #304**: a desktop has no floating button; the page's action is a button in the header (its plus
     sign below 1500px, labelled above), and Quick actions is in the avatar menu. A phone has one 56px round button
     where there was a 147×96px labelled pill with a second button above it. The smoke run fails a floating button on
     a desktop, or anything bigger than the one circle on a phone. Below 1500px the header's gaps and the net worth pill's
     padding are tighter by the 48px the button takes, so the header wraps no sooner than it did.
   - `[x]` **Issue #255 step 1**: one primary button per view (nine views had two to four); Tax → Returns' primary
     follows the year (open the year being lodged, then mark each person lodged, then close the year); the header's
     button is primary only when the page has none; the period chip is hidden on Net worth, Accounts, Settings and
     Calculators; Plan → Scenarios has About this page. The smoke run fails a view with two primaries or no About.
   - `[x]` **Issue #255 step 2**: every add button reads "+ Add" and the thing, lower case ("+ Add cash account",
     "+ Add holding", "+ Add goal"); every delete or remove is `.btn-danger`, the icon-only ones included (eleven
     weren't), and named for what it removes. `tests/wording.test.js` reads the markup for both, and the smoke run
     checks what is on each page.
2. `[x]` **One place for what needs attention.** Issue #305: notifications, notices, to-dos and checks as one list, one
   line per page.
   Design and decisions: `docs/design/attention.md`. Four PRs:
   - `[x]` **One list**: `lib/attention.js` feeds the bell (two groups, To do and Worth knowing) and Home's To do
     (the first four, in the same words). The to-dos only Home built are made with the rest; the month's review and
     lodging are one item each; an empty household is asked for nothing; dates read "31 Oct".
   - `[x]` **One line per page** in place of the strips ("2 to look at" and the first item, 44px), only for what is
     about that tab; it opens the bell showing that view's items. The smoke run fails a strip or a taller line.
   - `[x]` **Dismissing**: an Opportunity or a Worth knowing can be put away from the bell or Insights (a Watch
     can't); it is saved as `state.noticesDismissed` (migration step 27) by the title it had, so it returns when its
     figures change; Insights lists what is put away, with Bring back.
   - `[x]` **The cash-rate prompt** is a To do whose form opens in a dialog; Property's 319px banner is gone (its
     first tile moved from y=545 to y=271 at 390px) and it keeps one quiet line with the rate once the move is answered.
   - `[x]` **Follow-ups from review:** "After buying, less than six months of essentials left" counts on Plan →
     Scenarios (it sent you to Accounts); Insights' Dismiss is a ✕ in the card's corner, one tap; a page's line with
     one item that has its own action runs it (Property's opens the cash-rate dialog); and the journeys wait for the
     day's price read before reading a saved figure (`quiet()`), after `investvalidation` failed once on PR #317.
3. `[x]` **Records before tools.** Shipped v3.246.0 (PR #321). Issue #306 (one toolbar row above each list), with issue #259 (one rail, no sideways
   navigation) and #255's step 5.
   - Shared navigation: the owner chose a current-section picker wherever tabs do not fit, tabs where they do.
     Implementation and browser verification on `codex/records-before-tools`; design in
     `docs/design/records-before-tools.md`. Investments' phone rail replaces its outer rail with “‹ Net worth”.
     Merged as PR #320, shipped v3.245.0.
   - List toolbars shipped v3.246.0 (PR #321): the owner chose Search + Filters for Spending, with type and period inside Filters.
     Shares/Super move person selection into Filters; prices/import/bulk tools go in ⋯ menus. Records lead
     contributions and property charts. Implementation on `codex/records-before-tools-toolbars`; the smoke run now
     enforces the first record's top-half position at 390×844 and 1280×800. Measurements and accessibility coverage
     (including existing Shares findings) are in `docs/design/records-before-tools.md`.
4. `[x]` **Reading on a phone.** Shipped through v3.251.0 (PR #326). Issue #260 (report picker), then #258 (summaries instead of wide tables).
   - Report picker shipped v3.247.0 (PR #322). Design: `docs/design/report-picker.md`.
     The selected report leads; a searchable grouped chooser replaces the catalogue. Pins keep their saved frames.
   - Shared Reports summaries shipped v3.248.0 (PR #323); owner approved compact rows,
     expandable Details and optional Full table.
     Reports first, then scenario/projection and other comparison surfaces in coherent follow-up PRs.
     Design: `docs/design/mobile-report-summaries.md`.
   - Scenario comparison summaries shipped v3.249.0 (PR #324); approved
     pattern: one scenario selected, funding/monthly outcomes first, Details and optional Full table.
   - Projection tables shipped v3.250.0 (PR #325): one selected scenario, current/final
     net worth and loans gone first, intermediate years and milestones in Details; optional complete tables.
   - Final #258 surfaces shipped v3.251.0 (PR #326): month-by-month spending numbers
     and scenario purchase-funding summaries. Existing spending bar strips and report heatmap summaries
     are covered alongside the remaining optional comparisons. Step 4 is complete.
5. `[x]` **Finish.** (Every issue named here is closed.) Issue #254's remaining field families (one skin), #255's steps 3–4 (empty states, tooltip help),
   #301 (error summary), #307 (the period, legible), #308 (visual finish pass), #309 (one first-run path).
   - Investment transaction fields (#254) shipped v3.252.0 (PR #327): shared control skin
     for lots/distributions and shared labelled statement fields. Holdings/sale fields already use the adapter.
     Preserve all calculations and saves; use the existing 13px desktop standard and compact-cell variant.
   - Debt/offset/loan fields (#254) merged in PR #328: shared skins for balances,
     property-loan controls and rate changes; preserve inline names, mirrored offsets, labels and validation.
   - `[x]` Property acquisition-cost and depreciation fields (#254) shipped v3.253.0 (PR #330): shared controls,
     preserving the existing labels, constraints, calculations and saves.
   - `[x]` Property overview fields (#254) merged in PR #331: shared value, purchase, land-tax
     and ownership controls; preserve name/kind variants and all existing save/calculation rules.
   - `[x]` Property income fields (#254) shipped v3.255.0 (PR #332): shared manager-fee, receipt-frequency,
     rent-review and vacancy-date controls, preserving calculations and save rules.
   - `[x]` Property what-if fields (#254) shipped v3.256.0 (PR #333): shared loan-strategy, fixed-rate
     rollover and sale-estimate controls; preserve validation, saved assumptions and financial calculations.
   - `[x]` Property record-entry fields (#254) shipped v3.257.0 (PR #334): shared manager-statement
     and Activity controls, visible labels, preserving statement/interest logging and removal.
   - `[x]` Tax → People fields (#254) shipped v3.259.0 (PR #340): shared date/money/hour controls and the
     inline-name variant, preserving validation, person references and calculations.
   - `[x]` Tax → Returns fields (#254) merged in PR #341: shared compact worksheet controls,
     preserving validation, rental estimates, saved rows and open sections.
   - `[x]` Tax → This year fields (#254) shipped v3.261.0 (PR #342): shared household, sacrifice,
     top-up and payslip controls, preserving validation, premium sourcing and financial calculations.
   - `[x]` Standalone calculator fields (#254) shipped v3.262.0 (PR #343): shared stamp-duty, LMI,
     repayment and borrowing-power controls, preserving session-only inputs and estimates.
   - `[x]` Scenario fields (#254) shipped v3.264.1 (PR #346): the editor, every kind of change, the template questions and the purchase/invest
     calculators — 72 distinct fields, none on the shared skin before — on it now, calculator labels tied, the LMI
     quote readable. Preserves drafts, validation, the changed/unusual tints and every figure. Left under #254: the
     first-run setup sheet and unclassed fallback controls.
   - `[x]` The last #254 families, shipped v3.264.2 (PR #347): the first-run setup sheet and every control still on the base fallback — about 150
     in 37 files — on the shared skin or a named variant (passcode; spending grid as compact cells; property name as
     inline name). The smoke run now fails any field off the skin. Closes #254. Also: a background save (the morning's
     prices) is no longer credited in the activity log to whoever touched the page within the next 1.5s.
   - `[x]` One first-run path (#309), shipped v3.265.0 (PR #348): the first month waits while the setup sheet is open (or about to open by
     itself), the planning profile's second count is gone from Home (Reports keeps it), the intro no longer offers
     sample data beside the card's button, and an empty household's This month and Net worth say what's missing with
     a link onward instead of $0. Guided setup stays the one way back, after Reset too. Journey: `firstrunpath`.
   - `[x]` #255 step 3, empty states, shipped v3.266.0 (PR #349): every empty, no-results and report-empty state says what fills it, with the next
     step as a control (pages.md §4) — `emptyStateHtml()` in `lib/empty.js`, about 30 states and every report — and
     the smoke run checks each one in the empty household. Also: a page change no longer closes a sheet opened while it
     waited to apply (on a slow device, startup closed an empty household's setup and marked it skipped). Step 4
     (tooltip help to ⓘ) follows in its own PR.
   - `[x]` #255 step 4, tooltip help to ⓘ (every view below, #255 closed): migrate view by view, starting with Spending. Explanations use
     the existing help controls; chart figures retain hover titles with screen-reader labels. Full charts keep
     their existing tap tooltips. Native figure titles remain hover-only on touch. Spending shipped v3.267.0
     (PR #351), with the smoke check and `spendinghelp` journey, including the fix for sticky phone section headers
     intercepting ⓘ taps. Projections shipped v3.268.0 (PR #352): basis/source, assumption fields, shaded-range and CSV
     help behind the section ⓘ, with described fields and the `projectionhelp` journey. CI also exposed Trim’s
     empty-state scroll landing behind sticky headers: destinations now allow for their heights, and the journey
     checks the completed scroll rather than an intermediate position. Tax → This year shipped v3.269.0 (PR #353): cap,
     warning and household-setting help behind ⓘ, visible warnings retained, waterfall figures labelled and help
     kept in step with live patches (`taxhelp`). Reports → Month is now in progress: accessible month-strip
     controls with exact figures and selected state, preserving month navigation and report values (`monthhelp`).
     Separate 44px targets scroll locally on narrow screens so adjacent months cannot steal each other’s taps.
     Property follows.
   - `[x]` #255 Property portfolio summary: move equity, cash-flow and yield explanations behind
     the shared section ⓘ; label equity/debt chart values for assistive technology. Property-card
     figures and actions remain a separate follow-up. Journey: `propertysummaryhelp` (320/390/1280px,
     both themes); the smoke ratchet covers this summary and chart, and axe scans the expanded help.
   - `[x]` #255 Property-card figures: move badge and tile explanations behind the shared ⓘ,
     keep their wording current on live edits, and preserve open help through a card redraw.
     Journey: `propertyfigurehelp` (320/390/1280px, light/dark), plus the summary/validation/overview regressions.
     The smoke ratchet covers the card figures and axe scans their expanded help. Property editor action
     tooltips follow separately.
   - `[x]` #255 Property action help: expose recording-value, move-to-loan and loan-export
     explanations to touch and keyboard, retain action semantics and preserve open help on redraw.
     Journey: `propertyactionhelp` (320/390/1280px, light/dark), including stored-state checks, recording,
     moving to the earliest loan, Undo and actual CSV download; scoped axe covers the actions and menu.
     CI exposed the two-loan LVR badge exceeding its 320px card with wider Linux fallback fonts.
     Badges now wrap within the card; the journey explicitly uses DejaVu Sans for badges and reports
     viewport/element bounds on an overflow. This regression fails before the width cap.
   - `[x]` #255 remaining Property chart/schedule help: accessible loan/acquisition segment values,
     linked depreciation schedule explanations behind ⓘ, and the Property-wide tooltip ratchet.
     Journey: `propertyremaininghelp` checks exact/escaped chart labels, live patches, schedule help at
     320/390/1280px in both themes, stored-data invariance, described errors, saves and redraw focus.
   - `[x]` #255 Cash flow → Income help: accessible composition values, explained hourly dashes,
     touch/keyboard CSV guidance, and current scenario instructions; preserve calculations and saves.
     Journey: `incomehelp` covers shared/zero/positive hours, exact chart names and live patches,
     tax/saved-income invariance, folded accessibility descriptions, CSV/template downloads and import review.
   - `[x]` #255 Investments → Summary help: explain liquid assets, property equity and purchase
     funding behind shared ⓘ controls; label allocation/mix segments and preserve funding assumptions.
     Journey: `investmentssummaryhelp` covers 320/390/1280px in both themes, financial-data/figure
     invariance, folded header descriptions, redraw focus, live labels and empty guidance. Allocation
     help now distinguishes portfolio liquidity from cash/offset funding without assuming investment sales.
     CI on PR #360 exposed a test race in `propertyremaininghelp`: it chose a tab before the
     responsive picker was decorated, then waited on that now-hidden tab. It now waits for the
     picker to be attached before deciding between the picker and desktop tabs.
   - `[x]` #255 basic investment help (Cash/Super/Vehicle/Other): described snapshot actions,
     Super estimate and vehicle-method explanations reachable without hover, and named composition bars.
     `basicinvestmenthelp` checks keyboard/touch help at 320/390/1280px in both themes, descriptions
     in the accessibility tree, exact/escaped chart names, saved snapshots, focus and Super-help redraws.
     `ledgerFieldId` exposes the existing stable-id recipe so actions can describe the field help directly.
6. `[x]` **Larger workflows.** Issues #264 (search) and #265 (import), a design pass each, as already agreed. #265's last slice is backup restore, below.

Alongside, not blocking: #267 (see "Journeys that fail now and then" below), #282 (setup focus — not reproduced; the trace from PR #284 is
waiting for a failure), #299 (real screen readers and devices — needs a person with the devices), #300 (negative budget
amounts — a decision for the owner).

## Journeys that fail now and then — issue #267

`[x]` Four causes found by running the journeys many times, slowed and in parallel (`JOURNEY_CPU=6` slows every page;
several runs at once load the machine), and each fixed where it was:

- **An app bug.** The scenario cards' break-even figures are filled a tick after the cards are drawn. If the
  household was replaced in between (reset, import, sample data, another tab's save), the cards on screen named
  scenarios that were gone and `scenarioTotals()` threw. It now skips a scenario that isn't there.
- **A slow save.** A page's one line of notices was redrawn inside every save, reading every notification and all
  the advice: saving a transfer went from about 225ms to 360–480ms on the speed budget's slowed CPU, and its share
  of a full redraw from about 40% to 54–63% against a 60% limit (it failed one local run in three). The line is
  drawn after the save, as the bell's badge is, and the advice is worked out once per pass. Back to about 200ms, 40–45%.
- **A wait that sometimes never came.** Playwright's "networkidle" in a second tab: 249 requests made, none in
  flight, thirty seconds, time out (3 times in about 150 runs). The app now sets `data-wp-settled` when its startup
  reads have finished, and the journeys wait for that — every journey starts from it, so no price or cash-rate read
  lands halfway through one.
- **A helper that watched the wrong dialog.** `answerDialog` waited for `.app-dialog` to go; when one question
  follows another the second was already there, and it waited thirty seconds on it. It tags the dialog it answers.

PR #349 (v3.266.0) fixes a related startup race: a delayed page change closed setup that opened while it waited.
That is a possible lead for #282, not an established cause of its keyboard-open/Escape focus failure. Keep #282
open until a deterministic regression connects that failure to the fix; retain the focus trace and atomic checks.

Every `waitForFunction` that times out now says what it was waiting for. **Not explained:** setup closing with focus
on the page body (#282) and "Guided setup" blocked by setup's backdrop (PR #311) did not recur in 150 runs of those
two journeys; the click now reports what was in its way. The Transfer journey's one failure did not recur either.

## Urgent mobile Investments navigation regression

`[x]` Merged in PR #329. Reported after PR #327 in Android Chrome's installed app: Investments cannot leave Summary or return to Net worth.
On `codex/fix-mobile-investments`, wire the mobile back button through normal navigation. Restrict the picker observer
to navigation mutations so it and help decoration stop waking each other and continuously hiding the native
select. Idle rail mutations fell from 242 in two seconds to zero. Add a touch journey entering from Net worth,
choosing Shares/Super/Summary, checking idle stability, going back, and entering again. Chrome journeys and a
WebKit reproduction pass; native Android installed-app confirmation remains for the released fix.
Keep the completed debt/offset field work separate (PR #328; all six checks passed).

## Shares quick price-change checks

`[x]` Shipped v3.258.0 (PR #335). The owner chose all eight range buttons as a financial-app-style strip
on phones and desktop, a selected pill and horizontal scrolling only where needed. Gain/loss sits with
the total. Preserve 44px targets, Clear independence, existing ranges/calculations and section pickers elsewhere.

## Budget clarity — issues #336–#338

`[x]` Shipped v3.263.0 (PR #344): totals-first planned Cash flow with expandable detail and an explained running
balance; baseline/scenario Needs–Wants charts reconciled with the existing financial totals.

## A quick tour — issue #339

`[x]` Shipped v3.264.0 (PR #345). Optional and replayable: offered once after the first-run setup closes or the sample household loads (never
beside the setup sheet — #309's one path), remembered per browser, and always in the avatar menu. It walks the real
navigation, then ends on the first-month steps (`lib/setup.js`) instead of a second checklist.

## Readable balance dates — issue #308

`[x]` Use the shared display-date formatter for Home’s recorded-balance date. Verify the bell’s due dates already use it; preserve ISO dates in storage and inputs, calculations and today’s date when another period is selected.

Verified with `homedates` at 320/390/1280px, both themes, with a past reporting period and unchanged saved balances; rendered text rejects ISO dates. Notification due dates already use `fmtDate`. Other #308 polish items remain open.

## Financial colour meaning — issue #308

`[x]` Use the chart palette for property debt and the standard warning ink with normal weight for the Medicare levy surcharge note. Preserve numbers, notice visibility and wording. Verify default and live-patched tax notices, both themes and phone/desktop layouts, with before/after screenshots. Other #308 items remain separate.

`financialcolours` verifies the blue debt segment and matching legend, warning ink/weight in both themes, unchanged surcharge wording, no overflow, and the same live-patched notice through hospital-cover changes. Before/after screenshots cover 390/1280px; scoped axe covers both surfaces at 320/390/1280px.

## Quiet category delete actions — issue #308

`[x]` Keep category delete actions visible but quiet at rest, with danger colour on hover or keyboard focus. Preserve accessible names, focus indicators, touch targets and existing delete/Undo behavior. Verify phone/desktop and both themes, with before/after screenshots.

Verified `categorycolours` and existing `categories` journeys (quiet/hover/focus colours, keyboard focus indicator, names, renames and validation), plus 12 scoped axe states at 320/390/1280px, light/dark. Screenshots compared at 390/1280px.

## Home card balance — issue #308

`[x]` Size the first-row cards to content, remove the redundant wide outer goal card, and compact the collapsed desktop weekly recap. Preserve figures, links, expanded content and saved card arrangements. Verify phone/desktop in both themes with before/after screenshots.

Verified with measured `homebalance` heights/overflow, both themes at 320/390/1280px, unchanged financial data and expandable recap; `homecompare` and `assessmentux` pass. Before/after screenshots at 390/1280px and 12 scoped accessibility states (default/expanded) have no violations, contrast failures or overflow.

## Quiet sidebar footer — issue #308

`[x]` Keep one local-storage/backup line in the sidebar. Move the full privacy explanation and version/update details to Settings → Preferences, keeping avatar actions, release-version parsing and the existing backup shortcut. Preserve privacy wording and verify desktop/phone, both themes, before/after screenshots and real update/backup entry points.

Verified with `sidebarfooter`: preserved privacy warnings, one parsed version marker matching the avatar, real update responses from Preferences and avatar, sidebar backup/cancel and phone backup navigation without changing balances/backup status. Both-theme screenshots at 390/1280px and eight scoped axe states at 320/390/1280px pass. About actions use shared buttons after axe caught the old feature link’s small adjacent target.

## Report chart label size — issue #308

`[x]` Fit report bar/column charts to their measured width so shared-token SVG text stays at its intended size. Reduce month-label density on phones; preserve chart values, report tables, printed charts and detail-page reuse. Verify resize, hidden/reopened views and both themes at phone/desktop sizes with before/after screenshots.

`reportlabels` measures 1:1 SVG/CSS text sizing at 320/390/1280px in both themes, month-label separation, stable print output, in-place resize, reopened Reports and shared Detail charts. `reportsummary`, all 172 test files and 12 scoped axe states pass. Before/after screenshots reviewed at 390/1280px; static print sizing and label density remain unchanged.

## Visible month in the period header — issue #307

`[x]` Show the effective month on Home → Overview and Cash flow → Budget/Income, including the implicit month when a whole year is selected. Tax keeps the year label; Spending keeps its current explicit-month label pending its range-control follow-up. Refresh labels on navigation without changing period calculations or selection. Verify calendar/financial bases, past years, keyboard/touch changes and today’s balance qualifier.

Verified with period-label unit cases (current/past financial and calendar years, explicit/implicit month and annual Tax), `periodheader`/`homedates` journeys, and 24 scoped axe states at 320/390/1280px in both themes. Navigation and keyboard/touch changes keep visible/accessibility labels current; today’s balance date remains today. The visible “not today” flag is now included in the accessible name, with text spacing that matches the visible phrase.

## Spending and Reports date clarity — issue #307

`[x]` Keep Spending Month/Year/All as local views of the selected period, label them List dates, and show the actual list window in its heading even with Filters closed. Dated filters/trips retain precedence and show their effective dates. Reports names its selected year and actual report dates without referring to “the header”. Preserve range/filter semantics, values and today qualifiers; verify selection from both header and list, both year bases, custom dates and trip overrides.

Verified with `periodranges` using synthetic month/year/all totals, global selection changes, filter/trip intersections, calendar/financial years, custom report invariance and print dates; `periodheader` and `reportsummary` pass. Date-label/render unit cases and 30 scoped axe states at 320/390/1280px in both themes pass. Screenshots reviewed; full smoke retains first-record budgets.

## Long-form error summaries — issues #301 and #267

`[x]` Add a shared polite error count and links at the top of each property card, person’s tax return, purchase calculator and Tax → People card. Reuse field messages and labels; reveal tabs/disclosures before focusing. Preserve invalid long-form drafts through redraws, clear summaries as errors resolve or rows disappear, and leave short editors on inline errors. Add targeted keyboard/touch, redraw, error-state and overflow coverage at 320/390/768/1280px in both themes; #267’s wider catalogue and real-device work remain open.

Verified `errorsummaries` over four forms × four widths × two themes: both links focus unobscured fields, local/page bounds hold, invalid drafts survive redraws, correction/closing clears them, and deleting a preceding row preserves the surviving record’s draft. Saved figures remain unchanged by error navigation, and user text remains text. CI adds 96 scoped axe checks and separate error screenshots; all 96 pass locally. Existing property/tax/calculator/return/people/short-editor regressions, all 172 test files and full smoke pass. Wider #267 work remains open.


## Shared import discovery — issues #265 and #267

`[x]` First coherent slice of #265: one Import data chooser reachable from the avatar menu, search and contextual import controls. Group bank/loan statements, broker trades, property statements, payslips, prices and spreadsheet rows by what they change. Each choice explains the destination and opens the existing tool with its disclosure revealed; it does not choose a file or start a parser. Backup restore sits in a clearly separate replacement section and keeps its existing confirmation flow.

Design contract: native modal, contained keyboard focus, Escape/Back/close return to the opener; selecting a tool replaces the chooser history entry and focuses the revealed tool after navigation. Missing people/properties/holdings lead to a useful setup action rather than a dead control. Cover every destination, keyboard/touch, no saved changes on chooser cancellation/navigation, empty households, long-content reflow and axe at 320/390/768/1280px in both themes. Parser-specific review, recovery and persistence changes follow separately; #265 remains open. Interaction contract and validation scope: `docs/design/imports.md`.


## Exact-record global search — issues #264 and #267

`[x]` Use stable record identities for search destinations. Transactions and income open read-only Details, so an old transaction remains reachable without changing the selected period or saved Spending filters. Resolve the identity again when selected; deleted records produce an explicit message rather than opening a neighbouring result. Existing Details destinations reveal records independently of collapsed source groups.

Design contract: search shows type and useful date, account or person context. Keyboard arrows move among results, Enter opens the focused result, Escape and Back dismiss search, and Back from Details returns to the origin. Search is a modal with a contained focus order. Add a small navigation-only catalogue for Reports and Calculators; financial mutations, imports and exports retain their existing review flows. Issue #265 gets its own design pass. Cover identity races, duplicate names, historical records, unchanged filters, keyboard/touch navigation and narrow layouts; broader #267 coverage remains open.

Implementation and interaction contract: `docs/design/search.md`. Verified exact historical and computed-income destinations, duplicate names, deletion/reordering/renaming, collapsed Budget sources, navigation actions, keyboard/touch and unchanged filters. The focused journey passes axe at all eight size/theme combinations and at 6× CPU throttling. Unit and lint/type/style checks and full page smoke pass; full journeys and PR checks complete the release validation.


## Mobile bills confirmation — reported after v3.272.0

`[x]` Fix the mobile cascade that turns the confirmation grid into an inline flex row and squeezes bill names. Identify repeated due occurrences clearly with the budget-line name and contextual account/category, without merging distinct payments or changing stored data. Reproduce with synthetic monthly bills, same names and long labels; verify phone/desktop layout, confirmation dates/amounts and no duplicate logging. Keep shared import discovery on its own branch.

The regression fails against v3.272.0 with a flex row and a 22px generic-name column at 320px. Rows now use a div grid with one label per control; the checkbox label occupies the whole first row on phones. Saved names are preserved with account/category context, a note for generic names, and explicit full due dates/repeated-payment guidance. `billconfirmation` passes at four widths × two themes with axe, cancellation, amount/date edits, unchecked payments, unchanged plans and no repeated logging. Synthetic screenshots are CI accessibility artifacts.


## Payslip review before saving — issues #265 and #267

`[x]` Stage pasted/direct-PDF/recognised-PDF payslips without writing year-to-date figures. Show the destination person, proposed and saved YTD dates/figures, missing/invalid/duplicate/older states and an explicit apply action. Dismissal and parse failure leave saved figures unchanged; keep Undo and reject stale/deleted-person applies. Inbox files remain pending until explicit Finish review. Preserve the existing separate salary/pay-record actions and financial calculations. Cover read/dismiss/retry/apply/Undo, older/duplicate/partial input, stale saved figures, PDF recognition, narrow layouts and axe; broader #265 recovery remains open.

Verified with the payslipreview journey at 320/390/768/1280px in both themes, eight scoped axe scans and 6× CPU throttling. It checks all review states, retained failed text, unchanged saved data on read/dismiss, stale/deleted-person safeguards, guarded Undo, direct/recognised PDFs and cancelled reads. Existing salary/pay-record actions and Undo remain separate and pass. The raw first-read storage check remains; later comparisons omit only deferred activity entries from earlier explicit edits.


## Broker trade review and recovery — issues #265 and #267

`[x]` Keep broker reads staged, with explicit destinations when a ticker is ambiguous, stable holding identities, visible person/currency/date/count context and source-currency mismatch checks. Add keyboard file selection, retained paste text, clear loading/error/cancel/retry states and protection from late reads. Apply only the reviewed holdings; reject stale review snapshots and guard Undo against later edits without replacing unrelated assets. Preserve FIFO maths and current quantities. Cover duplicates, partial/malformed/mixed-currency input, reordered/deleted destinations, cancellation, retry, apply/Undo and four-width/theme accessibility; broader #265 workflows remain open.

Verified brokerreview at 320/390/768/1280px in both themes with eight scoped axe scans and a separate touch context; 6× CPU throttling passes. Tests cover ambiguous/currency-mismatched targets, duplicates, invalid/partial input, explicit skipping, stale/reordered/deleted holdings, apply and guarded Undo, error/retry and late cancelled reads. Parser tests preserve distinct source references and reject invalid dates, unsupported explicit sides and overflowing consideration. Existing FIFO and share quantities are unchanged. Full release checks complete the validation.


## Mobile user menu viewport bounds

`[x]` Keep the avatar menu inside the usable visual viewport, above mobile navigation and safe-area insets. Scroll the menu itself when needed, including short/landscape screens and larger text. Keep its first/last controls reachable by keyboard and touch, restore focus on Escape and update bounds on viewport/header changes. Reproduce the current crop with synthetic data; verify 320/390/768/1280px, both themes, expanded/compact headers, height changes, all menu entries and axe. Keep bank-read recovery separate.

Verified the released menu fails the viewport regression; the fix passes four widths in both themes with eight axe scans, compact headers, landscape/short screens, larger text, simulated safe-area navigation, visual viewport zoom, native keyboard focus and touch scrolling/tapping. Internal scrolling does not trigger pull-to-refresh; Escape restores avatar focus and household data is unchanged.


## Bank statement read lifecycle — issues #265 and #267

`[x]` Replace stale statement previews while a new file is loading; show a named loading/error state with Cancel and Retry. Keep the file available in this tab for a read retry, invalidate cancelled/superseded reads and household replacements, and guard PDF recognition handoffs before they can open another tool. Reads, failures and cancellation leave saved financial data unchanged. Preserve existing review mapping, duplicate detection, account/loan semantics and confirmation/Undo. Cover CSV/PDF read failure/retry, late successful/failed reads, replacement households, stale prior previews and four-width/theme keyboard/touch accessibility. Shared-file cache lifecycle and remaining review/parser work stay separate in #265.

Implemented the read contract in docs/design/imports.md. The deterministic regression fails on released main because its old preview remains confirmable. Loading/error states pass four widths in both themes with sixteen scoped axe scans, retained-file Retry, escaped/wrapping names, keyboard focus and separate touch recovery. It holds both raw reads and completed PDF extraction, covering cancelled bank/payslip/property results, late errors, newer selections, household replacement and inbox retrieval races. Reads/errors/cancellation preserve in-memory and persisted data; inbox confirmation and Undo retain their existing behavior. Existing parser/mapping/loan semantics remain unchanged; broader #265 work stays open.

## Property statement handoff and inbox completion — issues #265 and #267

`[x]` Keep recognised property statements staged until explicit successful Log statement. Opening, choosing a property or discarding a read must not move an inbox file to Imported. Await navigation instead of a fixed timer; resolve live property identity and invalidate stale household/selection callbacks. Name the source and destination, preserve the review through redraws, offer Discard read and keep manual entry, duplicate confirmation, logging and Undo semantics. Reproduce early inbox completion with synthetic data and cover cancellation, stale destinations, navigation, redraws, confirmation/Undo, narrow layouts and accessibility. The unresolved setup-focus investigation #282 remains open; its prior stress runs did not establish a cause.

The regression fails on v3.276.0 because opening the review prematurely moves the inbox source. The staged review names its source and property, preserves raw edits on redraw, supports Discard read, and uses the same path for direct PDFs. Log rechecks live identities after duplicate confirmation and marks the inbox only after an observed successful save. Storage errors keep the source pending and offer an unsaved rollback without duplicate logging. Logging and Undo now use commit(keys), reducing bare persistence calls by two. Navigation awaits showPage; stale navigation/selection/direct-read callbacks are rejected. Existing statement maths and record semantics remain unchanged.

## Property chooser modal access — issues #265 and #267

`[x]` Make the multi-property statement chooser a native modal with a contained keyboard order and an inert background. Keep Escape, Close, backdrop and browser Back consistent, restore a visible opener on cancellation, and select only a live investment-property identity from the same household after confirmed closure. Preserve the one-property shortcut and no-property guidance, and do not change financial data on choice/cancellation. Reproduce keyboard escape on released main; cover four widths/themes, long/duplicate names, keyboard/touch, native accessibility tree, deleted/replaced targets and the existing property statement workflow. Shared-file cache recovery remains separate.

Released v3.277.0 fails the deterministic Tab-containment regression. The native chooser passes eight width/theme axe scans and native accessibility-tree isolation, Escape/Cancel/backdrop/Back, opener replacement/visibility, stale/reordered targets, one-time selection, short-screen scrolling, history timeout and touch. Selection now waits for confirmed overlay closure and rechecks the household and property object; no financial writes are introduced. Owner/state/purchase-date context helps distinguish duplicate names, with escaped wrapping text. Existing import review semantics and shared-file cache behavior are unchanged.

## Error-summary destination focus investigation — issue #267

`[x]` Investigate the recorded local errorsummaries timeout waiting for its target to be focused and unobscured. Record the field identity, current focus, field/header/viewport bounds, hit testing, scroll and redraw events at each activation and on failure. Reproduce the cause deterministically before changing product behavior; preserve the existing atomic focus/visibility checks without retrying into a pass or extending sleeps/timeouts. Verify keyboard/touch, changing viewport/header geometry, collapsed sections, redraws and saved-data invariance. Keep setup-focus issue #282 separate unless evidence establishes a shared cause.

The standard-height failure remains unproven; it now gets per-activation identity/focus/layout/hit-test traces rather than an anonymous timeout. Two deterministic related defects are confirmed: whole-window centering hides the top of a field under a sticky header on short screens, and rebuilding a summary can move a still-focused draft off-screen. Position within the actual header/navigation/visual-viewport bounds, follow the live focused field through layout/redraws, and release on manual scrolling or changed focus. The errorsummarybounds journey covers all four widths/themes, four heights, redraws, zoom and native manual-scroll release without weakening existing assertions. No financial writes or setup-focus changes are introduced.

A traced standard-height run also caught a requested link receiving no click during header reflow, with its destination node unchanged. The driver now focuses its source and awaits actual header transitions before the gesture, preserving all destination checks and timeouts. Pointer/source-geometry traces remain for any recurrence; this does not establish the cause of the original untraced run.

## Preserve pending shared files during app updates — issues #265 and #267

`[x]` Keep the service worker's pending shared-statement cache when an accepted app update purges cached app resources. Use the same cache identity for activation, update cleanup and share delivery. Preserve the pending file's bytes and metadata on successful, failed and repeated update refreshes while retaining shell re-prime and response semantics. Prove the existing update handler deletes a pending share, and cover the worker lifecycle plus real browser CacheStorage. Broader shared-file pickup/confirmation/retry lifecycle remains separate; this does not change import or financial data semantics.

The accepted-update handler now excludes the shared-input cache from its purge, using the same constant as activation and share delivery. Six worker tests cover file bytes/metadata, stale-resource removal, shell re-prime and reply behavior, network/HTTP/cache-write failures, repeated updates, activation and share-target POSTs. The real-browser shareupdate journey covers successful and dropped-connection refreshes, retry and reload with unchanged household data. Both regression layers fail on released main. File pickup/confirmation retention remains explicitly separate.

## Signed budget and income amounts — issue #300

`[x]` Choose the existing allowed-negative rule for planned budget and income lines. Document signed monthly/yearly totals, gross-versus-net income treatment and projection effects; make the amount fields' help state the meaning before an adjustment is entered. Preserve saved values and calculations, retain blank/invalid-number validation, and show signed amounts in row summaries. Add a journey that verifies stored/reloaded negative budget, Net and Gross adjustments, totals, keyboard/touch, four-width/theme accessibility and unchanged actual transactions. No silent migration, clamping or new financial rules.

The signed-amount policy is now explicit in the validation contract and described by accessible Amount help for Budget, Net and Gross lines. Existing saved values, signed summaries and calculations are retained. The signedamounts journey checks stored/reloaded adjustments, monthly surplus and annual projection effects, combined gross pay and super, blank drafts, type-dependent help, keyboard/touch and 24 scoped accessibility scans at four widths in both themes; actual spending and income-received records stay unchanged. The local server does not emulate production’s nested-route 404 redirect, so persistence is verified by reloading Home.

The first CI journey run failed an immediate post-tap focus assertion, while the local full suite and CI accessibility scans passed. A traced repeated run also exposed a hidden editor after switching income type: the driver did not wait for the preceding history-based close before reopening. It now waits for close/open visibility and proves focus transfers from Frequency to Amount after a single label tap, awaiting the resulting focus with pointer/click/focus diagnostics on failure. No gesture retries or manual focusing of Amount are used. The original untraced CI tap failure’s exact cause remains unconfirmed.

## Import and row-editor focus investigation — issues #265 and #267

`[x]` Investigate the merged signed-amount journey’s traced touch-label failure and the import chooser’s restore-focus timeout. Preserve the failing single-gesture focus and destination assertions. Trace native label forwarding, active overlays, redraw/node identity and navigation completion; establish deterministic regressions before changing product behavior. Keep financial calculations and saved data unchanged, retain diagnostics for any unconfirmed failure, and validate the resulting fix through focused and full CI checks.

Two controlled reproductions establish the follow-up scope. Backup controls lose focus in both the synchronous and asynchronous safekeeping redraws; both now use `keepUi`, and the importrestorefocus journey also verifies deliberate focus movement remains respected at all four widths/themes. Rapid native label-only taps select the label text and focus the row container, reproducing the recorded CI symptom; the old driver’s all-focus assumption fails deterministically. Independent interactions now tap the name field before Amount’s label, preserving native selection with no fixed waits, gesture retries or manual focus of Amount. rowlabelfocus verifies 48 activations with unchanged saved data, and signedamounts retains control-identity/selection/inertness/event diagnostics. Its editor helper reuses an open row and awaits actual navigation before opening another. Both the original untraced failure and wider physical-device checks retain their stated limits.

## Bank statement confirmation save failure — issues #265 and #267

`[x]` Reproduce a failed bank/loan import save marking its inbox source imported and reporting success. Observe successful persistence before completing the source or offering the normal result/Undo. Keep an unsuccessful source pending, block duplicate confirmation of the unsaved attempt, and explain the existing in-memory/unsaved state with backup and close recovery. Preserve existing parsing, mapping, financial calculations and successful confirmation/Undo. Cover failed storage and save conflicts, unchanged durable data, inbox completion, repeated confirmation, household replacement, keyboard/touch and four-width/theme accessibility. No saved schema or new financial rules.

Released main reproduces the source-completion bug when localStorage rejects a confirmation. The import result now reports an observed successful save before normal completion/Undo. A failed attempt keeps its inbox source pending, retains its unsaved in-memory records, blocks repeat confirmation and offers the existing recovery-copy download without marking a backup. Closing preserves those records; reloading restores durable data. Later explicit conflict resolution updates the status through `keepUi` while retaining the pending source. The bankconfirmfailure journey covers both storage/conflict failures, failed/successful downloads, reload, normal confirmation/Undo, loans, source escaping, keyboard/touch and 16 width/theme axe states. Its mock-inbox reload blocks service workers so the network fixture remains active; shared-file cache pickup remains separate.

## Readable history and import dates — issue #308

`[x]` Inventory the remaining system-generated ISO date labels outside inputs, including property histories/statements, received income, month review, report assumptions and bank/loan import summaries. Use the shared display formatter with year context for historical dates. Preserve saved ISO values, date-input values, source text, export formats, financial calculations and risk wording. Reproduce raw date labels on released main, cover relevant expanded states at four widths in both themes, and verify display changes leave stored data and calculations unchanged. Broader visual-polish closure requires evidence for every original finding.

The remaining report/review/receipt/property/import date labels now use the shared formatter with year context, including overdue-card titles and relevant accessible names. Inputs, stored dates, checklist keys, report metadata exports and literal source names/notes stay unchanged. Both focused unit and browser regressions fail on released main. The displaydates journey covers eight expanded surfaces at four widths/themes, with 64 scoped axe scans and exact stored-data/totals/projection invariance. It also exposed and fixed bank-preview heading order and narrow closing-balance label wrapping without changing its checkbox behavior.

The #308 closeout audit maps every original finding to its merged fix or explicit exception, including the notice strips superseded by #305. A reproducible screenshot tool captures 28 matching original-baseline/proposed images per checkout at 390/1280px, light/dark, using the same invented household. Representative pairs were inspected; all earlier polish journeys pass. CI generates those audit artifacts only when the audit report changes. The page smoke scan rejects visible raw dates in the synthetic demo outside inputs, source/code literals and diagnostic logs. Physical-device/reader checks remain #299.

The first full CI journey run caught stale ISO-text expectations in recurring-rule previews and report/print disclosures. Those assertions now require readable dates while the CSV metadata assertion still requires ISO. Both focused journeys pass locally; all other journeys and performance budgets passed in that initial run.

## Spreadsheet row imports: review, confirm and guarded Undo — issues #265 and #267

`[x]` Bring the Budget, Income and Assets CSV imports to the shared Select → Review → Confirm → Result contract. Defects found by reading, each to be reproduced on released main first: Undo truncates `state.shared`/`state.income`/`state.assets` back to their old length, so it removes rows added or keeps rows deleted since, and never removes rows a budget import put on an investment property (or the categories it added); a property deleted between preview and confirm silently sends its rows to shared expenses; a household replaced during the preview (reset, restore, sync) receives the confirmed rows, and Undo then truncates the new household; a file read finishing after Cancel or a newer choice replaces the review; imported rows name their account without its id (0006), so a rename skips them; a failed save still reports "imported". Do: undo by the created rows' identity, refusing rows edited since; recheck property and household identity at confirm, sending a changed destination back to review; invalidate stale reads and pending reviews on household replacement; link accounts through `setRowAccount`; save with `commit(keys)` and report success only after an observed save, keeping the review otherwise. The review names each row's destination and flags likely duplicates (an existing row, or an earlier row in the same file, with the same name, amount, frequency and destination). The owner chose: duplicates are left out by default, with an Include duplicates checkbox. Parsing, defaults, templates and financial calculations are unchanged; no saved schema change.

All eight defects reproduce on released v3.277.7 with the synthetic demo household: Undo leaving a property's row and the new category; Undo removing a row added later and keeping the imported one after an earlier deletion; a deleted property's row landing in the budget; a replaced household receiving a review drawn against the old one; a read finishing after Cancel bringing its review back; an unlinked account; "1 asset imported" when storage refused the save; and a re-imported file doubling its rows. The three imports now share `components/rowimport.js` (the read, review, confirm and result) and `calc/rowimport.js` (duplicates, apply and Undo by identity), each fixing these at the cause. The three copied preview renderers and the length-truncating Undo handlers are gone, which leaves 2 fewer bare `persist()` calls and 10 fewer direct state writes in the ratchet. The `rowimports` journey covers every case at four widths in both themes, with 32 scoped axe scans, keyboard and touch; unit and render tests cover duplicates, destinations, apply, refusals and escaping. The price paste/Google Sheet import and backup restore are the remaining #265 slices.

## Pasted share prices: review, confirm and guarded Undo — issues #265 and #267

`[x]` Bring Investments → Shares' "paste prices by hand" to the shared Select → Review → Confirm → Result contract. Reproduced on released v3.278.0 with the synthetic demo household: a price of 0 empties a holding and −3 makes it worth −$780 (the Google Sheet read already rejects both); a quoted `"1,234.50"` is read as 234.50; two different prices for one ticker apply the last silently and count "2 prices updated"; an exchange prefix naming another market (`NASDAQ:VAS`) prices an ASX holding; prices are written with no review and no Undo; and a save that doesn't happen still says "1 price updated". Do: parse each line through the shared CSV parser with the sheet's own number rules, rejecting a non-positive price and a line with more than one number after its ticker; review before writing — each holding with its current and new price and the change, the exchange rate and benchmark rows, and what is left out and why (no holding, unreadable, two prices given, another market, held on two markets without a prefix); flag a change over 50% for checking; recheck the holdings at confirm and review again if they changed; save with `commit(keys)`, reporting success only after an observed save; and an Undo that restores the previous prices only while nothing has priced those holdings since. The Google Sheet read and the app's own daily prices keep applying directly; `applyPrices` gains an optional market match the sheet never sets.

All seven reproduce on released v3.278.0. The paste box now reads into a review (`calc/pricepaste.js`, `components/pricepaste.js`) and writes only through it, with `commit(["assets", "fx", "benchmark"])`; `applySharesPaste` and its line splitter are gone (one fewer bare `persist()`). The `pricepaste` journey covers every case at four widths in both themes with 8 scoped axe scans and a touch update; unit and render tests cover parsing, markets, conflicts, the signature, apply/Undo and escaping. The Google Sheet read is unchanged. Backup restore is the remaining #265 slice.

## Backup restore: check, review, observed save and Undo — issues #265 and #267 (closes #265)

`[x]` The last #265 importer. Reproduced on released v3.279.0 with the synthetic demo household: with storage refusing the save, restoring says "Backup imported" while the tab shows the restored household and a reload brings back the old one; there is no Undo, and the dialog says so; a file with nothing but `{"income":[],"home":{}}` passes as a backup and, behind a dialog that names nothing it contains, replaces a household of 20 budget lines with an empty one; a malformed file (`income: "x"`) is offered as a replacement before it is checked, and only then refused. Do: check the file before asking anything (a backup's lists are lists, and it migrates in a copy), in `calc/restore.js`, shared by Settings and welcome.html; the dialog lists what the backup holds beside what this device holds, its date and who saved it, and says plainly when the backup is empty; the household is replaced only after an observed save — otherwise this device's household is put back and nothing claims a restore; receipts are stored only after that; and Undo puts the previous household back while nothing has changed since. The dialog gains an optional plain-text list (`details`), still set through DOM properties. Then close #265: its design doc and roadmap entries.

All four reproduce on released v3.279.0. Settings' restore and welcome.html now check a file with `calc/restore.js` before asking anything, and the question lists what the backup and this device each hold (budget lines, income rows, transactions, accounts, assets, properties, debts), with the backup's date and who saved it; an empty backup is named as one, with its own button. The household is replaced only after an observed save (`replaceHousehold` in `datawiring.js`, the one `persist()` both the restore and its Undo use), receipts are stored only after that, and Undo refuses once anything has changed. A tax year file picked from the main Import still merges as before. The `restorebackup` journey covers each case at four widths in both themes with 8 scoped axe scans and a touch restore; `welcomedialogs` and `taximporterrors` pass unchanged. With this, every importer #265 listed has its review, confirm and result contract; real devices and screen readers stay with #299.


## Coverage: 768px, regions that scroll sideways, and #282's diagnostic — issues #267 and #282

`[x]` Two of #267's open criteria, and the next step #282's last comment asked for. The smoke run gains a 768px pass (light) and fails a region inside a page that scrolls sideways unless it is one meant to (a two-dimensional table or a range strip, each listed with its reason) and is reachable by keyboard and named. Whatever the new checks find on the synthetic demo household is fixed at its cause, not listed away. `openSetup` in the journeys says which of onboardingaudit's two "Guided setup" clicks failed and how many overlays the app holds open.

The first runs found five regions that weren't meant to scroll, and one control under 44px. Settings' year basis and Income's Show as hid options past a 320px phone's edge on a track with no scrollbar. The year basis now shares its row and wraps its words inside each button; Show as, six choices, sits in two rows of three (the owner's choice). CI then showed that whether one row fits depends on the font as much as the width: without Inter (CI falls back to DejaVu Sans) Show as needed 346px at 390px and Goals' months overflowed at 320px, while Inter fit Show as by 3px. So Show as takes two rows on every phone (up to 480px) and Goals' months share their row like the year basis; the smoke run passes with Inter and with Inter hidden through fontconfig. Accounts' card toggles were 40px tall from 481 to 880px, where the phone floor applies (they had 44px only up to 480px); they joined the floor. The five allowed kinds (`.range-strip`, `.md-strip`, `.rp-scroll`, Home's scenario comparison table, `.table-scroll`) all pass the keyboard-and-name check as they stand. `openSetup`'s failure now names the click and reports `overlayOpen()`, an open app question and the dialogs on screen; #282 stays open until a failure gives a cause. #267's remaining criteria: separate default and expanded screenshots, and the real-device checks that belong to #299.


## Scenario what-ifs stay in Plan → Scenarios — issue #392

`[x]` Home → Insights, the bell and every page's notices line outside Plan → Scenarios read `calc/advice.js`, which turned each scenario's purchase into household observations and let a scenario replace the household's own (the emergency fund's "On track", the offset's after-tax rate) or rewrite one (super room "competes with the deposit"). Decision 0005 says every page outside Plan → Scenarios shows the household. Do: tag a scenario's observations with their scenario; household lists leave them out and only Plan → Scenarios (its line, and the bell opened from it) shows them; the household's emergency fund and offset observations always describe the household, with the after-buying versions moved to the scenario; super room loses the deposit clause. No financial calculation changes.

On released v3.280.1 the demo household's Home → Insights and bell named both purchase scenarios (each "short of the cash at settlement"), and its emergency fund's "On track" was replaced by "After buying, less than six months of essentials left"; the new `scenariosandbox` journey fails on that release and passes here. Observations carry their `scenario`; `lib/attention.js` gives them only to Plan → Scenarios. The demo household's only Watches were its scenarios', so `dismissnotice` now shows a Watch can't be dismissed through Plan → Scenarios' line. Figures and every calculation are unchanged; `tests/advice.test.js` checks the household's observations are identical with a purchase on or off.


## Income needed to keep Needs at a target share of take-home — issue #389

`[x]` The scenario comparison (#338) shows where a normal month's take-home goes; this adds what take-home it would take for Needs to be at most a target share of it. The owner chose: the share is of regular monthly take-home (the comparison's own figure — annual income excluded, loan repayments as Needs once); the default is 50% (Home's 50/30/20); it's one household setting (`state.needsTarget`, migration step 28), changed in the comparison or in Settings → Preferences. Required take-home = Needs ÷ target; more needed = the gap, never below $0; the increase as a share of today's take-home, with no percentage when there is no take-home. Edge cases are said in words: no Needs, no take-home, Needs above take-home. Take-home only — a pay rise before tax is more, and the panel says so. A pure `calc/needstarget.js` with tests; no other calculation changes.

Built as planned: `calc/needstarget.js` (`needsTargetFor`, `needsTargetPct`, `setNeedsTarget`), the block under the comparison and the Preferences field (`components/needstarget.js`), one delegated listener in `settingswiring.js` saving through `commit(["needsTarget"])`, and two views redrawing on it (Preferences, and just the scenario editor's figures so its name and note fields aren't redrawn). On the demo household's "Buy a house": Needs 73.3% of take-home, $7,371/mo more to reach 50%. Tests: `tests/needstarget.test.js`, migration step 28, render-smoke; journey `needstarget` with 8 scoped axe scans.


## Default and expanded screenshots apart; close #267 and the #253 tracker

`[x]` #267's last code criterion: the `screens` comparison photographed each view only after the smoke run had opened every disclosure, so a change to a page's default state was compared only inside its expanded one. Do: photograph each view twice in SHOTS mode — as it opens, and expanded (`<view>.expanded.png`) — and have `scripts/shotdiff.mjs` report and show the two states separately. Then close #267: its real-device and screen-reader criterion moves to #299, which is that work. #253 (the UX assessment tracker) closes with it: every child is done except #282 and #299, which continue on their own. `release: none` — nothing ships.

SHOTS mode now saves `<view>.png` before the disclosures open and `<view>.expanded.png` after; `shotdiff.mjs` reports "As the page opens" and "Every disclosure open" as separate tables and sections. Checked end to end: main against this branch, 102 views in each state, nothing changed in either; then one default and one expanded picture swapped, each reported in its own table. #267's criteria at close: the 320px and 768px passes and the sideways-scroll check (#268, #391); the flaky journeys' four causes found and fixed ("Journeys that fail now and then" above); journeys investigated under load, not retried; screenshots apart (here); real devices and screen readers moved to #299.


## Guided Year in review — issue #396 (1/5 of #390)

`[x]` Reports → Year in review becomes a guided page: one section per question — where the money went, net worth, quiet money leaks, the emergency fund, goals, and "worth checking" (static links to official tools only) — each with a one-line verdict from figures the app already has and a link to where it's acted on; a section without enough data says what's missing (`emptyStateHtml`). The year follows the household's setting: a calendar-year household gets January–December (the report only knew financial years), with the tax-year lines (distributions, capital gains, super) saying which financial year they are. The figures table, print and CSV stay. Home's To do gets one item once a year has finished with something logged in it ("Your year in review is ready"), read-to-dismiss like the others, opening the report. No new financial maths; synthetic data only.

Built as planned: `calc/yearreview.js` (`reviewYear` for the household's financial or calendar year, `yearReviewSections`, `yearHasData`), `yearInReviewReport` returning `sections` beside its narrative and rows, and `yearReviewSectionsHtml` in Reports with the figures folded under "The year in figures" (print keeps the sections, without buttons; CSV unchanged). The Home nudge is a card, not a To do: on the demo household in August an "info" To do came fifth of five, past the four Home shows, so it's a `data-home-card="yearreview"` card in the strip (Customise Home can hide it), the bell's `yearreview:<year>` item behind it — opening or ✕ marks it read — and Home's To do leaves it out, as it does the week's. The journey caught one real gap: an empty household's net worth read "From $0 to $0", now an empty state. Journey `yearreview` (8 scoped axe scans); `reportsummary` opens the figures fold before checking the phone summary.


## The year reconciled: kept, and where it went — issue #397 (2/5 of #390)

`[x]` In the guided Year in review's "Where the money went": money in − spending (Needs, Wants, other) = kept, then where the kept money ended up, read from balances at the day before the year and its last day (`netWorthOn`): change in cash and offsets, loan principal paid down (or borrowed), card and other debt paid down, and shares bought less sold (purchase lots and sales in the year, at cost — price movement isn't money that moved). What's left is unaccounted, never hidden. The owner chose this over following transfers: transfers aren't counted at all, so they can't be counted twice. What's missing is said: a cash account, debt or loan with no balance recorded near either end of the year (a loan without balance history would otherwise read as unchanged), and months with nothing logged. Super, vehicles and property values aren't flows of take-home and are left out, with a note. A pure `calc/reconcile.js` with tests; no other calculation changes.

Built as planned, plus one thing the demo household showed: loan interest isn't in Spending (a loan statement's charges go on the loan; a repayment is a transfer), so the first version left a year's interest as "unaccounted". It's now taken off before kept — what the bank charged where statements were imported, the model's figure otherwise (`loanInterestCharged`, `loanFeesCharged`) — unless repayments are logged as spending against a line named for the loan, when it's already in Spending and isn't taken off twice. The section's headline uses the same kept. On the demo household about $30,000 stays unaccounted (its balance histories are invented independently of its spending, and the investment property's costs aren't logged), and the view says so rather than hiding it. `tests/reconcile.test.js` closes an invented year exactly, shows transfers change nothing, and names each missing balance and month.


## Savings account vs offset — issue #398 (3/5 of #390)

`[x]` In the guided Year in review's emergency-fund section: for each cash account with an interest rate, what a year of its interest is worth after its holder's tax (the person on the account, or split evenly across the people when it's the household's), beside what the same money saves in each loan's offset — a home loan's offset saves interest that isn't deductible, so its full rate; an investment loan's saves deductible interest, so its rate less the owners' tax (the advice rule's `ownersRate`, now shared). The owner chose: the rate is entered per cash account (an optional "Interest rate" on Investments → Cash, `asset.interestRate`, migration step 29), never fetched or assumed; an account without one is listed, not guessed. It says that access and account conditions differ, that redraw isn't counted as cash, and that these are estimates. A pure `calc/savingsoffset.js` with tests.

Built as planned. The test fixture caught one gap: a loan with a $0 balance that isn't past its term counted as an offset to compare against; an offset against nothing owing saves nothing, so it's skipped. On the demo household the comparison first lists the cash accounts with no rate yet, with a link to Investments → Cash; the `savingsoffset` journey enters one there (30% refused, blank allowed) and sees it compared. `ownersRate` is now exported from `calc/advice.js` for it.


## Next year's plan from goals — issue #399 (4/5 of #390)

`[x]` A "Next year's plan" section at the end of the guided Year in review. The owner chose: three kinds of goal — rebuild the emergency fund to 3, 6 or 12 months of essentials (on the savings and offset accounts), save an amount by a date (on accounts you pick), pay a card or loan down to $0 by a date — all ordinary savings goals on account balances; the monthly surplus to share is the lower of the budget's regular surplus and last year's actual kept per month (from #397's reconciliation), and which one is said; goals are funded in the order you put them, each in full until the surplus runs out, and one that doesn't fit shows the date it would reach on what's left. Drafts are session-only until "Save these goals", which adds them as savings goals with their planned monthly amount and plan year (`plannedMonthly`, `planYear`, migration step 30) for #400's progress; cancelling changes nothing. A pure `calc/nextyearplan.js` with tests.

Built as planned, with one simplification: a "save an amount" goal sits on one account, chosen from a list (the Goals page still takes several, if a saved goal needs more). The drafts are `components/nextyearplan.js`'s, for the session only; each says what it needs a month, what fits, and — when only part fits — the month it would get there; an incomplete one says what's missing and isn't saved, nor is one already reached. Moving a goal up moves the money with it. On the demo household the budget's surplus is the lower of the two, and two large goals show the first funded and the second partly. `tests/nextyearplan.test.js` covers the order, a surplus of nothing, what's missing, and saving; the `nextyearplan` journey adds, reorders, cancels and saves at four widths.


## Monthly progress against next year's plan — issue #400 (5/5 of #390)

`[x]` Each month, every goal saved from next year's plan (#399) against the plan: progress so far, a forecast to the year's end at the pace so far, how far off it is, and — when it's behind — a suggested adjustment. The owner chose: progress is measured from the day the plan was saved (saving now records the date and each goal's balance that day, `planFrom` and `planStart`, migration step 31; a goal saved before that falls back to the start of its plan year, from balance history, and says so when there's none); a goal is behind (or ahead) when it's more than 10% of the progress planned so far, and at least $100, off the plan's line; the adjustment gives both the monthly amount for the rest of the time to still land on the goal's date and the month it reaches at the pace so far; it shows as a "Your plan" part of the monthly review, and one bell item a month only when a goal is behind or its data is missing or stale. All of it behind one opt-in household setting, off by default — off, nothing shows. In-app only: no push or email. Stale or missing balances are said, never filled in. A pure `calc/planprogress.js` with tests.

Built as planned. "10% off" is 10% of the progress the plan has planned so far (what it gives a month × months since it was saved), with $100 the least — 10% of the whole balance would let a goal that started large drift a long way before saying so. The line stops at the target, so a goal's line never runs past it (a card's line stops at $0). It's measured as of today whichever month is being reviewed, and says so. "Too soon to tell" in the first month; "Can't tell yet" when an account is gone or nothing was recorded when the plan started; a balance not updated in six weeks is called out beside the figures. The setting is on Settings → Preferences ("Next year's plan"); the review gains a step 5 of 6 before the summary only while it's on and a planned goal exists, and the bell's item (once a month, only when something needs a look) opens the review at that step. `tests/planprogress.test.js` covers on track, behind and its catch-up, the $100 floor, ahead, reached, the first month, no data, a goal saved before the start was recorded, a card paid down, and a stale balance; the `planprogress` journey checks off-by-default, on, the bell, four widths and off again.


## Simpler navigation — November 2026 review (v3.286.0)

People reported the app hard to find their way around. Measured and planned in `docs/design/simpler-navigation.md`,
approved by the owner. Tracked as issue #409, one sub-issue per step (#410–#414). Five steps, each its own PR, in this order.

1. `[x]` **Back works everywhere** (#410) — shipped v3.287.0 (PR #407). Home's tabs and the chosen report get their own
   addresses; Details, Reports, Settings and Calculators get one back link in the header, named for where it goes; a
   deep link puts Home beneath it. Also fixed: a link into another page's tab replaced the entry of the page it left.
   The journey's tab choice was made picker-proof in PR #408 (CI's wider font turns Home's tabs into a picker at 390px).
2. `[x]` **One + for adding and importing** (#411) — shipped v3.289.0 (PR #417). The owner chose: + always opens one sheet (this page's own action
   first, then logging, Import a file, adding); Reports, Calculators and Settings stay where they are until step 3's
   More tab. "Import a file" in the + sheet, detecting the kind; page import buttons open
   it preset; Reports and Calculators in the same place on a phone and a desktop.
3. `[x]` **Home becomes Today** (#412) — shipped v3.290.0 (PR #418). The owner chose a More tab with Tax inside: a phone's bar is Today · Cash flow ·
   Net worth · Plan · More; More holds Tax, Reports, Calculators, Settings and Backup, and a desktop's sidebar lists the
   same five under More. Insights and Benchmarks off the rail; seasonal cards.
4. `[x]` **Accounts as one list** (#413) — shipped (PR #419). The owner chose "dedupe + chips": filter chips on Net worth's overview, and
   Investments → Summary goes — its repeats removed, its own parts moved under the overview's list. Accounts, Investments
   and Property stay as the editing pages behind the rail. Net worth's four pages as one list with filter chips; tools on each Details page.
5. `[x]` **Simple and Advanced** (#414) — shipped (PR #420), with the control cap in the follow-up that corrected the
   counts. The review's control counts were wrong (closed `<details>` contents were counted; Categories' "591" were 15
   folded pickers, really 51 controls); corrected in `docs/design/simpler-navigation.md`. No view shows more than 51, so
   Categories needs no collapsing; the smoke run's Simple pass caps a view at 55. `data-level="advanced"`, one rule, "Show more on this page", both modes in the smoke run.

Alongside: `[x]` **Bills to confirm in the page's line, not the header** (#415, PR #408). On a day with a bill to confirm,
Cash flow's "N bills to confirm" header button wrapped the header to two rows (+48px on a phone, +56px at 1280px) and
pushed Spending's first record below half the screen, failing the smoke run on main. The same fact was already a To
do. The button is gone; a bill that fell due with nothing logged is a To do with action `catchup` that opens the confirm
sheet, from the bell, Home's To do or Spending's line ("1 bill to confirm: Power", or a due bill by name). A line never
logged still "needs a fresh entry". Journeys `bills` and `billconfirmation` open the sheet from the bell.

A journey that failed once and didn't reproduce: `errorsummaries` on main after #418 ("Execution context was destroyed,
most likely because of a navigation"); its PR-head run passed, three local runs at 6× CPU passed and CI's one re-run
passed. Nothing in the journey or the error summary navigates (links preventDefault; the targets are buttons), so the
cause is unknown — recorded under #267.

Then: `[x]` **Views drawn per tab, not per page** (follow-up to #415). Removing the header button made every full redraw
about 30% cheaper (it worked out the bills list twice), so the speed budget's transfer save, unchanged at about 190ms,
rose from about 40% to 64% of a full redraw on CI. The save itself was redrawing what wasn't on screen: on Spending it drew
the Bills tab's calendar, the whole Property page (for one block on Budget), and the advice, which since #305 shows
only on Home → Insights. A view can now name the tabs it draws into (`defineView(…, { tabs: { expenses: [...] } })`);
on another tab it waits, stale, and nav.js draws it when its tab opens. The advice view is Home's only. Measured at 4×
CPU: 39–43% of a full redraw. Journey `tabviews`.

## Investments: pills with totals — issue #422

`[x]` Reported: Net worth → Investments looks poor; the Cash/Shares/Super… selector is bad UX. On a phone the six
sections became a native dropdown under a loose "‹ Net worth" button; on a desktop two identical underlined rails were
stacked. The owner chose **pills with totals** (`Cash $87k`, like Net worth's chips, scrolling sideways where they
don't fit, never a dropdown) and **the header's back link** for "‹ Net worth" on a phone.

Found while verifying: `lib/help.js`'s `updatePageHelp()` rewrote the moved page actions' `hidden` and the ⓘ's
`aria-expanded` on every pass, and its own observer watches `hidden` — so it ran every animation frame on every page,
for as long as the app was open (541 attribute writes in 1.5s idle, now 1). It writes only what changed.

Recorded under #267, not fixed: `taxhelp` fails about 1 run in 20 at 6× CPU with four at once, on main as on this
branch (2 of 40 on main with the same journey). At 390px the tap on the sacrifice field lands on it (pointerdown on the
input) but focus goes to nothing and the page jumps up about 640px, just after help opened above it.

## The review's remaining ideas — epic #424

The simpler-navigation review proposed more than its five steps shipped. The owner asked for all of the rest, one PR
each, in this order (Net worth → Accounts last: Net worth already has an "Accounts" page until the four are one list).

1. `[x]` **Back follows the page structure; breadcrumb; return to where you were** (#425) — shipped (PR #429).
2. `[x]` **Offer Simple once; Update a balance in +; Categories folded; on-device page-use count** (#426) — shipped (PR #430).
3. `[x]` **Cash flow becomes Money, in three tabs** (#427) — shipped (PR #431).
4. `[x]` **Accounts as one list; Net worth becomes Accounts** (#428). The owner chose one list with the editing pages
   behind it (Bank accounts, Investments, Property: Details → Manage, + and search), not moving every tool onto item pages.

## Faster with years of history (November 2026)

`[x]` Reported: the app is getting slower. Profiled on the speed budget's large invented household (about 3,200
transactions) at 4× CPU, main against this change, median of three runs: startup to settled 6.8s → 3.5s, a full
redraw 756ms → 211ms, fifteen page changes 9.4s → 4.0s (Today 724 → 168ms, Budget 1345 → 590ms). Every figure is
unchanged (tests/perf-equivalence.test.js holds each path to what it replaced).

- `isoDayNumber` (calc/ledger.js) is integer arithmetic, remembered per date string; the bills calendar uses it, and
  asks "paid within six days?" with a binary search over the line's payments instead of years of Date pairs. That
  was the largest single cost: 1.6s of startup.
- `rolledBalances` (calc/accounts.js) rolls every account forward in one pass over what's logged; the projections did
  it once per account per scenario.
- The notifications and the advice are kept while the household is unchanged (`stateVersion` in state.js, bumped by
  every save and replacement), on the same day, for at most 30s. Every page change worked them all out again for
  its line. Code that changes the household in place and reads them before saving must say so (`setState(state)`).
- A page change lights the menu with one query, not two whole-document queries per page.

Left: Investments → Shares (about 0.85s at 4× CPU) and Plan → Scenarios (about 0.47s).

Alongside, from the owner: "Net worth if you buy" moved to Plan → Scenarios (it is about a scenario's purchase; it was
folded under Accounts' list), drawn when that tab shows (view `purchaseFunding`). And each group in Accounts' list says
where it is managed ("Manage on Investments →" opens Shares with its winners and losers, "Manage on Bank accounts",
"Manage on Property") — since #428 those pages were reached only from one item's Details.

Recorded under #267, not fixed: `emptystates` failed once on main after #432 ("the budget lines did not clear the sticky
header after scrolling": they stopped 48px high, the height of their section's sticky summary) and passed on its one
re-run; 8 of 8 locally at 6× CPU with four at once.

## "Your first month" finishes (November 2026)

`[x]` Reported: Today still said "Your first month · step 4 of 4" for a household that had used the app for months. Its
budget step ("Check the budget your spending suggests") never finished — every new statement can suggest more lines.
Two months after the first statement (lib/setup.js `settledHousehold`) the step counts as done; later suggestions are
a To do ("N budget lines suggested from your spending", opening Money → Budget), never alongside the checklist. The step
count names the next step's place in the list ("step 3 of 4" for the budget step), not the steps done plus one.

## Housekeeping: real figures out, focus after setup, two intermittent journeys, the Year in review epic

`[x]` One PR, four parts:
1. The early audit items quoted figures measured on a real backup (balances, a salary, ages, scenario cities, a
   merchant description), here and in a few code comments and tests. They are invented round stand-ins now, keeping
   each finding's proportions (decision 0004). Git history still holds the old text; removing it is the owner's call.
2. Issue #282, setup closing with focus left on the page body. Two causes, each forced by `setupfocusrace` (which fails
   without the fix): the restore tried once, and a Guided setup that wasn't showing yet couldn't take focus; and
   `renderDashboardStats()` called on its own replaced the focused button. The restore now tries each frame for a
   second while focus is nowhere, and `renderDashboardStats()` keeps focus through `keepUi`.
3. The intermittent journeys recorded under #267:
   - `taxhelp`: the sacrifice field was tapped straight after Playwright scrolled it in beside the sticky headers, and
     the page moved between the touch and its click (incomehelp's cause). A shared `steadyTap()` centres and waits for
     stillness.
   - `emptystates`: "done" was the next `scrollend`, which can be the trim card's own instant scroll arriving late.
     Forced, the journey measured before the list moved. Done is now: this scroll moved, then stood still.
   - Both passed 4 of 4 at 6× CPU with four suites at once.
4. Issue #390: all of it shipped, as the owner's five slices (#396–#400). The guided review with a Home card,
   reconciliation, savings account vs offset, the next-year plan and monthly progress each have a journey.
   Benefits are links only, and provider switching was dropped (owner's decision on the issue). Closed by this PR.

## Housekeeping: onboardingaudit's stuck backdrop, stale markers, a screen-reader script for #299

`[x]` One PR:
- `onboardingaudit` on PR #311 (recorded on #282): Guided setup couldn't be clicked for 9s behind the setup sheet's
  backdrop. Not reproduced: 18 of 18 at 6× CPU with six suites at once. The one cause found that could do it is ruled
  out by measurement: startup offers setup 300ms on only if the loaded household is empty, and on a journey's `?mock=1`
  load that timer is never armed (the 300ms timeouts were counted: none). The failure predates v3.266.0 (PR #349), which
  fixed a page change closing a setup sheet that was waiting to open — the same open/close flow on a slow device.
  `openSetup()` already reports the dialog, its step, the backdrop, the overlay stack and the history state if it
  happens again. No code change.
- Five `[~]` markers whose work had shipped (236, the v3.227.1 follow-up, #253's step 4 and 5, #255 step 4) are `[x]`.
- `docs/audits/screen-reader-checklist.md`: a script for issue #299, to run on a phone with VoiceOver or TalkBack.

## Accounts: one switcher, a page per kind (November 2026)

`[x]` Reported: Accounts filters by kind (All · Cash · Investments · Super · Property · Other things · Debts), each
group had a "Manage on X →" link, and the page behind it — Investments — had its own pills (Cash · Shares · Super ·
Vehicle · Other · Offsets) under different names. Two switchers, one inside the other. The owner chose: Accounts'
chips are the only switcher; each group's heading opens a page for just that kind, titled with the group's name, with
no pills; the "Manage on" links go.

What shipped:
- Each group's heading on Accounts is a button to its kind's page (`.nw-go`, the whole bar with a chevron): Cash and
  Debts → Bank accounts, Investments → Shares, Super → Super, Property → Property, Other things → Vehicle and Other
  together. The "Manage on X →" rows went.
- Investments (`page-assets`) has no pills (`#assetsSubnav`, its totals and the swipe between sections went). The page
  is titled with the group it shows (`ASSET_PAGE_TITLES` in constants.js: Shares is "Investments", Vehicle/Other "Other
  things"), in the header, the breadcrumb (Accounts › Investments) and a holding's Details link ("Manage on Super").
- Moving a holding to another kind sends focus to the page's heading (it was the pill).
- Found while checking it: the header's ⓘ, a little way down a page, opened the intros at its top and scroll anchoring
  jumped the page down past them (202px on Super at 320px). The page stays put now, and comes up only as far as shows
  the help (journey `pagehelpstays`, which fails without it).
- An open row's card stops clipping (`.m-card:has(.m-row.open)`): a fixed sheet already escapes it on screen, but axe
  clipped the open editor to the card's box where they overlapped and read the backdrop (3 states at 1280px light once
  the Shares card moved up 48px; the pixels were right).

## Accounts: each card ends with what's behind it (November 2026)

`[x]` The owner, on #438's headings: nothing said they could be tapped (a small grey ›). Chosen: each group's card ends
with a row in the link colour naming what its page holds — "Performance, winners and losers ›" for Investments — the
heading staying a way in too and unchanged. Cash also offers Offsets and cash held outside a bank account (their way in
since #438), only where there are some; Debts offers Property loans where there are any.

What shipped: `FOOT` in networth.js — Investments "Performance, winners and losers", Super "Contributions and super over
time", Property "Loans, income and costs", Other things "Each item's value over time", Cash and Debts "All accounts and
cards"; Cash adds "Offsets" (offset balances) and "Cash not in an account" (a Cash holding no bank account links to),
Debts "Property loans", each only where there are some. Each label names sections its page has. 48px rows in the link
colour; the accessible name adds the card ("… (Cash)"). Render test and `mobileinvestments` cover both.

Also in this PR, main's Checks after #438 (two journeys):
- `emptystates`: the budget lines ended 48px under their section's sticky header — the real end of the scroll now that
  the journey waits for it (#436). The link works out its margin at the click, and locally every measurement there was
  right; CI's numbers say something above the list changed size while the page moved. Forced (a 60px spacer above it
  removed mid-scroll), the same 48px shortfall; the app now checks the destination once the page stands still and moves
  it up just clear of both headers (`settleBelowHeaders`). The journey keeps the forced shrink, and its failure message
  says what the click measured.
- `pagehelpstays` (new in #438): its `scrollTo(0, 40)` was undone by the page change's own scroll to the top, which runs
  inside the view transition and can end after `go()` returns. It waits for the page to stand still first.

## Main's emptystates after #439 (November 2026)

`[x]` Failed again on main, 26px under the section's sticky header — the click's measurements all right (header sticky,
57px). #439's correction waited for 8 still frames, then looked once: a slow runner can hold a smooth scroll still that
long partway, and anything above the list that changes size after the scroll has ended was never seen. It now checks
at every `scrollend` for 2s and once more at the end (a timeout, so the fixed test clock doesn't hold it open), and
counts the section's header only while it's stuck under the page header — counting it in its own place, just above the
list, moved the page 12px again at every scrollend. The journey forces a 40px shrink above the list after the scroll
has ended: main's code left the list 28px under the header, this passes (3 of 3 at 6× CPU, three at once).

## Today: pictures before words (November 2026)

`[x]` The owner: Today's first cards were too much text — more charts and colour, with See more links for the detail.
Chosen: bars and a bigger chart. This month leads with what's left (green or red), then Spent and Received as bars
against planned — Spent tinted by pace (green on pace, amber a little ahead of the month, red ahead or over) with a
mark where today falls in the month — and the planned surplus and the reserve as chips. Net worth: the figure with a
coloured change chip, a filled line full width, and its two parts as chips. Bills: a date chip each, tinted by how
soon (the date in words stays for screen readers). Each bar's accessible name says what it draws. Kept, shortened:
"Planned monthly surplus" (planned isn't logged) and "Recorded balances · as of" (assessment follow-up).

## Pictures before words, beyond Today (November 2026)

`[x]` The owner liked Today's bars and chart and asked for the same, all at once, where pages read as text:
Money → Budget's "Your month, planned" (in and out as one bar, out by kind), Plan → Goals' emergency fund (one bar
with the 3/6/12-month marks, "if one income stopped" and the essentials as bars), Plan → Scenarios (a comparison strip
of monthly savings) and Money → Transactions' header (in and out as a bar, a strip by category).

What shipped (`lib/bars.js`: `stackBarHtml`, a stacked bar with its legend; `progressBarHtml`, a bar with marks):
- Money → Budget: where a normal month's money in goes — each kind of spending, then what's left over in green. Its
  two notes are behind the section's ⓘ; the year's average is a chip ("Across the year +$…/mo").
- Plan → Goals, Emergency fund: cash and offsets along a bar marked at 3, 6 and 12 months of essentials; "If one income
  stopped" a bar each (the other's take-home against a month of essentials, "covered" or "$… short"); what counts as
  essential as one bar. The status line stays (tested wording).
- Plan → Scenarios: "Saved in a normal month", every scenario on one scale above the cards (`#scenarioSavingsStrip` —
  `#scenarioCompare` is Side by side's).
- Money → Transactions: a thin bar under In/Out/Net — out, then what's left. No legend (both are named with their figure
  just above): a legend by category pushed the first record past the half-screen line (records before tools).
- With a green part in a bar, the palette's two greens sit out, so nothing else reads as "left".

## "Paid" on a bill (November 2026)

`[x]` The owner: logging a council rates bill for the investment property meant + → Log spend and hunting through the
budget-line picker for the property's line — too complicated. Chosen: a "Paid" button wherever a bill shows as due
(Today's Bills card, Money → Bills), opening the bills-to-confirm panel for that one bill — amount, date and the
account it was paid from filled in, check and Save. Not on a bill paid with a card's repayment or by the property
manager (they come in with their statements).

What shipped: `openBillPaid` (expenses.js) opens the bills-to-confirm panel for one bill — "Log a payment": the bill's
due date shown, Date paid today, its amount, and Paid from the account it was paid from last time (else its line's,
else the everyday account); no tick box. Save commits `transactions` (Today's card, Money → Bills and the property's
Activity redraw from it), closes and says "<bill> logged as paid". The buttons are 44px pills (the phone tap-target
floor). Journey `billpaid`.

And reminders (same PR): the owner — "council rates are every quarter, the app should tell me about those bills". An
investment property's own cost lines weren't read for reminders at all (`dueBillPairs` read `state.shared` only), and a
week's notice is short for a big bill that comes a few times a year. Now: an IP's cost lines are said like the
household's ("Council rates — 1 Example St", "Due … · $480 · quarterly"; not one the property manager pays), a
quarterly or yearly bill two weeks ahead (`billLeadDays`; monthly and more often stay at a week), and a bill due
within three days opens its "Paid" sheet from the bell or the To do (action `billpaid`). Tests in
notifications.test.js; `billpaid` follows the reminder.

## Today, glance first (November 2026)

`[x]` The owner: Today should be the place to know where your finances stand, quickly — clear and easy to navigate.
Found: ~3.5 phone screens, no answer at the top, To do ~1,100px down, the planned surplus and the reserve said twice
(the reserve as 21.1 and 17.7 months — two measures, unsaid), and six mismatched tiles and loose links at the bottom.
Chosen: glance, then what needs you.
- The glance (`data-home-card="glance"`): Net worth, Left this month, Next bill, Needs you — each a way to its card
  (scrolled to and focused). Hidden for a household with nothing in it (its cards say what to enter).
- Needs you (`needs`): the bills due this week, each with Paid, and the to-dos, in one card — it was "Bills — next 2
  weeks" and "To do". A saved Arrange order's bills/todo become needs in their place; hidden only if both were. A card
  new to a saved order goes in its own place, not at the end (`normaliseLayout`).
- Then This month and Net worth; Goals, the year in review and the week's recap after.
- The month card's surplus and reserve chips went: Plans & insights says each once. Runway is Reserve — months of
  essentials on cash and offsets (Plan → Goals' figure), all spending under it.
- Plans & insights: a heading, the tiles, and every way further in (Insights, Monthly review, How you compare,
  Projection, Scenarios side by side) as one row of chips.

## A category is one colour everywhere (November 2026)

`[x]` The owner: more colour, without making the app too much. Colour that means something: a category keeps the
colour (and icon) it has in Spending's donut wherever it's drawn.
- Spending over time: each row's bars in its category's colour (the running month striped in it), its icon by the name.
- Plan → Goals → Emergency fund: "What counts as essential" — `stackBarHtml` parts take `cat` (a `cat-c-N`); several
  folded into Other take the neutral `cat-c-9`.
- Reports grouped by category: each bar of the chart in its colour (`chartOf`, `reportcharts.js` writes only a
  `cat-c-N` class), each row its icon.
Not changed: Your month, planned (grouped by need/want, not category). Tests in render-smoke.test.js.

## What needs you, in colour (November 2026)

`[x]` The owner: more colour, without making the app too much — the second and third parts.
- Today's Needs you card and its glance tile are tinted while something waits: amber, red with a bill overdue or an
  urgent to-do, plain when all clear (`attn-warn`/`attn-bad`, a 7% wash; the words unchanged).
- Each item in Needs you and the bell has an icon for its kind — a bill a calendar, a month to review a tick, a loan a
  house, a property its building (`attentionIconHtml`, lib/attention.js) — in its label's colour: Urgent and Watch red,
  To do amber, Opportunity green, the rest quiet. Decorative (aria-hidden): the label and title say it.

## Today opens in colour (November 2026)

`[x]` The owner, after the colour PRs: still "meh". Three directions mocked on Today side by side (a bold hero, soft
tints, a teal theme); the owner chose the bold one.
- Net worth is the glance's hero: a blue-to-teal gradient, the figure at --fs-3xl, its change in a chip, and its line
  (the same months as the change) drawn faintly behind it.
- The three under it are solid tiles whose colour is what they say: the month green while money is left, red once it
  isn't (slate when nothing's planned); the next bill amber (slate when none is due); Needs you rose while something
  waits, green with a tick when clear. White on each is 5:1 or better; the tiles are the same in both themes.
- Phone: the hero across, three tiles under it; under 360px two to a row with Needs you across both. Wide: the hero
  beside the three, one row.

## Today: net worth said once (November 2026)

`[x]` The owner: Today doesn't need the second Net worth card — the glance's hero says the figure, its change and its
line. The card went; it stays only as the empty state (what to enter first) until something is owned or owed. The hero
opens Accounts, and says where its figure comes from — "Recorded balances", or how many need updating (the card's
line; the journey assessmentux reads it). A past period says it stays as of today
in Today's period note (the journeys periodheader and homedates read it there).

## Combining two copies: keep all from one side (November 2026)

`[x]` The owner, combining with Dropbox: 45 things changed on both devices, a choice each. The question now has "Keep
all from this device" and "Keep all from <the other copy>" — every choice ticked to that side, any one still changeable
— and Combine stays at the dialog's foot however long the list. A list or a group of settings is said in words ("3
rows", "Set"), never as raw data. `openMergeDialog` (safekeepingwiring.js); journey `mergeall`.

## Buying a home (November 2026)

`[x]` The owner, part-way through buying a home to live in: a property was either owned or not there at all — no place
for a deposit paid, a settlement to come, costs arriving one by one — and "+ Add property" made a blank investment
property that said "negatively geared" at $0. Part 1:
- "+ Add property" asks first: a home or an investment; already ours or being bought; its name — and, being bought, a
  scenario's purchase plan to start from (its price, deposit, rate and cost estimates).
- A home being bought is its own record (`state.purchases`, migration 32; calc/purchase.js) with a Buying card above the
  properties, in Today's hero style: the price and days to settlement; what's paid so far, the loan and what's still to
  pay as one bar; the cash at settlement against the cash and offsets on hand; its costs ticked off as they're paid
  (stamp duty worked out from the price and state until one's typed).
- The deposit is held as an "Other" asset, "Deposit held — <name>", so every net worth figure counts it unchanged.
- "Settled — make it a property" makes an ordinary home (or investment): valued at the price, bought on the settlement
  date, its costs the acquisition costs, its loan drawn that day; the deposit asset goes. Undo on Settled and Remove.
- The sample household is buying 2 Sample Rd (no deposit yet, so its figures are unchanged). Journey `buyinghome`.
Next: a payment logged against a purchase's cost (one entry, not two), then a lighter home card.

## Archived scenarios (November 2026)

`[x]` The owner: "I'm planning to delete some, but might need them back." A scenario's ⋯ has Archive (not the current
situation, nor the last one): it leaves the scenarios — every card, chart and comparison — and is kept whole under
Archived scenarios (its home rows, purchase and investing plans, changes, note, the lines varied for it, and other
scenarios' includes of it), each with when, Restore and Delete. Restored, it's back as it was (a name taken since
gets " (2)"). `state.scenarioArchive`, migration 33, calc/scenarioarchive.js; archived home rows in
`everyAccountLink`; journey `archivescenario`.

## Buying a home: on Accounts, and easy to edit (November 2026)

`[x]` The owner, using it: a home being bought should be listed on the main page, marked in progress; and they couldn't
see how to change its name or settlement date (they were in "The purchase", folded once a price was in).
- Accounts → Property lists it (calc/networthlist.js): a violet "Buying" pill, the deposit held or "No deposit yet",
  and the settlement date; its name opens its Buying card. The deposit is counted there, no longer under Other things.
- The Buying card's hero has Edit (to the name) and its settlement chip opens the date ("Add the settlement date" +);
  "The purchase" reads as a way in — what's inside, and Edit — and stays open while the price or date is missing.

## Forms: floating labels, pills and switches (November 2026)

`[x]` The owner: forms aren't set in stone — make them beautiful and simpler. Of three styles mocked on a loan, the
owner chose B (floating labels in soft filled boxes, choices as pills, on/off as switches) for editing, and C (one
question at a time) for adding. Property first: Value & purchase and the loan, then its costs and the statement.
Shipped so far: Value & purchase and the loan (#450); a property's acquisition costs and the property manager statement
(money in, then what was paid out of it; a deleted account offered as itself) (#451). One question at a time for
adding a property (with its loan, or one being bought) and an account, ending on a screen to check it all.

## Buying a home: costs as a lender lists them (November 2026)

`[x]` The owner, with a loan offer in hand: enter its fees easily, and a low-deposit fee can be added to the loan rather
than paid in cash. Each cost of a home being bought now says what it's for — the purchase (acquisition costs at
settlement) or the loan (its borrowing costs) — and a loan's cost can be **added to the loan**: borrowed, not cash at
settlement ("Loan $X + $Y added = $Z borrowed", the LVR on that), in the loan's balance from day one. An amount can be
**still to come** ("at cost"; "1 to confirm"). One tap adds the usual ones (documentation fee, low deposit fee / LMI,
mortgage and transfer registration, settlement fee…), each a line that opens to edit it in the floating-label style.
Migration 34 (a saved cost's kind from its name). Tests: purchase, migrations, render smoke; journey `buyinghome`.

## Buying a home: the lender's figures, paying from an account (#452, November 2026)

`[x]` The lender's approved (gross) loan and where it's from (estimate, loan offer, formal approval, settlement statement);
a cost can be taken by the lender out of the money it releases (`withheld`) as well as added to the loan (`financed`, in
the gross once, never again). "Settlement, line by line": price − deposit − what the lender releases (gross − what it
keeps) + costs still to pay = cash to bring, and the lender's figure against the loan and what's added to it. A cost
whose name doesn't say purchase or loan is flagged until chosen. A cost paid from an account comes off its balance (back
if unticked). The deposit held is its own segment of the allocation, beside Property. Tests: purchase (invented figures).

## Checks: records that disagree with each other (#453, November 2026)

`[x]` Settings → Checks gains read-only checks for records that disagree: income entered twice (worked-out net pay and
two differently named rents never count), a typed pay line beside the worked-out net pay, the same rent twice on a
property, a scenario's purchase plan against the home being bought (neither changed; a purchase started from a plan
remembers it, `fromPlan`), balances over three months old or never recorded (money held only), impossible dates
(property, purchase, dates of birth), two accounts on one balance, a cash asset with an account's name and balance, and
a purchase whose figures disagree (deposit held, the lender's loan, a loan over the price). Each says how sure it is
(Certain / Likely / Worth a look), names the record and links to it. Tests: integrity (synthetic), render smoke.

## Cash month by month, through a settlement (#454, November 2026)

`[x]` Insights' 12-month forecast now carries a balance: from the cash and offsets held today, each month's net, a home
being bought settling in its month (cash to bring: deposit, lender's deductions, duty and fees each once), its loan's
repayments from the month after. Lowest balance and when; a shortfall said only when the balance goes below nothing from
a real starting balance; cash set aside for settlement isn't counted as emergency money; months under the emergency
reserve. Rates +1%/+2% on every loan; another scenario set beside it (`monthlyCashFlowForecast(n, scenario)`); the
numbers, what's assumed and what's missing (never $0). Income ending on a known date stops as before. Tests: liquidity.

## Spare cash, four ways (#455, November 2026)

`[x]` A loan's strategy section compares the same amount kept as cash, in a savings account (its rate less the holder's
tax; not guessed when no rate is entered), in the offset, or paid off the loan, at 1/5/10 years on one timeline: interest
saved, what's owed, cash to hand (offset still yours; paid off only through redraw, if the loan has it), paid off sooner,
and the net position they're compared on. Investment loans show the interest saved after the deduction lost (the owners'
rate, shown and editable; not tax advice). A rate rise is the existing "If the rate moves". It starts from cash held less
the emergency reserve, and says when an amount dips into it. Nothing is spending or a second asset. Tests: loanstrategy.

## Goals measured honestly, and Where you stand (#456, #457, November 2026)

`[x]` #456: Year in review already turns its findings into goals (#399/#400: next year's plan, saved as savings goals with
their monthly amount, and a monthly check-in). What it lacked: a goal whose accounts hold no balance read as $0 saved and
"Behind". It's now "Not tracked yet" — "—", a hatched bar, and why (`tracked` in calc/savegoals.js goalStatus).
#457: Today's "Where you stand" card (calc/standing.js): the lowest cash in the next 12 months (settlement included,
#454), a normal month's surplus with its scenario, the emergency runway in months, rates +2% when there are loans, and how
many things wait in Needs you (the same list) — at most five, each a way to where it's worked out, "—" with why when it
can't be known. It can be moved or hidden like the other cards. Tests: standing, savegoals; journeys needsyou, home*.

## Checks that catch what a real backup got wrong (November 2026)

`[x]` Four things a household's own data had wrong that nothing flagged, each a check in Checks (calc/integrity.js) that
says how sure it is and offers a one-tap fix with an undo, nothing changed until it's pressed:
- a loan amount that looks like it already holds a fee marked "Added to the loan" — taking one such fee (or all) off it
  leaves a round thousand, and the lender's figure is empty (`loanHoldsFees`). Borrowed twice, so the cash to bring came
  out low. The fix moves it to "Lender's approved loan" and the loan before fees to "Loan amount"; the purchase form says
  so under the loan too, and "Added to the loan" asks whether the loan amount already includes it.
- the plan a purchase came from, behind what's real: more than a tenth apart is now a warning, and the fix sets the plan's
  price, deposit % and rate to what's agreed, nothing else (`planFromPurchase`).
- budget lines far from what's spent, both ways: Trim now lists lines spent above their amount beside those budgeted
  above spending, and "Set all" covers both. Checks offers only lines with spending logged — $0 is no fix for a rent
  nobody logs (`spendingDrift`).
- an account named like a property manager's but typed as an ordinary one: the fix makes it one, linked to the property
  when there's just one (`makeAgentAccount`, shared with Accounts' type select).
Tests: integrity, render smoke (Trim); journey checkfixes.

## Tidy up: spending on the wrong line (November 2026)

`[x]` A line was Needs or Wants as a whole and collected whatever was filed against it; nothing looked back. A household's
pet line held the toys with the food and vet (all Needs), a hardware store sat under it, a bottle shop among the
groceries while its other visits were under Drinks. Fixing one meant Transactions, a filter, select, bulk bar — and the
import rule filed it the old way again next month.
- **Looks misfiled** (`calc/tidy.js` `strays`): a shop nearly always on one line (≥ 4 purchases in the last year, ≥ 75%
  on one line) with one or two on another. Move them, or "It's right" (`state.tidyOk`, never asked again). Not counted:
  a split part, a description that restates a line's name, spending inside a trip on its line, a line named for the shop.
  Also a check in Checks with a one-tap fix.
- **Look inside a line**: a line's last year by shop; open one to move all of it (or the purchases ticked) to another line
  or a new one (planned at what moved a month), teach the import to file the shop there, or count it as Needs or Wants.
- **Needs or Wants on a purchase** (`t.classification`, migration 35): `transactionClass()` in calc/ledger.js; Reports'
  Needs/Wants, the Year in review and the Wants insight read it. Also in the transaction editor and the bulk bar.
- **A marker on each budget row** ("2 to check"), and "Tidy this line →" in an open row and in a line's breakdown.
  The card starts folded (Simple mode's control budget on Budget); its header says how many to check.
Tests: tidy, migrations (35), render smoke (Tidy up); journey tidyup.

## Essentials, Lifestyle and Set aside (November 2026)

`[x]` Needs and Wants mixed two questions into one label, and "No fixed timing" — the switch that made a line lumpy — sat
under More options where nobody saw it. A household's backup had trips and cafés side by side as "Wants", pharmacy and
medical as Wants, and eating out, cafés and delivery marked "no fixed timing" to stop the monthly bars shouting.
- **Two answers per line**, side by side in its editor: *Essential or lifestyle* (stored Needs/Wants; Essential means
  you'd still pay it if money got tight — `CLASS_WORDS` in constants.js) and *When it's spent*: every month, or set aside
  (stored `irregular`). A set-aside line is a pot: its monthly amount goes in, spending comes out, judged over the year.
  "In the pot today" (`potStart` on `potFrom`, migration 36) says what it already holds; blank starts it empty at the
  start of its budget year (`calc/budgetsplit.js` `potFor`).
- **The top of Money out** (`components/budgetsplit.js`): Essentials and Lifestyle every month, what's set aside, and
  Lifestyle left this month (the header's month) as the figure to watch; this month's two bars (set-aside spending never
  in them; a purchase on no line is "other" unless it says); the pots, a short one in red; and "Worth a look" — an
  Essential in a chosen-spending category, a Lifestyle line that reads as essential, a set-aside line spent in 10+ of the
  last 12 months — each one tap with an undo, or "It's right" (`state.tidyOk`).
- **The Budget list** grouped Essentials · every month / Lifestyle · every month / Set aside (Group by "Essentials &
  Lifestyle", was "Type"); a line that changes card takes its card open with it. "+ Add" on Set aside adds a Lifestyle pot.
- **A pot's Details page**: what's in it, put in and spent since, and the trips that spent from it.
- Money's screens say Essential/Lifestyle (the transaction editor's "Counts as", the bulk bar, Tidy up). Still to do:
  the Dashboard's 50/30/20 card, Settings' Needs target and Reports' Needs/Wants grouping still say Needs/Wants.
Tests: budgetsplit, migrations (36), render smoke; journey essentialssplit.

## An easier budget: one answer first, one place to tidy (November 2026)

`[x]` Measured on a real backup at 390px, the Budget tab was ~9,700px (11 screens), 168 controls and 245 dollar figures;
Money in filled the first ~3,400px; five totals disagreed; budget-vs-actual was split across two tabs; six cards asked
for fixes; every line had its own window; every line had a bar, even "$0 of $201". Agreed from mock-ups (round 2).
Now ~3,700px on that phone (2,450px at 1280px), opening on the lines that need a look:
- **Income is a Money tab** again (`expensesSub-income`), with "Your month, planned"; Budget keeps one Money in line.
- **The top answers first** (`components/budgetsplit.js`): Left for Lifestyle this month, a day, and on pace or not
  (`lifestylePace`, drawn day by day against an even pace); Essentials and Lifestyle spent of plan; a purchase on no line
  said apart; bills due in 7 days (`upcomingBills`); the pots; money in. Two columns from 1024px.
- **One inbox** (`calc/tidyinbox.js`): misfiled purchases, Essential/Lifestyle and set-aside hints, plans far from
  spending (`spendingDrift`), new repeating charges — a card at a time, yes / no (remembered, `tidyOk`) / Later
  (session), each an undo. The old tool cards fold under "Tools".
- **Lines** (was Household budget): Needs a look / Spent this month / All, Biggest / A–Z, kept in localStorage
  (`lineView`); each line in words with a bar only once spent (`lineStatus`); ended lines in their own folded card;
  grouping only under All.
- **Adjust the plan** (`calc/adjustplan.js`): each line beside its typical month (12 full months), Far from typical /
  All, Use $X, the effect on the plan and a normal month's left over before Save. Nothing logged is never offered as $0.
- **A line's Details page as one sheet**: this month, 12 months against the plan, where it goes (strays flagged),
  recent, Make the plan typical / Edit / Log spend / Tidy.
Tests: budgetsplit (pace), tidyinbox, adjustplan, render smoke; journey budgethome.

## The budget's loose ends (November 2026)

`[x]` What the easier budget left, checked against the household's backup after its first tidy-up:
- **Transactions' "Actual vs. planned" list is gone** — Budget answers it now (what's left, Needs a look, each line in
  words, a line's sheet). The card is "This month by category"; `renderActualVsPlannedPanel` keeps its name and only
  redraws the bills calendar, the chart, the trends and the year (every edit that touches spending calls it). The tab
  went from ~4,600px to ~3,400px at 390px.
- **One-offs out of the category chart**: a purchase on no line (a home's purchase costs were nearly half a real
  month) is left out and said underneath, by category.
- **One vocabulary**: Today's 50/30/20 card, the scenario comparison, the emergency fund, Settings' target, Reports
  (Essential / Lifestyle grouping; the stored Needs/Wants still drive the maths through `classOf`), Trim and the
  insight say Essentials and Lifestyle.
- **A misfiled card says what you called it** (`strays()` `typed`): a purchase typed "The Bakery" whose bank text was a
  gym's was moved onto the gym line from a card that showed only the bank's name.

## Transactions & Bills: what happened, what's due — and nothing twice (November 2026)

`[x]` The same treatment Budget had, measured on the household's backup at 390px: Transactions ~3,400px → ~1,700px,
Bills ~3,600px → ~900px. Mock-ups agreed on the design canvas (round 3, boards F–J):
- **Transactions**: the period is one row of chips over the list, each a figure and a filter — All · On your budget ·
  One-offs · Moved, not spent · Money in (`periodSummary`, `kindChipsHtml`; filter directions `budget` and `oneoff`).
  The chips scroll sideways on a phone (smoke's `LOCAL_SCROLL`): a summary card above the list put the first record
  below the top half. The toolbar's figure says Spending, not Total. A transfer says "moved, not spent"; a purchase on no
  line says one-off. Import is folded, with "Import a statement" in the list's tools. On a wide screen the list is on the
  left, Trips, Import and Patterns beside it (`.tx-ledgers`).
- **Patterns**: This month by category, This year so far and Spending over time are one card with a span switch
  (`patternSpan`, remembered on the device; 6 months is advanced). One-offs are out of all three, each saying what was
  left out. A streak this month contradicts ("Housing up 4 months running" beside "▼56%") isn't claimed.
- **Bills**: "Still to pay in <month>" first, with what's paid; List or Calendar (`billsView`), the calendar with a key.
  A card's bills are one folded row (charged, still to come). Spending budgets left (Budget's). Stopped? is a card in
  the Budget inbox (`tidyinbox.js` `stopped`: It ended then / It's still going).
- **Subscriptions**: `householdSubscriptions()` — a line in a Subscriptions category (found though its charges aren't
  steady: a description that changes city, a foreign price, a yearly one), or a steady charge that isn't a bill by its
  line or its name. Rates, insurance, internet and phone stay on Bills. One row each, folded, its cancel-by and "Not a
  subscription" behind a tap; the card is folded with how many and what a year.

## Property money: every dollar for a home or an investment says which property it's for (November 2026)

`[x]` Mock-ups agreed on the design canvas (round 4, boards K–R), built to them:
- **K** A transaction's editor asks **What it's for**: Budget line · A property · One-off. A property is a purchase in
  progress (then which of its costs, or a new one), an investment (one of its lines, or "Other cost"), or a home. What a
  link does is said before it's made (`linkEffect`). `t.forProperty` / `t.forCost` / `t.forWhat`; migration 37.
- **L** Property money is its own chip and never spending (`cashflowEntries` `property`, `periodSummary.property`); a
  row wears its property's chip and what it's for; under the chip, what it was for by property.
- **M** The Buying card reads each cost from the transactions that paid it (`purchaseFromTransactions` — a copy; the
  stored costs aren't changed), the deposit from its own, Unlink on each; a hand-ticked cost's balance is given back
  when its transaction is linked. A one-off that looks like the purchase's is offered on the card.
- **N** The Budget inbox asks "For a property?" (`propertySuggestions`: the address, a purchase word in the purchase's
  dates, a shop linked to an investment twice) with the cost picked on the card, and "Which property is this line for?"
  for a rates or insurance line when there's more than one property (`lineSuggestions`).
- **O** A budget line can be for a property (`line.propertyId`, chips in its editor): a home's stays household
  spending; an investment's is claimable (`claimProperty`). Budget groups by Property.
- **P** Every property has a **Money** tab: its year (an investment's from `propertyYearActual`), its lines planned
  and spent, its transactions, what's claimable — or, for a home, kept for the record. An investment's cost with no line
  counts in its ledger.
- **Q** Settled opens a check: the cost base from the transactions, the loan, what changes, Rent ended on a date you can
  change, a loose one-off to link. The transactions move to the new property with their cost's name (`moveToProperty`).
- **R** Beside Transactions (and on a wide screen, beside the list), each property at a glance; the table's line column
  shows a property's chip.
- A home being bought turns the property part on — its Buying card was hidden until it settled.

Rounds 1–3 checked against their boards: Patterns is one list (board G — amount, usual by this day, six months as a
line; the charts fold under it); the old tools sit inside All suggestions (board B); the line editor says where a line
shows (board 2); a pot says how far it goes and last year against what it puts by (board 3); Bills says what's due in
the next 14 days (board H). The line editor's two questions — Is it essential? When does it get spent? — are the
board's answer cards (`pillsHtml({ cards: true })`, each answer with what it means under it), not selects.

## The app assessment's first six (November 2026)

`[x]` From the 23 November assessment, "Do first":
- **Colour that means one thing** (docs/design/colour.md): a colour for each place (Today indigo, Money teal, Accounts
  violet, Plan sky blue, More slate) on its nav mark, period chip, tabs' underline and one hero card; Essentials,
  Lifestyle and Set aside in shades of Money's teal on every bar.
- **Today shows each figure once:** net worth alone as the hero; Where you stand = left this month, lowest cash, runway,
  rates +2%; the month card without its repeated figure; Plans without the Reserve tile (its risks under the surplus) and
  without the Projection and Scenarios links; Needs you's count in Today's colour, red only for a problem.
- **Simple mode** (already the default for a new household) also puts away Trips, Tax's Documents, Bills' "Bill or
  spending budget?" and the scenarios tile.
- **Instructions in pages:** checked — the bank guide, Trips and the AI key were already closed folds; nothing moved.
- **Names:** the welcome page uses the tabs' names. Show as lost Day (Hour stays: it's each person's own hours).
- **Budget's one place to sort things out:** its notices sit under the Tidy list (the page line isn't drawn there);
  Income opens with income, "Your month, planned" folded under it.

## A house purchase isn't a month's spending (November 2026)

`[x]` A purchase's deposit and costs, linked to it (property money, v3.323), were kept out of Transactions' totals but
still counted as spending on Today's month ("left this month" deep below zero), Budget's "spent on no budget line",
Insights' income vs spending and the Cash flow, Categories, Trends and Budget reports. One helper,
`spendingTransactions()` (calc/propertymoney.js), is now what each of those sums. Tests: propertymoney.

## Faster checks, and the assessment's next three (November 2026)

`[x]` CI in Playwright's own image, the journeys in five shards, the accessibility scan in four and its journeys in a
run of their own (a PR's checks took about 20 minutes). Insights folded: the 12-month cash forecast is Plan →
Scenarios', and Needs you says what the app notices in one line. Reports as eight families (calc/reports.js
REPORT_FAMILIES), each report's siblings under it. One look for a chosen chip: the page's tab colour.

## The follow-up review (November 2026)

`[x]` Checked on a real household after the assessment's changes shipped:
- **Property money everywhere:** Today's week recap, Patterns and Trends, How you compare's month and Budget's
  suggestions sum `spendingTransactions()` (#476 missed them). The one transaction that looked doubly linked was an
  investment property's own line — property money, not a data error, so no check was added.
- **One answer for "spent this month":** Patterns now agrees with Transactions; Today's month says what pots paid,
  which its Spent leaves out. **One count:** Needs you's; the Today tab's own count of Checks went, and it shows a
  dot only when something there is urgent (`needsYouUrgent`). Stale values are
  said once on Today (the hero names them). Budget's Adjust the plan is its fold only; All suggestions is a card.
- **Insights retired:** its panels went to the page each is about — Plan → Projections (actual vs expected, how the
  projection has tracked, saved vs grown), Plan → Retirement (financial independence), Money → Bills (by account); the
  50/30/20 bar and income vs spending went (Budget's Lines bar, Reports → Cash flow). The tab is "What the app
  notices": the list and Ask Claude.
- **Polish:** Budget's group headers say how often under the name; the loan group says where its figures come from
  once; Needs you is tinted only for a late bill; Transactions has one way to add (Log spend's "Every field"); Budget's
  top card plans Lifestyle with every line, as the legend does.

## Property, Tax and Settings, easier to use (November 2026)

`[x]` From the review of the pages the first two missed, mocked up and agreed (canvas boards Buying-home, Tax-year,
Tax-returns, Import-rules, Tools). Nothing is removed — every feature stays, only how it's laid out changes:
- **Buying a home:** paid and still to pay said the same way on the card, its bar and its costs list; "Cash at
  settlement" says what it covers; Add suggests only costs that aren't there under another name.
- **Tax:** Returns' year-on-year in plain ink with arrows; each form code after its name ("Other work-related (D5)");
  This year's notes as separated short lines; Top up super, manual sacrifice (folded, Max out cap in view) and People's
  amounts as money fields; "Remove from tax" in words. Marginal and effective rate, and Breakdown, as they were.
- **Settings:** Preferences' parts start folded (search opens the one a setting is in); Import rules one line a rule,
  opening in place to every field and its delete; dates and times in the app's style (`fmtDateTime`). "Bank accounts"
  is its own page's name, not Settings' — the review's screenshots had gone through it.
- **Calculators** in the app's money fields and switches; a report's Pin / Print / CSV as a row of buttons.

## Reconcile the Tax breakdown (December 2026)

`[x]` Show the actual income amounts counted in the tax year and the adjustments from gross pay to taxable income.

## Rental tax savings in monthly take-home (December 2026)

`[x]` Isolate the rental tax effect so a PAYG withholding variation moves only that amount into pay. Reconcile monthly cash and the amount at lodgement to the annual estimate.

## One take-home, a net worth day you can fix, faster screens (November 2026)

`[x]` Agreed after the Property, Tax and Settings review:
- **One take-home figure:** Tax › This year and Money › Income both lead with regular pay after tax (what a month can
  be planned on); the bonus, the refund at lodgement and pay that isn't taxed are listed under it, on both.
- **A day in the net worth history can be fixed:** each entry in Accounts' history can be edited or removed (with
  undo), so a day that counted a balance twice stops drawing a spike.
- **CI:** the screens job photographs the base and the PR in parallel jobs.

## Importing a statement, easier (November 2026)

`[x]` From the review of setup, import and backup, mocked up and agreed (canvas board Import). Nothing is removed:
- **A transfer to an account not in the app yet** can create it from the review, and Undo removes it again.
- **Setup:** step 3 asks pay for everyone (unnamed people are "You" and "Partner"), money fields throughout.
- **Pay recognised:** money in whose usual amount is an income row's week, fortnight or month (or whose words say pay,
  with one person to give it to) is offered as that income received, marked "matches …". Don't import stays first.
- **One "Goes to" a row:** "— not linked —" reads "Spending, not on a budget line"; the category is a line of text
  under it, its list a tap away, and follows the line chosen; pay and transfers don't show one.
- **Plain words** (supermarket, café, fuel, pharmacy…) suggest your one line in that category on a first import,
  marked "guessed from …", after your rules, line names and known brands.

## The whole-app assessment and a front door (November 2026)

From the assessment of every page at v3.330 ([docs/audits/app-assessment-2026-11-24.md](../docs/audits/app-assessment-2026-11-24.md);
every page and what it does: [docs/sitemap.md](../docs/sitemap.md)). In the order to build. Nothing is removed: a change
that folds or moves something is mocked up first and keeps every control reachable.

**1. Fixes (one PR, `release: patch`)**
- `[x]` **A1** Stamp duty's *First home buyer* switch drawn over its label at 390px; a smoke check for it.
- `[x]` **A2** Invented examples in place of a real city (Import rules' placeholder, two comments).
- `[x]` **A3** The install shortcuts named and addressed for Today, Money, Accounts, Plan.
- `[x]` **B2, B3** Offsets' balance and the rental schedule's lines as the shared money field.
- `[x]` **B7** A change under 0.05% shown flat, not as a fall.
- `[x]` **C1, C2, C5** No period chip on More; every report names its family; toasts clear of the + button.

**2. Clearer (mock-ups first, `release: minor`)**
- `[x]` **B1** Bank accounts labels **Total owed** as including property loans and gives cards, personal loans and similar balances their own **Other debts** heading.
- `[x]` **B4** Retirement and Financial independence take the age from People's date of birth; one place to type it.
- `[x]` **B5** Budget's two inboxes and the page's strip as one "N to look at", every item kept.
- `[x]` **B6** The sample household with a fund per person and no Checks of its own; a test that keeps it so.
- `[x]` **C3** Accounts on a desktop in two columns.
- `[x]` **C4** Property, Scenarios, Projections and Transactions folded below their first screen.

**3. A front door** ([docs/design/landing-page.md](../docs/design/landing-page.md)) — the owner approved the defaults in [decision 0017](../docs/decisions/0017-public-landing-page.md).
- `[x]` **L1** Decision 0017: where the landing page lives and what it promises; its copy.
- `[x]` **L2** Mock-ups on the canvas: phone and desktop, light and dark.
- `[x]` **L3** The screenshot script from the sample household (needs B6).
- `[x]` **L4** `about/` built; the first visit routed there; `onboarding.html` redirects; smoke, axe and a journey.
- `[x]` **L5** Findable: meta, a 1200×630 preview, structured data, `robots.txt`, `sitemap.xml`.
- `[x]` **L6** A README for the repository.
- `[ ]` Activate GoatCounter and the no-login feedback form once the owner supplies their public site code and form URL.
- `[ ]` **L7** A custom domain, if wanted.

**4. Carried over**
- `[ ]` The errorsummarybounds journey's "context destroyed" — find the cause if it recurs after its one re-run.
- `[~]` #299, screen-reader verification on real devices. Follow the [editor checklist](../docs/audits/row-modal-accessibility.md#real-device-screen-reader-checks).
- `[x]` `firstimporttiming` measures landing → setup → a saved first statement with sample data.

## Trips planned, each with its own budget (November 2026)

`[x]` Asked for by the owner, mocked up (canvas boards Trips, Trips-ask) and agreed: a Trips tab in Money, one total
per trip, Yes pre-selected. Trips were a fold under Transactions that filed a trip's spending to its line unasked.
- **Money › Trips:** the line a trip is paid from (Holidays) shared between its trips this year, and what's not given
  to one yet; each trip's budget, spent, what's left a day while away; trips can be planned with a month before dates.
- **Asked on a trip's days:** Log spend ("Part of …? Yes, the trip / No, everyday"); an import's groups (Yes set, No
  puts back where it would have gone); what's already logged, one by one or all at once — replacing "Move N here" —
  and a To do on Today. The answer lives on the purchase (`trip`, `tripNo`), so nothing is asked twice.
- Migration step 38: a trip's budget and month; older spending on a trip's line in its dates counts as answered yes.

## Shared spending within an event (November 2026)

`[x]` Approved from the interactive mock-up. Add names to an event, split purchases the household or a friend paid for,
show the household share against the event budget, and record or link repayments. Keep the original bank amount and the
existing Log spend fields. Review the implementation with sample data in a private preview.

## Count shared event costs in Budget (November 2026)

`[x]` Approved from the Holidays pot mock-up. Use the household share for each purchase in Budget and its pot
detail. Show outstanding event repayments alongside the pot. Apply repayments on their own dates and keep the
cash amounts and bank transactions available as recorded.

## Outstanding repayments on Event budgets (November 2026)

`[x]` Approved from the To settle mock-up. Show what to collect and what to pay at the top of Event budgets,
including repayments for past events. Open the existing settle-up form from each row and clear settled events
from the overview as repayments are recorded.

## Event sharing opt-in and repayment matches (November 2026)

`[x]` Put Split with friends in the event budget editor. Keep existing shared events accessible.
Suggest repayments on bank credits when the payer and outstanding amounts fit, and ask before
assigning the credit. Leave credits that could fit several events for the user to place.

## Individual event repayment reminders (November 2026)

`[x]` From Settle up, preview and copy a message for someone who still owes you. Use the amount
still due and any repayments they already made to you for that event. Keep the group summary available.

## Manage people on an event (November 2026)

`[x]` Correct a person’s name while keeping their splits and repayment links. Remove people who
have no purchases, shares or repayments on that event.

## Reuse people from another event (November 2026)

`[x]` In Manage people, choose another event and copy selected names into the current event.
Skip names already on the list and add each copied person with a fresh event participant ID.

## Everyday money workflows (November 2026)

`[x]` File transactions to event budgets in bulk, compare two payment dates for an event expense, and
save or resume a bank statement review locally. Drive the first import with sample data.

## Connecting financial workflows (November 2026)

`[x]` Protect shared event history, reconcile household budget costs, share dated cash commitments
between forecasts, and show the entries behind settlement balances, cash lows and rental totals.

## Close the month from bank statements (November 2026)

`[x]` Compare closing balances with posted activity, confirm dated event item matches during
bank import, and keep Monthly review’s checklist current as transactions are corrected.

## One event payment tool (November 2026)

`[x]` Bring the quick purchase estimate and payment date comparison together. Support both planned
items and a new amount, keep saved assumptions, and compare without changing the payment plan.

## One Money review inbox (December 2026)

`[x]` Bring saved statement reviews and imported transactions to check into the Budget inbox.
Give Monthly review a shortcut to the same transaction queue for the month being reviewed.

## Spending analysis in Reports (December 2026)

`[x]` Bring Transaction Patterns into Spending in Reports. Preserve budget-line scope, same-days comparisons, merchant analysis and the relevant filters when starting from Transactions.

## One detailed monthly spending breakdown (December 2026)

`[x]` Keep the closeout summary and outstanding checks in Monthly review. Open the detailed budget breakdown for the same month, with cash reconciliation and reserve spending still distinct.

## One payment queue on Today (December 2026)

`[x]` Put bills and automatic-payment confirmations together in Needs you. Today and the bell share the payment actions. A linked automatic payment takes the place of its manual bill, and only occurrences without a direct reminder appear in the bulk review. The Bills calendar and automatic-payment setup stay in Money and Accounts.

## Sync encrypted attachments separately through Dropbox (December 2026)

`[x]` Upload new receipt and invoice files separately, load them on the other device, and keep the existing portable full backup and legacy Dropbox sync copies readable.

## Cash in Bank accounts (December 2026)

`[x]` Bring cash balance updates, interest rates, offsets, unlinked cash and recorded cash history together in Bank accounts. Cash rows in Net worth open their Bank accounts cards. Linking cash uses the existing balance record and history.

## File property payments at entry (December 2026)

`[x]` Select a property and purchase cost in Log spend, start a prefilled payment from Buying, and assign individual statement debits during bank review. Carry the draft into Every field after the quick sheet closes.

## Purchase costs paid in instalments (December 2026)

`[x]` Keep the invoice total, payments and outstanding balance together on Buying. Prefill the remaining balance for the next payment and carry it into settlement and the cash forecasts.

## Reconcile the deposit and settlement (December 2026)

`[x]` Track the agreed deposit and linked payments, keep existing manual deposits until confirmed, and compare the final settlement statement with the calculated cash and the bank payment.

## Carry bills due after settlement (December 2026)

`[x]` Confirm which purchase costs will be paid separately, carry them onto Property → Money with their due dates, and reduce the forecast balance when a payment is logged or linked.

## Confirm purchase invoices after settlement (December 2026)

`[x]` Carry separately paid bills while their total is pending. Confirm or correct the invoice in Property → Money and apply the existing payments against the amount.

## Keep property costs in sync with final purchase invoices (December 2026)

`[x]` Carry each separately paid bill’s cost record through settlement. Confirmed invoices update the linked acquisition or borrowing costs, with a review step for older bills without a link.

## Purchase bills in Today and the bell (December 2026)

`[x]` Surface due and overdue post-settlement purchase bills in Needs you and the notification bell, with direct actions to log the balance or confirm the invoice.

## Suggest purchase bill matches during bank review (December 2026)

`[x]` Suggest individual debits for open purchase bills, require confirmation, and update the bill, reminders and forecasts when the payment imports.

## Keep invoices with property purchase costs (December 2026)

`[x]` Attach PDFs or photos to Buying costs and carried purchase bills, keep the invoices and linked payments together after settlement, and carry the files in backups.

## Suggest property bill details from invoice PDFs (December 2026)

`[x]` Read a purchase bill's invoice PDF on the device and suggest its full total and due date for review. Keep linked payments and leave unclear values for manual entry.

## Portable ZIP backups with attachments (December 2026)

`[x]` Export backups with receipts and invoices as a ZIP with original files, keep passphrase protection, and restore both new archives and existing JSON backups.

## Check and recover missing attachments (December 2026)

`[x]` Show which attachments are available and how much space they use, and recover missing files from Dropbox or a backup without replacing financial records.

## Find receipts and invoices in search (December 2026)

`[x]` Search attachments by file and record details, open the file or its source, and find recovery for files missing on this device.

## Save receipts before filing (December 2026)

`[x]` Capture photos and PDFs in the Money review inbox, suggest related transactions or property bills for confirmation, and preserve unfiled receipts in backups and Dropbox sync.

## Match unfiled receipts during bank import (December 2026)

`[x]` Suggest inbox receipts next to matching statement debits, confirm the receipt in review, and file it when the import saves. Keep receipts in the inbox on cancellation or a failed save.

## Read matching details from receipt PDFs (December 2026)

`[x]` Read text-based receipts and invoices on the device in Needs filing. Offer a clear merchant, purchase date and total for review before saving the matching details.

## Read receipt photos and scanned PDFs (December 2026)

`[x]` Read receipt images and scanned PDF pages on the device. Suggest clear matching details for review and apply them only when saved.

## Log spend from a receipt (December 2026)

`[x]` Start Log spend with the receipt’s merchant, date and total. Attach the receipt in the same
save as the transaction or shared split, and keep it in Needs filing if the draft is cancelled or
the save fails.

## Review logged purchases against bank statement rows (December 2026)

`[x]` Review the statement and logged purchase side by side, with its receipt. Choose whether
to match or import each row, reopen saved choices, and recheck possible matches when the account
or saved records change. Keep the receipt, budget and shared split on the matched transaction.

## Scan property purchase invoices (December 2026)

`[x]` Read text PDFs, scans and photos on the device from Buying and Property → Money.
Confirm the full total and supported due date before updating the cost and its forecast balance.
Keep linked payments and show the remaining amount in the review.

## Create Buying costs from unfiled invoices (December 2026)

`[x]` Choose a purchase in Needs filing and review the suggested name and full invoice total.
Save a new unpaid cost with the original invoice and include it in settlement cash. Cancelling
or a failed save keeps the invoice in the inbox, and Undo returns it there.

## Suggest matching payments for Buying costs (December 2026)

`[x]` In bank review, suggest a unique debit for the outstanding balance of a Buying cost.
Use the supplier and invoice date when available. Confirm the property, cost and remaining
balance before applying the payment. Keep the manual picker for instalments and ambiguous debits.

## Schedule Buying costs by due date (December 2026)

`[x]` Confirm or enter an invoice due date in Buying. Forecast the unpaid balance separately from
settlement when the dates differ, and surface upcoming and overdue costs in Today and the bell.
Keep the date and linked payments when a separate bill carries over to Property → Money.

## Schedule instalments for Buying invoices (December 2026)

`[x]` Give one Buying invoice multiple due dates and forecast each unpaid instalment. Today shows the
next due amount, and bank review suggests a unique match for confirmation. Keep the invoice, amounts
and linked payments with the same schedule after settlement.

## Check cash around settlement (December 2026)

`[x]` Show dated Buying costs and linked event payments before, on and after settlement. Use
the daily account forecast to explain how much to put into an account by the payment date.
Show missing dates, missing balances and payments outside the forecast window.

## Match split purchases against bank statements (December 2026)

`[x]` Show one purchase with a Split badge in Transactions and expand it to see the allocations.
Match the full charge in bank review while preserving the allocations and receipt.

## Simplify budget lines (December 2026)

`[x]` Preview the normal-month impact of combining or retiring everyday budget lines in Tidy up.
Start changes in the current month, preserve earlier budget history, and route learned bank rules
to the line in effect on the statement date. Use the regular Transactions row layout for split
purchases and keep their allocations expandable.

## Ask your data and evaluate merchant learning (December 2026)

`[x]` Answer common Money questions on this device, preserve the topic for follow-ups, and link
to the underlying transactions, Budget or Bills. Run `npm run evaluate:merchant` for a chronological
synthetic replay against the existing import rules. The classifier stays outside bank review until
it is evaluated on representative, privately held data.

## Give the Money assistant a name (December 2026)

`[x]` Name the Money assistant Pip. Use its teal avatar on the chat entry points and replies,
and beside Money → Budget’s Pip suggests group. Keep the existing reasons and review actions.

## Broaden Pip and add local question interpretation (December 2026)

`[x]` Answer merchant, spending breakdown, largest-purchase, recorded-income and account-balance
questions. Add shorter and explicit date windows and preserve the topic in follow-ups. Offer the
browser’s on-device Prompt API on supported devices after opt-in. Route its constrained question
interpretation through the same planner calculations and source views as the built-in answers.

## Make Pip a conversation with optional commands (December 2026)

`[x]` Open with a greeting and a chat composer. Offer searchable slash commands from the composer
and let source follow-ups reopen the records behind the last answer.

## Open Pip from any page (December 2026)

`[x]` Put Pip’s avatar beside Search in the shared header and move the chat entry points there.
Keep the local chat over the current page and budget suggestions in Money.

## Keep the mobile keyboard closed when forms open (December 2026)

`[x]` Give newly opened forms a non-editable focus target on touch devices. Keep focus on the
field when the user is typing, navigating with the keyboard or fixing a validation error.

## Keep sheets above the mobile keyboard (December 2026)

`[x]` Fit the open sheet and its focused field into the visible viewport when the keyboard is up.
Keep the rest of the form scrollable and restore the sheet’s usual position when the keyboard closes.

## Improve the evidence behind Pip’s budget suggestions

`[x]` Compare each budget line with its own recorded history. Require enough evidence to suggest an amount,
show the period or payments used, and apply repeating-charge suggestions to the original transactions.
Pip, Trim and Checks use the same estimates and honour Keep the plan.

## Recheck saved offset transfers before they happen

`[x]` Recheck the source buffer, household reserve, destination capacity and after-tax estimate for
pending transfers. Explain when a saved date or amount needs review and let the user reopen the
comparison from Today or Insights.

## Reconcile credit-card PDFs using their printed cycles

`[x]` Use each card statement's printed dates in Monthly review. Save cycles by closing date, including
two statements closing in the same month. Capture the dates independently from the verified total and
allow manual confirmation when a file lacks a readable period.

## Payday Plan on Today

`[x]` Start from confirmed pay and forecast the receiving account through its next payday. Protect
bills and cash buffers, suggest a use for any surplus, and let the user adjust and save a plan.

## Check a purchase before committing

`[x]` Compare a one-off expense against the account buffer and saved Payday Plan. Show when it
would fit and let the user save it as a dated commitment.

## Forecast repayments from imported card statements

`[x]` Confirm a statement’s repayment date, amount and funding account in the import preview.
Use that payment and any recorded partial repayments in Bills and the daily cash forecast.

## Cover an upcoming cash shortfall

`[x]` Show the first projected account shortfall on Today. Compare eligible funding accounts after their own
bills, buffers and earmarks, estimate the interest cost, and recheck a saved reminder as the forecast changes.

## Kit and spending habits

`[~]` Rename the assistant to Kit. Learn likely spending from local transaction history, show one
timely Today prompt with its evidence, and let the household include confirmed habits in the account
forecast, skip an occurrence or manage the habit. Exercise the workflow in the private preview.

## Check a deposit and balance with Kit

`[~]` Compare two payments together against the existing account cash forecast, save the
reviewed schedule as a planned purchase, and show the next due payment in Today’s existing list.

## Forecast confidence, Plan payments and first statement

`[~]` Show the scope and missing inputs of the payday, account and household forecasts.
Keep unconverted holdings visible in native currency while net worth awaits an exchange rate.
Manage scheduled payments from Plan and carry successful first-statement reviews into forecast setup.

## Kit money decisions

`[~]` Compare where to put spare cash and how to fund a scheduled purchase. Ask for the
household’s priority, explain the trade-offs, save the choice for review, and surface changes
that materially affect the saved comparison.
