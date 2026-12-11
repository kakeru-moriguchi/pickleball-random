export type Player = { id: string; number: string; name: string; from: number; through: number; absent: boolean };
export type Court = { number: number; a: [string, string]; b: [string, string] };
export type Round = { number: number; courts: Court[]; resting: string[]; eligible: string[] };
export type Settings = { courts: number; rounds: number };
export type Session = {
  version: 1; id: string; title: string; savedAt: string; players: Player[];
  settings: Settings; rounds: Round[]; current: number; completed: number; started: boolean;
  generation?: { ms: number; attempts: number; refinements?: number; seed: number };
};
export const eligibleAt = (p: Player, r: number) => !p.absent && p.from <= r && p.through >= r;
export const key = (a: string, b: string) => JSON.stringify([a, b].sort());
export const label = (p: Player) => p.name.trim() ? `${p.number}\u00a0${p.name.trim()}` : p.number;
export function integer(value: string, title: string, min: number, max: number): number {
  if (!/^\d+$/.test(value.trim())) throw new Error(`${title}は${min}〜${max}の整数を入力してください。空欄・小数・負数は使えません。`);
  const n = Number(value.trim());
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${title}は${min}〜${max}の範囲で入力してください。`);
  return n;
}
export function makePlayers(count: number): Player[] {
  return Array.from({ length: count }, (_, i) => ({ id: crypto.randomUUID(), number: String(i + 1), name: "", from: 1, through: 30, absent: false }));
}
export function nextPlayerNumber(players: { number: string }[]): string {
  const used = new Set(players.filter(p => /^\d+$/.test(p.number)).map(p => Number(p.number)));
  for (let n = 1; n <= 9999; n++) if (!used.has(n)) return String(n);
  throw new Error("使用できる参加者番号がありません。1〜9999の番号を整理してください。");
}
export function swap(round: Round, first: string, second: string): Round {
  if (!round.eligible.includes(first) || !round.eligible.includes(second)) throw new Error("このラウンドに参加可能な2人を選択してください。");
  const replace = (id: string) => id === first ? second : id === second ? first : id;
  return { ...round, courts: round.courts.map(c => ({ ...c, a: c.a.map(replace) as [string, string], b: c.b.map(replace) as [string, string] })), resting: round.resting.map(replace) };
}
