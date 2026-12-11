import { mkdir, writeFile } from "node:fs/promises";
import { generate } from "../src/lib/generate";
import { verify } from "../src/lib/verify";
const cases = [[4, 1], [5, 1], [6, 1], [7, 1], [8, 1], [9, 1], [10, 2], [12, 2], [16, 2], [17, 2], [20, 3], [24, 3], [32, 4], [40, 5], [64, 8]];
const rows = cases.map(([n, c]) => {
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, number: String(i + 1), name: "", from: 1, through: 30, absent: false }));
  const result = generate({ players, settings: { courts: c, rounds: 30 }, seed: 17 });
  const report = verify(result.rounds, players);
  return { people: n, courts: c, rounds: 30, matches: report.totalMatches, seed: 17, ms: result.ms, attempts: result.attempts, refinements: result.refinements, hardViolations: report.hardCount, consecutiveRests: report.consecutiveRests, pairRepeats: report.pairRepeats, playRange: report.playRange, maxRestStreak: report.maxRest };
});
await mkdir("docs", { recursive: true });
await writeFile("docs/benchmarks.json", JSON.stringify({ measuredAt: new Date().toISOString(), environment: `Windows / Node ${process.version} / desktop CPU / not a phone`, rows }, null, 2) + "\n");
console.table(rows);
