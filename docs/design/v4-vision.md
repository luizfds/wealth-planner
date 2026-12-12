# Wealth Planner — a vision for a connected app

*Written 12 December 2026, after the full page-by-page assessment (613 features
inventoried across Today, Money, Accounts, Plan, Tax, Reports, Settings and
Calculators; 109 bugs found and fixed in PRs #648, #649 and #650).*

## The premise

The app does not have a features problem. It has a **connection problem**.

The evidence is in the bugs. The same figure, re-derived on different pages,
quietly disagreed with itself: Year in review stated three different "kept"
figures for one year (RP-1). Franking credits got three different treatments
across Investments, Tax and Reports (IN-2, TX-5/TX-6, RP-4). Accounts showed
three different "Property" figures with no labels (AC-2). Plan's lender check
counted the same rent twice (PL-3). A setting sat in Preferences saying nothing
about what it measured (ST-9). Borrowing power started from blanks and left out
the household's own rent (CA-1). Today showed a balance-ahead forecast that
omitted whole blocks of the household (T-1).

None of those are carelessness. They are what happens when every page is an
island: each surface re-derives its own numbers, owns its own attention system,
and ends in a dead end. Adding more features to islands makes the map bigger,
not clearer.

So the reimagining is not new pages. It is five moves that connect what
already exists, under one rule for depth, keeping the two virtues that make
this app worth having: **local-first** (your data never leaves the device, no
account, no cloud) and **Pip never invents a number** (the deterministic engine
answers 95% of questions exactly; that honesty is the product).

## The rule for depth: glance, understand, control

Every screen, the same data at three depths:

1. **Glance** — a verdict in one line. "You're fine until the 28th."
   "Essentials are 41% of take-home, inside your 50%." Most people, most
   days, need only this.
2. **Understand** — the breakdown behind the verdict, one tap down.
3. **Control** — the editor, one tap below that.

Today the depth is spread across pages you have to learn: the verdict on
Today, the breakdown in Reports, the editor in Settings. Collapsing depth
into the screen removes most navigation — you rarely "go to" a page, you open
a number up.

## Move 1 — One household, many lenses; every number explains itself

Underneath, one model of the household where every figure is computed once
and knows what feeds it. Pages stop being owners of numbers and become
lenses over the same model.

The visible consequence: **tap any number, anywhere, and it answers "why
this number?"** — the inputs that produced it, where each came from (logged,
imported, estimated, calculated), how fresh it is, and where else it is
used. The franking-credit card, the tax worksheet and the property report
would all point at the same credit, computed the same way, because there is
only one of it.

This kills the largest bug class we found — not by vigilance, but by
construction. There is one "kept", one borrowing-power income, one property
figure with a name. When two surfaces disagree, that becomes impossible
rather than merely unlikely, and the test suite can assert it.

It also builds trust in the way this app earns it: not "trust us", but
"here is exactly where that came from — check it."

## Move 2 — Today becomes "what needs you"

Today stops being a dashboard of cards and becomes one queue:

- **What changed** since you last looked (a balance moved, a price updated,
  a bill amount differed from last time).
- **What needs a decision** (confirm the auto-pay, log the part-paid card
  repayment, approve the import rule).
- **What's next** (the bill on Thursday, payday on the 15th, the settlement
  in February).

Every item is resolvable **in place** — confirm, log, dismiss, snooze —
without being sent to another page to do it. The badge, the Budget inbox,
the notification centre and the "to look at" counts are today three
attention systems competing; they become this one list, ranked, with a
visible end. An empty queue is a feature: "Nothing needs you. You're fine
until the 28th."

## Move 3 — Pip becomes the connective tissue

Pip is currently a room you visit. Make Pip a layer over everything:

- **Every card can be handed to Pip.** "Ask about this" carries the context —
  this figure, this account, this scenario — so the question starts halfway
  asked.
- **Answers come back as live mini-views with the action attached.** "You
  spent $270.51 this weekend" arrives with *Show me* and *Log another*.
  "Can we afford the house in February?" opens the scenario with the figures
  already in it, not a paragraph about them.
- **Pip can act, with confirmation.** Log the spend, set the target, create
  the rule — Pip proposes, you tap once, it's done and undoable. The
  deterministic engine already parses the intent; the missing piece is
  letting it drive the UI instead of only talking.
- **Pip explains.** "Why is this number different from last month?" is the
  provenance view (Move 1) in words.

The on-device model experiments stay opt-in and unshipped until proven on a
real phone. The deterministic path is the strength; this move gives it hands.

## Move 4 — Scenarios become a mode, not a page

One "what-if" switch that tints the whole app. Turn it on, change the rent,
add the house, drop to one income — and **every** surface shows baseline vs
scenario inline: Money, Tax, Today, the goal date. The mode is visible
everywhere (a coloured frame, a persistent bar: "Viewing: Buy in February —
Exit"), so no figure is ever ambiguous about which world it belongs to.

This retires a whole family of confusion we documented: Today silently
staying on baseline (T-5), a scheduled mortgage row ignoring the scenario
(MO-20), a comparison whose "lowest cash" counted super and the car (PL-1).
When the scenario is a mode, there is no second place for a figure to hide.

Scenarios also become cheap to keep: name one, park it, compare two parked
worlds, promote one to be the plan. "What if" stops being a ceremony.

## Move 5 — Everything starts from your figures and ends in a decision

Two halves of the same rule: no blank starts, no dead ends.

- **Calculators open pre-filled from the household**, each input showing its
  source ("Living costs $6,886 — your Money plan; tap to change"), and the
  result can be saved as a goal or a scenario in one tap. Borrowing power
  stops being a number you read and becomes a plan you keep. (CA-1 happened
  precisely because the calculator started from blanks and guessed.)
- **Goals become the spine.** Income → bills → spending → savings → deposit,
  one flow you can see, and every feature can state its effect on the goal:
  "This subscription delays the deposit by about three weeks." "The rate
  review brings it forward two months." That is the sentence that changes
  behaviour, and the app already holds every number needed to say it
  honestly.
- **Entry is one capture, everywhere.** Log spend, income, transfer, bill
  paid — one sheet that knows its context: opened from a bill it is that
  bill; from a trip it files to the trip; from a notification it confirms
  that payment. Pre-filled, one tap to confirm, undoable. Import review is
  the same inbox as Move 2, and rules learn from corrections instead of
  silently pointing at deleted lines (ST-1, ST-2).

## What stays, what goes

**Stays, non-negotiable:**
- Local-first. No account, no cloud sync requirement, works offline, data
  exportable. This is a genuine virtue in a category that monetises the
  opposite.
- Pip's honesty. Exact figures or an honest "I can't answer that yet" —
  never an invented number.
- Australian depth. Tax, super, duty, franking, offsets — modelled properly
  against primary sources. This is the moat; generic budgeting apps don't
  have it.
- The release discipline. Every shipped change is a release; tests, checks,
  journeys and smoke stay green.

**Goes or merges:**
- Pages as destinations. Accounts, Plan, Tax, Reports become lenses and
  saved views over the one model, reachable from the numbers they explain —
  not places you must remember to visit.
- Duplicate attention systems (badge, inbox, notifications) → one queue.
- Blank calculators and bare settings fields → seeded, sourced, explained.
- Static reports → the same live figures, frozen only when you export them.

## A path that ships in slices

Each slice is independently useful and releasable; none requires a rewrite
or a flag day.

1. **"Why this number?"** on a handful of headline figures (net worth, kept,
   borrowing power, the Essentials share). Provenance data mostly exists;
   this is presentation plus discipline about single computation. *Smallest
   slice, biggest payoff — start here.*
2. **The queue.** Merge badge + inbox + notifications into one "Needs you"
   list on Today, actions in place. Reuses the existing notices; changes
   where they live and what you can do with them.
3. **Pip with hands.** "Ask about this" on cards; answers with *Show me*;
   then confirmed actions for the top intents (log, confirm, set target).
4. **Scenario mode.** The tint, the persistent bar, baseline-vs-scenario
   deltas on Today and Money first, then everywhere.
5. **Seeded calculators + goal effects.** Prefill with sources; save-as-
   scenario; "delays the deposit by…" on subscriptions, bills and rate
   reviews.

## How we'd know it worked

- A new household reaches a correct, understood picture in one sitting,
  guided by Pip, without visiting Settings.
- Any figure in the app can be traced to its inputs in two taps.
- The "same number, different value" bug class stops appearing in reviews —
  asserted by tests, not hoped for.
- The daily open is the queue: under a minute, everything resolved or
  consciously snoozed, verdict understood at a glance.
- Pip's answered-and-acted rate rises; "I can't answer that yet" keeps
  shrinking without ever guessing.

## Open questions

- How far to take the single-model refactor before it becomes a rewrite in
  disguise? The slices above are ordered to find out cheaply.
- Two-person households: a "whose money" lens (mine / yours / ours) on every
  surface — the person filter exists but behaves inconsistently (AC-1).
  Worth designing once, properly, with Move 1.
- Simple mode: does glance/understand/control replace it, or sit above it?
  Probably replaces it — depth on demand beats a separate, lesser app.
- What does the queue do about things that are merely interesting, not
  actionable? Ranked below decisions, and allowed to be empty.

---

*The one-sentence version: refuse to let any feature be an island — every
number traceable, every screen actionable, every dead end turned into a next
step.*
