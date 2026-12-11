import test from "node:test";
import assert from "node:assert/strict";
import { readData, writeData, parseSession, recoveryMessage } from "../src/lib/storage";
import { makePlayers, nextPlayerNumber, type Session } from "../src/lib/model";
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

test("自動採番は9999を超えず、空き番号を重複なく使う", () => {
  assert.equal(nextPlayerNumber([{ number: "9999" }, { number: "2" }, { number: "3" }]), "1");
  assert.equal(nextPlayerNumber([{ number: "0001" }, { number: "" }, { number: "-1" }]), "2");
  const full = Array.from({ length: 9999 }, (_, i) => ({ number: String(i + 1) }));
  assert.throws(() => nextPlayerNumber(full), /番号/);
});

test("破損履歴を隔離し、正常な現在表と履歴を保持する", () => {
  const bad = { ...session, players: [] };
  const recovered = readData({ getItem: () => JSON.stringify({ version: 1, current: session, history: [bad, session] }) });
  assert.deepEqual(recovered.current, session); assert.deepEqual(recovered.history, [session]);
  assert.deepEqual(recovered.quarantine?.history, [bad]); assert.match(recoveryMessage(recovered), /破損した履歴1件/);
  let saved = ""; writeData({ setItem: (_, raw) => { saved = raw; } }, recovered);
  assert.deepEqual(readData({ getItem: () => saved }), recovered);
});

test("現在表の破損時は正常な履歴から復元し、破損元を保管する", () => {
  const bad = { ...session, rounds: [{}] };
  const recovered = readData({ getItem: () => JSON.stringify({ version: 1, current: bad, history: [bad, session] }) });
  assert.deepEqual(recovered.current, session); assert.deepEqual(recovered.quarantine?.current, bad);
  assert.match(recoveryMessage(recovered), /正常な履歴から復元/);
});

test("以前の10000番以上を修復してID・試合・進行を維持する", () => {
  const bad = structuredClone(session); bad.players[0].number = "10000"; bad.players[1].number = "10001";
  const recovered = readData({ getItem: () => JSON.stringify({ version: 1, current: bad, history: [] }) });
  assert.deepEqual(recovered.current?.rounds, bad.rounds);
  assert.deepEqual(recovered.current?.players.map(p => p.id), bad.players.map(p => p.id));
  assert.ok(recovered.current!.players.every(p => Number(p.number) >= 1 && Number(p.number) <= 9999));
  assert.equal(new Set(recovered.current!.players.map(p => p.number)).size, bad.players.length);
  assert.equal(recovered.current?.completed, bad.completed);
  assert.deepEqual(recovered.quarantine?.repairedNumbers, [bad]);
});
