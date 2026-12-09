import { accountFor, goalAccounts } from "./accountlinks.js";

export function matchGoalContribution(st, goal, today){
  const plan = goal.contributionFollowup;
  if(!plan || plan.doneOn) return null;
  const sources = st.accounts.filter(account => account.link === "asset:" + plan.source);
  if(sources.length !== 1) return null;
  const destinations = new Set(goalAccounts(goal, st).filter(account =>
    ["everyday", "savings", "offset"].includes(account.type)).map(account => account.id));
  const candidates = st.transfers.filter(row => row.date >= plan.savedOn && row.date <= today &&
    Math.round(row.amount * 100) === Math.round(plan.amount * 100) && accountFor(row, "from", st)?.id === sources[0].id &&
    destinations.has(accountFor(row, "to", st)?.id));
  const [match] = candidates;
  if(candidates.length !== 1 || st.savingsGoals.some(other =>
    other !== goal && other.contributionFollowup?.source === plan.source &&
    other.contributionFollowup.amount === plan.amount && other.contributionFollowup.savedOn <= match.date &&
    goalAccounts(other, st).some(account => account.id === accountFor(match, "to", st)?.id))) return null;
  return match;
}
