// npm run evaluate:merchant. Fixed synthetic examples to check the behaviour of the replay,
// not an estimate of accuracy on any household. Never reads backup data or contacts a service.
import { learnRule, suggestFor } from "../src/calc/import-rules.js";
import { merchantTrainingExample, predictMerchantLine, trainMerchantModel } from "../src/calc/merchantmodel.js";

const lines = [{id:"pantry",what:"Household groceries"},{id:"pet",what:"Pet care"},
  {id:"school",what:"School supplies"},{id:"hobby",what:"Crafts"}];
const training = [];
const test = [];
const example = (date,what,linkedExpenseId,amount,account)=>({date,what,linkedExpenseId,amount,account,reviewed:true});
for(let day=1;day<=8;day++){
  const date = "2026-10-"+String(day).padStart(2,"0");
  training.push(example(date,"Mapleglen Supplies","school",40,"School card"),example(date,"Mapleglen Supplies","hobby",160,"Everyday"),
    example(date,"Creekbend Foods","pantry",90,"Everyday"),example(date,"Meadowtrail Animal Centre","pet",80,"Everyday"));
}
for(let day=1;day<=3;day++){
  const date = "2026-11-0"+day;
  test.push(example(date,"Mapleglen Supplies","school",42,"School card"),example(date,"Mapleglen Supplies","hobby",170,"Everyday"),
    example(date,"Creekbend Foods","pantry",88,"Everyday"),example(date,"Meadowtrail Animal Store","pet",85,"Everyday"));
}
test.push(example("2026-11-04","Glimmerway Dry Goods","hobby",60,"Everyday"),
  example("2026-11-04","Hedgeridge Service","pet",42,"School card"));

const rules = [];
for(const row of training.filter(merchantTrainingExample)) learnRule(rules,row.what,{linkedExpenseId:row.linkedExpenseId});
const model = trainMerchantModel(training);
const baseline = row=>suggestFor(row.what,rules,lines,"debit").linkedExpenseId;
const prediction = row=>predictMerchantLine(model,row)?.lineId;

function evaluate(predict){
  const picks = test.map(row=>({ expected:row.linkedExpenseId, picked:predict(row) }));
  const offered = picks.filter(row=>row.picked).length;
  const correct = picks.filter(row=>row.picked === row.expected).length;
  return { offered, correct, wrong:offered-correct, abstained:picks.length-offered,
    accuracyWhenOffered:offered ? Math.round(correct/offered*1000)/10 : null, coverage:Math.round(offered/picks.length*1000)/10 };
}

console.log("Synthetic replay. Training on October only and evaluating on November.");
console.log(JSON.stringify({trainRows:model.size,testRows:test.length, rules:evaluate(baseline), classifier:evaluate(prediction),
  rulesThenClassifier:evaluate(row=>baseline(row) || prediction(row))},null,2));
