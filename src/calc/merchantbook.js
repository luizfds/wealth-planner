// ---------------- Well-known merchants (v3.111.0) ----------------
//
// A first import had nothing to go on but budget line names, so most rows landed in "Needs you" —
// even the supermarket, the petrol station and the phone bill, which every Australian household
// files the same way. This is a short list of large public brands and the default category each
// belongs to (constants.js DEFAULT_CATEGORIES), consulted after your own rules and line names, so
// a first import arrives mostly sorted. Brand names only — public, not anyone's data.
//
// Pure: no state. `name` is how the brand is shown once a statement's text is cleaned up.
import { normaliseDescription } from "./bank-import.js";

// The part of a bank's description that identifies *who you paid*, with the noise dropped.
//
// "GROCERMART 1234 EXAMPLETON NS" is one merchant wearing a store number and a suburb; matching on the
// whole string would make every store its own rule and the learning worthless. Tokens are taken
// from the start and stop at the first one containing a digit, because that is reliably where the
// merchant name ends and the reference/store/location noise begins. Three tokens is the cap: past
// that a string is describing the transaction, not naming the payee.
//
// Deliberately not a token *frequency* analysis across the file. That would handle a few more
// cases and would also silently regroup a merchant the moment you import a different month.
var TRAILING_NOISE = ["ref", "reference", "no", "num", "id", "inv", "invoice", "receipt", "au", "aus", "nsw", "vic", "qld", "wa", "sa", "tas", "nt", "act"];
var NOISE_LEADERS = ["eftpos", "visa", "mastercard", "debit", "credit", "card", "purchase", "payment", "pos", "direct", "dd", "osko", "payid", "bpay", "tfr", "transfer", "withdrawal", "value", "date",
  // v3.77.0: the rails some banks spell out ("BPAY Bill Payment - Receipt 100001 …", "Pay Anyone -
  // Receipt 100002 123 …"), which put every bill under one key and filed council rates with the card.
  "bill", "pay", "anyone", "internal", "deposit",
  // v3.110.0: card-payment processors in front of the shop's own name ("SQ *FERN CAFE", "PAYPAL
  // *STREAMBOX", "SP SHOP NAME") — the shop is who you paid, the processor is how. Keyed on the
  // processor, every café on Square was one rule, filed wherever the first one went.
  "sq", "square", "paypal", "pypl", "sumup", "zettle", "izettle", "lsp", "tst", "sp", "smp", "ezi", "stripe", "tyro"];
export function merchantKey(description){
  var norm = normaliseDescription(description);
  if(!norm) return "";
  var tokens = norm.split(" ");
  // A leading "EFTPOS DEBIT GROCERMART..." names the rail, not the shop. Dropped only from the
  // front, and never all of them: "DIRECT DEBIT" on its own is the best name that row has.
  var moved = true;
  while(moved){
    moved = false;
    while(tokens.length > 1 && NOISE_LEADERS.indexOf(tokens[0]) !== -1){ tokens.shift(); moved = true; }
    // "Receipt 100001" and a bare branch number are bookkeeping, not the payee.
    if(tokens.length > 2 && tokens[0] === "receipt" && /^\d+$/.test(tokens[1])){ tokens.splice(0, 2); moved = true; }
    while(tokens.length > 1 && /^\d+$/.test(tokens[0])){ tokens.shift(); moved = true; }
  }
  var out = [];
  for(var i = 0; i < tokens.length && out.length < 3; i++){
    if(/\d/.test(tokens[i])) break;
    out.push(tokens[i]);
  }
  // Trailing bookkeeping words, dropped from the end for the same reason the rails are dropped from
  // the front: "RENT PAYMENT REF 88213" should key on — and create a budget line called — "Rent
  // Payment", not "Rent Payment Ref". Never the last one standing.
  while(out.length > 1 && TRAILING_NOISE.indexOf(out[out.length - 1]) !== -1) out.pop();
  // Everything after the first token had a digit in it (a pure reference line) — fall back to the
  // first token so the row still has something to be keyed on.
  if(!out.length) out.push(tokens[0]);
  return out.join(" ");
}

// ---------------- Generalising (v3.110.0) ----------------
// A key keeps up to three words, and the third is very often the suburb: one chain in two suburbs
// was two rules, and on a real backup most learnt rules had matched exactly once. When two rules of
// the same kind file to the same place and start with the same words, those shared words are the
// merchant — one rule for both, and for the next branch too. Never a bare common word: "the" on
// its own would claim every "The …" shop.
var GENERIC = ["the", "a", "an", "and", "of", "at", "in", "on", "st", "mr", "mrs", "ms", "my", "new", "big", "best", "city", "north", "south", "east", "west",
  "shop", "store", "cafe", "market", "online", "service", "services", "group", "pty", "ltd", "co"];
export function commonMerchant(a, b){
  var x = String(a || "").split(" "), y = String(b || "").split(" ");
  var out = [];
  for(var i = 0; i < x.length && i < y.length && x[i] === y[i]; i++) out.push(x[i]);
  if(!out.length) return "";
  if(out.length === 1 && (GENERIC.indexOf(out[0]) !== -1 || NOISE_LEADERS.indexOf(out[0]) !== -1 || out[0].length < 5)) return "";
  return out.join(" ");
}

export var KNOWN_MERCHANTS = [
  // Groceries
  ["woolworths", "Woolworths", "Groceries"], ["woolies", "Woolworths", "Groceries"], ["coles", "Coles", "Groceries"],
  ["aldi", "ALDI", "Groceries"], ["iga", "IGA", "Groceries"], ["harris farm", "Harris Farm", "Groceries"],
  ["foodworks", "FoodWorks", "Groceries"], ["costco", "Costco", "Groceries"],
  // Fuel and getting around
  ["bp", "BP", "Car"], ["shell", "Shell", "Car"], ["caltex", "Caltex", "Car"], ["ampol", "Ampol", "Car"],
  ["7 eleven", "7-Eleven", "Car"], ["united petroleum", "United Petroleum", "Car"], ["metro petroleum", "Metro Petroleum", "Car"],
  ["puma energy", "Puma Energy", "Car"], ["coles express", "Coles Express", "Car"], ["repco", "Repco", "Car"], ["supercheap auto", "Supercheap Auto", "Car"],
  ["linkt", "Linkt", "Transport"], ["citylink", "CityLink", "Transport"], ["opal", "Opal", "Transport"], ["myki", "myki", "Transport"],
  ["translink", "Translink", "Transport"], ["transperth", "Transperth", "Transport"], ["uber trip", "Uber", "Transport"],
  ["didi", "DiDi", "Transport"], ["13cabs", "13cabs", "Transport"], ["wilson parking", "Wilson Parking", "Transport"], ["secure parking", "Secure Parking", "Transport"],
  // Phones and internet, power, water, gas
  ["telstra", "Telstra", "Utilities"], ["optus", "Optus", "Utilities"], ["vodafone", "Vodafone", "Utilities"], ["tpg", "TPG", "Utilities"],
  ["aussie broadband", "Aussie Broadband", "Utilities"], ["belong", "Belong", "Utilities"], ["amaysim", "amaysim", "Utilities"], ["iinet", "iiNet", "Utilities"],
  ["agl", "AGL", "Utilities"], ["origin energy", "Origin Energy", "Utilities"], ["energyaustralia", "EnergyAustralia", "Utilities"],
  ["energy australia", "EnergyAustralia", "Utilities"], ["red energy", "Red Energy", "Utilities"], ["alinta", "Alinta Energy", "Utilities"],
  ["simply energy", "Simply Energy", "Utilities"], ["powershop", "Powershop", "Utilities"], ["sydney water", "Sydney Water", "Utilities"],
  ["yarra valley water", "Yarra Valley Water", "Utilities"], ["sa water", "SA Water", "Utilities"], ["urban utilities", "Urban Utilities", "Utilities"],
  // Insurance and health cover
  ["nrma", "NRMA", "Insurance"], ["racv", "RACV", "Insurance"], ["racq", "RACQ", "Insurance"], ["aami", "AAMI", "Insurance"],
  ["budget direct", "Budget Direct", "Insurance"], ["allianz", "Allianz", "Insurance"], ["suncorp", "Suncorp", "Insurance"],
  ["youi", "Youi", "Insurance"], ["gio", "GIO", "Insurance"], ["qbe", "QBE", "Insurance"],
  ["medibank", "Medibank", "Health"], ["bupa", "Bupa", "Health"], ["hcf", "HCF", "Health"], ["nib", "nib", "Health"], ["ahm", "ahm", "Health"],
  ["chemist warehouse", "Chemist Warehouse", "Health"], ["priceline", "Priceline", "Health"], ["terry white", "TerryWhite Chemmart", "Health"],
  // Eating out and delivery
  ["mcdonalds", "McDonald's", "Eating out"], ["kfc", "KFC", "Eating out"], ["hungry jacks", "Hungry Jack's", "Eating out"],
  ["guzman y gomez", "Guzman y Gomez", "Eating out"], ["oporto", "Oporto", "Eating out"], ["dominos", "Domino's", "Eating out"],
  ["subway", "Subway", "Eating out"], ["starbucks", "Starbucks", "Eating out"], ["grill d", "Grill'd", "Eating out"],
  ["uber eats", "Uber Eats", "Eating out"], ["menulog", "Menulog", "Eating out"], ["doordash", "DoorDash", "Eating out"],
  // Subscriptions
  ["netflix", "Netflix", "Subscriptions"], ["spotify", "Spotify", "Subscriptions"], ["disney plus", "Disney+", "Subscriptions"],
  ["stan com", "Stan", "Subscriptions"], ["binge", "Binge", "Subscriptions"], ["kayo", "Kayo", "Subscriptions"],
  ["youtube premium", "YouTube Premium", "Subscriptions"], ["amazon prime", "Amazon Prime", "Subscriptions"], ["audible", "Audible", "Subscriptions"],
  // Shopping
  ["kmart", "Kmart", "Shopping"], ["target", "Target", "Shopping"], ["big w", "BIG W", "Shopping"], ["bunnings", "Bunnings", "Shopping"],
  ["officeworks", "Officeworks", "Shopping"], ["jb hi fi", "JB Hi-Fi", "Shopping"], ["harvey norman", "Harvey Norman", "Shopping"],
  ["the good guys", "The Good Guys", "Shopping"], ["myer", "Myer", "Shopping"], ["david jones", "David Jones", "Shopping"],
  ["ikea", "IKEA", "Shopping"], ["amazon", "Amazon", "Shopping"], ["ebay", "eBay", "Shopping"], ["uniqlo", "Uniqlo", "Shopping"],
  ["rebel", "rebel", "Shopping"], ["dan murphys", "Dan Murphy's", "Shopping"], ["bws", "BWS", "Shopping"],
  // Personal
  ["anytime fitness", "Anytime Fitness", "Personal"], ["fitness first", "Fitness First", "Personal"], ["f45", "F45", "Personal"]
].map(function(m){ return { key: m[0], name: m[1], category: m[2] }; });

function containsWholeWords(haystack, needle){
  var i = haystack.indexOf(needle);
  while(i !== -1){
    var after = i + needle.length;
    if((i === 0 || haystack[i - 1] === " ") && (after === haystack.length || haystack[after] === " ")) return true;
    i = haystack.indexOf(needle, i + 1);
  }
  return false;
}

// The brand a bank description names, or null. A short key (BP, IGA, nib…) has to be where the
// merchant starts — as a stray word mid-description it is too easily something else; a longer one
// may be anywhere. The longest key wins, so "uber eats" beats "uber trip" and "amazon prime" beats
// "amazon".
export function knownMerchant(description){
  var norm = normaliseDescription(description);
  if(!norm) return null;
  var lead = merchantKey(description);
  var best = null;
  KNOWN_MERCHANTS.forEach(function(m){
    var ok = m.key.length <= 3 ? (lead === m.key || lead.indexOf(m.key + " ") === 0) : containsWholeWords(norm, m.key);
    if(ok && (!best || m.key.length > best.key.length)) best = m;
  });
  return best;
}

// What a list shows for a transaction: a known brand by its name; bank text (all capitals, or
// carrying a long reference number) cleaned to its merchant words in title case; anything someone
// typed themselves exactly as typed. The bank's own text stays on the transaction.
var STATES = ["nsw", "vic", "qld", "wa", "sa", "tas", "nt", "act", "au", "aus", "australia"];
export function looksLikeBankText(s){
  var t = String(s || "").trim();
  return !!t && ((/[A-Z]/.test(t) && t === t.toUpperCase()) || /\d{4,}/.test(t) || /\*/.test(t));
}
export function cleanMerchantName(description){
  var raw = String(description || "").trim();
  if(!looksLikeBankText(raw)) return raw;
  var known = knownMerchant(raw);
  if(known) return known.name;
  var key = merchantKey(raw);
  var words = key.split(" ").filter(function(w){ return w && STATES.indexOf(w) === -1; });
  if(!words.length) return raw;
  return words.map(function(w){ return w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1); }).join(" ");
}

// ---------------- Plain words that say what was bought (November 2026) ----------------
// A first import has no rules, and most local shops aren't brands: "FERN CAFE", "SHOP TWO SUPERMARKET".
// A word in the description that says what kind of place it was suggests a line the same way a known
// brand does — tried after rules, line names and brands, and marked "guessed from …" so it's checked.
// `shown` is how the word reads in that badge.
export var KNOWN_WORDS = [
  ["supermarket", "supermarket", "Groceries"], ["grocer", "grocer", "Groceries"], ["grocery", "grocery", "Groceries"],
  ["groceries", "groceries", "Groceries"], ["butcher", "butcher", "Groceries"], ["fruit market", "fruit market", "Groceries"],
  ["cafe", "café", "Eating out"], ["coffee", "coffee", "Eating out"], ["espresso", "espresso", "Eating out"],
  ["bakery", "bakery", "Eating out"], ["restaurant", "restaurant", "Eating out"], ["pizza", "pizza", "Eating out"],
  ["pizzeria", "pizzeria", "Eating out"], ["sushi", "sushi", "Eating out"], ["kebab", "kebab", "Eating out"],
  ["burger", "burger", "Eating out"], ["takeaway", "takeaway", "Eating out"], ["bistro", "bistro", "Eating out"],
  ["fuel", "fuel", "Car"], ["petrol", "petrol", "Car"], ["service station", "service station", "Car"],
  ["car wash", "car wash", "Car"], ["mechanic", "mechanic", "Car"], ["tyres", "tyres", "Car"],
  ["pharmacy", "pharmacy", "Health"], ["chemist", "chemist", "Health"], ["dental", "dental", "Health"],
  ["dentist", "dentist", "Health"], ["physio", "physio", "Health"], ["medical", "medical", "Health"],
  ["parking", "parking", "Transport"], ["tolls", "tolls", "Transport"], ["taxi", "taxi", "Transport"],
  ["gym", "gym", "Personal"], ["hairdresser", "hairdresser", "Personal"], ["barber", "barber", "Personal"]
].map(function(m){ return { key: m[0], shown: m[1], category: m[2] }; });

// The word a bank description carries, or null. Accents are dropped first, so "CAFÉ" reads as "cafe".
// The longest word wins, so "service station" beats a shorter one in the same text.
export function knownWord(description){
  var plain = String(description || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  var norm = normaliseDescription(plain);
  if(!norm) return null;
  var best = null;
  KNOWN_WORDS.forEach(function(w){
    if(containsWholeWords(norm, w.key) && (!best || w.key.length > best.key.length)) best = w;
  });
  return best;
}
