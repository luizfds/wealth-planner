import test from "node:test";
import assert from "node:assert/strict";
import { balanceJourneyShards } from "../scripts/journeys/shards.mjs";

test("journey shards balance known and new journeys alongside the last shard's speed budget", () => {
  const names = ["short", "long", "quick", "medium", "new"];
  const timings = { journeyMs: { short: 2000, long: 14000, quick: 2000, medium: 7000 }, benchmarkMs: 7000 };
  const shards = balanceJourneyShards(names, 2, timings);
  assert.deepEqual(shards, [
    { names: ["long", "new"], timeMs: 19000 },
    { names: ["short", "quick", "medium"], timeMs: 18000 }
  ]);
});

test("each journey runs exactly once and keeps its original order within the shard", () => {
  const names = Array.from({ length: 23 }, (_, index) => "journey" + index);
  const shards = balanceJourneyShards(names, 7);
  assert.deepEqual(shards.flatMap(shard => shard.names).sort(), [...names].sort());
  for(const shard of shards){
    assert.deepEqual(shard.names, names.filter(name => shard.names.includes(name)));
  }
  assert.deepEqual(balanceJourneyShards(names, 1)[0].names, names);
});
