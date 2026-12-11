import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createShareUrl, MAX_SHARE_BYTES, MAX_SHARE_LENGTH, readShareHash } from "../src/lib/share";
import { generate } from "../src/lib/generate";
import { makePlayers, type Session } from "../src/lib/model";
import { verify } from "../src/lib/verify";

function fixture(n = 12, c = 2, r = 30): Session {
  const players = makePlayers(n);
  players[0].name = '山田 太郎 & <script>alert("x")</script> 🏓';
  return { version: 1, id: "private-source-id", title: "日曜日の練習 / 日本語 🏳️‍🌈", savedAt: "2026-12-11T01:00:00.000Z", settings: { courts: c, rounds: r }, players, rounds: generate({ players, settings: { courts: c, rounds: r }, seed: 1, maxAttempts: 1 }).rounds, current: Math.min(4, r - 1), completed: Math.min(2, r - 1), started: true };
}
const packedHash = (value: unknown) => `#share=1.${gzipSync(JSON.stringify(value)).toString("base64url")}`;
const relation = (s: Session) => s.rounds.map(r => ({ courts: r.courts.map(c => ({ number: c.number, a: c.a.map(id => s.players.find(p => p.id === id)!.number), b: c.b.map(id => s.players.find(p => p.id === id)!.number) })), rest: r.resting.map(id => s.players.find(p => p.id === id)!.number) }));

test("共有URLは現在の表だけを往復し、名前・全試合・進行を保持する", async () => {
  const original = fixture(), before = structuredClone(original);
  const url = await createShareUrl(original, "https://pickleball.example/?private=secret#old");
  assert.equal(new URL(url).search, ""); assert.ok(url.length < MAX_SHARE_LENGTH);
  const restored = await readShareHash(new URL(url).hash);
  assert.deepEqual(original, before); assert.notEqual(restored.id, original.id);
  assert.deepEqual(restored.players.map(({ id: _id, ...p }) => p), original.players.map(({ id: _id, ...p }) => p));
  assert.deepEqual(relation(restored), relation(original));
  assert.equal(restored.current, original.current); assert.equal(restored.completed, original.completed); assert.equal(restored.started, true); assert.equal(restored.title, original.title);
  assert.equal(verify(restored.rounds, restored.players, 3).pairRepeats, verify(original.rounds, original.players, 3).pairRepeats);
});

for (const [n, c] of [[12, 2], [64, 8], [128, 16]]) test(`${n}人${c}面30Rが全件復元され、リンク上限以内`, async () => {
  const session = fixture(n, c), url = await createShareUrl(session, "https://pickleball-random.vercel.app/");
  const restored = await readShareHash(new URL(url).hash);
  assert.equal(restored.rounds.length, 30); assert.equal(restored.rounds.reduce((n, r) => n + r.courts.length, 0), c * 30);
  assert.equal(verify(restored.rounds, restored.players, 3).hardCount, 0);
  console.log(`share ${n}人${c}面30R: ${url.length}文字`);
});

test("途中参加・退出・欠席と過去の参加資格も復元する", async () => {
  const session = fixture(); session.players[0].from = 4; session.players[1].through = 7; session.players[2].absent = true;
  session.rounds = generate({ players: session.players, settings: session.settings, prefix: session.rounds.slice(0, 3), seed: 5, maxAttempts: 1 }).rounds;
  const result = await readShareHash(new URL(await createShareUrl(session, "https://example.com/")).hash);
  assert.deepEqual(relation(result), relation(session)); assert.equal(verify(result.rounds, result.players, 3).hardCount, 0);
});

test("不正・切れた・未知バージョン・過大な共有リンクを拒否する", async () => {
  const url = await createShareUrl(fixture(), "https://example.com/");
  for (const hash of ["#share", "#share=2.aaaa", "#share=1.%ZZ", "#share=1.aaaa", new URL(url).hash.slice(0, -8), "#share=1." + "a".repeat(MAX_SHARE_LENGTH), packedHash([2, "bad"])]) await assert.rejects(readShareHash(hash), /共有リンク/);
});

test("重複出場・範囲外index・不正なチーム構造を共有で確定しない", async () => {
  const session = fixture(4, 1, 1), packed = [1, "", session.savedAt, 1, session.players.map(p => [p.number, p.name, p.from, p.through, p.absent]), [[[[1, 0, 0, 2, 3]], []]], 0, 0, false];
  await assert.rejects(readShareHash(packedHash(packed)), /共有リンク/);
  const badIndex = structuredClone(packed) as unknown[]; badIndex[5] = [[[[1, 0, 1, 2, 999]], []]]; await assert.rejects(readShareHash(packedHash(badIndex)), /共有リンク/);
  const badShape = structuredClone(packed) as unknown[]; badShape[5] = [[[[1, 0, 1]], []]]; await assert.rejects(readShareHash(packedHash(badShape)), /共有リンク/);
});

test("小さな圧縮データでも展開サイズの上限で停止する", async () => {
  await assert.rejects(readShareHash(packedHash("a".repeat(MAX_SHARE_BYTES + 1))), /共有リンク/);
});

test("未生成の表とリンク長上限を超す名前データは日本語で案内する", async () => {
  const session = fixture(128, 16);
  await assert.rejects(createShareUrl({ ...session, rounds: [], completed: 0, started: false }, "https://example.com/"), /乱数表を生成/);
  let seed = 1;
  session.players.forEach(p => { p.name = Array.from({ length: 120 }, () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return String.fromCharCode(0x4e00 + seed % 20000); }).join(""); });
  await assert.rejects(createShareUrl(session, "https://example.com/"), /大きすぎます/);
});
