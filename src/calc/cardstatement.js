import { transactionKey } from "./bank-import.js";
import { parseImportDate } from "./importparse.js";
import { isCardRepayment } from "./import-rules.js";
import { splitPurchases } from "./splitpurchases.js";

function entry(date, amount, description){
  const cents = Math.round(amount * 100);
  return { date, cents, key:transactionKey(date, cents / 100, description) };
}

export function cardStatementSnapshot(cycle, rows){
  const entries = rows.filter(row => row.direction === "debit" || !isCardRepayment(row.description))
    .map(row => entry(row.date, row.direction === "debit" ? row.amount : -row.amount, row.description));
  return { ...cycle, entries };
}

export function validCardPeriod(statement){
  return statement && typeof statement.start === "string" && typeof statement.end === "string" &&
    parseImportDate(statement.start, "DMY") === statement.start && parseImportDate(statement.end, "DMY") === statement.end &&
    statement.start <= statement.end;
}

export function validCardStatement(statement, ym){
  return validCardPeriod(statement) && statement.end.slice(0, 7) === ym &&
    (statement.entries == null || Array.isArray(statement.entries) && statement.entries.every(row => row && typeof row.date === "string" && parseImportDate(row.date, "DMY") === row.date &&
      Number.isSafeInteger(row.cents) && typeof row.key === "string"));
}

export function validStatementRepayment(repayment, closingDate){
  return repayment && typeof repayment.due === "string" && parseImportDate(repayment.due, "DMY") === repayment.due &&
    repayment.due > closingDate && Number.isFinite(repayment.amount) && repayment.amount >= 0 &&
    Number.isSafeInteger(Math.round(repayment.amount * 100)) && Math.round(repayment.amount * 100) / 100 === repayment.amount &&
    typeof repayment.accountId === "string" && (repayment.amount === 0 || repayment.accountId.length > 0);
}

export function cardFundingAccounts(accounts){
  return (accounts || []).filter(account => account.id && ["everyday", "savings", "offset"].includes(account.type));
}

export function confirmedCardRepayments(accounts, transfers, monthReviews, today){
  if(!monthReviews) return [];
  const months = Object.keys(monthReviews).sort();
  const funding = new Map(cardFundingAccounts(accounts).map(account => [account.id, account.name]));
  return (accounts || []).filter(card => card.type === "credit" && card.id && card.name).flatMap(card => {
    const statements = months.flatMap(month => cardStatementsInMonth({ monthReviews }, month, card.id));
    const amounts = (transfers || []).filter(row => row.date && (!today || row.date <= today) && Number(row.amount) > 0 &&
      (row.toId ? row.toId === card.id : row.to === card.name)).sort((a, b) => a.date.localeCompare(b.date));
    return statements.flatMap((statement, index) => {
      const payment = statement.repayment;
      if(!validStatementRepayment(payment, statement.end)) return [];
      const from = funding.get(payment.accountId) || "";
      const nextEnd = statements[index + 1]?.end;
      let remaining = Math.round(payment.amount * 100);
      const appliedTransfers = [];
      for(const row of amounts){
        if(!remaining || (nextEnd && row.date > nextEnd)) break;
        if(row.date <= statement.end || (row.fromId ? row.fromId !== payment.accountId : !from || row.from !== from)) continue;
        const cents = Math.round(Number(row.amount) * 100);
        remaining = Math.max(0, remaining - cents);
        appliedTransfers.push(row);
      }
      const superseded = statements.slice(index + 1).some(later => later.end > payment.due &&
        (!today || later.end <= today) && validStatementRepayment(later.repayment, later.end));
      return [{ card:card.name, date:payment.due, from, accountId:payment.accountId,
        confirmed:true, cycle:{ start:statement.start, end:statement.end }, charges:payment.amount, statementAmount:payment.amount,
        amount:remaining ? remaining / 100 : payment.amount, logged:(Math.round(payment.amount * 100) - remaining) / 100,
        appliedTransfers, paid:remaining === 0,
        overdue:remaining > 0 && !!today && payment.due < today, superseded:remaining > 0 && superseded }];
    });
  });
}

export function cardStatementTotal(statement){
  return statement.entries.reduce((total, row) => total + row.cents, 0) / 100;
}

export function cardStatementsInMonth(st, ym, accountId){
  const cards = st.monthReviews?.[ym]?.cardStatements;
  const saved = cards && Object.hasOwn(cards, accountId) ? cards[accountId] : null;
  return Array.isArray(saved) ? saved : saved ? [saved] : [];
}

export function latestCardStatement(st, accountId){
  for(const ym of Object.keys(st.monthReviews || {}).sort().reverse()){
    const latest = cardStatementsInMonth(st, ym, accountId).at(-1);
    if(latest) return latest;
  }
  return null;
}

export function setCardStatement(st, ym, accountId, statement, end = statement?.end){
  const existing = cardStatementsInMonth(st, ym, accountId);
  const before = existing.find(row => row.end === end);
  const reviews = st.monthReviews || (st.monthReviews = {});
  const review = reviews[ym] || (reviews[ym] = {});
  const cards = review.cardStatements || (review.cardStatements = {});
  const next = existing.filter(row => row.end !== end);
  if(statement) next.push(statement);
  next.sort((a, b) => a.end.localeCompare(b.end));
  if(next.length) Object.defineProperty(cards, accountId, { value:next, enumerable:true, configurable:true, writable:true });
  else delete cards[accountId];
  return { ym, accountId, before, statement, end };
}

export function cardStatementActivity(st, account, statement, accountOf){
  const transactions = (st.transactions || []).filter(tx => accountOf(tx) === account.name);
  const splits = [...splitPurchases(transactions).values()];
  const splitParts = new Set(splits.flatMap(split => split.parts.map(({ tx }) => tx)));
  const purchases = transactions.filter(tx => !splitParts.has(tx)).concat(splits);
  const byKey = new Map();
  for(const tx of purchases){
    const row = entry(tx.date, Number(tx.amount) || 0, tx.bankWhat || tx.what || "");
    const key = Math.sign(row.cents) + ":" + row.key;
    if(!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(tx);
  }
  const take = row => byKey.get(Math.sign(row.cents) + ":" + row.key)?.shift();
  const missing = statement.entries.filter(row => !take(row));
  // Activity already represented on another uploaded cycle is valid even when its
  // purchase date falls in this one.
  for(const ym of Object.keys(st.monthReviews || {})){
    for(const other of cardStatementsInMonth(st, ym, account.id)){
      if(other !== statement) other.entries?.forEach(take);
    }
  }
  const extras = [...byKey.values()].flat()
    .filter(tx => tx.date >= statement.start && tx.date <= statement.end && Number(tx.amount) !== 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const missingTotal = cardStatementTotal({ entries:missing });
  const from = [statement.start, ...statement.entries.map(row => row.date)].sort()[0];
  return { logged:Math.round((cardStatementTotal(statement) - missingTotal) * 100) / 100,
    missing:missing.length, extras, from };
}
