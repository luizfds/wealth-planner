import fs from "node:fs";

// Wall times from the green run at https://github.com/luizfds/wealth-planner/actions/runs/47699002314.
// To refresh, use the journey lines (including browser context setup and teardown) and the
// speed budget's wall time from a recent green Checks run. New journeys start at about the median.
const timings = JSON.parse(fs.readFileSync(new URL("./timings.json", import.meta.url), "utf8"));
const DEFAULT_JOURNEY_MS = 5000;

export function balanceJourneyShards(names, count, { journeyMs, benchmarkMs } = timings){
  const shards = Array.from({ length: count }, () => ({ names: [], timeMs: 0 }));
  // The workflow runs the speed budget once, in the last shard.
  shards[count - 1].timeMs = benchmarkMs;
  const journeys = names.map((name, index) => ({ index, timeMs: journeyMs[name] ?? DEFAULT_JOURNEY_MS }));
  journeys.sort((a, b) => b.timeMs - a.timeMs);
  const assignments = [];
  for(const journey of journeys){
    const shard = shards.reduce((lightest, candidate) => candidate.timeMs < lightest.timeMs ? candidate : lightest);
    shard.timeMs += journey.timeMs;
    assignments[journey.index] = shard;
  }
  // Retain declaration order within a shard, including when all the journeys run locally.
  names.forEach((name, index) => assignments[index].names.push(name));
  return shards;
}
