import test from "node:test";
import assert from "node:assert/strict";
import { generate } from "../src/lib/generate";
import { compare, verify } from "../src/lib/verify";
import { integer, swap, type Player, type Round } from "../src/lib/model";

const players = (n: number): Player[] => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, number: String(i + 1), name: "", from: 1, through: 30, absent: false }));
const cases = [[4, 1], [5, 1], [6, 1], [7, 1], [8, 1], [9, 1], [10, 2], [12, 2], [16, 2], [17, 2], [20, 3], [24, 3], [32, 4], [40, 5], [64, 8]];
const roundCounts = [1, 5, 10, 12, 13, 20, 30];
const benchmarks: { people: number; courts: number; rounds: number; seed: number; ms: number; rests: number; pairs: number; range: number }[] = [];
for (const [n, c] of cases) for (const r of roundCounts) test(`${n}人/${c}面/${r}R: 3シードで構造・均等化・連続休憩を検証`, () => {
  for (const seed of [17, 103, 999]) {
    const ps = players(n), result = generate({ players: ps, settings: { courts: c, rounds: r }, seed, maxAttempts: 6, maxMs: 1000 });
    const report = verify(result.rounds, ps);
    assert.equal(result.rounds.length, r);
    assert.equal(report.totalMatches, c * r);
    assert.equal(report.hardCount, 0);
    assert.equal(report.duplicateCount, 0);
    assert.ok(report.playRange <= 1, `出場差${report.playRange}`);
    assert.ok(report.restRange <= 1);
    for (const round of result.rounds) {
      assert.equal(round.courts.length, c);
      const assigned = [...round.courts.flatMap(x => [...x.a, ...x.b]), ...round.resting];
      assert.equal(new Set(assigned).size, n);
      assert.ok(round.courts.every(x => x.a.length === 2 && x.b.length === 2));
    }
    if (n <= c * 8) assert.equal(report.consecutiveRests, 0);
    else if (r > 1) {
      assert.equal(report.consecutiveRests, (n - c * 8) * (r - 1), "隣接ラウンドの人数下限に一致");
      assert.ok(report.issues.filter(i => i.kind === "rest").every(i => i.reason === "impossible"));
    }
    for (const s of Object.values(report.stats)) assert.equal(s.plays + s.rests, s.available);
    benchmarks.push({ people: n, courts: c, rounds: r, seed, ms: result.ms, rests: report.consecutiveRests, pairs: report.pairRepeats, range: report.playRange });
  }
});
for (const [n, c, r] of [[4, 1, 3], [5, 1, 5], [6, 1, 5], [8, 1, 6], [8, 2, 7], [12, 2, 6], [16, 2, 12], [64, 8, 30]]) test(`${n}人/${c}面/${r}R: ペア重複0の既知ケース`, () => {
  for (const seed of [17, 103, 999]) {
    const ps = players(n), result = generate({ players: ps, settings: { courts: c, rounds: r }, seed, maxAttempts: 32, maxMs: 3000 });
    const report = verify(result.rounds, ps);
    assert.equal(report.pairRepeats, 0, `seed=${seed}`);
  }
});
test("4人30Rではペア60枠のうち重複54回が最小・対戦履歴を二重計上しない", () => {
  const ps = players(4), result = generate({ players: ps, settings: { courts: 1, rounds: 30 }, seed: 42 });
  const report = verify(result.rounds, ps);
  assert.equal(report.pairRepeats, 60 - 6);
  assert.equal(report.opponentRepeats, 120 - 6);
  for (const s of Object.values(report.stats)) assert.equal(Object.values(s.pairs).reduce((a, b) => a + b, 0), 30);
});
test("途中参加・退出・欠席と進行中を保護して再生成", () => {
  const ps = players(12), first = generate({ players: ps, settings: { courts: 2, rounds: 30 }, seed: 16, maxAttempts: 6 }).rounds;
  const prefix = first.slice(0, 8), protectedJson = JSON.stringify(prefix);
  const nextPlayers = [...ps.map((p, i) => i === 0 ? { ...p, through: 8 } : i === 1 ? { ...p, absent: true } : p), { ...players(1)[0], id: "late", number: "13", from: 9 }];
  const result = generate({ players: nextPlayers, settings: { courts: 2, rounds: 30 }, prefix, seed: 14 });
  assert.equal(JSON.stringify(result.rounds.slice(0, 8)), protectedJson);
  assert.equal(verify(result.rounds, nextPlayers, prefix.length).hardCount, 0);
  for (const r of result.rounds.slice(8)) { assert.ok(!r.eligible.includes("p1") && !r.eligible.includes("p2")); assert.ok(r.eligible.includes("late")); }
  const report = verify(result.rounds, nextPlayers, prefix.length);
  assert.equal(report.stats.late.available, 22);
  assert.equal(report.stats.p1.available, 8);
  assert.equal(report.consecutiveRests, 0);
});
test("コート減少の際に直前の休憩者が出場枠を超えることを数学的に区別", () => {
  const ps = players(16), prefix = generate({ players: ps, settings: { courts: 2, rounds: 1 }, seed: 1 }).rounds;
  const result = generate({ players: ps, settings: { courts: 1, rounds: 5 }, prefix, seed: 2 });
  const report = verify(result.rounds, ps);
  assert.equal(report.hardCount, 0);
  assert.ok(report.issues.some(i => i.kind === "rest" && i.round === 2 && i.reason === "impossible"));
});
test("同じ設定での再生成は高優先度の公平性を悪化させない", () => {
  const ps = players(12), settings = { courts: 2, rounds: 30 };
  const original = generate({ players: ps, settings, seed: 7 }).rounds;
  const result = generate({ players: ps, settings, baseline: original, seed: 14 }).rounds;
  assert.ok(compare(verify(result, ps).objective, verify(original, ps).objective) <= 0);
});
test("手動交換の集計と必須制約の独立検証", () => {
  const ps = players(5), rs = generate({ players: ps, settings: { courts: 1, rounds: 5 }, seed: 7 }).rounds;
  const a = rs[0].courts[0].a[0], b = rs[0].resting[0];
  const changed = [swap(rs[0], a, b), ...rs.slice(1)];
  assert.equal(verify(changed, ps).hardCount, 0);
  assert.equal(verify(changed, ps).stats[b].plays, verify(rs, ps).stats[b].plays + 1);
  const invalid: Round[] = structuredClone(rs); invalid[0].courts[0].a[1] = invalid[0].courts[0].a[0];
  assert.ok(verify(invalid, ps).hardCount > 0);
  assert.throws(() => swap(rs[0], a, "missing"));
  const ineligible = structuredClone(ps); ineligible[0].from = 3;
  assert.ok(verify(rs, ineligible).hardCount > 0, "割り当てとeligibleを一緒に誤っても、参加資格を独立検証する");
});
test("数値は確定時だけ変換し、空欄・小数・負数・範囲外を拒否", () => {
  for (const value of ["", " ", "1.5", "-1", "NaN", "1e1", "31", "0", "１２"]) assert.throws(() => integer(value, "ラウンド数", 1, 30));
  assert.equal(integer("0030", "ラウンド数", 1, 30), 30);
});
test("人数不足は不正表を返さず日本語で拒否", () => {
  const ps = players(5).map(p => ({ ...p, through: 1 }));
  assert.throws(() => generate({ players: ps, settings: { courts: 1, rounds: 5 } }), /ROUND 2/);
});
test.after(async () => {
  const { writeFile } = await import("node:fs/promises");
  await writeFile("tests/benchmark-results.json", JSON.stringify(benchmarks, null, 2));
  const thirty = benchmarks.filter(b => b.rounds === 30);
  console.log(`30R ${thirty.length}件: ${Math.min(...thirty.map(b => b.ms))}〜${Math.max(...thirty.map(b => b.ms))}ms (最大6候補)`);
});
