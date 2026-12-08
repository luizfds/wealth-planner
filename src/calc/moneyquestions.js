import { monthKindOfTx, monthSplit } from "./budgetsplit.js";
import { upcomingBills } from "./bills.js";
import { autoPaysBetween } from "./autopay.js";
import { budgetTransactions } from "./eventsplits.js";
import { daysUntil, isActiveOn, lastPayDate, nextPayDate, transactionDisplayName } from "./ledger.js";
import { accountBalance, rolledBalances } from "./accounts.js";
import { MONTH_NAMES, monthBounds, monthLabel, shiftMonth } from "./monthreview.js";
import { spendingTransactions } from "./propertymoney.js";
import { spendingByGroup } from "./reportframe.js";
import { splitPurchases } from "./splitpurchases.js";
import { matchesCashflowMerchant, matchesCashflowText } from "./cashflowlist.js";
import { addDays } from "./weekrecap.js";
import { fmtCurrency2, fmtDate } from "../lib/format.js";
import { classifyPipIntent } from "../lib/pipintent.js";

const spendingWords = /\b(spend|spent|spending|pay|paid|bought|purchases?|transactions?|outgoings|expenses)\b/;
const namedMonths = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const explicitDay = "\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/\\d{4}|\\d{1,2}(?:st|nd|rd|th)? (?:"+namedMonths+") \\d{4}";
const partialDayReply = new RegExp("^(?:(?:on|the) )?\\d{1,2}(?:[/.]\\d{1,2}(?:[/.]\\d{2})?|(?:st|nd|rd|th)?(?: (?:"+namedMonths+"))?)$","i");
const explicitRange = new RegExp("\\b(?:from|between) ("+explicitDay+") (?:to|through|and) ("+explicitDay+")\\b","gi");
const singleDay = new RegExp("\\b(?:(?:on|in) )?("+explicitDay+")\\b","gi");
const incompleteDay = new RegExp("\\b(?:on|in) (?:the )?\\d{1,2}(?:[/.]\\d{1,2}(?:[/.]\\d{2})?|(?:st|nd|rd|th)?(?: (?:"+namedMonths+"))?)(?= +(?:on|at|in|using|with|for|via)\\b|[?!.]|$)","i");
const dayModifier = /\b(?:since|as of|through|up to|from)\s*$/i;
const comparisonWords = /\b(compare|changed?|different|more|less|increase|decrease|higher|lower|why|vs|versus|up|down|month (?:to|over) month)\b/;
const unclearDate = /\b(?:after|before|since|until|as of|last|next|this|past|previous|every|early|late) (?:last |next |this |a )?(?:weekend|week|months?|years?|days?|summer|winter|spring|autumn|fall|christmas|easter|[a-z]*day|\d+)\b|\b(?:all time|since|week before|month before|on (?:the )?(?:\d+|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b|\d{1,4}[/.]\d{1,4}/i;
const weekdays = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const weekdayNames = weekdays.join("|");
const ambiguousWeekday = new RegExp("\\bon ("+weekdayNames+")\\b","gi");
const weekdayPair = new RegExp("\\b(?:on )?(?:(last|this) )?("+weekdayNames+") (?:and|or|to|through) (?:(last|this) )?("+weekdayNames+")\\b","i");
const relativeWeekday = new RegExp("\\b(?:on )?(last|this) ("+weekdayNames+")\\b","gi");
const bareWeekday = new RegExp("^(?:(?:and|what about|how about) )?(?:on )?("+weekdayNames+")$","i");
const anotherWeekday = new RegExp("^\\s*(?:and|or|to|through) (?:(?:last|this|on) )?("+weekdayNames+")\\b","i");
const dateModifier = /\b(?:except|excluding|not|before|after|until|around|instead of)\s*$/i;
const weekdayReply = new RegExp("^(?:on )?(?:(last|this) ("+weekdayNames+")|("+weekdayNames+") (last|this) week)$","i");
const followWords = /^(and\b|what about\b|how about\b|only\b|just\b)/;
const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/;
const money = value=>fmtCurrency2.format(value);
const tidyText = value=>String(value || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
const singular = word=>word.replace(/ies\b/g,"y").replace(/(?<=\p{L}{3})s\b/gu,"");
const sum = rows=>Math.round(rows.reduce((total,row)=>total + Math.round((Number(row.amount) || 0)*100),0))/100;
const fullDate = date=>fmtDate(date,{year:true});
const periodText = (from,to)=> from === to ? fullDate(from) : fmtDate(from) + " to " + fullDate(to);

function validDate(value){
  const key = value.slice(0,7);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && monthKey.test(key) && value >= key+"-01" && value <= monthBounds(key).end && Number(value.slice(0,4))>=1900;
}

function calendarDay(text){
  if(text.includes("-")) return text;
  const [day,month,year] = text.split(/[ /]/);
  const number = /^\d+$/.test(month) ? Number(month) :
    MONTH_NAMES.findIndex(label=>label.slice(0,3).toLowerCase()===month.slice(0,3).toLowerCase())+1;
  return year+"-"+String(number).padStart(2,"0")+"-"+String(Number.parseInt(day,10)).padStart(2,"0");
}

function monthNumber(name){
  return MONTH_NAMES.findIndex(label=>label.slice(0,3).toLowerCase()===name.slice(0,3).toLowerCase())+1;
}

// The first day of the calendar quarter today falls in.
function quarterStart(today){
  const month = Math.floor((Number(today.slice(5,7))-1)/3)*3+1;
  return today.slice(0,4)+"-"+String(month).padStart(2,"0")+"-01";
}

function dateWords(raw, base, today, yearWindow, household){
  const months = [];
  const windows = [];
  let invalid = false, unsupportedModifier = false;
  const monday = addDays(today,-((new Date(today+"T00:00:00Z").getUTCDay()+6)%7));
  const checkModifier = (input,offset)=>{
    if(dateModifier.test(input.slice(0,offset)) || dayModifier.test(input.slice(0,offset))){
      invalid = true;
      unsupportedModifier = true;
    }
  };
  const takeWindow = (start,end)=>{
    if(!validDate(start) || !validDate(end) || start>end) invalid = true;
    else windows.push({start,end});
    return " ";
  };
  const rest = raw.replace(explicitRange,(_text,start,end,offset,input)=>{
      checkModifier(input,offset);
      return takeWindow(calendarDay(start),calendarDay(end));
    })
    .replace(singleDay,(_text,day,offset,input)=>{
      checkModifier(input,offset);
      const date = calendarDay(day);
      return takeWindow(date,date);
    })
    // Dates without a year ("the 10th", "December 2nd", "2nd December",
    // "2nd of December", "December 6, 2026") used to fall through to the
    // merchant name, so Pip invented a shop named after a date. Read them
    // with the same most-recent-date rule the date prompt already uses.
    // A bare number with only "on" ("on 12") is deliberately not read here:
    // it still prompts, as before.
    .replace(new RegExp("\\b(?:(?:on|in) )?("+namedMonths+") (\\d{1,2})(?:st|nd|rd|th)?, (\\d{4})\\b","gi"),(_text,month,day,year,offset,input)=>{
      checkModifier(input,offset);
      const date = year+"-"+String(monthNumber(month)).padStart(2,"0")+"-"+String(Number(day)).padStart(2,"0");
      return takeWindow(date,date);
    })
    .replace(new RegExp("\\b(?:(?:on|in) )?("+namedMonths+") (\\d{1,2})(?:st|nd|rd|th)?\\b","gi"),(_text,month,day,offset,input)=>{
      checkModifier(input,offset);
      const date = mostRecentMonthDay(monthNumber(month),Number(day),today);
      if(!date){ invalid = true; return " "; }
      return takeWindow(date,date);
    })
    .replace(new RegExp("\\b(?:(?:on|in) )?(?:the )?(\\d{1,2})(?:st|nd|rd|th) (?:of )?("+namedMonths+")\\b","gi"),(_text,day,month,offset,input)=>{
      checkModifier(input,offset);
      const date = mostRecentMonthDay(monthNumber(month),Number(day),today);
      if(!date){ invalid = true; return " "; }
      return takeWindow(date,date);
    })
    .replace(/\b(?:(?:on|in) the (\d{1,2})(?:st|nd|rd|th)?|(?:on|in|the) (\d{1,2})(?:st|nd|rd|th))\b/gi,(_text,first,second,offset,input)=>{
      checkModifier(input,offset);
      const date = mostRecentBareDay(Number(first || second),today);
      if(!date){ invalid = true; return " "; }
      return takeWindow(date,date);
    })
    // "since payday" starts at the last pay date across the household's pay
    // lines; "since last Friday" at the most recent Friday; "last Christmas"
    // is Christmas Day, most recent. These run before the relative-weekday
    // replace, which would otherwise read "last Friday" as a single day.
    .replace(/\bsince payday\b/gi,(_text,offset,input)=>{
      checkModifier(input,offset);
      const last = scheduledPayLines(household,today)
        .map(line=>lastPayDate(line,household.transactions || [],today)).filter(Boolean).sort().at(-1);
      if(!last){ invalid = true; return " "; }
      return takeWindow(last,today);
    })
    .replace(/\bsince (?:last )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi,(_text,day,offset,input)=>{
      checkModifier(input,offset);
      return takeWindow(weekdayDate(weekdayIndex(day),today,false),today);
    })
    .replace(/\blast christmas\b/gi,(_text,offset,input)=>{
      checkModifier(input,offset);
      const year = Number(today.slice(0,4));
      const date = (year+"-12-25")<=today ? year+"-12-25" : (year-1)+"-12-25";
      return takeWindow(date,date);
    })
    .replace(relativeWeekday,(text,when,day,offset,input)=>{
      checkModifier(input,offset);
      if(anotherWeekday.test(input.slice(offset+text.length))) invalid = true;
      const date = weekdayDate(weekdayIndex(day),today,when.toLowerCase()==="this");
      return takeWindow(date,date);
    })
    .replace(/\b(?:(?:in|over|during|for) )?(?:the )?(?:last|past) (\d{1,3}) (days?|months?)\b/gi,(_text,count,unit,offset,input)=>{
      checkModifier(input,offset);
      const n = Number(count), daily = unit.toLowerCase().startsWith("day");
      if(n<1 || n>(daily ? 366 : 12)){ invalid = true; return " "; }
      return takeWindow(daily ? addDays(today,1-n) : monthBounds(shiftMonth(today.slice(0,7),1-n)).start,today);
    })
    .replace(/\b(?:(?:in|over|during) )?(today|yesterday|this week|last week|this weekend|last weekend|next weekend|this fortnight|last fortnight|year to date|this year|last year|this quarter|last quarter|this financial year|last financial year|financial year)\b/gi,(_text,phrase,offset,input)=>{
      checkModifier(input,offset);
      switch(phrase.toLowerCase()){
        case "today": return takeWindow(today,today);
        case "yesterday": { const date=addDays(today,-1); return takeWindow(date,date); }
        case "this week": return takeWindow(monday,today);
        case "last week": return takeWindow(addDays(monday,-7),addDays(monday,-1));
        // A weekend is Saturday to Sunday. "This weekend" on a Monday is the
        // one just gone; on a Sunday it ends today.
        case "this weekend": { const saturday = addDays(today,-((weekdayOf(today)+1)%7)); return takeWindow(saturday,addDays(saturday,1)); }
        case "last weekend": { const saturday = addDays(today,-((weekdayOf(today)+1)%7)-7); return takeWindow(saturday,addDays(saturday,1)); }
        case "next weekend": { const saturday = addDays(today,-((weekdayOf(today)+1)%7)+7); return takeWindow(saturday,addDays(saturday,1)); }
        // A fortnight is the last 14 days including today, not a calendar
        // block — the spending window a person means by "this fortnight".
        case "this fortnight": return takeWindow(addDays(today,-13),today);
        case "last fortnight": return takeWindow(addDays(today,-27),addDays(today,-14));
        case "this quarter": return takeWindow(quarterStart(today),today);
        case "last quarter": {
          const start = quarterStart(today);
          return takeWindow(shiftMonth(start.slice(0,7),-3)+"-01",addDays(start,-1));
        }
        case "last year": case "last financial year": {
          const end = addDays(yearWindow?.start || today.slice(0,4)+"-01-01",-1);
          return takeWindow(shiftMonth(end.slice(0,7),-11)+"-01",end);
        }
        default: return takeWindow(yearWindow?.start || today.slice(0,4)+"-01-01",yearWindow && yearWindow.end<today ? yearWindow.end : today);
      }
    })
    .replace(/\b(?:in )?(\d{4})-(\d{2})\b|\b(?:(?:in|over|during) )?(this|last|previous|next) month\b/gi,
    (_text,year,month,relative,offset,input)=>{
      checkModifier(input,offset);
      if(year){
        if(!monthKey.test(year+"-"+month) || Number(year)<1900) invalid = true;
        else months.push(year+"-"+month);
      }else months.push(shiftMonth(base,relative.toLowerCase()==="next" ? 1 : relative.toLowerCase()==="this" ? 0 : -1));
      return " ";
    // Two months name one range ("in November and December"), not two
    // separate months — the second one used to be dropped, so the answer
    // covered November alone. Both months resolve with the same roll-back
    // rule as a single month; an order that doesn't resolve (e.g. "December
    // and January") is refused instead of guessed.
    }).replace(new RegExp("\\b(?:in )?("+namedMonths+") (?:and|,) ("+namedMonths+")(?: (\\d{4}))?\\b","gi"),
    (_text,first,second,year,offset,input)=>{
      checkModifier(input,offset);
      const key = month=>{
        const number = monthNumber(month);
        let k = (year || today.slice(0,4))+"-"+String(number).padStart(2,"0");
        if(!year && k > today.slice(0,7)) k = shiftMonth(k,-12);
        return k;
      };
      const start = key(first), end = key(second);
      if(start >= end){ invalid = true; return " "; }
      return takeWindow(start+"-01",monthBounds(end).end);
    }).replace(/\bin (jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?: (\d{4}))?\b|\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{4})\b/gi,
    (_text,month,year,fullMonth,fullYear,offset,input)=>{
      checkModifier(input,offset);
      const number = MONTH_NAMES.findIndex(name=>name.slice(0,3).toLowerCase()===(month || fullMonth).slice(0,3).toLowerCase())+1;
      let key = (year || fullYear || base.slice(0,4))+"-"+String(number).padStart(2,"0");
      if(!year && !fullYear && key > today.slice(0,7)) key = shiftMonth(key,-12);
      months.push(key);
      return " ";
    })
    // A bare year ("in 2025") is the whole calendar year. It runs after the
    // month replaces so "in December 2025" still reads as that month.
    .replace(/\b(?:in|for|during) (\d{4})\b/gi,(_text,year,offset,input)=>{
      checkModifier(input,offset);
      if(Number(year)<1900){ invalid = true; return " "; }
      return takeWindow(year+"-01-01",year+"-12-31");
    });
  // Words the date parser doesn't understand are refused, not silently
  // dropped: a leftover year, "quarter", "financial year" or a second month
  // name used to leave the current month's total standing as the answer.
  // "May" is exempt from the month check — in a question it is the modal
  // verb far more often than the month.
  const leftoverMonth = rest.match(new RegExp("\\b("+namedMonths+")\\b","i"));
  if(unclearDate.test(rest) || /\b(between |tomorrow)\b/i.test(rest) || windows.length>1 || (windows.length && months.length) ||
    /\b\d{4}\b/.test(rest) || /\bquarter\b/i.test(rest) || /\bfinancial year\b/i.test(rest) ||
    ((months.length || windows.length) && leftoverMonth && leftoverMonth[1].toLowerCase()!=="may")) invalid = true;
  return { months:[...new Set(months)], window:windows[0], rest:tidyText(rest), stem:rest.trim(), invalid, unsupportedModifier };
}

function questionPeriod(dates){
  return dates.window ? " from "+dates.window.start+" to "+dates.window.end : dates.months.length ? " "+dates.months.join(" ") : "";
}

// A model may select the intent, but the dates already extracted from the question win.
export function groundPipInterpretation(original,interpreted,opts){
  const read = question=>dateWords(question,opts.baseMonth,opts.today,opts.yearWindow,opts.household);
  const dates = read(original);
  if(dates.invalid || accountQualifier(dates.rest,opts.household).selector) return null;
  const period = questionPeriod(dates);
  if(!period) return interpreted;
  const proposed = read(interpreted);
  if(proposed.invalid) return null;
  if(period===questionPeriod(proposed)) return interpreted;
  return proposed.stem.replace(/\s*[?!.]+$/,"")+period+"?";
}

function findScope(text, lines, categories, month){
  if(/\blifestyle\b/.test(text)) return { kind:"group", label:"Lifestyle", value:"lifestyle" };
  if(/\bessentials?\b/.test(text)) return { kind:"group", label:"Essentials", value:"essential" };
  const labels = new Map();
  for(const label of categories || []) if(label) labels.set(label,{ kind:"category", label, value:label });
  const lineChoices = new Map();
  for(const line of lines){
    if(!line?.id || !line.what) continue;
    if(!lineChoices.has(line.what)) lineChoices.set(line.what,[]);
    lineChoices.get(line.what).push(line);
  }
  for(const [label, matches] of lineChoices){
    const line = matches.find(item=>isActiveOn(item,month+"-15")) || matches[0];
    // A category of the same name is the ordinary spending view. Keep the plan link behind it.
    const category = labels.get(label);
    const ids = [...new Set(matches.map(item=>item.id))];
    labels.set(label,category ? { ...category, lineId:line.id, ids } : { kind:"line", label, value:line.id, lineId:line.id, ids });
  }
  const phrase = " " + singular(text) + " ";
  const matches = [...labels.values()].filter(scope=>{
    const label = singular(tidyText(scope.label));
    return label && phrase.includes(" "+label+" ");
  }).sort((a,b)=>b.label.length-a.label.length);
  const best = matches[0];
  return best && matches.some(item=>item!==best && !singular(tidyText(best.label)).includes(singular(tidyText(item.label)))) ? null : best;
}

const reply = (title, detail, rows = [], source = null, context = null)=>({ title, detail, rows, source, context });

// --- Fuzzy subject matching -------------------------------------------------
// A one- or two-letter slip ("grocerie") or a purchase name ("takeaway" for
// "Friday's takeaway") should still find its subject. Exact matches always win:
// this only runs when findScope found nothing. A candidate only counts when
// every subject word in the question matches it, so "glimmer cafe" never
// resolves to "Fern Café" just because both end in "cafe".
function editDistance(a,b){
  if(a===b) return 0;
  const m = a.length, n = b.length;
  if(!m) return n;
  if(!n) return m;
  const d = Array.from({length:m+1},()=>new Array(n+1).fill(0));
  for(let i=0;i<=m;i++) d[i][0]=i;
  for(let j=0;j<=n;j++) d[0][j]=j;
  for(let i=1;i<=m;i++) for(let j=1;j<=n;j++){
    const cost = a[i-1]===b[j-1] ? 0 : 1;
    d[i][j] = Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+cost);
    if(i>1 && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1]) d[i][j] = Math.min(d[i][j],d[i-2][j-2]+1);
  }
  return d[m][n];
}
// Question scaffolding, periods and intent words — never a budget line, shop or purchase name.
const FUZZY_STOPWORDS = new Set(("how what when where which who why much many more less than compared versus vs did do does is are was were will would can could should shall i we you he she they me us him her them my our your his her their the a an and or of on in for at to from with using via by as per about this that these those last next today yesterday tomorrow month months week weeks year years lately recently weekend fortnight morning afternoon evening ago past previous current please just only still yet take took spend spent spending bought buy purchases purchase paid pay money dollars dollar total all left remaining balance owe owed owing since until after before card cards account accounts monday tuesday wednesday thursday friday saturday sunday").split(" "));
function fuzzyQuestionWords(text){
  return [...new Set(tidyText(text).split(" ").filter(word=>word.length>=4 && !FUZZY_STOPWORDS.has(word)))];
}
function fuzzyWordStrength(word,target){
  if(word.length<4 || target.length<4) return null;
  if(word===target) return "strong";
  if(target.startsWith(word) || word.startsWith(target)) return "strong";
  const distance = editDistance(word,target);
  if(distance<=1) return "strong";
  if(word.length>=6 && target.length>=6 && distance<=2) return "weak";
  return null;
}
function scoreSubject(questionWords,label){
  const words = tidyText(label).split(" ").filter(word=>word.length>=4 && !FUZZY_STOPWORDS.has(word));
  if(!words.length) return null;
  const strengths = questionWords.map(question=>{
    let best = null;
    for(const word of words){
      const strength = fuzzyWordStrength(question,word);
      if(strength==="strong") return "strong";
      if(strength==="weak") best = "weak";
    }
    return best;
  });
  if(strengths.some(strength=>!strength)) return null;
  const matched = words.filter(word=>questionWords.some(question=>fuzzyWordStrength(question,word))).length;
  return {strength:strengths.includes("weak") ? "weak" : "strong", matched, words:words.length, complete:matched===words.length};
}
function recordedNames(household,lines){
  const names = new Map();
  for(const row of household.transactions || []){
    if(!row) continue;
    const label = row.splitWhat || transactionDisplayName(row,lines);
    const key = tidyText(label);
    if(key && !names.has(key)) names.set(key,label);
  }
  return [...names.values()];
}
// The subjects a fuzzy question word could mean, best first: a strong match
// beats a weak one, a name the question covers in full beats a partial one,
// and the longest covered name wins. Several sharing the top rank are all
// returned so the caller can ask the user to choose instead of guessing.
function fuzzyScopeCandidates(text,lines,categories,month,household){
  const questionWords = fuzzyQuestionWords(text);
  if(!questionWords.length) return [];
  const labels = new Map();
  const addLabel = (label,fromLine)=>{
    const key = tidyText(label);
    if(!key) return;
    if(labels.has(key) && !fromLine) return;
    labels.set(key,{label,fromLine});
  };
  lines.forEach(line=>{
    if(line?.what) addLabel(line.what,true);
    if(line?.category) addLabel(line.category,true);
    (line?.merchants || []).forEach(merchant=>addLabel(merchant,false));
  });
  (categories || []).forEach(label=>addLabel(label,true));
  addLabel("Lifestyle",true);
  addLabel("Essentials",true);
  recordedNames(household,lines).forEach(label=>addLabel(label,false));
  const scored = [];
  for(const {label,fromLine} of labels.values()){
    const match = scoreSubject(questionWords,label);
    if(!match) continue;
    let scope = fromLine ? findScope(tidyText(label),lines,categories,month) : null;
    if(!scope && fromLine) scope = {kind:"category",value:label,label};
    scored.push({label,scope:scope || {kind:"merchant",value:label,label},...match});
  }
  if(!scored.length) return [];
  const rank = candidate=>[candidate.strength==="strong" ? 2 : 1, candidate.complete ? 1 : 0, candidate.matched];
  const compare = (a,b)=>(a[0]-b[0]) || (a[1]-b[1]) || (a[2]-b[2]);
  scored.sort((x,y)=>compare(rank(y),rank(x)));
  const top = rank(scored[0]);
  return scored.filter(candidate=>compare(rank(candidate),top)===0);
}
// Meal words name the dining line, not a word in its label ("dinner" → "Eating out").
const MEAL_WORDS = new Set(["dinner","lunch","breakfast","brunch","supper","takeaway","takeout","dining"]);
const DINING_LINES = new Set(["eating out","dining out","dining","restaurants","restaurant","takeaway","takeout"]);
function mealLineCandidates(text,lines,categories,month){
  const words = tidyText(text).split(" ");
  const meal = words.some(word=>MEAL_WORDS.has(word) || [...MEAL_WORDS].some(meal=>fuzzyWordStrength(word,meal)==="strong"));
  if(!meal) return [];
  const labels = [...new Set(lines.filter(line=>line?.what && DINING_LINES.has(tidyText(line.what))).map(line=>line.what))];
  return labels.map(label=>findScope(tidyText(label),lines,categories,month)).filter(Boolean);
}

// Two or more named lines in one question ("headroom in Eating out and
// Groceries?"): findScope returns null for the ambiguous name, so collect
// every line or category whose label appears in the question, in text order.
function multiScopeCandidates(text,lines,categories,month){
  const singularPhrase = " "+singular(text)+" ";
  const labels = [...new Set([...(lines || []).filter(line=>line?.what).map(line=>line.what),...(categories || [])])];
  const found = [];
  for(const label of labels){
    const key = " "+singular(tidyText(label))+" ";
    const at = singularPhrase.indexOf(key);
    if(!key.trim() || at<0) continue;
    const scope = findScope(tidyText(label),lines,categories,month);
    if(scope) found.push({scope,at});
  }
  return found.sort((a,b)=>a.at-b.at).map(item=>item.scope);
}
// The span from the first named line to the last, as typed — the phrase a
// clarification reply replaces with the chosen name.
function multiScopePhrase(text,candidates,stem){
  const tidy = tidyText(text);
  const positions = candidates.map(scope=>[tidy.indexOf(tidyText(scope.label)),tidyText(scope.label).length])
    .filter(([at])=>at>=0);
  if(positions.length!==candidates.length) return null;
  const span = tidy.slice(Math.min(...positions.map(([at])=>at)),Math.max(...positions.map(([at,len])=>at+len)));
  return casedPhrase(span,stem) || span;
}

function monthlyFigures(lines, rows, month, monthlyOf, group){
  const totals = monthSplit(lines,rows,month,{monthlyOf});
  const groups = group ? [totals[group]] : [totals.lifestyle,totals.essential,totals.other];
  return {
    planned:groups.reduce((total,row)=>total+row.planned,0),
    spent:groups.reduce((total,row)=>total+row.spent,0)
  };
}

const proposedAmount = /^(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.(\d{1,2}))?$/;
const diningLines = new Set(["eating out","dining out","dining","restaurants","takeaway"]);

// Read-only budget check. Keep the amount and budget
// scope from the person's own words, then use the same monthly totals as Budget.
export function answerPipBudgetTrial(raw, { household,lines,today,monthlyOf }, previous){
  const question = raw.trim().replace(/[?.!]+$/,"").replace(/[’‘]/g,"'");
  const first = question.match(/^can (?:i|we) spend \$?([\d,.]+)(?: dollars?)? on (.+?)(?: (this weekend|this month))?$/i);
  const revised = question.match(/^what if (?:it(?:'s| is)|(?:i|we) spend) \$?([\d,.]+)(?: dollars?)?$/i);
  const include = question.match(/^(?:does that include|did you count|was it including) friday(?:'s|s) (.{1,80})$/i);
  if(!first && !(previous && (revised || include))) return null;
  const month = first ? today.slice(0,7) : previous.month;
  const source = {kind:"budget",month};
  if(first?.[3]?.toLowerCase() === "this weekend"){
    const day = new Date(today+"T00:00:00Z").getUTCDay();
    const saturday = addDays(today,day === 0 ? -1 : 6-day);
    const sunday = addDays(saturday,1);
    if(saturday.slice(0,7) !== month || sunday.slice(0,7) !== month){
      return reply("Which month should I use?", "The full weekend isn’t in this budget month. Try the same question with ‘this month’.",[],source);
    }
  }

  const subject = first ? tidyText(first[2]) : tidyText(previous.label);
  const direct = lines.filter(line=>line.id && tidyText(line.what) === subject);
  const selected = direct.length || !/^(?:dinner|lunch|takeaway)$/.test(subject) ? direct :
    lines.filter(line=>line.id && diningLines.has(tidyText(line.what)));
  const labels = new Set(selected.map(line=>line.what));
  if(labels.size !== 1){
    // Resumable: the amount is kept in the clarification, so replying with a
    // line name finishes the trial instead of starting over.
    return {...reply("Which budget line should I use?", "Reply with a budget line name, such as Eating out — or ask again with the name from Money → Budget.",[],source),
      clarification:{kind:"budgetline",amount:first?.[1] || null,month}};
  }
  const label = selected[0].what;
  if(!selected.some(line=>!line.irregular && isActiveOn(line,month+"-15")) ||
    selected.some(line=>line.irregular && isActiveOn(line,month+"-15"))){
    return reply(label+" has no monthly spending limit to compare", "Choose an active monthly budget line.",[],source);
  }
  const budgetContext = { label, month };
  const ids = new Set(selected.map(line=>line.id));
  const bounds = monthBounds(month);
  const rows = spendingTransactions({ ...household,transactions:budgetTransactions(household) })
    .filter(row=>ids.has(row.linkedExpenseId) && row.date>=bounds.start && row.date<=bounds.end);
  const { planned,spent } = monthlyFigures(selected,rows,month,monthlyOf);
  if(!planned) return reply(label+" has no planned amount", "Open Budget to see the plan for "+monthLabel(month)+".",[],source);

  if(include){
    const day = new Date(today+"T00:00:00Z").getUTCDay();
    const friday = addDays(today,-((day+2)%7));
    const term = include[1].trim();
    const transactionSource = { kind:"transactions",from:friday,to:friday,line:ids.size===1 ? selected[0].id : "",text:term };
    if(friday<bounds.start || friday>bounds.end){
      return { ...reply("Friday falls outside this budget month", fullDate(friday)+" is outside the "+monthLabel(month)+" budget for "+label+".",[],transactionSource),budgetContext };
    }
    const lineMap = Object.fromEntries(selected.map(line=>[line.id,line]));
    const matches = rows.filter(row=>row.date===friday && Number(row.amount)>0 && monthKindOfTx(row,lineMap) &&
      matchesCashflowText({label:transactionDisplayName(row,lines)},term));
    if(!matches.length){
      return { ...reply("I couldn’t find a matching purchase", "I looked for “"+term+"” on "+fullDate(friday)+" in "+label+".",[],transactionSource),budgetContext };
    }
    return { ...reply("Yes, it’s counted on "+label, money(sum(matches))+" was included for "+fullDate(friday)+". This uses the household’s share.",
      matches.slice(0,5).map(row=>({label:transactionDisplayName(row,lines),value:money(Number(row.amount))})),
      matches.every(row=>row.id) ? transactionSource : source),budgetContext };
  }

  const amountText = (first || revised)[1];
  const amount = Number(amountText.replaceAll(",",""));
  if(!proposedAmount.test(amountText) || amount<=0){
    return { ...reply("What amount should I try?", "Enter a positive amount such as $90 or $110.50.",[],source),budgetContext };
  }
  const left = Math.round((planned-spent)*100)/100;
  const after = Math.round((left-amount)*100)/100;
  return { ...reply(money(Math.abs(after))+(after<0 ? " over budget" : " left after the purchase")+" · "+label,
    monthLabel(month)+" monthly budget. Uses logged spending and your household’s share.",
    [{label:"Planned",value:money(planned)},{label:"Counted so far",value:money(spent)},
      {label:left<0 ? "Already over budget" : "Left now",value:money(Math.abs(left))},{label:"Proposed purchase",value:money(amount)}],source),budgetContext };
}

export function answerPipCommand(entry, args, opts, prior){
  const words = args.replace(/[?!.]+$/,"");
  if(entry.name==="bills" && words && !/^(?:today|tomorrow|this week|overdue|soon|before (?:my |the )?(?:pay ?day|next pay)|(?:in (?:the )?)?next \d{1,2} days?)$/i.test(words)){
    return reply("Which bills would you like to see?", "Try /bills tomorrow, /bills overdue or /bills before payday.");
  }
  const {rest} = dateWords(words,opts.baseMonth,opts.today,opts.yearWindow,opts.household);
  const join = rest && !/^(at|on|for|in|with|from|using)\b/.test(rest) ? entry.join : "";
  return answerPipQuestion([entry.question,join,words].filter(Boolean).join(" ")+"?",opts,prior).answer;
}

function namedAccount(text, household){
  const phrase = " " + tidyText(text) + " ";
  const names = (household.accounts || []).filter(a=>a?.name && phrase.includes(" "+tidyText(a.name)+" "));
  names.sort((a,b)=>b.name.length-a.name.length);
  return names[0] && names.every(a=>tidyText(names[0].name).includes(tidyText(a.name))) ? names[0] : null;
}

function answerBalances(text, household, today, accountOf){
  const named = namedAccount(text,household);
  const type = /\b(credit cards?|card balances?)\b/.test(text) ? "credit" : /\b(savings|savings accounts?)\b/.test(text) ? "savings" : "";
  const bank = (household.accounts || []).filter(a=>a && a.type!=="agent" && (!type || a.type===type));
  const source = {kind:"accounts"};
  if(!named && /\b(?:on|in|for) (?!my accounts?\b|bank\b|all\b)/.test(text) && !type){
    return reply("Which account?", "Use its name from Accounts, or ask for all account balances.",[],source);
  }
  const accounts = named ? [named] : bank;
  if(!accounts.length) return reply("No matching accounts", "Set up an account and record a balance in Accounts.",[],source);
  const estimates = rolledBalances(accounts,{ household,today,accountOf });
  // A credit card with no recorded balance still has a ledger: what it has
  // spent since the last repayment. That is spending since repayment, not a
  // balance — say so, and never invent an amount owed.
  const ledgerFallback = [];
  const rows = accounts.map((account,index)=>{
    const estimate = estimates[index];
    const recorded = accountBalance(account,household);
    const usable = !estimate.date || estimate.date<=today;
    const label = account.name + (estimate.date ? " · recorded " + fullDate(estimate.date) : "");
    if(usable && estimate.balance!=null) return { label, value:money(estimate.balance)+(recorded.owed ? " owed" : "") };
    if(account.type==="credit"){
      const since = cardSpendingSinceRepayment(account,household,today);
      if(since){
        ledgerFallback.push(account.name);
        return { label, value:money(since.spent)+" spent since "+(since.repayment ? fullDate(since.repayment.date) : fullDate(since.from)) };
      }
    }
    return { label, value:"No current balance" };
  });
  const detail = "Balances use recorded snapshots and transactions dated after the snapshot. Transactions on the snapshot date are excluded." +
    (ledgerFallback.length ? " " + new Intl.ListFormat("en-AU").format(ledgerFallback) + (ledgerFallback.length===1 ? " has" : " have") +
      " no recorded balance — the figure shown is what has been spent on the card since then, not a balance." : "");
  return reply(named ? named.name+" balance" : "Account balances", detail, rows, source,
    {intent:"balances",month:today.slice(0,7),account:named || null});
}

function answerIncome(household, win, incomeLabels, account, sourceKeys){
  const targets = new Map((incomeLabels?.() || []).map(item=>[item.key,item]));
  const rows = (household.incomeLog || []).filter(row=>row?.date>=win.start && row.date<=win.end &&
    (!sourceKeys || sourceKeys.has(row.target)) &&
    (!account || (row.account || targets.get(row.target)?.account)===account.name));
  const groups = spendingByGroup(rows,win,row=>targets.get(row.target)?.label || row.what || "Money in");
  return reply(rows.length ? money(sum(rows))+" received" : "No income logged",periodText(win.start,win.end)+". Uses logged money received.",
    Object.entries(groups).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([label,value])=>({label,value:money(value)})),
    {kind:"transactions",direction:"in",from:win.start,to:win.end,account:account?.name});
}

function incomeSourceKeys(source, incomeLabels){
  const words = tidyText(source).replace(/^(?:my|our|the) /,"").replace(/ please$/,"").split(" ");
  const jobs = new Set(["job","salary","salaries","wages","wage","paycheck","paycheque"]);
  const matched = new Set();
  for(const target of incomeLabels?.() || []){
    const label = tidyText(target.label || "");
    const labelWords = label.split(" ");
    const isJob = target.kind === "net" || /\b(?:salary|take home pay|wages)\b/.test(label);
    if(words.every(word=>labelWords.includes(word) || (jobs.has(word) && isJob))) matched.add(target.key);
  }
  return matched;
}

function rankedPurchases(rows, splits, nameOf, smallest){
  const entries = new Map();
  for(const row of rows){
    if(!(Number(row.amount)>0)) continue;
    const group = splits.get(row.splitGroup);
    const key = group || row;
    if(!entries.has(key)) entries.set(key,{ label:(group?.what || nameOf(row))+" · "+fullDate(row.date), rows:[] });
    entries.get(key).rows.push(row);
  }
  return [...entries.values()].map(entry=>({label:entry.label,amount:sum(entry.rows)}))
    .sort((a,b)=>smallest ? a.amount-b.amount : b.amount-a.amount).slice(0,5).map(entry=>({label:entry.label,value:money(entry.amount)}));
}

function largestPurchases(rows, splits, nameOf){
  return rankedPurchases(rows,splits,nameOf,false);
}

function smallestPurchases(rows, splits, nameOf){
  return rankedPurchases(rows,splits,nameOf,true);
}

// The household's scheduled pay lines — the ones a payday, or "since
// payday", can mean. One place, so the bills, payday and date parsers agree.
function scheduledPayLines(household, today){
  return (household?.income || []).filter(line=>line && !line.oneOff && !line.irregular &&
    ["Weekly","Fortnightly","Monthly"].includes(line.freq) && Number(line.amount)>0 && isActiveOn(line,today));
}

function answerBills(text, household, lines, today){
  const byPayday = /\b(pay ?day|next pay)\b/.test(text);
  const overdue = /\boverdue\b/.test(text);
  const tomorrow = /\btomorrow\b/.test(text) && !byPayday && !overdue;
  const days = text.match(/\bnext (\d{1,3}) days?\b/);
  const weekday = weekdayOf(today);
  const thisSunday = (7-weekday)%7;
  const nextWeek = /\bnext week\b/.test(text);
  const weekend = text.match(/\b(this|next) weekend\b/);
  const endOfWeekend = weekend ? thisSunday + (weekend[1]==="next" ? 7 : 0) : null;
  const weekEnd = /\bthis week\b/.test(text) ? thisSunday || 7 : nextWeek ? thisSunday + 7 : null;
  let start = today;
  let through = 7;
  if(overdue || /\btoday\b/.test(text)) through = 0;
  else if(tomorrow){ start = addDays(today,1); through = 1; }
  else if(days) through = Number(days[1]);
  else if(endOfWeekend != null){
    start = addDays(today,Math.max(0,endOfWeekend-1));
    through = endOfWeekend;
  }else if(weekEnd != null){
    if(nextWeek) start = addDays(today,thisSunday+1);
    through = weekEnd;
  }
  let payday;
  if(byPayday){
    payday = scheduledPayLines(household,today)
      .map(line=>nextPayDate(line,household.transactions || [],today)).filter(Boolean).sort()[0];
    if(!payday) return reply("There’s no scheduled payday to use", "Set a pay schedule in Money → Income, or ask what’s due in the next 7 days.",[],{ kind:"income" },
      {intent:"bills",month:today.slice(0,7)});
    start = today;
    through = daysUntil(payday,today)-1;
  }
  if(through > 31 || through < -1) return reply("Choose a shorter bill window", "Ask about the next 1 to 31 days, or open the Bills calendar.",[],{ kind:"bills" },
    {intent:"bills",month:today.slice(0,7)});
  const rows = through < 0 ? [] : upcomingBills(lines,household.transactions || [],today,through,household)
    .filter(bill=>overdue ? bill.overdue : !bill.overdue && bill.due>=start);
  if(through>=0){
    const linked = new Set(lines.map(line=>line.id));
    const automatic = autoPaysBetween(household,overdue ? addDays(today,-7) : start,overdue ? addDays(today,-1) : addDays(today,through),today);
    for(const payment of automatic){
      if(!linked.has(payment.ap.line) || !["due","upcoming"].includes(payment.status) || rows.some(bill=>bill.id==="card:"+payment.to)) continue;
      rows.push({ id:payment.id, what:payment.what, due:payment.date, amount:payment.amount, estimated:false });
    }
    rows.sort((a,b)=>a.due.localeCompare(b.due) || b.amount-a.amount);
  }
  const window = overdue ? "in the last 7 days" : payday ? "before payday on " + fullDate(payday)
    : (tomorrow ? "on " : "from ") + periodText(start,addDays(today,through));
  const shown = rows.slice(0,5).map(bill=>({label:bill.what + " · " + fullDate(bill.due), value:money(bill.amount) + (bill.estimated ? " est." : "")}));
  const total = rows.length ? money(sum(rows)) + (rows.length === 1 ? " across 1 bill" : " across " + rows.length + " bills") : "No bills found";
  return reply(total, "In your Bills calendar " + window + "." + (rows.length > 5 ? " Showing the first five." : ""),shown,{ kind:"bills" },
    {intent:"bills",month:today.slice(0,7),window:{start,end:addDays(today,through)}});
}

function recordedMerchant(label,household,lines){
  for(const row of household.transactions || []){
    if(!row) continue;
    if(tidyText(row.splitWhat)===label) return row.splitWhat;
    const name = transactionDisplayName(row,lines);
    if(tidyText(name)===label) return name;
  }
  return null;
}

function merchantCandidates(phrase,household,lines){
  if(/\b(?:and|or|versus|vs)\b/.test(phrase)) return [];
  const names = recordedNames(household,lines);
  const contained = names.filter(name=>(" "+tidyText(name)+" ").includes(" "+tidyText(phrase)+" "));
  if(contained.length) return contained;
  // A slipped shop name ("fern groce") still resolves when every word of the
  // phrase matches the shop; a partial word match never overrides the phrase
  // itself, so "glimmer cafe" stays a shop with no rows rather than Fern Café.
  const questionWords = tidyText(phrase).split(" ").filter(word=>word.length>=3);
  if(!questionWords.length) return [];
  return names.filter(name=>{
    const match = scoreSubject(questionWords,name);
    return match && match.complete && match.strength==="strong";
  });
}

function merchantScope(phrase,household,lines){
  const exact = recordedMerchant(phrase,household,lines);
  if(exact) return {kind:"merchant",label:exact,value:exact};
  if(/\b(?:and|or|versus|vs)\b/.test(phrase)) return null;
  const candidates = merchantCandidates(phrase,household,lines);
  if(candidates.length===1) return {kind:"merchant",label:candidates[0],value:candidates[0]};
  if(candidates.length>1) return null;
  return {kind:"merchant",label:phrase,value:phrase};
}

// The merchant phrase comes from the lowercased question text; when no
// recorded name matches it, show the phrase as the person typed it
// ("Glimmer Café", not "glimmer cafe") instead of the lowercased words.
function casedPhrase(phrase,stem){
  const words = String(stem || "").split(/\s+/).filter(Boolean);
  const tidy = words.map(word=>tidyText(word));
  for(let start=0; start<words.length; start++){
    let joined = "";
    for(let end=start; end<words.length; end++){
      joined = joined ? joined+" "+tidy[end] : tidy[end];
      // The phrase is found by its tidied words, but the words returned are
      // the raw ones — so a "?" or "." typed after the name survives into the
      // label ("No spending logged · Glimmerway?"). Strip the punctuation
      // the question itself adds, at the ends of each word.
      if(joined===phrase) return words.slice(start,end+1).map(word=>word.replace(/^[("“‘']+|[?!. ,;:)"”’']+$/g,"")).join(" ");
      if(joined.length>=phrase.length) break;
    }
  }
  return null;
}

function localPipQuestion(raw,opts){
  const { household,lines,categories,today,baseMonth,yearWindow } = opts;
  const dates = dateWords(raw,baseMonth,today,yearWindow,household);
  const { months,window,invalid } = dates;
  const {text,selector,marker} = accountQualifier(dates.rest,household);
  if(invalid || months.length>1 || raw.length>240 || comparisonWords.test(text) ||
    /\b(?:refunds?|returns?|online|excluding|including|only|without|using|via|tax|estimate|next|future|will|should|could afford|first|last time)\b/.test(text)) return null;

  const merchant = text.match(/^((?:what did (?:i|we)|how much) .+?) (?:at|to) (.+)$/);
  if(merchant && /\b(?:shell out|damage|money|dollars?|outlay|cost|went|charge[ds]?)\b/.test(merchant[1])){
    const named = recordedMerchant(merchant[2],household,lines);
    // The wording itself can specify a shop even when the ledger has no rows for it.
    const explicitShop = /^what did (?:i|we) shell out (?:over )?at /.test(text);
    if((!named && !explicitShop) || classifyPipIntent(merchant[1]+" at shop")!=="merchant") return null;
    // Keep the shop name as typed when the ledger has no recorded name for it.
    const shop = named || casedPhrase(merchant[2],raw) || merchant[2];
    return "How much did I spend at "+shop+(selector ? " "+marker+" "+selector : "")+questionPeriod(dates)+"?";
  }

  const budget = text.match(/^(.+?\b(?:headroom|spare allowance|room)) (?:in|for|on) (.+)$/);
  if(!budget || window || selector) return null;
  const scope = findScope(budget[2],lines,categories,months[0] || baseMonth);
  if(!scope?.lineId || tidyText(scope.label)!==budget[2] ||
    classifyPipIntent(budget[1]+" for budget line")!=="budget") return null;
  return "How much is left for "+scope.label+(months.length ? " "+months[0] : "")+"?";
}

function answerPipText(raw,opts,prior){
  const direct = answerMoneyQuestion(raw,opts,prior);
  if(!direct.canInterpret) return { answer:direct, interpreted:"" };
  const interpreted = localPipQuestion(raw,opts);
  if(!interpreted){
    const dates = dateWords(raw,opts.baseMonth,opts.today,opts.yearWindow,opts.household);
    // A model proposal only has room for one subject, so it could drop this account qualifier.
    if(accountQualifier(dates.rest,opts.household).selector) direct.canInterpret = false;
    return { answer:direct, interpreted:"" };
  }
  const answer = answerMoneyQuestion(interpreted,opts,prior);
  return answer.clarification || (answer.context && answer.source) ? {answer,interpreted} : { answer:direct, interpreted:"" };
}

const weekdayOf = date=>new Date(date+"T00:00:00Z").getUTCDay();
const weekdayIndex = weekday=>weekdays.findIndex(day=>day.toLowerCase()===weekday.toLowerCase());

function weekdayDate(day,today,thisWeek){
  const current = weekdayOf(today);
  const offset = thisWeek ? (day+6)%7-(current+6)%7 : -((current-day+6)%7+1);
  return addDays(today,offset);
}

// "on Monday and Tuesday" names two days: the most recent of each, as one
// range. A "last"/"this" before a day is consumed but does not change the
// reading — a spending question is about the days just gone, not the coming
// ones — so "last Monday and Tuesday" and "Monday and Tuesday" are the same
// range. With an explicit window ("last week"), the pair shifts into it: the
// most recent of each weekday inside the window, so "Monday and Tuesday last
// week" is 23+24 Nov, not this week's. A weekday the window doesn't contain
// can't be placed — null, so the caller refuses instead of guessing.
// Only the spending path uses it; see answerMoneyQuestion.
function weekdayPairWindow(text,today,within){
  const match = text.match(weekdayPair);
  if(!match) return null;
  const firstDay = weekdayIndex(match[2]), secondDay = weekdayIndex(match[4]);
  if(within){
    const find = day=>{
      let found = null;
      for(let d = within.start; d <= within.end; d = addDays(d,1)) if(weekdayOf(d)===day) found = d;
      return found;
    };
    const first = find(firstDay), second = find(secondDay);
    if(!first || !second) return null;
    return {start:first<second ? first : second, end:first<second ? second : first};
  }
  const first = weekdayDate(firstDay,today,false);
  const second = weekdayDate(secondDay,today,false);
  return {start:first<second ? first : second, end:first<second ? second : first};
}

// The most recent date with this month and day: this year, or last year
// when it hasn't happened yet ("December 2nd", "2nd December").
function mostRecentMonthDay(month, day, today){
  const year = Number(today.slice(0,4));
  let date = year+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");
  if(!validDate(date) || date>today) date = (year-1)+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");
  return validDate(date) ? date : null;
}

// "12 December" means the most recent 12 December, like a bare month name,
// which rolls back a year when the month is still ahead.
function writtenDay(text,today){
  const match = text.match(new RegExp("^(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? ("+namedMonths+")$"));
  if(!match) return null;
  return mostRecentMonthDay(monthNumber(match[2]),Number(match[1]),today);
}

// "the 12th" means the most recent 12th.
function mostRecentBareDay(day, today){
  for(let back=0; back<24; back++){
    const key = shiftMonth(today.slice(0,7),-back);
    if(day>Number(monthBounds(key).end.slice(8))) continue;
    const date = key+"-"+String(day).padStart(2,"0");
    if(date<=today) return date;
  }
  return null;
}

function bareDay(text,today){
  const match = text.match(/^(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)?$/);
  if(!match) return null;
  return mostRecentBareDay(Number(match[1]),today);
}

function dateClarification(original,opts,prior){
  const question = original.trim().replace(/[?!.]+$/,"");
  const hits = [...question.matchAll(ambiguousWeekday)];
  const bare = prior && question.match(bareWeekday);
  if(hits.length!==1 && !bare) return null;
  const dates = dateWords(question,opts.baseMonth,opts.today,opts.yearWindow,opts.household);
  if(dates.months.length || dates.window) return null;

  const weekday = weekdayIndex((bare || hits[0])[1]);
  const head = bare ? "What about" : question.slice(0,hits[0].index);
  if(dateModifier.test(head)) return null;
  const tail = bare ? "" : question.slice(hits[0].index+hits[0][0].length);
  if(anotherWeekday.test(tail)) return null;
  const stem = (head+" "+tail).trim();
  const example = weekdayDate(weekday,opts.today,false);
  // Ask for a date only if the rest of the question leads to a real calculation.
  const {answer} = answerForPeriod(stem," on "+example,opts,prior);
  if(answer.clarification?.kind!=="account" && (answer.source?.kind!=="transactions" || !answer.context)) return null;
  return {kind:"date",stem,weekday,prior};
}

function askForDate(clarification,today){
  const {weekday,monthOnly} = clarification;
  if(monthOnly){
    return {answer:{...reply("Which month should I use?",
      "Reply with “this month”, “last month”, or a month and year such as "+monthLabel(shiftMonth(today.slice(0,7),-1))+"."),clarification},interpreted:""};
  }
  const example = weekday==null ? addDays(today,-1) : weekdayDate(weekday,today,false);
  const title = weekday==null ? "Which dates should I use?" : "Which "+weekdays[weekday]+"?";
  const detail = weekday==null ? "Reply with “yesterday”, “last week”, “last month”, or a full date such as "+example+"." :
    "Reply with the date, such as "+example+", or say “last "+weekdays[weekday]+"”.";
  return {answer:{...reply(title,detail),clarification},interpreted:""};
}

function continueDate(raw,opts,pending){
  const text = raw.trim().replace(/[?!.]+$/,"").toLowerCase();
  const relative = text.match(weekdayReply);
  const dates = dateWords(text,opts.baseMonth,opts.today,opts.yearWindow,opts.household);
  const period = !dates.rest && !dates.invalid ? questionPeriod(dates) : "";
  const day = period && dates.window?.start===dates.window?.end ? dates.window?.start : null;
  const date = day || (relative && weekdayDate(weekdayIndex(relative[2] || relative[3]),opts.today,(relative[1] || relative[4])==="this")) ||
    // A written or bare day ("12 December", "the 12th") only resolves the
    // general prompt; the weekday prompt keeps its old resolvers, so "on 12"
    // still re-asks "Which Monday?" instead of guessing a 12th.
    (pending.weekday == null && (writtenDay(text,opts.today) || bareDay(text,opts.today)));
  const dateReply = !dates.rest || bareWeekday.test(text) || partialDayReply.test(text);
  if(!period && !date && !dateReply) return null;
  if(pending.monthOnly && (dates.invalid || dates.rest || dates.window || dates.months.length!==1)) return askForDate(pending,opts.today);
  if(pending.weekday!=null && date && date>opts.today) return futureDateReply(pending,dates,opts.today);
  if(pending.weekday!=null && (!date || weekdayOf(date)!==pending.weekday)) return askForDate(pending,opts.today);
  const selected = date ? " on "+date : period;
  if(!selected) return askForDate(pending,opts.today);
  if(date>opts.today || dates.window?.start>opts.today || dates.months.some(month=>month>opts.today.slice(0,7))) return futureDateReply(pending,dates,opts.today);
  return answerForPeriod(pending.stem,selected,opts,pending.prior);
}

// A date that hasn't happened yet is refused plainly, with the prompt kept
// open so the original question can still be finished — silently re-asking
// "Which dates should I use?" loops forever.
function futureDateReply(pending,dates,today){
  const monthOnly = !dates.window && dates.months.length===1;
  return {answer:{...reply(monthOnly ? "That month hasn’t started" : "That date hasn’t happened yet",
    monthOnly ? "Reply with this month or an earlier month." : "Reply with a date up to today, such as "+addDays(today,-1)+"."),clarification:pending},interpreted:""};
}

function answerForPeriod(stem,period,opts,prior){
  const question = stem+period+"?";
  return filterForAccount(question,opts,prior,null) || answerPipText(question,opts,prior);
}

function revisitDates(raw,opts,prior){
  const dates = dateWords(raw,opts.baseMonth,opts.today,opts.yearWindow,opts.household);
  const stem = dates.stem.replace(incompleteDay," ").replace(/[?!.]+$/,"").trim();
  // Keep exclusion and boundary language intact. A replacement date would change the question.
  if(dates.unsupportedModifier || !stem || unclearDate.test(stem) || /\b(?:before|after|except|excluding|without|until|as of|through|from|to|and|or)\s*$/i.test(stem)) return null;
  const {answer} = answerForPeriod(stem," last month",opts,prior);
  if(!answer.context && answer.clarification?.kind!=="account") return null;
  return askForDate({kind:"date",stem,prior,monthOnly:answer.context?.intent==="budget"},opts.today);
}

function accountSelection(name,accounts,allowType){
  const selector = name.replace(/^(?:my|the|a|an) /,"");
  if(/^(?:all|any) accounts$/.test(selector)) return {account:null};
  const named = accounts.filter(account=>tidyText(account.name)===name || tidyText(account.name)===selector);
  const type = /^(?:credit cards?|cards?)$/.test(selector) ? "credit" :
    /^(?:debit cards?|everyday accounts?)$/.test(selector) ? "everyday" : /^(?:savings accounts?|savings)$/.test(selector) ? "savings" : "";
  const matches = allowType && type ? accounts.filter(account=>account.type===type) : named;
  return matches.length===1 ? {account:matches[0]} : {type,matches};
}

function accountQualifier(text,household){
  const accounts = (household.accounts || []).filter(account=>account?.name);
  const markers = [...text.matchAll(/\b(on|in|with|using|from|into|via|to) (?=\S)/g)];
  // A qualifier can follow the shop or appear before "at [shop]".
  for(const match of markers){
    const tail = text.slice(match.index+match[0].length);
    const at = tail.indexOf(" at ");
    const selector = (at<0 ? tail : tail.slice(0,at)).replace(/ please$/,"");
    const selection = accountSelection(selector,accounts,true);
    const choices = /\b(?:and|or)\b/.test(selector) ?
      accounts.filter(account=>(" "+selector+" ").includes(" "+tidyText(account.name)+" ")) : [];
    const accountWording = /^(?:using|via)$/.test(match[1]) || /\b(?:card|cards|account|accounts)\s*$/.test(selector);
    if(!("account" in selection) && !selection.type && !selection.matches.length && !choices.length && !accountWording) continue;
    const stem = (text.slice(0,match.index)+(at<0 ? "" : tail.slice(at))).replace(/\s+/g," ").trim();
    return {text:stem,selector,marker:match[1],selection:choices.length && !("account" in selection) ? {...selection,matches:choices} : selection};
  }
  return {text,selector:"",marker:"",selection:null};
}

function askForAccount(selection,accounts,prior,period = ""){
  const names = (selection.matches?.length ? selection.matches : accounts).slice(0,4).map(account=>account.name);
  const choices = names.length ? "I found "+new Intl.ListFormat("en-AU").format(names)+". " : "";
  const detail = choices+"Reply with a name from Accounts or say “all accounts”.";
  return {...reply("Which account should I use?",detail),clarification:{kind:"account",prior,period}};
}

// "Which one did you mean?" for scope, merchant and card clarifications: the
// user picks a name and the original question is re-asked with that name in
// place of the ambiguous phrase, so the original question gets finished.
function pickCandidate(raw,candidates){
  const text = tidyText(raw).replace(/ please$/,"");
  if(!text) return null;
  const label = candidate=>typeof candidate === "string" ? candidate : candidate.label;
  const exact = candidates.find(candidate=>tidyText(label(candidate))===text);
  if(exact) return exact;
  const contained = candidates.filter(candidate=>{
    const name = tidyText(label(candidate));
    return name.includes(text) || text.includes(name);
  });
  return contained.length===1 ? contained[0] : null;
}
function replacePhrase(stem,phrase,replacement){
  if(!phrase) return stem;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const replaced = stem.replace(new RegExp("\\b"+escaped+"\\b","i"),replacement);
  return replaced===stem ? stem.replace(new RegExp(escaped,"i"),replacement) : replaced;
}
function continueChoice(raw,opts,pending){
  const picked = pickCandidate(raw,pending.candidates);
  if(!picked) return null;
  const label = typeof picked === "string" ? picked : picked.label;
  const question = pending.phrase ? replacePhrase(pending.stem,pending.phrase,label) :
    pending.stem.replace(/[?!.]+$/,"")+" on "+label+"?";
  if(question===pending.stem) return null;
  return answerPipText(question,opts,pending.prior || null);
}

// A budget trial that asked "Which budget line should I use?" keeps its
// amount in the clarification: replying with a line name re-asks the trial
// with that line, instead of the amount being lost.
function continueBudgetLine(raw, opts, pending){
  if(pending.month && pending.month!==opts.today.slice(0,7)) return null;
  const name = tidyText(raw).replace(/ please$/,"");
  if(!name) return null;
  const candidates = (opts.lines || []).filter(line=>line?.what &&
    (tidyText(line.what)===name || tidyText(line.what).includes(name) || name.includes(tidyText(line.what))));
  if(candidates.length!==1) return null;
  const amount = Number(String(pending.amount || "").replaceAll(",",""));
  if(!(amount>0)) return null;
  const answer = answerPipBudgetTrial("Can I spend $"+amount+" on "+candidates[0].what+" this month?",
    {household:opts.household, lines:opts.lines, today:opts.today, monthlyOf:opts.monthlyOf}, null);
  return answer ? {answer, interpreted:""} : null;
}

// Spending on one card since its most recent repayment (or, with no repayment
// on record, since its first logged purchase), from the ledger. Never an amount
// owed: that needs a recorded balance or statement to anchor it.
export function cardSpendingSinceRepayment(card,household,today){
  const repayments = (household.transfers || []).filter(transfer=>transfer && transfer.to===card.name && Number(transfer.amount)>0 && transfer.date)
    .sort((a,b)=>a.date<b.date ? 1 : a.date>b.date ? -1 : 0);
  const repayment = repayments[0] || null;
  const dated = (household.transactions || []).filter(row=>row && row.account===card.name && row.date && row.date<=today);
  if(!dated.length) return null;
  const from = repayment ? addDays(repayment.date,1) : dated.map(row=>row.date).sort()[0];
  const rows = dated.filter(row=>row.date>=from);
  const spent = Math.round(rows.reduce((total,row)=>total+Number(row.amount),0)*100)/100;
  return {card:card.name,repayment:repayment ? {date:repayment.date,amount:Number(repayment.amount)} : null,from,to:today,spent,count:rows.length};
}

function answerCardSince(card,household,today,isOwe){
  const detail = cardSpendingSinceRepayment(card,household,today);
  if(!detail) return null;
  const source = detail.from<=today ? {kind:"transactions",direction:"out",account:card.name,from:detail.from,to:detail.to} : null;
  const context = {intent:"spending",month:today.slice(0,7),scope:null,account:card,previous:null,window:null};
  const anchor = detail.repayment ? fullDate(detail.repayment.date) : fullDate(detail.from);
  const title = money(detail.spent)+" spent on "+card.name+" since "+anchor;
  const rows = detail.repayment ? [{label:"Last repayment · "+fullDate(detail.repayment.date),value:money(detail.repayment.amount)}] : [];
  const paid = detail.repayment ? "You paid "+money(detail.repayment.amount)+" on "+fullDate(detail.repayment.date)+". " :
    "No repayment is recorded for "+card.name+". ";
  const since = detail.repayment ? "Since the last repayment on "+fullDate(detail.repayment.date)+" ("+money(detail.repayment.amount)+"). " :
    "No repayment is recorded for "+card.name+". This counts from your first logged purchase on the card ("+fullDate(detail.from)+"). ";
  const detailText = isOwe
    ? "I don’t have a starting balance or statement for "+card.name+", so I can’t say what you owe. "+paid+"This is what you’ve spent on the card since."
    : since.trim();
  return reply(title,detailText,rows,source,context);
}

// Spending-since-repayment questions ("since I paid it", "since the last
// repayment") and "how much do I owe on the card?" when no recorded balance
// anchors an owed figure. Returns null to fall through to the usual paths.
function answerCardQuestion(text,household,today,raw){
  const sinceRepayment = /\bsince\b/.test(text) && /\b(?:paid|repaid|payment|repayment)\b/.test(text) && spendingWords.test(text);
  const asksOwed = /\b(?:owe|owed|owing)\b/.test(text);
  if(!sinceRepayment && !asksOwed) return null;
  const named = namedAccount(text,household);
  if(named && named.type!=="credit") return null;
  const cards = (household.accounts || []).filter(account=>account?.type==="credit" && account?.name);
  const generic = text.match(/\b(?:the |my |a |an )?credit cards?\b/)?.[0] || text.match(/\b(?:the |my |a |an )?cards?\b/)?.[0] || "";
  if(!named && !generic) return null;
  if(!named && cards.length>1){
    return {...reply("Which card should I use?", "I found "+new Intl.ListFormat("en-AU").format(cards.map(card=>card.name))+". Reply with one of those cards."),
      clarification:{kind:"card",candidates:cards.map(card=>card.name),stem:raw,phrase:generic,prior:null}};
  }
  const card = named || cards[0];
  if(!card) return null;
  if(asksOwed && !sinceRepayment && accountBalance(card,household).balance!=null) return null;
  return answerCardSince(card,household,today,asksOwed && !sinceRepayment);
}

// "How am I doing this month?" — a short summary from the calculations Pip
// already has: this month's spending against the monthly plan, the biggest
// spending line, and the bills due in the next 7 days. The context is a plain
// spending answer, so follow-ups ("and last month?", "only on the credit
// card") work from it.
function answerMonthSummary(household,lines,today,monthlyOf){
  const month = today.slice(0,7);
  const bounds = monthBounds(month);
  const lineMap = Object.fromEntries(lines.filter(line=>line.id).map(line=>[line.id,line]));
  const rows = spendingTransactions({ ...household, transactions:budgetTransactions(household) })
    .filter(row=>row.date>=bounds.start && row.date<=today);
  const { planned,spent } = monthlyFigures(lines,rows,month,monthlyOf);
  const left = Math.round((planned-spent)*100)/100;
  const byLine = spendingByGroup(rows,{start:bounds.start,end:today},
    row=>lineMap[row.linkedExpenseId]?.what || String(row.category || "").trim() || "Other");
  const biggest = Object.entries(byLine).sort((a,b)=>b[1]-a[1])[0];
  const bills = upcomingBills(lines,household.transactions || [],today,7,household).filter(bill=>!bill.overdue && bill.due>=today);
  const billTotal = Math.round(bills.reduce((total,bill)=>total+Number(bill.amount),0)*100)/100;
  const title = money(spent)+" spent · "+(planned ? (left<0 ? money(Math.abs(left))+" over the plan" : money(left)+" left in the plan") : "no monthly plan");
  const detail = monthLabel(month)+" so far. "+(biggest ? "Biggest line: "+biggest[0]+" "+money(biggest[1])+". " : "")+
    (bills.length ? "Bills due in the next 7 days: "+money(billTotal)+" across "+bills.length+(bills.length===1 ? " bill." : " bills.") : "No bills due in the next 7 days.");
  const summaryRows = [{label:"Planned",value:money(planned)},{label:"Spent",value:money(spent)},
    {label:left<0 ? "Over the plan" : "Left in the plan",value:money(Math.abs(left))}];
  if(biggest) summaryRows.push({label:"Biggest line · "+biggest[0],value:money(biggest[1])});
  if(bills.length) summaryRows.push({label:"Bills due in 7 days · "+bills.length+(bills.length===1 ? " bill" : " bills"),value:money(billTotal)});
  return reply(title,detail,summaryRows,{kind:"budget",month},
    {intent:"spending",month,scope:null,account:null,previous:null,window:null});
}

function filterForAccount(raw,opts,prior,pending){
  if(!prior || !["spending","largest","breakdown","compare","income"].includes(prior.intent)) return null;
  if(!pending && !followWords.test(raw.trimStart().toLowerCase())) return null;
  const dates = dateWords(raw,opts.baseMonth,opts.today,opts.yearWindow,opts.household);
  if(dates.invalid) return null;
  const follow = dates.rest.match(/^(only|just|what about|how about|and) (?:(on|in|with|using|from) )?(.+)$/);
  const name = (follow?.[3] || dates.rest).replace(/ please$/,"");
  const accounts = (opts.household.accounts || []).filter(account=>account?.name);
  const chosen = accountSelection(name,accounts,!!follow);
  const hasAccount = "account" in chosen;
  const retry = pending && !/^(?:what|how|show|can|could|did)\b/.test(name) && /\b(?:card|savings|account)$/.test(name);
  if(!follow && !(pending && hasAccount) && !retry) return null;
  const accountFilter = /^(?:only|just)$/.test(follow?.[1] || "") && follow?.[2] &&
    !findScope(name,opts.lines,opts.categories,prior.month);
  if(!hasAccount && !chosen.type && !chosen.matches.length && !accountFilter && !retry) return null;
  if(dates.months.length>(prior.intent==="compare" ? 2 : 1)) return null;
  const period = questionPeriod(dates) || pending?.period || "";
  if(!hasAccount) return {answer:askForAccount(chosen,accounts,prior,period),interpreted:""};
  return answerPipText("What about"+period+"?",opts,{...prior,account:chosen.account});
}

export function answerPipQuestion(raw,opts,prior = null,pending = null){
  const correction = raw.trim().match(/^(?:(?:no|sorry)[,.]? )?(?:i meant|make that|not that(?: one)?)[,.]? (.+)$/i);
  const clarificationReply = correction?.[1] || raw;
  const continued = pending?.kind==="date" ? continueDate(clarificationReply,opts,pending) :
    pending?.kind==="account" ? filterForAccount(clarificationReply,opts,pending.prior,pending) :
    pending?.kind==="budgetline" ? continueBudgetLine(clarificationReply,opts,pending) :
    pending?.kind==="scope" || pending?.kind==="merchant" || pending?.kind==="card" ? continueChoice(clarificationReply,opts,pending) : null;
  if(continued) return continued;
  const question = prior && correction ? "What about "+correction[1] : raw;
  const date = dateClarification(question,opts,prior);
  if(date) return askForDate(date,opts.today);
  const result = filterForAccount(question,opts,prior,null) || answerPipText(question,opts,prior);
  const answered = result.answer.needsDate ? revisitDates(question,opts,prior) || result : result;
  // A correction that names nothing answerable says so, rather than falling
  // back as if the correction had never been attempted.
  if(correction && answered.answer.title==="Try a question about your money" && answered.answer.canInterpret){
    return {answer:reply("I couldn’t work out what you meant",
      "Try asking the question again with the name, shop or date — for example, “How much did I spend at Fern Grocer this month?”.")};
  }
  return answered;
}

// "When is my next payday?" / "When is rent due?" — the ledger knows: the
// pay schedule and the bills calendar. "payday" matches unclearDate's
// [a-z]*day, so this runs before the invalid-date reply, or the question
// would ask for a date range that can never answer it.
function answerPayday(text, household, lines, today){
  if(/\bwhen\b/.test(text) && /\b(?:next )?pay ?day\b/.test(text)){
    const paydays = scheduledPayLines(household,today)
      .map(line=>({line,date:nextPayDate(line,household.transactions || [],today)}))
      .filter(item=>item.date).sort((a,b)=>a.date<b.date ? -1 : a.date>b.date ? 1 : 0);
    if(!paydays.length) return reply("There’s no scheduled payday to use", "Set a pay schedule in Money → Income, or ask what bills are due in the next 7 days.",[],{kind:"income"},
      {intent:"income",month:today.slice(0,7),scope:null,account:null,previous:null,window:null});
    const first = paydays[0];
    return reply("Next payday · " + fullDate(first.date),
      first.line.what + " is next, paid " + first.line.freq.toLowerCase() + ".",
      paydays.slice(0,3).map(item=>({label:item.line.what,value:fullDate(item.date)})),
      {kind:"income"}, {intent:"income",month:today.slice(0,7),scope:null,account:null,previous:null,window:null});
  }
  // "When is <bill> due?" — the next due date for a bill by that name, or a
  // plain refusal when no such bill is scheduled.
  const due = text.match(/^when (?:is|will) (?:(?:my|the|our) )?(.+?) due$/);
  if(due){
    const name = due[1];
    const bills = upcomingBills(lines,household.transactions || [],today,31,household)
      .filter(bill=>!bill.overdue && tidyText(bill.what).includes(tidyText(name)));
    if(!bills.length) return reply("I couldn’t find a bill for " + name,
      "Check the name in the Bills calendar, or ask what bills are due in the next 7 days.",[],{kind:"bills"},
      {intent:"bills",month:today.slice(0,7)});
    const bill = bills[0];
    return reply(bill.what + " due · " + fullDate(bill.due),
      bill.what + ", " + money(bill.amount) + ", is due " + fullDate(bill.due) + ".",
      [{label:bill.what,value:money(bill.amount)}],
      {kind:"bills"}, {intent:"bills",month:today.slice(0,7),window:{start:today,end:bill.due}});
  }
  return null;
}

// "How much is my rent?" — the line's planned amount, as set, not what's left.
// A category or group has no single planned amount, so it falls through.
function answerPlannedAmount(text, month, lines, categories){
  const match = text.match(/^(?:how much is|what is|what'?s|how much was|what was) (?:my|the|our) (.+?)$/);
  if(!match) return null;
  const scope = findScope(match[1], lines, categories, month);
  if(!scope?.lineId) return null;
  const line = lines.find(item=>item.id === scope.lineId);
  if(!line) return null;
  const freqWord = {Weekly:"a week", Fortnightly:"a fortnight", Monthly:"a month", Quarterly:"a quarter", Yearly:"a year"}[line.freq] || "a month";
  const context = {intent:"budget", month, scope, account:null, previous:null, window:null};
  return reply(money(Number(line.amount) || 0) + " " + freqWord + " · " + line.what,
    "Planned amount for " + line.what + " in " + monthLabel(month) + ".",
    [], {kind:"budget", month}, context);
}

// "When did I last visit Fern Grocer?" / "When was the first time I visited
// Fern Grocer?" — the ledger knows every visit date: the most recent or the
// earliest matching transaction, or a plain "no spending logged" when there
// is none. A trailing "on Monday" restricts the search to that weekday.
const visitVerbs = "(?:visit|go to|shop at|eat at|buy (?:something |anything )?at)";
const visitedVerbs = "(?:visited|went to|shopped at|ate at|bought (?:something |anything )?at)";
const visitWeekday = "(monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
function answerVisit(text,dates,household,lines,categories,today,first){
  const when = first
    ? "(?:did (?:i|we) first "+visitVerbs+"|was the first time (?:i|we) "+visitedVerbs+")"
    : "(?:did (?:i|we) last "+visitVerbs+"|was the last time (?:i|we) "+visitedVerbs+")";
  const match = text.match(new RegExp("^when "+when+" (.+?)(?: on "+visitWeekday+")?$"));
  if(!match) return null;
  // An explicit period in the question ("last month", a full date) is not
  // part of the subject — decline rather than answer for the wrong shop.
  if(dates.months.length || dates.window) return null;
  const subject = match[1];
  // "on Monday and Tuesday" names two days, not one weekday — decline.
  if(new RegExp("\\b("+weekdayNames+")\\b").test(subject)) return null;
  const weekday = match[2] ? weekdayIndex(match[2]) : null;
  const scope = findScope(subject,lines,categories,today.slice(0,7)) || merchantScope(subject,household,lines);
  if(!scope) return null;
  // A shop with no recorded name keeps the phrase as typed, not lowercased.
  const label = scope.kind==="merchant" && scope.label===subject ? (casedPhrase(subject,dates.stem) || scope.label) : scope.label;
  const resolved = {...scope,label};
  const lineMap = Object.fromEntries(lines.filter(line=>line.id).map(line=>[line.id,line]));
  const accountOf = row=>String(row.account || "").trim() || lineMap[row.linkedExpenseId]?.account || "";
  const splits = scope.kind==="merchant" ? splitPurchases(household.transactions,accountOf) : new Map();
  const nameOf = row=>transactionDisplayName(row,lines);
  const categoryOf = row=>String(row.category || "").trim() || String(lineMap[row.linkedExpenseId]?.category || "").trim();
  const inScope = row=>scope.kind === "group" ? monthKindOfTx(row,lineMap) === scope.value :
    scope.kind === "line" ? scope.ids.includes(row.linkedExpenseId) : scope.kind === "merchant" ?
      matchesCashflowMerchant({ label:nameOf(row), purchaseName:splits.get(row.splitGroup)?.what },scope.value) : categoryOf(row) === scope.value;
  const rows = spendingTransactions(household)
    .filter(row=>row?.date && row.date<=today && Number(row.amount)>0 && inScope(row) && (weekday==null || weekdayOf(row.date)===weekday))
    .sort((a,b)=>a.date<b.date ? -1 : a.date>b.date ? 1 : 0);
  const source = { kind:"transactions", category:resolved.kind === "category" ? resolved.value : "",
    line:resolved.kind === "line" && resolved.ids.length === 1 ? resolved.value : "",
    ...(resolved.kind === "merchant" ? {merchant:resolved.value} : {}) };
  const context = { intent:"spending", month:today.slice(0,7), scope:resolved, account:null, previous:null, window:null };
  const visit = first ? rows[0] : rows[rows.length-1];
  if(!visit){
    const earliest = (household.transactions || []).map(row=>row?.date).filter(Boolean).sort()[0] || today;
    return reply("No spending logged · "+label,
      weekday==null ? "No "+label+" purchases in your logged spending." :
        "No "+label+" purchases on a "+weekdays[weekday]+" in your logged spending.",
      [], {...source,from:earliest,to:today}, context);
  }
  const date = visit.date;
  const dayRows = rows.filter(row=>row.date===date);
  const total = sum(dayRows);
  return reply((first ? "First" : "Last")+" visit · "+fullDate(date)+" · "+label,
    (first ? "First " : "Most recent ")+label+" purchase"+(dayRows.length>1 ? "s" : "")+": "+money(total)+".",
    [{label:label+" · "+fullDate(date),value:money(total)}],
    {...source,from:date,to:date}, {...context,month:date.slice(0,7)});
}

function answerLastVisit(text,dates,household,lines,categories,today){
  return answerVisit(text,dates,household,lines,categories,today,false);
}

function answerFirstVisit(text,dates,household,lines,categories,today){
  return answerVisit(text,dates,household,lines,categories,today,true);
}

// The question chooses from a small set of read-only calculations. The answer describes
// the date range and the perspective (cash purchases or the household's budget share).
export function answerMoneyQuestion(raw, { household, lines, categories, today, baseMonth, monthlyOf, yearWindow = null, incomeLabels = null }, prior = null){
  const dates = dateWords(raw,baseMonth,today,yearWindow,household);
  const full = tidyText(raw);
  let text = dates.rest;
  // A slash date both readings allow ("12/6/2026") is read day-first, as the
  // app does everywhere — say so in the answer, with the reading, instead of
  // letting a month-first typist silently get June's figure.
  const slash = raw.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  const slashNote = slash && Number(slash[1])<=12 && Number(slash[2])<=12 ?
    " Dates are read day-first, so " + slash[1] + "/" + slash[2] + (slash[3] ? "/"+slash[3] : "") +
    " is " + Number(slash[1]) + " " + MONTH_NAMES[Number(slash[2])-1] + (slash[3] && slash[3].length===4 ? " " + slash[3] : "") + "." : "";
  const fallback = (canInterpret = true)=>({ ...reply("Try a question about your money", "Ask about spending, bills, a budget line, money received or account balances."), canInterpret });
  if(!raw.trim() || /\b(set(?! (?:me|us) back)|move|delete|transfer|change my|update|create|add|should i|can i afford)\b/.test(text) ||
    /^(?:(?:can|could|would) you |please )?(?:pay|buy|sell|cancel|send|share|export|book|hide)\s/.test(text) ||
    /\b(advice|forecast|projected|recommend)\b/.test(text)) return fallback(false);
  const billQuestion = /\bbills?\b/.test(text) ||
    (/\b(pay ?day|next pay)\b/.test(text) && /\b(?:due|to pay|scheduled to come out|coming out)\b/.test(text));
  // "When is my next payday?" / "When is rent due?" — the ledger knows, and
  // "payday" matches unclearDate's [a-z]*day, so this runs before the
  // invalid-date reply or the question would ask for a date range that can
  // never answer it.
  const paydayAnswer = answerPayday(text, household, lines, today);
  if(paydayAnswer) return paydayAnswer;
  // A bills answer carries context, so "And next week?" continues it instead
  // of asking for a date range it can't use.
  if(prior?.intent === "bills" && followWords.test(text) &&
    /\b(next week|this weekend|next weekend|tomorrow|today|overdue|before payday|pay ?day|next \d{1,3} days?)\b/.test(full)){
    return answerBills(full,household,lines.filter(line=>!line.computed),today);
  }
  if(billQuestion && !/\b(spent|spend|spending|bought|purchases?|transactions?)\b/.test(text)){
    if(dates.months.length || (dates.window && dates.window.start!==today && !/\b(this week|this weekend|next week|next weekend)\b/.test(full))) return reply("Bills answers start from today", "Open the Bills calendar to review a specific month.",[],{kind:"bills"},{intent:"bills",month:today.slice(0,7)});
    if(/\b(on|every|next year|since|after|last payday)\b/.test(full) || (/\bthis week\b/.test(full) && dates.invalid)){
      return reply("Choose a number of days for bills", "Try asking what bills are due in the next 7 days or before payday.",[],{kind:"bills"},{intent:"bills",month:today.slice(0,7)});
    }
    return answerBills(full,household,lines.filter(line=>!line.computed),today);
  }
  // Card spending since the last repayment is answered from the ledger, and
  // "since I paid it" is not a date range Pip can parse — so this runs before
  // the invalid-date reply below.
  const cardAnswer = answerCardQuestion(text,household,today,raw);
  if(cardAnswer) return cardAnswer;
  // "How am I doing this month?" is a summary, not a spending question — it
  // has no line or shop to resolve, so it answers before the scope machinery.
  if(/^(?:how (?:am i|are we) doing|how s (?:my|our) month going|how is (?:my|our|the) month going)(?: (?:this month|so far|at the moment|right now|please))*$/.test(full)){
    return answerMonthSummary(household,lines,today,monthlyOf);
  }
  // "When did I last visit Fern Grocer?" is answered from the ledger — the
  // most recent matching transaction — not by the generic fallback. It runs
  // before the invalid-date reply because "on Monday" in the question makes
  // the date parser refuse it. "When was the first time I visited…?" is the
  // same question at the other end of the ledger.
  const lastVisit = answerLastVisit(text,dates,household,lines,categories,today);
  if(lastVisit) return lastVisit;
  const firstVisit = answerFirstVisit(text,dates,household,lines,categories,today);
  if(firstVisit) return firstVisit;
  // "on Monday and Tuesday" names two days: the most recent of each, as one
  // range. Parsed here, on the spending path only — a bills question with the
  // same words means the coming days, not the last ones, so the bills branch
  // above never sees a pair. With an explicit window the pair shifts into it
  // ("Monday and Tuesday last week" is 23+24 Nov); a pair the window can't
  // hold is refused instead of guessed.
  const pairWindow = weekdayPairWindow(text,today,dates.window);
  const pairAsked = !!text.match(weekdayPair);
  if(pairWindow) text = text.replace(weekdayPair," ").replace(/\s+/g," ").trim();
  if(pairAsked && !pairWindow && dates.window){
    return reply("I can't combine those two yet", "Try asking with a start and end date, such as 'from 23 Nov to 24 Nov'.",[],{kind:"transactions"});
  }
  // "each day" / "per week" ask for a rate over the period, not the period
  // total — strip the qualifier and remember the unit for the answer below.
  const averageMatch = text.match(/\b(?:each|per|a|an) (day|week|month)\b|\b(daily|weekly|on average|average)\b/i);
  let averageUnit = null;
  if(averageMatch){
    averageUnit = averageMatch[1] || (/\bweekly\b/.test(averageMatch[0]) ? "week" : "day");
    text = text.replace(/\b(?:each|per|a|an) (?:day|week|month)\b|\b(?:daily|weekly|on average|average)\b/gi," ").replace(/\s+/g," ").trim();
  }
  if(dates.invalid && !pairWindow) return {...reply("Can you restate the date range?", "Ask again with a full date or with a start and end date."),needsDate:true};
  if(/^(?:when|who|where did i (?:shop|buy))\b/.test(text)) return fallback(false);
  const lineMap = Object.fromEntries(lines.filter(line=>line.id).map(line=>[line.id,line]));
  const accountOf = row=>String(row.account || "").trim() || lineMap[row.linkedExpenseId]?.account || "";
  // A balance answer carries context, so "And my savings?" continues it.
  if(prior?.intent === "balances" && followWords.test(text) &&
    /\b(savings|credit|everyday|offset|loan|accounts?|balances?)\b/.test(text)){
    return answerBalances(text,household,today,accountOf);
  }
  const asksBalance = /\bbalances?\b|\b(?:how much|what) (?:do i have|do i owe|is in)\b/.test(text);
  if(asksBalance && !spendingWords.test(text) && !/\b(net worth|forecast|investment|loan repayments?|minimum|statement balance)\b/.test(text)){
    if(dates.months.length || (dates.window && dates.window.start!==today) || comparisonWords.test(text)) return reply("I can show the current account balances", "Open Accounts for recorded balances and account history.",[],{kind:"accounts"});
    return answerBalances(text,household,today,accountOf);
  }
  // "fortnight" stays refused when it is bare — "this/last fortnight" was
  // already read as a window above, so only an unparsed "fortnight" reaches
  // here. "payday" is gone from this list: the payday intent above and the
  // "since payday" window already took the questions it can answer.
  if(/\b(tomorrow|fortnight|net worth|investments?|taxable)\b/.test(text)) return fallback();
  if(/\b(excluding|except|without)\b/.test(text)){
    return reply("Which purchases should I count?", "Try asking for a budget line, shop or account and a date range.");
  }
  const qualifier = accountQualifier(text,household);
  text = qualifier.text;
  const wantsBudget = /\b(left|remaining|under budget|over budget|vs budget|how much is budgeted|leftover|breathing (?:room|space)|spend(?:ing)? too much)\b/.test(text);
  const compare = !wantsBudget && (comparisonWords.test(text) || /\bcompared\b/.test(text));
  const follow = !!prior && (!text || followWords.test(text));
  const biggest = /\b(biggest|largest|heaviest|most expensive|highest value|top (?:\d+ )?(?:purchases|transactions|expenses))\b/.test(text);
  const smallest = /\b(smallest|cheapest|lowest value|least expensive|lowest)\b/.test(text);
  const count = /\bhow many times\b/.test(text);
  const breakdown = /\b(where did (?:my|our) money go|spending breakdown|spending by category|mix of (?:expenses|spending)|top categories|what did i spend most on)\b/.test(text);
  const incomeWords = /\b(money (?:in|hit|landed|came(?: in)?)|incoming (?:money|cash|dollars)|pay (?:made it(?: in)?|came(?: in)?|hit|landed)|receiv(?:e|ed)?|earn(?:ed)?|(?:get|got) paid|income|take home pay|salary)\b/;
  const outgoingWords = /\b(spend|spent|spending|purchases?|expenses|bought|outgoings)\b/;
  const income = incomeWords.test(text.replace(/\bincome tax(?:es)?\b/g,""));
  if(income && outgoingWords.test(text)){
    return reply("Income or spending?", "Ask about money received or purchases in a separate question.");
  }
  const intent = wantsBudget ? "budget" : income ? "income" : biggest ? "largest" : smallest ? "smallest" : breakdown ? "breakdown" : compare ? "compare" :
    count ? "count" : averageUnit ? "average" : spendingWords.test(text) ? "spending" : follow ? prior.intent : "";
  const explicitDates = dates.months.length || dates.window || pairWindow;
  let month = dates.months[0] || dates.window?.end.slice(0,7) || pairWindow?.end.slice(0,7) || (follow ? prior.month : baseMonth);
  let previous = dates.months[1] || shiftMonth(month,-1);
  const relativeComparison = intent==="compare" && dates.months.length===1 && !dates.window &&
    /\b(?:than|versus|vs|compared (?:to|with)) (?:last|previous) month\b/.test(full);
  if(relativeComparison){
    month = today.slice(0,7);
    previous = shiftMonth(month,-1);
  }
  if(previous > month) [month,previous] = [previous,month];
  if(dates.months.length > (intent === "compare" ? 2 : 1)) return fallback();
  if(month > today.slice(0,7)) return reply("That month hasn’t started", "Choose the selected month or an earlier month for spending and budget answers.");
  // "How much is my rent?" — the line's planned amount, as set, not what's left.
  const planned = answerPlannedAmount(text, month, lines, categories);
  if(planned) return planned;
  const bounds = monthBounds(month);
  const window = pairWindow || dates.window || (follow && !explicitDates && prior.window) || bounds;
  const end = today<window.end ? today : window.end;
  const win = {start:window.start,end};
  if(win.start>end) return reply("Those dates haven’t started", "Choose a date up to today for logged spending or income.");
  const selection = qualifier.selection;
  const account = selection && "account" in selection ? selection.account : (intent==="income" && namedAccount(text,household)) || (follow ? prior.account : null);
  const missingAccount = selection && !("account" in selection);
  const inheritedWindow = pairWindow || dates.window || (follow && !explicitDates ? prior.window : null);
  const availableAccounts = ()=> (household.accounts || []).filter(account=>account?.name);
  if(intent === "income"){
    if(compare || /\b(expect|forecast|plan|expected|should|gross|before tax|projected|will)\b/.test(text)) return fallback(false);
    const requestedSource = text.match(/\bfrom (.+)$/)?.[1];
    if(!requestedSource && !account && /\b(?:on|for|in|money hit) \S/.test(text.replace(/\bmoney in\b/,""))) return fallback(false);
    const sourceKeys = requestedSource ? incomeSourceKeys(requestedSource,incomeLabels) : follow ? prior.incomeSourceKeys : null;
    const context = {intent,month,window:inheritedWindow,scope:null,account,incomeSourceKeys:sourceKeys ? [...sourceKeys] : null};
    if(missingAccount) return askForAccount(selection,availableAccounts(),context);
    if(requestedSource && !sourceKeys?.size) return reply("Which income source did you mean?", "Use the name from Money → Income.",[],{kind:"income"});
    const answer = answerIncome(household,win,incomeLabels,account,sourceKeys ? new Set(sourceKeys) : null);
    answer.detail += slashNote;
    answer.context = context;
    return answer;
  }
  let named = findScope(text,lines,categories,month);
  if(!named){
    // A slipped name or a purchase name still resolves; several close names
    // ask the user to choose; one clear near-miss is named as a suggestion.
    const fuzzy = fuzzyScopeCandidates(text,lines,categories,month,household);
    const priorScope = {intent,month,scope:null,account,previous,window:inheritedWindow};
    const askWhich = (candidates,detail,phrase = fuzzyQuestionWords(text).join(" "))=>({...reply("Which one did you mean?",detail),
      clarification:{kind:"scope",candidates,stem:raw,phrase,prior:priorScope}});
    if(fuzzy.length===1 && fuzzy[0].strength==="strong") named = fuzzy[0].scope;
    else if(fuzzy.length>1) return askWhich(fuzzy,"I found "+new Intl.ListFormat("en-AU").format(fuzzy.map(candidate=>candidate.label))+". Reply with one of those names.");
    else if(fuzzy.length===1) return reply("Which budget line or category?", "Did you mean "+fuzzy[0].label+"?");
    else {
      const meal = mealLineCandidates(text,lines,categories,month);
      if(meal.length===1) return reply("Which budget line or category?", "Did you mean "+meal[0].label+"?");
      if(meal.length>1) return askWhich(meal,"I found "+new Intl.ListFormat("en-AU").format(meal.map(line=>line.label))+". Reply with one of those names.");
      // findScope returns null for an ambiguous name and undefined for no
      // match: only the ambiguous case asks here. With no match the flow
      // below decides — a follow-up keeps its scope, total spending has none.
      // An ambiguous name that lists two or more lines ("headroom in Eating
      // out and Groceries?") is a resumable choice, not a dead end: the
      // reply re-asks the original question with the chosen name.
      if(named === null){
        const multi = multiScopeCandidates(text,lines,categories,month);
        if(multi.length>1){
          const phrase = multiScopePhrase(text,multi,dates.stem) || fuzzyQuestionWords(text).join(" ");
          return askWhich(multi,"I found "+new Intl.ListFormat("en-AU").format(multi.map(candidate=>candidate.label))+". Reply with one of those names.",phrase);
        }
        return reply("Which budget line or category?", "Ask about one name at a time so the figures are clear.");
      }
    }
  }
  const wentTo = !named ? text.match(/\bwent to (.+?)(?:\b(?:please|across)\b|$)/)?.[1]?.trim() : null;
  const merchant = text.match(/\b(?:spent|spend|spending(?: by category)?|pay|paid|bought|how much|purchases?|shop(?:ped|ping)?) at (.+?)(?:\b(?:please|across)\b|$)/)?.[1]?.trim() ||
    // "How much went to Paper Boat Café?" names a shop the same way "spend
    // at" does — but only when the ledger has no recorded name for it: a
    // recorded shop already answers through the classifier rewrite, and a
    // line name after "went to" ("went to Groceries") is the line, not a shop.
    (wentTo && !recordedMerchant(wentTo,household,lines) ? wentTo : null);
  let shop = merchant && merchant !== "all shops" ? merchantScope(merchant,household,lines) : undefined;
  // A shop with no recorded name keeps the phrase as typed, not lowercased.
  if(shop && shop.label===merchant){
    const cased = casedPhrase(merchant,dates.stem);
    if(cased) shop = {...shop,label:cased};
  }
  if(shop===null){
    const candidates = merchantCandidates(merchant,household,lines);
    if(candidates.length>1) return {...reply("Which one did you mean?", "I found "+new Intl.ListFormat("en-AU").format(candidates)+". Reply with one of those shops."),
      clarification:{kind:"merchant",candidates,stem:raw,phrase:merchant,prior:{intent,month,scope:null,account,previous,window:inheritedWindow}}};
    return reply("Which merchant should I use?", "Ask about one shop at a time.");
  }
  const scope = shop || named || (follow ? prior.scope : null);
  if(follow && !named && !merchant && !account && !explicitDates && followWords.test(text) && /^(?:and|what about|how about|only|just) .+/.test(text)) return fallback();
  const shortName = named && singular(tidyText(named.label))===singular(text.replace(/^how much(?: (?:on|for|in))? /,""));
  const action = compare && !scope && !spendingWords.test(text) && !follow ? "" : intent || (shortName || (merchant && /\bhow much\b/.test(text)) ? "spending" : "");
  const kind = intent === "largest" || intent === "breakdown" ? intent : action;
  if(!kind) return fallback();
  if(!scope && /\b(property|apartment|settlement|house purchase|home purchase)\b/.test(text)) return fallback();
  if(!scope && !account && (/\b(?:spent|spend|spending|left|by category) (?:on|for|at|using|with|from)\b|\b(?:spent|spend|spending) in (?!total\b)\S/.test(text) ||
    (/\bon (?!the budget\b)/.test(text) && kind!=="breakdown"))){
    return reply("Which budget line or category?", "Use its name from Money → Budget, or ask for total spending.");
  }
  const context = { intent:kind, month, scope, account, previous:dates.months[1] || relativeComparison ? previous : follow && !explicitDates ? prior.previous : null,
    window:inheritedWindow };
  if(missingAccount && kind!=="budget") return askForAccount(selection,availableAccounts(),context);
  const categoryOf = row=>String(row.category || "").trim() || String(lineMap[row.linkedExpenseId]?.category || "").trim();
  const nameOf = row=>transactionDisplayName(row,lines);
  const householdCosts = kind === "budget" || scope?.kind === "group";
  const all = spendingTransactions(householdCosts ? { ...household, transactions:budgetTransactions(household) } : household);
  const splits = kind==="largest" || kind==="smallest" || scope?.kind==="merchant" ? splitPurchases(household.transactions,accountOf) : new Map();
  const inScope = row=>!scope || (scope.kind === "group" ? monthKindOfTx(row,lineMap) === scope.value :
    scope.kind === "line" ? scope.ids.includes(row.linkedExpenseId) : scope.kind === "merchant" ?
      matchesCashflowMerchant({ label:nameOf(row), purchaseName:splits.get(row.splitGroup)?.what },scope.value) : categoryOf(row) === scope.value);
  const fromRows = (start,stop)=>all.filter(row=>row.date>=start && row.date<=stop && (!account || accountOf(row)===account.name));
  const current = fromRows(win.start,end);
  const rows = current.filter(inScope);
  const source = householdCosts ? { kind:"budget", month } : { kind:"transactions", from:win.start, to:end,
    category:scope?.kind === "category" ? scope.value : "", line:scope?.kind === "line" && scope.ids.length === 1 ? scope.value : "",
    ...(account ? {account:account.name} : {}), ...(scope?.kind === "merchant" ? {merchant:scope.value} : {}) };
  const merchantNames = scope?.kind === "merchant" ? new Set(rows.map(row=>splits.get(row.splitGroup)?.what || nameOf(row))) : null;
  const shownScope = merchantNames?.size === 1 ? merchantNames.values().next().value : scope?.label;
  const scopeLabel = [shownScope,account?.name].filter(Boolean).join(" · ");
  const suffix = scopeLabel ? " · "+scopeLabel : "";

  if(kind === "budget"){
    if(context.window || qualifier.selector || account) return reply("Budget amounts are planned by month", "Name a budget line and month, or ask about spending on an account or date range.",[],{kind:"budget",month});
    const selected = scope?.lineId ? lines.filter(line=>scope.ids.includes(line.id)) : lines;
    if(scope && scope.kind !== "group" && !scope.lineId){
      return reply("Choose a budget line to see what’s left", scope.label + " is a spending category. Ask how much you spent there, or name a budget line.",[],{kind:"budget", month});
    }
    if(scope?.lineId && selected.some(line=>isActiveOn(line,month+"-15") && line.irregular)){
      return reply(scope.label + " uses a set-aside pot", "Open Budget to see what’s in the pot and the purchases it covers.",[],source,context);
    }
    const monthRows = fromRows(bounds.start,bounds.end);
    const { planned,spent } = monthlyFigures(selected,scope?.lineId ? monthRows.filter(row=>scope.ids.includes(row.linkedExpenseId)) : monthRows,
      month,monthlyOf,scope?.kind === "group" ? scope.value : null);
    if(!planned && !spent) return reply("No monthly budget found", "There’s no planned amount or spending on this selection for " + monthLabel(month) + ".",[],source,context);
    const difference = Math.round((planned-spent)*100)/100;
    const title = money(Math.abs(difference)) + (difference<0 ? " over budget" : " left") + (scope ? " · " + scope.label : "");
    // The app keeps no line-amount history, so a past month's plan is today's
    // plan — say so plainly instead of letting the figure pass as November's.
    const pastMonth = month < today.slice(0,7);
    return reply(title, monthLabel(month) + " monthly plan. " +
      (pastMonth ? "Planned amounts are today's — past months don't keep their own plan. " : "") +
      "Includes spending entered for the month, using your household’s share. Set-aside pots are tracked separately." + slashNote,
      [{label:"Planned",value:money(planned)},{label:"Counted on the budget",value:money(spent)}],source,context);
  }

  if(kind === "compare"){
    const previousMonth = context.previous || previous;
    const priorBounds = monthBounds(previousMonth);
    const priorWin = context.window ? {start:addDays(win.start,-(daysUntil(end,win.start)+1)),end:addDays(win.start,-1)} : {
      start:priorBounds.start,end:month!==today.slice(0,7) && end===bounds.end ? priorBounds.end : previousMonth+"-"+String(Math.min(Number(end.slice(8)),Number(priorBounds.end.slice(8)))).padStart(2,"0") };
    const past = fromRows(priorWin.start,priorWin.end);
    const detail = periodText(win.start,end) + " compared with " + periodText(priorWin.start,priorWin.end) + "." +
      (householdCosts ? " Uses your household’s share and excludes set-aside pots." : "") + slashNote;
    if(!current.length || !past.length) return reply("There isn’t enough logged spending to compare", detail,[],source,context);
    const filteredPast = past.filter(inScope);
    const byLine = row=>lineMap[row.linkedExpenseId]?.what || categoryOf(row);
    const nowBy = spendingByGroup(rows,win,byLine), oldBy = spendingByGroup(filteredPast,priorWin,byLine);
    const changes = [...new Set(Object.keys(nowBy).concat(Object.keys(oldBy)))].map(label=>({ label, delta:Math.round(((nowBy[label] || 0)-(oldBy[label] || 0))*100)/100 }))
      .filter(row=>row.delta).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,4);
    const diff = Math.round((sum(rows)-sum(filteredPast))*100)/100;
    return reply(diff ? money(Math.abs(diff)) + (diff > 0 ? " more spent" : " less spent") + suffix : "Spending was the same",
      detail,changes.map(row=>({label:row.label,value:(row.delta>0 ? "+" : "−")+money(Math.abs(row.delta))})),source,context);
  }

  const detail = periodText(win.start,end) + "." + (householdCosts ? " Uses your household’s share and excludes set-aside pots." : "") + slashNote;
  if(kind === "largest"){
    const purchases = largestPurchases(rows,splits,nameOf);
    return reply((purchases.length ? "Largest purchases" : "No purchases logged")+suffix,periodText(win.start,end)+". Shows up to five purchases, with split charges grouped."+slashNote,purchases,source,context);
  }
  if(kind === "smallest"){
    const purchases = smallestPurchases(rows,splits,nameOf);
    return reply((purchases.length ? "Smallest purchases" : "No purchases logged")+suffix,periodText(win.start,end)+". Shows up to five purchases, with split charges grouped."+slashNote,purchases,source,context);
  }
  if(kind === "count"){
    const n = rows.length;
    return reply(n ? n + (n===1 ? " time" : " times") + suffix : "No spending logged" + suffix,
      periodText(win.start,end) + ". Counts logged purchases" + (scope ? " for " + scope.label : "") + "." + slashNote,
      rows.slice(0,5).map(row=>({label:nameOf(row) + " · " + fullDate(row.date),value:money(Number(row.amount))})),source,context);
  }
  if(kind === "average"){
    // A rate over the window actually asked, not the window total dressed up
    // as one: the days in the window over the unit's days.
    const days = daysUntil(end,win.start)+1;
    const unitDays = averageUnit === "day" ? 1 : averageUnit === "week" ? 7 : Number(monthBounds(win.start.slice(0,7)).end.slice(8));
    const rate = Math.round(sum(rows) / (days / unitDays) * 100) / 100;
    return reply(money(rate) + " a " + averageUnit + suffix,
      periodText(win.start,end) + " · " + days + (days===1 ? " day" : " days") + ". Average over the period shown." + slashNote,
      [{label:"Total spent",value:money(sum(rows))}],source,context);
  }
  if(kind === "breakdown"){
    const groups = spendingByGroup(rows,win,categoryOf);
    return reply(rows.length ? money(sum(rows))+" spent"+suffix : "No spending logged"+suffix,detail,
      Object.entries(groups).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([label,value])=>({label,value:money(value)})),source,context);
  }
  return reply(rows.length ? money(sum(rows)) + " spent" + suffix : "No spending logged" + suffix,
    detail,[],source,context);
}
