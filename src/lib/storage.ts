import { nextPlayerNumber, type Session } from "./model";
import { verify } from "./verify";
export const STORAGE_KEY = "kakerun-pickle-random-v1";
export type Quarantine = { current?: unknown; history?: unknown[]; repairedNumbers?: unknown[] };
export type SavedData = { version: 1; current: Session | null; history: Session[]; quarantine?: Quarantine };
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const int = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === "string");
export function parseSession(v: unknown): Session {
  if (!object(v) || v.version !== 1 || typeof v.id !== "string" || typeof v.title !== "string" || v.title.length > 200 || typeof v.savedAt !== "string" || !Number.isFinite(Date.parse(v.savedAt)) || !object(v.settings) || !int(v.settings.courts, 1, 16) || !int(v.settings.rounds, 1, 30) || !int(v.current, 0, (v.settings.rounds as number) - 1) || !int(v.completed, 0, v.settings.rounds as number) || typeof v.started !== "boolean" || !Array.isArray(v.players) || v.players.length < 4 || v.players.length > 128 || !Array.isArray(v.rounds) || (v.rounds.length !== 0 && v.rounds.length !== v.settings.rounds)) throw new Error("保存データの形式が正しくありません。データをリセットするか、別の履歴を選んでください。");
  for (const p of v.players) {
    if (!object(p) || typeof p.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(p.id) || ["__proto__", "constructor", "prototype"].includes(p.id) || typeof p.number !== "string" || !/^\d{1,4}$/.test(p.number) || Number(p.number) < 1 || typeof p.name !== "string" || p.name.length > 120 || !int(p.from, 1, 30) || !int(p.through, 1, 30) || p.from > p.through || typeof p.absent !== "boolean") throw new Error("保存された参加者データが破損しています。");
  }
  if (new Set(v.players.map(p => p.id)).size !== v.players.length || new Set(v.players.map(p => Number(p.number))).size !== v.players.length) throw new Error("保存された参加者ID・番号が重複しています。");
  for (const r of v.rounds) {
    if (!object(r) || !int(r.number, 1, 30) || !strings(r.eligible) || !strings(r.resting) || !Array.isArray(r.courts) || r.courts.length > 16) throw new Error("保存されたラウンドが破損しています。");
    for (const c of r.courts) if (!object(c) || !int(c.number, 1, 16) || !strings(c.a) || !strings(c.b) || c.a.length !== 2 || c.b.length !== 2) throw new Error("保存されたコート情報が破損しています。");
  }
  const session = v as unknown as Session;
  if (v.generation !== undefined && (!object(v.generation) || !int(v.generation.ms, 0, Number.MAX_SAFE_INTEGER) || !int(v.generation.attempts, 1, 100) || !int(v.generation.seed, 0, 0xffffffff) || (v.generation.refinements !== undefined && !int(v.generation.refinements, 0, 384)))) throw new Error("保存された生成レポートが破損しています。");
  if (verify(session.rounds, session.players, session.completed + (session.started ? 1 : 0)).hardCount || (session.started && session.completed >= session.rounds.length) || (!session.rounds.length && session.completed !== 0)) throw new Error("保存データに割り当て・進行の矛盾があります。");
  return session;
}
export function readData(storage: Pick<Storage, "getItem">): SavedData {
  let raw: string | null;
  try { raw = storage.getItem(STORAGE_KEY); }
  catch { throw new Error("このブラウザでは保存領域を利用できません。ブラウザ設定をご確認ください。"); }
  if (!raw) return { version: 1, current: null, history: [] };
  if (raw.length > 8_000_000) throw new Error("保存データが大きすぎます。別のブラウザで開くか、保存内容をリセットしてください。");
  let data: unknown;
  try { data = JSON.parse(raw); }
  catch { throw new Error("保存されたデータが破損しています。保存データをリセットしてください。"); }
  if (!object(data) || data.version !== 1 || !Array.isArray(data.history) || data.history.length > 20) throw new Error("保存形式を読み込めません。保存データをリセットしてください。");
  const quarantine: Quarantine = object(data.quarantine) ? { ...data.quarantine } : {};
  if (!Array.isArray(quarantine.history)) delete quarantine.history;
  if (!Array.isArray(quarantine.repairedNumbers)) delete quarantine.repairedNumbers;
  const parse = (value: unknown): Session => {
    // Repair the previous auto-numbering bug without changing IDs or assignments.
    if (object(value) && Array.isArray(value.players) && value.players.some(p => object(p) && typeof p.number === "string" && /^\d+$/.test(p.number) && Number.isSafeInteger(Number(p.number)) && Number(p.number) > 9999)) {
      const copy = structuredClone(value);
      const ps = copy.players as Record<string, unknown>[];
      for (const p of ps) if (object(p) && typeof p.number === "string" && /^\d+$/.test(p.number) && Number.isSafeInteger(Number(p.number)) && Number(p.number) > 9999) {
        p.number = nextPlayerNumber(ps.filter(x => object(x) && typeof x.number === "string") as { number: string }[]);
      }
      // Only retain a migration if the complete repaired session passes validation.
      const checked = parseSession(copy);
      quarantine.repairedNumbers = [...(quarantine.repairedNumbers ?? []), value];
      return checked;
    }
    return parseSession(value);
  };
  const history: Session[] = [];
  for (const item of data.history) {
    try { history.push(parse(item)); }
    catch { quarantine.history = [...(quarantine.history ?? []), item]; }
  }
  let current: Session | null = null;
  if (data.current !== null) {
    try { current = parse(data.current); }
    catch { quarantine.current = data.current === undefined ? { missingCurrent: true } : data.current; current = history[0] ?? null; }
  }
  if (!current && !history.length && data.current !== null) throw new Error("現在の表と保存履歴を復元できませんでした。元データを保護しています。必要な場合は書き出してからリセットしてください。");
  return { version: 1, current, history, ...(Object.keys(quarantine).length ? { quarantine } : {}) };
}
export function recoveryMessage(data: SavedData): string {
  const q = data.quarantine;
  if (!q) return "";
  const parts: string[] = [];
  if (q.current !== undefined) parts.push("現在の表に破損があり、正常な履歴から復元しました。");
  if (q.history?.length) parts.push(`破損した履歴${q.history.length}件を別に保管し、正常な表と履歴を読み込みました。`);
  if (q.repairedNumbers?.length) parts.push("以前の自動採番で範囲外になった番号を、空いている1〜9999の番号へ修復しました。試合と参加者の履歴は維持しています。");
  return parts.length ? parts.join("") + " 元のデータもJSON書き出しに含まれます。" : "";
}
export function writeData(storage: Pick<Storage, "setItem">, data: SavedData) {
  try { const raw = JSON.stringify(data); storage.setItem(STORAGE_KEY, raw); return raw; }
  catch { throw new Error("端末に保存できません。保存容量やブラウザ設定をご確認ください。現在の表は画面上に残っています。JSON書き出しで退避できます。"); }
}
