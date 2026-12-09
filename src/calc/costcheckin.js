import { daysBetween } from "../lib/calendar.js";
import { isActiveOn } from "./ledger.js";

export const COST_ANSWERS = {
  visit: "I pay each time",
  pack: "I buy a pack",
  regular: "It’s a regular bill",
  paused: "It’s on pause or I’ve stopped"
};

export function costCheckIn(lines, reviews, today){
  if(lines.some(line => line.pipCost?.answeredOn && daysBetween(today, line.pipCost.answeredOn) < 7)) return null;
  return reviews.find(review => {
    const line = lines.find(item => item.id === review.id);
    return line && !line.pipCost?.kind && isActiveOn(line, today) &&
      (!line.pipCost?.laterOn || daysBetween(today, line.pipCost.laterOn) >= 7);
  }) || null;
}

export function saveCostAnswer(line, answer, today){
  if(!line) return null;
  const previous = line.pipCost;
  if(answer.kind === "later"){
    if(previous?.kind) return null;
    line.pipCost = { laterOn: today };
  }else if(answer.kind === "reset"){
    if(!previous) return null;
    delete line.pipCost;
  }else{
    if(!Object.hasOwn(COST_ANSWERS, answer.kind)) return null;
    const amount = Number(answer.amount);
    const priced = answer.kind === "visit" || answer.kind === "pack";
    if(priced && answer.amount !== "" && answer.amount != null &&
      (!Number.isFinite(amount) || amount < 0.01 || amount > 1000000)) return null;
    line.pipCost = { kind: answer.kind, answeredOn: today, billKindAtAnswer: line.billKind || "" };
    if(priced && amount > 0) line.pipCost.amount = Math.round(amount * 100) / 100;
  }
  return () => { if(previous) line.pipCost = previous; else delete line.pipCost; };
}
