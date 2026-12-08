// Ask Pip's conversation, kept for the browser session so closing the dialog —
// or reloading the page — does not lose it. sessionStorage only: the
// conversation ends with the session, it never lands in a backup, and a
// different household never inherits it (the fingerprint must still match).
import { contentHash } from "../calc/syncfile.js";

export const PIP_CONVERSATION_KEY = "wealthPlanner.pipConversation";

export function pipConversationFingerprint(state, scenario = ""){
  // Navigation and startup bookkeeping can change on reload. Keep the
  // fingerprint on records that identify the household and its ledger.
  const plans = rows => (rows || []).filter(row=>row && !row.computed)
    .map(row=>[row.id,row.what,row.amount,row.freq]);
  const logged = rows => (rows || []).filter(Boolean)
    .map(row=>[row.id,row.date,row.what,row.amount,row.account,row.linkedExpenseId,row.target,row.from,row.to]);
  return contentHash({
    scenario,
    budget:plans(state.shared),
    housing:plans(state.home?.[scenario]),
    income:plans(state.income),
    accounts:(state.accounts || []).filter(Boolean).map(account=>[account.id,account.name,account.link]),
    transactions:logged(state.transactions),
    received:logged(state.incomeLog),
    transfers:logged(state.transfers)
  });
}

function isPlain(value){ return value !== null && typeof value === "object" && !Array.isArray(value); }

export function serializePipConversation(conversation,fingerprint){
  if(!conversation || !Array.isArray(conversation.messages)) return null;
  try{
    return JSON.stringify({ fingerprint, messages:conversation.messages, context:conversation.context || null,
      clarification:conversation.clarification || null, lastSource:conversation.lastSource || null,
      budgetContext:conversation.budgetContext || null });
  }catch{ return null; }
}

export function parsePipConversation(raw,fingerprint){
  let data;
  try{ data = JSON.parse(raw); }catch{ return null; }
  if(!isPlain(data) || data.fingerprint!==fingerprint || !Array.isArray(data.messages)) return null;
  for(const turn of data.messages){
    if(!isPlain(turn) || typeof turn.question!=="string" || !isPlain(turn.answer) ||
      typeof turn.answer.title!=="string" || typeof turn.answer.detail!=="string") return null;
  }
  if(data.context!=null && !isPlain(data.context)) return null;
  if(data.clarification!=null && !isPlain(data.clarification)) return null;
  if(data.lastSource!=null && !isPlain(data.lastSource)) return null;
  if(data.budgetContext!=null && !isPlain(data.budgetContext)) return null;
  return { messages:data.messages, context:data.context || null, clarification:data.clarification || null,
    lastSource:data.lastSource || null, budgetContext:data.budgetContext || null };
}

export function savePipConversation(storage,conversation,fingerprint){
  try{
    const raw = serializePipConversation(conversation,fingerprint);
    if(raw==null) storage?.removeItem(PIP_CONVERSATION_KEY);
    else storage?.setItem(PIP_CONVERSATION_KEY,raw);
    return true;
  }catch{ return false; }
}

export function loadPipConversation(storage,fingerprint){
  try{
    const raw = storage?.getItem(PIP_CONVERSATION_KEY);
    return raw ? parsePipConversation(raw,fingerprint) : null;
  }catch{ return null; }
}

export function clearPipConversation(storage){
  try{ storage?.removeItem(PIP_CONVERSATION_KEY); }catch{}
}
