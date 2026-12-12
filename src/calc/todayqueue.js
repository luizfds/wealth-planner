// ---------------- The Needs-you queue's order (V4 slice 1, docs/design/v4-vision.md Move 2) ----------------
//
// One ranked list over the existing attention sources (lib/attention.js to-dos, the
// bills due this week, the Budget inbox, worth-knowing observations). home.js builds
// the entries — each { rank, date, seq, … } — and this decides the order, so the
// ranking is testable without a DOM:
//   0  overdue / money at risk (a late bill, an urgent to-do)
//   1  due now (today or tomorrow, an automatic payment to confirm, bills to catch up)
//   2  due soon / waiting on you (bills this week, warn to-dos, imports to review)
//   3  worth doing when you can (info to-dos, budget suggestions, tidy-up)
//   4  worth knowing (observations — shown under the queue, not counted in it)
// Within a rank, the earliest date first; entries with no date keep their source order.
export var QUEUE_RANK = { overdue: 0, dueNow: 1, dueSoon: 2, later: 3, know: 4 };

export function rankQueue(entries){
  return (entries || []).slice().sort(function(a, b){
    if(a.rank !== b.rank) return a.rank - b.rank;
    var da = a.date || "9999-12-31", db = b.date || "9999-12-31";
    if(da !== db) return da < db ? -1 : 1;
    return (a.seq || 0) - (b.seq || 0);
  });
}
