export const PIP_COMMANDS = [
  { name:"spending", description:"See what you spent on a line, at a shop or over a period", question:"How much did I spend", join:"on" },
  { name:"budget", description:"Check how much is left on a budget line", question:"How much is left", join:"for" },
  { name:"bills", description:"See bills due soon, overdue or before payday", question:"What bills are due", join:"" },
  { name:"balance", description:"Look up current account balances", question:"Show my account balances", join:"for" },
  { name:"income", description:"Total the money you recorded as received", question:"How much income did I receive", join:"on" },
  { name:"largest", description:"Find the biggest purchases in a period", question:"What were my biggest purchases", join:"on" },
  { name:"breakdown", description:"Break down spending by category", question:"Show spending by category", join:"on" },
  { name:"compare", description:"Compare spending between periods", question:"Compare spending", join:"on" }
];

export function readPipCommand(value){
  const match = /^\/([^\s]*)(\s[\s\S]*)?$/.exec(value.trimStart());
  if(!match) return null;
  const name = match[1].toLowerCase();
  const args = (match[2] || "").trim();
  return { name, args, hasSpace:!!match[2], help:!name || name==="help" || name==="?", command:PIP_COMMANDS.find(entry=>entry.name===name) };
}

export function pipCommandMatches(value){
  const parsed = readPipCommand(value);
  return PIP_COMMANDS.filter(entry=>!parsed || parsed.help || entry.name.startsWith(parsed.name));
}

// Conversational turns have no new ledger query. A source follow-up reuses the previous
// answer's filters, and a greeting or thank-you keeps the current topic available.
export function pipConversationReply(question, source){
  const text = question.toLowerCase().replace(/[’']/g,"").replace(/[?!.,]+/g," ").replace(/\s+/g," ").trim();
  if(/^(hi|hey|hello|good morning|good afternoon|good evening)( pip)?$/.test(text)) return { detail:"Hi! What’s on your mind?" };
  if(/^(thanks|thank you|cheers|ta)( pip| for that| a lot| so much)?$/.test(text)) return { detail:"Anytime." };
  const request = text.replace(/^so /,"");
  if(/^(who are you|who is pip|what are you|what is pip)$/.test(request)){
    return { detail:"I’m Pip, your Wealth Planner assistant. Ask me a question about your money or browse the commands to get started.", commands:true };
  }
  if(/^(what can you (do|help( me)? with)|what can i ask( you)?|how can you help( me)?|help)( pip)?$/.test(request)){
    return { detail:"I can look up your spending, budgets, bills, income and account balances — and log a spend, confirm a bill or set your Essentials target when you ask, always for you to confirm first. Ask in your own words or browse the commands.", commands:true };
  }
  if(source && /^(show me( (those|that)( transactions| records)?)?|where did (that|those figures) come from|show (me )?(the )?(source|records|transactions))$/.test(text)){
    return { detail:"Here’s the view behind my last answer.", source };
  }
  return null;
}
