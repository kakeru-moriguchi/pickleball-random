import { eligibleAt, key, swap, type Court, type Player, type Round, type Settings } from "./model";
import { compare, verify } from "./verify";

export type Request = { players: Player[]; settings: Settings; prefix?: Round[]; seed?: number; maxMs?: number; maxAttempts?: number; baseline?: Round[] };
export type Result = { rounds: Round[]; ms: number; attempts: number; refinements: number; seed: number };
function random(seed: number) { let x = seed >>> 0; return () => { x += 0x6d2b79f5; let t = Math.imul(x ^ x >>> 15, 1 | x); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function shuffle<T>(a: T[], rng: () => number) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
const inc = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
function circleMatching(ids: string[], index: number): [string, string][] {
  const ring = [...ids];
  for (let i = 0; i < index % (ring.length - 1); i++) ring.splice(1, 0, ring.pop()!);
  return Array.from({ length: ring.length / 2 }, (_, i) => [ring[i], ring[ring.length - 1 - i]]);
}

// Exact zero-repeat matching when found within a bounded backtracking tree.
// If the tree is exhausted or bounded, use lexicographic minimum-cost matching plus 2-opt.
function matching(ids: string[], history: Map<string, number>, rng: () => number, deadline: number): [string, string][] {
  let nodes = 0;
  const search = (left: string[]): [string, string][] | null => {
    if (!left.length) return [];
    if (++nodes > 1500 || (nodes % 64 === 0 && performance.now() > deadline)) return null;
    let a = left[0], neighbors: string[] = [];
    let degree = Infinity;
    for (const id of left) {
      const ns = left.filter(b => b !== id && !history.get(key(id, b)));
      if (ns.length < degree) { a = id; neighbors = ns; degree = ns.length; }
      if (!degree) return null;
    }
    for (const b of shuffle(neighbors, rng)) {
      const tail = search(left.filter(id => id !== a && id !== b));
      if (tail) return [[a, b], ...tail];
    }
    return null;
  };
  const exact = search(shuffle(ids, rng));
  if (exact) return exact;
  const cost = (teams: [string, string][]) => [teams.reduce((sum, [a, b]) => sum + ((history.get(key(a, b)) ?? 0) > 0 ? 1 : 0), 0), teams.reduce((sum, [a, b]) => sum + (history.get(key(a, b)) ?? 0) ** 2, 0)];
  const left = shuffle(ids, rng), teams: [string, string][] = [];
  while (left.length) {
    const a = left.pop()!;
    left.sort((b, c) => (history.get(key(a, b)) ?? 0) - (history.get(key(a, c)) ?? 0));
    teams.push([a, left.shift()!]);
  }
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (let i = 0; i < teams.length; i++) for (let j = i + 1; j < teams.length; j++) {
      const [a, b] = teams[i], [c, d] = teams[j];
      let best = [teams[i], teams[j]], score = cost(best);
      for (const alternative of [[[a, c], [b, d]], [[a, d], [b, c]]] as [string, string][][]) {
        const next = cost(alternative);
        if (compare(next, score) < 0) { score = next; best = alternative; improved = true; }
      }
      [teams[i], teams[j]] = best;
    }
    if (!improved) break;
  }
  return teams;
}

export function generate(input: Request, progress?: (attempt: number, total: number) => void): Result {
  const start = performance.now(), seed = input.seed ?? Math.floor(Math.random() * 0xffffffff), rng = random(seed);
  const { players, settings } = input;
  const prefix = structuredClone(input.prefix ?? []);
  if (!Number.isInteger(settings.rounds) || settings.rounds < 1 || settings.rounds > 30 || !Number.isInteger(settings.courts) || settings.courts < 1 || settings.courts > 16) throw new Error("ラウンド数は1〜30、コート数は1〜16で指定してください。");
  if (players.length < 4 || players.length > 128 || new Set(players.map(p => p.id)).size !== players.length) throw new Error("参加者は重複のない4〜128人で設定してください。");
  if (prefix.length > settings.rounds || verify(prefix, players, prefix.length).hardCount) throw new Error("保護する過去ラウンドのデータを確認してください。");
  for (let r = prefix.length + 1; r <= settings.rounds; r++) if (players.filter(p => eligibleAt(p, r)).length < 4) throw new Error(`ROUND ${r}は参加可能者が4人未満です。参加・退出ラウンドや欠席設定を見直してください。`);
  const deadline = start + Math.max(100, Math.min(input.maxMs ?? 3000, 10000));
  const maxAttempts = Math.max(1, Math.min(input.maxAttempts ?? 32, 100));
  let best: Round[] | null = null, bestScore: number[] = [], attempts = 0;
  if (input.baseline?.length === settings.rounds && JSON.stringify(input.baseline.slice(0, prefix.length)) === JSON.stringify(prefix)) {
    const baseline = verify(input.baseline, players, prefix.length);
    const valid = input.baseline.slice(prefix.length).every(r => { const ids = players.filter(p => eligibleAt(p, r.number)).map(p => p.id); return ids.length === r.eligible.length && ids.every(id => r.eligible.includes(id)) && r.courts.length === Math.min(settings.courts, Math.floor(ids.length / 4)); });
    if (!baseline.hardCount && valid) { best = input.baseline; bestScore = baseline.objective; }
  }
  for (let attempt = 0; attempt < maxAttempts && (attempt === 0 || performance.now() < deadline); attempt++) {
    const rounds = structuredClone(prefix), pairHistory = new Map<string, number>(), opponentHistory = new Map<string, number>(), groupHistory = new Map<string, number>();
    const initial = verify(prefix, players, prefix.length).stats;
    const plays = new Map(players.map(p => [p.id, initial[p.id].plays]));
    const targets = new Map(players.map(p => [p.id, initial[p.id].target]));
    const rests = new Map(players.map(p => [p.id, initial[p.id].restStreak]));
    const courtCounts = new Map<string, number>();
    function record(r: Round) {
      for (const c of r.courts) {
        for (const [a, b] of [c.a, c.b]) inc(pairHistory, key(a, b));
        for (const a of c.a) for (const b of c.b) inc(opponentHistory, key(a, b));
        inc(groupHistory, JSON.stringify([...c.a, ...c.b].sort()));
        for (const id of [...c.a, ...c.b]) inc(courtCounts, key(id, String(c.number)));
      }
    }
    prefix.forEach(record);
    const order = shuffle(players.map(p => p.id), rng);
    const fixed = !prefix.length && players.every(p => !p.absent && p.from === 1 && p.through >= settings.rounds);
    for (let r = prefix.length + 1; r <= settings.rounds; r++) {
      const eligible = players.filter(p => eligibleAt(p, r)).map(p => p.id);
      const courtCount = Math.min(settings.courts, Math.floor(eligible.length / 4)), slots = courtCount * 4;
      eligible.forEach(id => targets.set(id, (targets.get(id) ?? 0) + slots / eligible.length));
      let selection: string[];
      if (fixed) {
        // A circular stream of slots proves balance <= 1 and no consecutive rest for N <= 2*slots.
        selection = Array.from({ length: slots }, (_, i) => order[((r - 1) * slots + i) % order.length]);
      } else {
        const previousRest = new Set(rounds.at(-1)?.resting ?? []);
        const forced = eligible.filter(id => previousRest.has(id));
        const ranked = shuffle(eligible, rng).sort((a, b) => {
          const restA = previousRest.has(a) ? 1 : 0, restB = previousRest.has(b) ? 1 : 0;
          return restB - restA || (forced.length > slots ? (rests.get(b) ?? 0) - (rests.get(a) ?? 0) : 0) || ((targets.get(b) ?? 0) - (plays.get(b) ?? 0)) - ((targets.get(a) ?? 0) - (plays.get(a) ?? 0));
        });
        selection = ranked.slice(0, slots);
      }
      // Complete 1-factorization proves no pair repeats until all eligible partners
      // have been used in fully playing rosters and alternating half-rosters.
      const circle = fixed && (players.length === slots || players.length === slots * 2);
      const teams = circle ? circleMatching(selection, Math.floor((r - 1) / (players.length === slots ? 1 : 2))) : matching(selection, pairHistory, rng, deadline);
      let courts: Court[] = [], score: number[] = [];
      for (let trial = 0; trial < 24; trial++) {
        const ts = shuffle(teams, rng);
        const candidate: Court[] = Array.from({ length: courtCount }, (_, i) => ({ number: i + 1, a: ts[2 * i], b: ts[2 * i + 1] }));
        let repeat = 0, concentration = 0, group = 0, courtPenalty = 0;
        candidate.forEach(c => {
          for (const a of c.a) for (const b of c.b) { const n = opponentHistory.get(key(a, b)) ?? 0; repeat += n > 0 ? 1 : 0; concentration += n * n; }
          group += groupHistory.get(JSON.stringify([...c.a, ...c.b].sort())) ?? 0;
          for (const id of [...c.a, ...c.b]) courtPenalty += courtCounts.get(key(id, String(c.number))) ?? 0;
        });
        const next = [repeat, concentration, group, courtPenalty];
        if (!courts.length || compare(next, score) < 0) { courts = candidate; score = next; }
      }
      const selected = new Set(selection);
      const round: Round = { number: r, courts, eligible, resting: eligible.filter(id => !selected.has(id)) };
      rounds.push(round); record(round);
      players.forEach(p => {
        if (selected.has(p.id)) { plays.set(p.id, (plays.get(p.id) ?? 0) + 1); rests.set(p.id, 0); }
        else rests.set(p.id, eligible.includes(p.id) ? (rests.get(p.id) ?? 0) + 1 : 0);
      });
    }
    const report = verify(rounds, players, prefix.length);
    if (!report.hardCount && (!best || compare(report.objective, bestScore) < 0 || (compare(report.objective, bestScore) === 0 && rng() < .5))) { best = rounds; bestScore = report.objective; }
    attempts++; progress?.(attempts, maxAttempts);
  }
  if (!best) throw new Error("探索時間内に必須制約を満たす表が見つかりませんでした。コート数・参加可能ラウンドを見直してください。");
  let refined: Round[] = best;
  let refinements = 0;
  const pairLowerBound = Math.max(0, best.reduce((sum, r) => sum + r.courts.length * 2, 0) - players.length * (players.length - 1) / 2);
  const fixedCircle = !prefix.length && players.every(p => !p.absent && p.from === 1 && p.through >= settings.rounds) && [settings.courts * 4, settings.courts * 8].includes(players.length);
  // A two-round exchange preserves each player's total appearances. Re-check the
  // entire table after every move; never trade a higher priority for pair diversity.
  const limit = Math.min(384, maxAttempts * 12);
  while (!fixedCircle && bestScore[6] > pairLowerBound && refinements < limit && performance.now() < deadline) {
    refinements++;
    const ri = prefix.length + Math.floor(rng() * (refined.length - prefix.length));
    const r = refined[ri];
    if (!r || r.eligible.length < 2) continue;
    const [a, b] = shuffle(r.eligible, rng).slice(0, 2);
    const restA = r.resting.includes(a), restB = r.resting.includes(b);
    if (restA && restB) continue;
    let rj = -1;
    if (restA !== restB) {
      const choices = refined.map((rr, j) => ({ rr, j })).filter(({ rr, j }) => j >= prefix.length && j !== ri && rr.eligible.includes(a) && rr.eligible.includes(b) && rr.resting.includes(a) === restB && rr.resting.includes(b) === restA);
      if (!choices.length) continue;
      rj = choices[Math.floor(rng() * choices.length)].j;
    }
    const candidate: Round[] = refined.map((rr, i) => i === ri || i === rj ? swap(rr, a, b) : rr);
    const report = verify(candidate, players, prefix.length);
    if (!report.hardCount && compare(report.objective, bestScore) < 0) { refined = candidate; bestScore = report.objective; }
  }
  return { rounds: refined, ms: Math.round(performance.now() - start), attempts, refinements, seed };
}
