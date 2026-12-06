// Fictional training phrases. Shop and budget line names are placeholders.
const examples = {
  spending: [
    "What were my outgoings recently", "How much went out this month", "What have I spent in total",
    "What's the total cost of my budget line", "Show my expenses for the period", "My outlay on budget line",
    "Add up my purchases", "What did I pay on budget line"
  ],
  merchant: [
    "How much did I pay at shop", "What did shop cost me", "Add up my purchases from shop",
    "What did I part with at shop", "Total paid to shop", "How much have I spent at shop",
    "My outlay at shop", "Show my payments to shop"
  ],
  budget: [
    "How much room is left in budget line", "What's my leftover budget line budget",
    "Remaining allowance for budget line", "How far under budget is budget line",
    "Did I go over the limit on budget line", "How much of the budget line plan can I still use",
    "Show my unspent budget line money", "Where do I stand against my budget line budget"
  ],
  balance: [
    "How much do I have in my account", "What's in my account now",
    "Current account balances", "What is sitting in account", "Show my recorded bank balance",
    "How much is in the account", "Check my account balance", "Available money in my account"
  ],
  income: [
    "How much money came in", "What did I get paid", "Show money received in account",
    "Add up my recorded income", "How much landed in account", "Pay I received",
    "Total receipts from income", "How much did I earn"
  ],
  bills: [
    "Which invoices are coming up", "What bills need paying", "What payments are due soon",
    "Anything to pay before payday", "Upcoming bills", "Show my overdue bills",
    "What do I need to pay next", "Which charges will be due"
  ],
  largest: [
    "Find the most expensive purchases", "What were my largest expenses", "Rank my purchases by amount",
    "Which purchase cost the most", "Top spending transactions", "Find my highest value charges",
    "Show the biggest things I bought", "Which payments were the largest"
  ],
  breakdown: [
    "Split my spending by category", "Which categories took most of my cash", "Where did my money go",
    "How was my spending distributed", "Break down spending into groups", "Show a breakdown of purchases",
    "Sort spending by category totals", "Share of spending by category"
  ],
  compare: [
    "How has my spending changed", "Did I spend more than the previous month",
    "Compare this period with last period", "Show the difference in outgoings", "Was my spending higher",
    "How much did expenses go up", "Is spending down from the prior period", "Spending month over month"
  ],
  unsupported: [
    "Book me a trip", "What should I invest in", "Move money to another account",
    "Predict my income next year", "Delete my last purchase", "Is it sunny today",
    "How many people live here", "Give me tax advice", "Send this to my partner",
    "Hide that transaction", "Pick a mortgage for me", "Show last year's archived balance"
  ]
};

// A small cosine-centroid classifier trained on fictional example questions.
const unit = values => {
  const norm = Math.hypot(...values);
  return norm ? values.map(value=>value/norm) : values;
};

function fitCentroids(vectors, intents){
  const sums = new Map();
  for(const [index,vector] of vectors.entries()){
    const label = intents[index];
    if(!sums.has(label)) sums.set(label,new Float32Array(vector.length));
    const sum = sums.get(label);
    vector.forEach((value,column)=>{ sum[column] += value; });
  }
  const centroids = [...sums].map(([label,values])=>[label,unit(values)]);
  return vector => {
    const ranked = centroids.map(([label,values])=>{
      let similarity = 0;
      for(let i=0;i<vector.length;i++) similarity += values[i]*vector[i];
      return { label,similarity };
    }).sort((a,b)=>b.similarity-a.similarity);
    return { intent:ranked[0].label, score:ranked[0].similarity, margin:ranked[0].similarity-ranked[1].similarity };
  };
}

const tokens = text => {
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) || [];
  const features = [];
  for(const [index,word] of words.entries()){
    features.push("word "+word);
    if(index) features.push("pair "+words[index-1]+" "+word);
    const edged = "^"+word+"$";
    for(let i=0;i+3<=edged.length;i++) features.push("gram "+edged.slice(i,i+3));
  }
  return features;
};

function fitLexical(texts){
  const frequency = new Map();
  for(const text of texts){
    for(const token of new Set(tokens(text))) frequency.set(token,(frequency.get(token)||0)+1);
  }
  const vocabulary = new Map([...frequency].map(([token,count],index)=>[token,{
    index, weight:(token.startsWith("gram ") ? 0.45 : 1)*Math.log(1+texts.length/count)
  }]));
  return text=>{
    const vector = new Float32Array(vocabulary.size);
    for(const token of new Set(tokens(text))){
      const feature = vocabulary.get(token);
      if(feature) vector[feature.index] = feature.weight;
    }
    return unit(vector);
  };
}

let predict;
export function classifyPipIntent(question){
  if(!predict){
    const training = Object.entries(examples).flatMap(([intent,phrases])=>phrases.map(text=>({intent,text})));
    const encode = fitLexical(training.map(row=>row.text));
    const classify = fitCentroids(training.map(row=>encode(row.text)),training.map(row=>row.intent));
    predict = text=>classify(encode(text));
  }
  const {intent,score,margin} = predict(question);
  return score >= 0.38 && margin >= 0.18 ? intent : null;
}
