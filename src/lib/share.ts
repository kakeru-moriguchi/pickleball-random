import type { Session } from "./model";
import { parseSession, readData, STORAGE_KEY } from "./storage";
import { readFencedSnapshot, writeFencedData } from "./storageFence";

export const MAX_SHARE_LENGTH = 24000;
export const MAX_SHARE_BYTES = 160000;
const invalid = "共有リンクを読み込めません。リンクが途中で切れていないか確認し、作成者からもう一度受け取ってください。";
const tooLarge = "共有リンクに含めるデータが大きすぎます。参加者名・タイトルを短くするか、PDF・印刷で共有してください。";

async function readBounded(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error(tooLarge); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

export async function createShareUrl(session: Session, base: string): Promise<string> {
  parseSession(session);
  if (!session.rounds.length) throw new Error("乱数表を生成してから共有リンクを作成してください。");
  if (typeof CompressionStream === "undefined") throw new Error("このブラウザは共有リンクの作成に対応していません。最新のブラウザでお試しください。");
  const indexes = new Map(session.players.map((p, i) => [p.id, i]));
  // Only this table is shared. Local history, original IDs and quarantined data
  // never enter the URL. Array positions retain pair order and court numbers.
  const packed = [1, session.title, new Date().toISOString(), session.settings.courts,
    session.players.map(p => [p.number, p.name, p.from, p.through, p.absent]),
    session.rounds.map(r => [r.courts.map(c => [c.number, ...c.a.map(id => indexes.get(id)), ...c.b.map(id => indexes.get(id))]), r.resting.map(id => indexes.get(id))]),
    session.current, session.completed, session.started];
  const source = new TextEncoder().encode(JSON.stringify(packed));
  if (source.byteLength > MAX_SHARE_BYTES) throw new Error(tooLarge);
  const bytes = await readBounded(new Blob([source]).stream().pipeThrough(new CompressionStream("gzip")), MAX_SHARE_LENGTH);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const token = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const url = new URL(base); url.search = ""; url.hash = `share=1.${token}`;
  if (url.href.length > MAX_SHARE_LENGTH) throw new Error(tooLarge);
  return url.href;
}

export async function readShareHash(hash: string): Promise<Session> {
  if (hash.length > MAX_SHARE_LENGTH || !/^#share=1\.[A-Za-z0-9_-]+$/.test(hash)) throw new Error(invalid);
  if (typeof DecompressionStream === "undefined") throw new Error("このブラウザは共有リンクの表示に対応していません。最新のブラウザでお試しください。");
  try {
    const token = hash.slice("#share=1.".length), binary = atob(token.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    const plain = await readBounded(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")), MAX_SHARE_BYTES);
    const packed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain));
    if (!Array.isArray(packed) || packed.length !== 9 || packed[0] !== 1) throw new Error(invalid);
    const [, title, savedAt, courts, ps, rs, current, completed, started] = packed;
    if (!Array.isArray(ps) || ps.length < 4 || ps.length > 128 || !Array.isArray(rs) || !rs.length || rs.length > 30) throw new Error(invalid);
    const players = ps.map((p, i) => {
      if (!Array.isArray(p) || p.length !== 5) throw new Error(invalid);
      return { id: `shared${i}`, number: p[0], name: p[1], from: p[2], through: p[3], absent: p[4] };
    });
    const id = (i: unknown) => { if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= players.length) throw new Error(invalid); return players[i].id; };
    const rounds = rs.map((r, i) => {
      if (!Array.isArray(r) || r.length !== 2 || !Array.isArray(r[0]) || r[0].length > 16 || !Array.isArray(r[1]) || r[1].length > 128) throw new Error(invalid);
      const courts = r[0].map((c: unknown) => {
        if (!Array.isArray(c) || c.length !== 5) throw new Error(invalid);
        return { number: c[0], a: [id(c[1]), id(c[2])], b: [id(c[3]), id(c[4])] };
      });
      const resting = r[1].map(id);
      return { number: i + 1, courts, resting, eligible: [...courts.flatMap(c => [...c.a, ...c.b]), ...resting] };
    });
    const session = parseSession({ version: 1, id: "shared-table", title, savedAt, settings: { courts, rounds: rounds.length }, players, rounds, current, completed, started });
    if (session.rounds.some(r => r.courts.length > session.settings.courts)) throw new Error(invalid);
    return session;
  } catch { throw new Error(invalid); }
}

// Called only after the viewer explicitly confirms making an editable copy.
// Read, archive and write under the same lock as the editor's auto-save.
export async function saveSharedCopy(session: Session): Promise<void> {
  parseSession(session);
  if (!navigator.locks) throw new Error("このブラウザでは安全に保存できません。最新のブラウザで自分用にコピーしてください。");
  await navigator.locks.request(`${STORAGE_KEY}:write`, async () => {
    const base = await readFencedSnapshot(localStorage);
    const data = readData({ getItem: () => base.raw }), savedAt = new Date().toISOString();
    const history = data.current ? [{ ...data.current, id: crypto.randomUUID(), savedAt }, ...data.history].slice(0, 20) : data.history;
    await writeFencedData(localStorage, { ...data, current: { ...structuredClone(session), id: crypto.randomUUID(), savedAt }, history }, base);
  });
}
