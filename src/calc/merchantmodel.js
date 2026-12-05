import { merchantKey } from "./import-rules.js";

// A small multinomial Naive Bayes classifier. Keep only counts from reviewed, whole purchases.
// The model lives in memory and can be rebuilt from the ledger when the household changes.
const COMMON = new Set(["a","and","co","company","market","shop","store","the"]);
const merchantFeatures = row=>[...new Set(merchantKey(row.bankWhat || row.description || row.what).split(" "))]
  .filter(word=>word.length>=3 && !COMMON.has(word)).map(word=>"merchant:"+word);

function features(row, merchant){
  const others = [];
  if(row.accountId || row.account) others.push("account:"+(row.accountId || row.account));
  if(Number(row.amount)>0) others.push("amount:"+Math.floor(Math.log2(Number(row.amount))));
  return merchant.concat(others);
}

export function merchantTrainingExample(row){
  return row?.reviewed === true && !row.splitGroup && !row.forProperty && !row.trip && !row.project &&
    !!row.linkedExpenseId && !!row.date && Number.isFinite(Number(row.amount)) && Number(row.amount)>0 && merchantFeatures(row).length>0;
}

export function trainMerchantModel(rows){
  const classes = new Map();
  const vocabulary = new Set();
  let size = 0;
  for(const row of rows){
    if(!merchantTrainingExample(row)) continue;
    if(!classes.has(row.linkedExpenseId)) classes.set(row.linkedExpenseId,{ rows:0, total:0, counts:new Map() });
    const entry = classes.get(row.linkedExpenseId);
    entry.rows++;
    size++;
    for(const token of features(row,merchantFeatures(row))){
      vocabulary.add(token);
      entry.total++;
      entry.counts.set(token,(entry.counts.get(token) || 0)+1);
    }
  }
  return { classes, vocabulary, size };
}

export function predictMerchantLine(model, row){
  if(model.classes.size < 2 || row.splitGroup || row.forProperty || row.project || row.trip || !(Number(row.amount)>0)) return null;
  const merchant = merchantFeatures(row);
  if(!merchant.some(token=>model.vocabulary.has(token))) return null;
  const known = features(row,merchant).filter(token=>model.vocabulary.has(token));
  const scores = [...model.classes].map(([lineId,entry])=>{
    const denominator = entry.total + model.vocabulary.size;
    const score = known.reduce((value,token)=>value + Math.log(((entry.counts.get(token) || 0)+1)/denominator),Math.log(entry.rows/model.size));
    return { lineId, entry, score };
  }).sort((a,b)=>b.score-a.score);
  const best = scores[0];
  const confidence = 1/scores.reduce((total,item)=>total+Math.exp(item.score-best.score),0);
  return best.entry.rows >= 3 && merchant.some(token=>best.entry.counts.has(token)) && confidence >= 0.85
    ? { lineId:best.lineId, confidence } : null;
}
