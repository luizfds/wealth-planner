// ---------------- Mine / Yours / Ours on Accounts (V4 improvements) ----------------
//
// The owner lens over the Accounts page, derived from the per-account owner already
// stored — no new data entry. An account's owner is, in order:
//   1. its own `person` (set on the account's card; blank means shared);
//   2. the `person` on the record its balance comes from (a Cash asset, a debt);
//   3. for a loan, an offset or a property manager, the property's ownership —
//      one owner, or joint when two or more people hold a share.
// A row with no owner anywhere, and a jointly owned row, both read as Shared: the
// money belongs to the household as a whole, and the lens never invents a split.
// Pure: callers pass the state, and the totals for a lens come from the same
// accountsOverview the page renders (0011), so the lens and the group totals
// always agree.

import { resolveLink } from "./accounts.js";

function r2(n){ return Math.round(n * 100) / 100; }
function cleanPerson(p){ return p && String(p).trim() ? String(p).trim() : ""; }
function ownersWithShare(ownership){
  return Object.keys(ownership || {}).filter(function(p){ return Number(ownership[p]) > 0; });
}

// The single person who owns this account, or null when it is joint or unowned.
export function accountOwnerName(a, st){
  if(!a) return null;
  var own = cleanPerson(a.person);
  if(own) return own;
  var src = a.link ? resolveLink(a.link, st) : null;
  if(!src) return null;
  if(src.record) {
    own = cleanPerson(src.record.person);
    if(own) return own;
  }
  // A loan or offset carries the property beside its loan; a property manager's
  // record is the property itself.
  var prop = src.property || (src.kind === "property" ? src.record : null);
  if(prop && prop.ownership){
    var owners = ownersWithShare(prop.ownership);
    if(owners.length === 1) return owners[0];
  }
  return null;
}

export function accountIsJoint(a, st){
  if(!a) return false;
  if(cleanPerson(a.person)) return false;
  var src = a.link ? resolveLink(a.link, st) : null;
  if(!src) return false;
  if(src.record && cleanPerson(src.record.person)) return false;
  var prop = src.property || (src.kind === "property" ? src.record : null);
  if(prop && prop.ownership) return ownersWithShare(prop.ownership).length > 1;
  return false;
}

// The lens a row belongs to: its owner's name, or "shared" for a joint row and
// for one with no owner anywhere. `people` (the household's names) is optional;
// when given, a name that is no longer one of them falls back to shared rather
// than a lens nobody can pick.
export function ownerLensOf(a, st, people){
  var name = accountOwnerName(a, st);
  if(name && (!people || people.indexOf(name) !== -1)) return name;
  return "shared";
}

// The same, for a loose balance (a record with no account yet): its link only.
export function looseLensOf(line, st, people){
  return ownerLensOf({ link: line && line.link }, st, people);
}

// Held and owed for one lens, from the overview the page already rendered.
// "all" is the household's own held/owed, to the cent.
export function lensTotals(ov, st, lens, people){
  var held = 0, owed = 0;
  (ov.accounts || []).forEach(function(x){
    if(lens !== "all" && ownerLensOf(x.account, st, people) !== lens) return;
    if(x.bal.balance == null) return;
    if(x.bal.owed) owed += x.bal.balance; else held += x.bal.balance;
  });
  (ov.loose || []).forEach(function(l){
    if(lens !== "all" && looseLensOf(l, st, people) !== lens) return;
    if(l.owed) owed += l.value; else held += l.value;
  });
  return { held: r2(held), owed: r2(owed) };
}

// The lens picker's options: everyone, each person, shared. Only offered when
// the household has more than one person — with one, there is nothing to lens.
export function ownerLensOptions(people){
  var opts = [{ key: "all", label: "Everyone" }];
  (people || []).forEach(function(p){ opts.push({ key: p, label: p }); });
  opts.push({ key: "shared", label: "Shared" });
  return opts;
}
