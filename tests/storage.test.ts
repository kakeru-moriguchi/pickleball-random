import test from "node:test";
import assert from "node:assert/strict";
import { readData, writeData, parseSession } from "../src/lib/storage";
import { makePlayers, type Session } from "../src/lib/model";
import { generate } from "../src/lib/generate";
const ps = makePlayers(8);
const session: Session = { version: 1, id: "test", title: "日本語の保存", savedAt: new Date().toISOString(), players: ps, settings: { courts: 1, rounds: 30 }, rounds: generate({ players: ps, settings: { courts: 1, rounds: 30 }, seed: 1, maxAttempts: 3 }).rounds, current: 12, completed: 10, started: true };
test("30R・日本語・進行を保存し同一データを復元", () => {
  let raw = "";
  const storage = { getItem: () => raw || null, setItem: (_: string, s: string) => { raw = s; } };
  const data = { version: 1 as const, current: session, history: [session] };
  writeData(storage, data); assert.deepEqual(readData(storage), data);
  writeData(storage, { ...data, history: [] }); assert.equal(readData(storage).history.length, 0);
});
test("JSON破損・不正な構造・重複ID・重複割り当てを拒否", () => {
  for (const raw of ["{", "null", '{"version":3}', JSON.stringify({ version: 1, current: {}, history: [] })]) assert.throws(() => readData({ getItem: () => raw }));
  const bad = structuredClone(session); bad.players[1].id = bad.players[0].id; assert.throws(() => parseSession(bad));
  const invalid = structuredClone(session); invalid.rounds[0].resting.push(invalid.rounds[0].courts[0].a[0]); assert.throws(() => parseSession(invalid));
  assert.throws(() => parseSession({ ...session, generation: { ms: 10, attempts: { broken: true }, seed: 1 } }));
});
test("容量不足・利用不可を日本語エラーで通知", () => {
  assert.throws(() => writeData({ setItem: () => { throw new Error("quota"); } }, { version: 1, current: session, history: [] }), /保存容量/);
  assert.throws(() => readData({ getItem: () => { throw new Error("denied"); } }), /保存領域/);
});
