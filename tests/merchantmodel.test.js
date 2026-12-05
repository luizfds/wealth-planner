import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { trainMerchantModel, predictMerchantLine } from "../src/calc/merchantmodel.js";

const example = (line,account,amount)=>({ what:"Mapleglen Supplies", linkedExpenseId:line, account, amount,date:"2026-10-05",reviewed:true });

test("uses account and amount for a merchant with two destinations, and abstains on unfamiliar or mixed purchases",()=>{
  const school = example("school","School card",40);
  const craft = example("hobby","Everyday",160);
  const model = trainMerchantModel([school,school,school,school,craft,craft,craft,craft]);
  assert.equal(predictMerchantLine(model,{...school,amount:41}).lineId,"school");
  assert.equal(predictMerchantLine(model,{...craft,amount:165}).lineId,"hobby");
  assert.equal(predictMerchantLine(model,{...school,account:"Unknown",amount:85}),null);
  assert.equal(predictMerchantLine(model,{...school,what:"Unfamiliar merchant"}),null);
  assert.equal(predictMerchantLine(model,{...school,splitGroup:"t"}),null);
});

test("training includes only reviewed allocations for whole household purchases",()=>{
  const exampleRow = example("school","School card",40);
  const model = trainMerchantModel([exampleRow,{...exampleRow,reviewed:false},{...exampleRow,amount:-40},
    {...exampleRow,splitGroup:"split"},{...exampleRow,forProperty:"example-home"},{...exampleRow,project:"example-trip"}]);
  assert.equal(model.size,1);
  assert.equal(predictMerchantLine(model,exampleRow),null);
});
