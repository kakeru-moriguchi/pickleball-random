import { eligibleAt, key, type Player, type Round } from "./model";

export type Issue = { kind: "hard" | "rest" | "pair" | "opponent" | "balance"; message: string; round?: number; ids: string[]; reason?: "impossible" | "search" };
export type PlayerStats = { id: string; plays: number; rests: number; available: number; rate: number; maxPlay: number; maxRest: number; playStreak: number; restStreak: number; consecutiveRests: number; pairs: Record<string, number>; opponents: Record<string, number>; courts: Record<string, number>; target: number };
const increment = (map: Record<string, number>, k: string) => { map[k] = (map[k] ?? 0) + 1; };
const repeats = (map: Record<string, number>) => Object.values(map).reduce((s, n) => s + Math.max(0, n - 1), 0);
const range = (ns: number[]) => ns.length ? Math.max(...ns) - Math.min(...ns) : 0;
const concentration = (map: Record<string, number>) => Object.values(map).reduce((s, n) => s + Math.max(0, n - 1) ** 2, 0);

// Independent of the generator: reconstruct all assignments, relationships and streaks.
export function verify(rounds: Round[], players: Player[], lockedCount = 0) {
  const issues: Issue[] = [];
  const stats: Record<string, PlayerStats> = Object.fromEntries(players.map(p => [p.id, { id: p.id, plays: 0, rests: 0, available: 0, rate: 0, maxPlay: 0, maxRest: 0, playStreak: 0, restStreak: 0, consecutiveRests: 0, pairs: {}, opponents: {}, courts: {}, target: 0 }]));
  const pairs: Record<string, number> = {}, opponents: Record<string, number> = {}, groups: Record<string, number> = {};
  let duplicateCount = 0;
  for (const [index, r] of rounds.entries()) {
    const fail = (message: string, ids: string[] = []) => issues.push({ kind: "hard", message, round: r.number, ids });
    if (r.number !== index + 1) fail("ラウンド番号が連続していません。");
    if (index >= lockedCount) {
      const expected = players.filter(p => eligibleAt(p, r.number)).map(p => p.id);
      if (expected.length !== r.eligible.length || expected.some(id => !r.eligible.includes(id))) fail("参加前・退出後・欠席者の参加資格に矛盾があります。", r.eligible.filter(id => !expected.includes(id)));
    }
    const playing = r.courts.flatMap(c => [...c.a, ...c.b]);
    const assigned = [...playing, ...r.resting];
    duplicateCount += assigned.length - new Set(assigned).size;
    if (new Set(assigned).size !== assigned.length) fail("同じラウンドに参加者の重複があります。", assigned.filter((id, i) => assigned.indexOf(id) !== i));
    if (new Set(r.eligible).size !== r.eligible.length || assigned.length !== r.eligible.length || assigned.some(id => !r.eligible.includes(id)) || r.eligible.some(id => !assigned.includes(id))) fail("参加可能者の割り当てに過不足があります。");
    if (assigned.some(id => !stats[id])) fail("参加者一覧にないIDがあります。");
    if (!r.courts.length || new Set(r.courts.map(c => c.number)).size !== r.courts.length) fail("コート数・番号を確認してください。");
    if (r.courts.some((c, i) => c.number !== i + 1)) fail("コート番号は1から順番に割り当ててください。");
    const priorRest = new Set(rounds[index - 1]?.resting ?? []);
    const continuingResters = r.eligible.filter(id => priorRest.has(id));
    const impossible = continuingResters.length > playing.length;
    for (const p of players) {
      const s = stats[p.id];
      if (!r.eligible.includes(p.id)) { s.playStreak = 0; s.restStreak = 0; continue; }
      s.available++;
      s.target += playing.length / Math.max(1, r.eligible.length);
      if (playing.includes(p.id)) { s.plays++; s.playStreak++; s.restStreak = 0; s.maxPlay = Math.max(s.maxPlay, s.playStreak); }
      else {
        s.rests++; s.restStreak++; s.playStreak = 0; s.maxRest = Math.max(s.maxRest, s.restStreak);
        if (priorRest.has(p.id)) {
          s.consecutiveRests++;
          issues.push({ kind: "rest", round: r.number, ids: [p.id], reason: impossible ? "impossible" : "search", message: impossible ? `直前の休憩者${continuingResters.length}人に対し出場枠${playing.length}人のため、連続休憩の完全防止は人数条件上不可能です。` : "連続休憩があります。人数条件上の不可能とは判定していません。探索上限または手動変更による結果です。" });
        }
      }
    }
    for (const c of r.courts) {
      if (c.a.length !== 2 || c.b.length !== 2 || c.number < 1 || !Number.isInteger(c.number)) fail("各コートは2人対2人にしてください。");
      const ids = [...c.a, ...c.b];
      increment(groups, JSON.stringify([...ids].sort()));
      ids.forEach(id => { if (stats[id]) increment(stats[id].courts, String(c.number)); });
      for (const [a, b] of [c.a, c.b]) {
        const k = key(a, b);
        if (pairs[k]) issues.push({ kind: "pair", ids: [a, b], round: r.number, message: `同じペアが${pairs[k] + 1}回目です。` });
        increment(pairs, k);
        if (stats[a] && stats[b]) { increment(stats[a].pairs, b); increment(stats[b].pairs, a); }
      }
      for (const a of c.a) for (const b of c.b) {
        const k = key(a, b);
        if (opponents[k]) issues.push({ kind: "opponent", ids: [a, b], round: r.number, message: `同じ相手との対戦が${opponents[k] + 1}回目です。` });
        increment(opponents, k);
        if (stats[a] && stats[b]) { increment(stats[a].opponents, b); increment(stats[b].opponents, a); }
      }
    }
  }
  const values = Object.values(stats).filter(s => s.available);
  values.forEach(s => { s.rate = s.plays / s.available; });
  // Compare players with identical eligibility snapshots, so absence is never counted as rest.
  const cohorts = new Map<string, PlayerStats[]>();
  players.forEach(p => { const k = rounds.map(r => r.eligible.includes(p.id) ? "1" : "0").join(""); const group = cohorts.get(k) ?? []; group.push(stats[p.id]); cohorts.set(k, group); });
  let cohortRange = 0, cohortVariance = 0;
  cohorts.forEach(ss => {
    const spread = range(ss.map(s => s.plays)); cohortRange = Math.max(cohortRange, spread);
    const avg = ss.reduce((sum, s) => sum + s.plays, 0) / ss.length;
    cohortVariance += ss.reduce((sum, s) => sum + (s.plays - avg) ** 2, 0);
    if (spread > 1) issues.push({ kind: "balance", ids: ss.map(s => s.id), message: `同じ参加可能ラウンドの参加者間で出場回数に${spread}回の差があります。` });
  });
  const consecutiveRests = values.reduce((s, v) => s + v.consecutiveRests, 0);
  const restPlayers = values.filter(v => v.consecutiveRests).length;
  const maxRest = Math.max(0, ...values.map(v => v.maxRest));
  const pairRepeats = repeats(pairs), opponentRepeats = repeats(opponents);
  const firstRound = rounds[0];
  const constantRoster = firstRound && rounds.every(r => r.eligible.length === firstRound.eligible.length && r.eligible.every(id => firstRound.eligible.includes(id)) && r.courts.length === firstRound.courts.length);
  let pairCapacity = players.length * (players.length - 1) / 2;
  let pairBoundReason = "必要ペア数が参加者間の全ペア種類数を超えています。";
  if (constantRoster) {
    const n = firstRound.eligible.length, slots = firstRound.courts.length * 4;
    pairCapacity = n * (n - 1) / 2;
    if (n === slots * 2 && consecutiveRests === 0) {
      pairCapacity = slots * (slots - 1);
      pairBoundReason = "連続休憩0回を保つ条件では出場者が2群で交互に出場します。必要ペア数が各群内で組めるペア種類数の合計を超えています。";
    }
  }
  const pairImpossible = rounds.reduce((sum, r) => sum + r.courts.length * 2, 0) > pairCapacity;
  const courtVariance = values.reduce((sum, s) => { const ns = Array.from({ length: Math.max(0, ...rounds.map(r => r.courts.length)) }, (_, i) => s.courts[String(i + 1)] ?? 0); const avg = s.plays / Math.max(1, ns.length); return sum + ns.reduce((v, n) => v + (n - avg) ** 2, 0); }, 0);
  const objective = [consecutiveRests, restPlayers, maxRest, cohortRange, cohortVariance, values.reduce((s, v) => s + (v.plays - v.target) ** 2, 0), pairRepeats, opponentRepeats, concentration(pairs), concentration(opponents), repeats(groups), courtVariance, values.reduce((s, v) => s + v.maxPlay ** 2, 0)];
  return { stats, issues, duplicateCount, hardCount: issues.filter(i => i.kind === "hard").length, consecutiveRests, restPlayers, maxRest, pairRepeats, opponentRepeats, pairImpossible, pairBoundReason, groupRepeats: repeats(groups), cohortRange, playRange: range(values.map(s => s.plays)), restRange: range(values.map(s => s.rests)), maxPlays: Math.max(0, ...values.map(s => s.plays)), minPlays: Math.min(...values.map(s => s.plays), ...(values.length ? [] : [0])), maxRests: Math.max(0, ...values.map(s => s.rests)), minRests: Math.min(...values.map(s => s.rests), ...(values.length ? [] : [0])), totalMatches: rounds.reduce((s, r) => s + r.courts.length, 0), objective };
}
export function compare(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (Math.abs(d) > 0.000001) return d; }
  return 0;
}
