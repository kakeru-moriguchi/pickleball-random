import { test, expect, type Page } from "@playwright/test";
import { generate } from "../../src/lib/generate";
import { STORAGE_KEY } from "../../src/lib/storage";
import { verify } from "../../src/lib/verify";
import type { Session } from "../../src/lib/model";
import { mkdir, writeFile } from "node:fs/promises";

const people = Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, name: i === 0 ? "とても長い参加者名のレイアウト検証用サンプル山田太郎" : i === 1 ? "Alexanderthegreat".repeat(7) : i === 2 ? "山田 花子" : "", number: String(i + 1), from: 1, through: 30, absent: false }));
const fixture: Session = { version: 1, id: "ui-fixture", title: "日曜日のピックルボール練習会", savedAt: "2026-12-11T01:00:00.000Z", players: people, settings: { courts: 2, rounds: 30 }, rounds: generate({ players: people, settings: { courts: 2, rounds: 30 }, seed: 17, maxAttempts: 2 }).rounds, current: 0, completed: 0, started: false };
async function navigate(page: Page, label: string) {
  if (await page.getByRole("button", { name: "MENU", exact: true }).isVisible()) await page.getByRole("button", { name: "MENU", exact: true }).click();
  await page.getByRole("button", { name: label, exact: true }).click();
}
async function seeded(page: Page) {
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, { key: STORAGE_KEY, value: JSON.stringify({ version: 1, current: fixture, history: [{ ...fixture, id: "history" }] }) });
  await page.goto("/"); await expect(page.getByRole("heading", { name: "今日の試合をつくる" })).toBeVisible();
}
async function noOverflow(page: Page) {
  const result = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const overflowing = [...document.querySelectorAll<HTMLElement>(".screen-view *")].filter(el => { const b = el.getBoundingClientRect(); return b.width && (b.right > width + 1 || b.left < -1); }).map(el => ({ tag: el.tagName, cls: el.className, text: el.textContent?.slice(0, 40) }));
    return { pageOverflow: document.documentElement.scrollWidth > width + 1, overflowing };
  });
  expect(result).toEqual({ pageOverflow: false, overflowing: [] });
  const badButtons = await page.locator(".screen-view button:visible").evaluateAll(btns => btns.filter(b => b.getBoundingClientRect().height < 44 || b.scrollWidth > b.clientWidth + 2).map(b => b.textContent));
  expect(badButtons).toEqual([]);
}

for (const width of [320, 360, 375, 390, 414, 768, 1024, 1440]) test(`${width}px 全5画面・長い名前・ダイアログのレイアウト`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await seeded(page);
  if (width === 390 || width === 1440) {
    await expect(page.locator(".hero h1 > span").last()).toHaveCSS("opacity", "1");
    await page.screenshot({ path: `test-results/screenshots/${width}-home.png`, fullPage: true });
  }
  for (const [nav, view] of [["SETTINGS 試合設定", "settings"], ["PLAYERS 参加者", "players"], ["MATCH SCHEDULE 組み合わせ表", "schedule"], ["STATISTICS 出場回数・集計", "statistics"], ["HISTORY 保存履歴", "history"]]) {
    await navigate(page, nav); await noOverflow(page);
    if (view === "schedule") await expect(page.locator(".round-card")).toHaveCount(30);
    if (view === "statistics") { await page.locator(".player-stat").first().locator("summary").click(); await noOverflow(page); }
    await page.locator(".content-section .section-heading").first().scrollIntoViewIfNeeded();
    await expect(page.locator(".content-section .section-heading").first()).toHaveCSS("opacity", "1");
    await page.screenshot({ path: `test-results/screenshots/${width}-${view}.png` });
  }
  await page.getByRole("button", { name: "すべてのデータをリセット", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const box = await page.getByRole("dialog").boundingBox(); expect(box!.width).toBeLessThanOrEqual(width);
  expect(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  await page.screenshot({ path: `test-results/screenshots/${width}-dialog.png` });
  await page.getByRole("button", { name: "キャンセル", exact: true }).click();
});

test("数値欄の空欄・先頭ゼロ・不正入力とWorkerで30R生成", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [], requests: string[] = [];
  page.on("pageerror", e => errors.push(e.message)); page.on("request", r => requests.push(r.url()));
  await page.goto("/");
  const count = page.getByRole("textbox", { name: "参加人数 / PLAYERS" });
  await count.fill(""); await expect(count).toHaveValue("");
  await page.getByRole("button", { name: "乱数表を生成する", exact: true }).click(); await expect(page.locator(".messages [role=alert]")).toContainText("整数");
  await count.fill("0012");
  const rounds = page.getByRole("textbox", { name: "ラウンド数 / ROUNDS" });
  for (const val of ["", "-1", "1.5", "31"]) { await rounds.fill(val); await expect(rounds).toHaveValue(val); await page.getByRole("button", { name: "乱数表を生成する", exact: true }).click(); await expect(page.locator(".messages [role=alert]")).toContainText("ラウンド数"); }
  await rounds.fill("30"); await page.getByRole("button", { name: "乱数表を生成する", exact: true }).click();
  await expect(page.locator(".round-card")).toHaveCount(30);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current.rounds.length, STORAGE_KEY)).toBe(30);
  await page.reload(); await navigate(page, "MATCH SCHEDULE 組み合わせ表"); await expect(page.locator(".round-card")).toHaveCount(30);
  await navigate(page, "PLAYERS 参加者");
  const row = page.locator(".player-row").first();
  for (const title of ["参加者1の番号", "参加ラウンド", "最終参加ラウンド"]) {
    const field = row.getByRole("textbox", { name: title, exact: true });
    const original = await field.inputValue(); await field.focus();
    expect(await field.evaluate(el => (el as HTMLInputElement).selectionEnd)).toBe(original.length);
    await expect(field).toHaveAttribute("inputmode", "numeric");
    await field.fill(""); await expect(field).toHaveValue("");
    await page.getByRole("button", { name: "参加者設定を反映", exact: true }).click(); await expect(page.locator(".messages [role=alert]")).toContainText("整数");
    await field.fill(original);
  }
  expect(errors).toEqual([]); expect(requests.filter(url => !url.startsWith("http://127.0.0.1:3100/") && !url.startsWith("blob:"))).toEqual([]);
});

test("開始・終了・途中参加後の再生成で過去ラウンドを保護", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await seeded(page); await navigate(page, "MATCH SCHEDULE 組み合わせ表");
  await page.getByRole("button", { name: "このラウンドを開始", exact: true }).click();
  const before = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current.rounds[0], STORAGE_KEY);
  await expect(page.locator(".round-card").first().getByRole("button", { name: "組み合わせを編集" })).toBeDisabled();
  await page.getByRole("button", { name: "完了して次へ", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await navigate(page, "PLAYERS 参加者"); await page.getByRole("button", { name: "参加者を追加", exact: true }).click();
  const row = page.locator(".player-row").last(); await row.getByRole("textbox", { name: "名前（任意）" }).fill("途中参加者");
  await row.getByRole("textbox", { name: "参加ラウンド", exact: true }).fill("3");
  await page.getByRole("button", { name: "参加者設定を反映", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect(page.getByText(/30ラウンド・60試合を生成しました/)).toBeVisible();
  const after: Session = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current, STORAGE_KEY);
  expect(after.rounds[0]).toEqual(before); expect(after.completed).toBe(1);
  const late = after.players.find(p => p.name === "途中参加者")!;
  expect(after.rounds[1].eligible).not.toContain(late.id); expect(after.rounds[2].eligible).toContain(late.id);
  expect(verify(after.rounds, after.players).consecutiveRests).toBe(0);
});

test("手動の参加者・ペア・コート交換と履歴の保存・削除・復元", async ({ page }) => {
  await seeded(page); await navigate(page, "MATCH SCHEDULE 組み合わせ表");
  for (const mode of ["player", "pair", "court"]) {
    await page.locator(".round-card").first().getByRole("button", { name: "組み合わせを編集" }).click();
    await page.getByLabel("入れ替え単位").selectOption(mode);
    const first = page.getByLabel("入れ替え元"), second = page.getByLabel("入れ替え先");
    const options = await first.locator("option").evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).filter(Boolean));
    await first.selectOption(options[0]); await second.selectOption(options.at(-1)!);
    await page.getByRole("button", { name: "変更を確認" }).click(); await expect(page.getByRole("dialog")).toContainText("変更後の警告");
    await page.getByRole("button", { name: "確認して実行", exact: true }).click();
    const state: Session = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current, STORAGE_KEY);
    expect(verify(state.rounds, state.players).hardCount).toBe(0);
  }
  await navigate(page, "HISTORY 保存履歴"); const n = await page.locator(".history-row").count();
  await page.getByRole("button", { name: "現在の表を履歴に保存", exact: true }).click(); await expect(page.locator(".history-row")).toHaveCount(n + 1);
  await page.locator(".history-row").first().getByRole("button", { name: "削除", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click(); await expect(page.locator(".history-row")).toHaveCount(n);
  await page.locator(".history-row").first().getByRole("button", { name: "復元", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click(); await expect(page.locator(".round-card")).toHaveCount(30);
});

test("保存破損は上書きせずに通知し、リセットで回復", async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "{broken"), STORAGE_KEY);
  await page.goto("/"); await expect(page.locator(".messages [role=alert]")).toContainText("自動保存を停止");
  expect(await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBe("{broken");
  await page.getByRole("button", { name: "保存データをリセット", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).version, STORAGE_KEY)).toBe(1);
});

test("大人数のWorker探索中も画面が応答し、キャンセルできる", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/");
  await page.getByRole("textbox", { name: "参加人数 / PLAYERS" }).fill("128");
  await page.getByRole("textbox", { name: "コート数 / COURTS" }).fill("16");
  await page.getByRole("textbox", { name: "ラウンド数 / ROUNDS" }).fill("30");
  await page.getByRole("button", { name: "乱数表を生成する", exact: true }).click();
  await expect(page.locator(".generation")).toBeVisible();
  const ticks = await page.evaluate(() => new Promise<number>(resolve => { let n = 0; const id = setInterval(() => n++, 5); setTimeout(() => { clearInterval(id); resolve(n); }, 100); }));
  expect(ticks).toBeGreaterThan(3);
  await page.getByRole("button", { name: "生成をキャンセル", exact: true }).click(); await expect(page.locator(".generation")).toHaveCount(0);
  await expect(page.getByText("生成をキャンセルしました。現在の表は保持しています。")).toBeVisible();
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current.rounds.length, STORAGE_KEY)).toBe(0);
});

test("localStorage容量不足を画面に通知しても操作を継続できる", async ({ page }) => {
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException("QuotaExceeded", "QuotaExceededError"); }; });
  await page.goto("/"); await expect(page.locator(".messages [role=alert]")).toContainText("保存容量");
  await page.getByRole("textbox", { name: "参加人数 / PLAYERS" }).fill("");
  await expect(page.getByRole("textbox", { name: "参加人数 / PLAYERS" })).toHaveValue("");
});

test("人数不足のコート削減は確認後に適用し、取消時は表を作らない", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "参加人数 / PLAYERS" }).fill("5");
  await page.getByRole("textbox", { name: "コート数 / COURTS" }).fill("2");
  await page.getByRole("button", { name: "乱数表を生成する", exact: true }).click(); await expect(page.getByRole("dialog")).toContainText("5人のため1面");
  await page.getByRole("button", { name: "キャンセル", exact: true }).click(); expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current.rounds.length, STORAGE_KEY)).toBe(0);
  await page.getByRole("button", { name: "乱数表を生成する", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect(page.locator(".round-card")).toHaveCount(10);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current.rounds.every((r: {courts: unknown[]}) => r.courts.length === 1), STORAGE_KEY)).toBeTruthy();
});

test("終了済みまでラウンド数を減らしても保存データと表示を一致させる", async ({ page }) => {
  await seeded(page); await navigate(page, "MATCH SCHEDULE 組み合わせ表");
  await page.getByRole("button", { name: "このラウンドを開始", exact: true }).click();
  await page.getByRole("button", { name: "完了して次へ", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await navigate(page, "SETTINGS 試合設定"); await page.getByRole("textbox", { name: "ラウンド数 / ROUNDS" }).fill("1");
  await page.getByRole("button", { name: "設定を反映して再生成", exact: true }).click(); await expect(page.getByRole("dialog")).toContainText("未実施ラウンドを減らしますか");
  await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  const state: Session = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current, STORAGE_KEY);
  expect(state.rounds.length).toBe(1); expect(state.settings.rounds).toBe(1); expect(state.completed).toBe(1); expect(state.current).toBe(0);
});

test("A4印刷に30R・日本語名・集計を含み、画面UIを出力しない", async ({ page }) => {
  await seeded(page); await page.emulateMedia({ media: "print" });
  await expect(page.locator(".screen-view")).toBeHidden(); await expect(page.locator(".print-view")).toBeVisible();
  await expect(page.locator(".print-round")).toHaveCount(30);
  expect(await page.locator(".print-round").first().evaluate(el => getComputedStyle(el).breakInside)).toBe("avoid");
  await mkdir("test-results", { recursive: true });
  await page.pdf({ path: "test-results/schedule-a4.pdf", format: "A4", printBackground: true, preferCSSPageSize: true });
  await writeFile("test-results/print-text.txt", await page.locator(".print-view").innerText());
});

test("表示演出は有限で完了し、画面外の操作にもキーボードですぐ到達できる", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await seeded(page);
  await expect.poll(() => page.evaluate(() => document.getAnimations().some(a => a.playState === "running"))).toBe(true);
  expect(await page.evaluate(() => document.getAnimations().some(a => a.effect?.getTiming().iterations === Infinity))).toBe(false);
  await expect(page.locator(".hero h1 > span").last()).toHaveCSS("opacity", "1");
  await expect(page.locator(".court-mark")).toBeVisible();
  await expect(page.locator(".court-mark")).toHaveCSS("opacity", "1");
  expect(await page.locator(".court-mark").evaluate(el => { const r = el.getBoundingClientRect(); return r.width >= 20 && r.height >= 20; })).toBe(true);
  await navigate(page, "MATCH SCHEDULE 組み合わせ表");
  const last = page.locator(".round-card").last(), edit = last.getByRole("button", { name: "組み合わせを編集" });
  await edit.focus(); await expect(edit).toBeFocused(); await expect(last).toHaveCSS("opacity", "1");
  await expect(last).toHaveCSS("transform", "none");
  await expect(page.locator(".round-card")).toHaveCount(30);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("[data-reveal=pending]")).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().filter(a => a.playState === "running").length)).toBe(0);
  await noOverflow(page);
});

test("動きを減らす設定とIntersectionObserver非対応でも全内容が見える", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await seeded(page);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(page.getByRole("button", { name: "設定を反映して再生成" })).toBeVisible();
  await expect(page.locator("[data-reveal=pending]")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => { Object.defineProperty(window, "IntersectionObserver", { value: undefined }); });
  await page.reload(); await navigate(page, "MATCH SCHEDULE 組み合わせ表");
  await expect(page.locator(".round-card")).toHaveCount(30);
  await expect(page.locator(".round-card").last()).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-reveal=pending]")).toHaveCount(0);
});

test.describe("名前をタップして入れ替え", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  const state = (page: Page): Promise<Session> => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current, STORAGE_KEY);

  for (const width of [320, 390]) test(`${width}pxで出場者と休憩者をタップ交換し、取消・集計・再読み込みを確認`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 }); await seeded(page); await navigate(page, "MATCH SCHEDULE 組み合わせ表");
    const before = await state(page), round = page.locator(".round-card").first();
    const a = before.rounds[0].courts[0].a[0], b = before.rounds[0].resting[0];
    const playing = round.locator(`button[data-player-id="${a}"]`), resting = round.locator(`button[data-player-id="${b}"]`);
    await playing.tap(); await expect(playing).toHaveAttribute("aria-pressed", "true");
    await expect(round.locator(".tap-selection")).toContainText("入れ替える相手をタップ");
    expect((await state(page)).rounds).toEqual(before.rounds); await noOverflow(page);
    await round.screenshot({ path: `test-results/screenshots/${width}-tap-selection.png` });
    await resting.tap(); await expect(page.getByRole("dialog")).toContainText("ROUND 01");
    await expect(page.getByRole("dialog")).toContainText("変更後の警告");
    expect(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect((await state(page)).rounds).toEqual(before.rounds);
    await page.getByRole("button", { name: "キャンセル", exact: true }).tap();
    await expect(round.locator('[aria-pressed="true"]')).toHaveCount(0); expect((await state(page)).rounds).toEqual(before.rounds);
    await playing.tap(); await resting.tap(); await page.getByRole("button", { name: "確認して実行", exact: true }).tap();
    const after = await state(page);
    expect(after.rounds[0].courts[0].a[0]).toBe(b); expect(after.rounds[0].resting).toContain(a);
    expect(after.rounds.slice(1)).toEqual(before.rounds.slice(1));
    const priorReport = verify(before.rounds, before.players), nextReport = verify(after.rounds, after.players);
    expect(nextReport.hardCount).toBe(0); expect(nextReport.stats[a].plays).toBe(priorReport.stats[a].plays - 1); expect(nextReport.stats[b].plays).toBe(priorReport.stats[b].plays + 1);
    await expect(round.locator('.rest button').filter({ hasText: before.players.find(p => p.id === a)!.number }).first()).toBeVisible();
    await expect(round.locator('[aria-pressed="true"]')).toHaveCount(0);
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).history[0].rounds, STORAGE_KEY)).toEqual(before.rounds);
    await page.reload(); await navigate(page, "MATCH SCHEDULE 組み合わせ表"); expect((await state(page)).rounds).toEqual(after.rounds);
  });

  test("同じ人の再タップと解除ボタンで取消でき、別ラウンドとは交換しない", async ({ page }) => {
    await seeded(page); await navigate(page, "MATCH SCHEDULE 組み合わせ表"); const before = await state(page);
    const firstRound = page.locator(".round-card").nth(0), nextRound = page.locator(".round-card").nth(1);
    const a = firstRound.locator(".participant-button").first(), b = nextRound.locator(".participant-button").first();
    await a.tap(); await a.tap(); await expect(firstRound.locator(".tap-selection")).toHaveCount(0);
    await a.tap(); await firstRound.getByRole("button", { name: "選択を解除", exact: true }).tap(); await expect(a).toHaveAttribute("aria-pressed", "false");
    await a.tap(); await b.tap(); await expect(a).toHaveAttribute("aria-pressed", "false"); await expect(b).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0); expect((await state(page)).rounds).toEqual(before.rounds);
    await page.getByRole("combobox", { name: "表示ラウンド", exact: true }).selectOption("1"); await expect(b).toHaveAttribute("aria-pressed", "false");
  });

  test("別コートの出場者同士もタップで交換できる", async ({ page }) => {
    await seeded(page); await navigate(page, "MATCH SCHEDULE 組み合わせ表"); const before = await state(page);
    const a = before.rounds[0].courts[0].a[0], b = before.rounds[0].courts[1].b[1], round = page.locator(".round-card").first();
    await round.locator(`button[data-player-id="${a}"]`).tap(); await round.locator(`button[data-player-id="${b}"]`).tap(); await page.getByRole("button", { name: "確認して実行", exact: true }).tap();
    const after = await state(page); expect(after.rounds[0].courts[0].a[0]).toBe(b); expect(after.rounds[0].courts[1].b[1]).toBe(a); expect(after.rounds[0].resting).toEqual(before.rounds[0].resting);
    const checked = verify(after.rounds, after.players); expect(checked.hardCount).toBe(0);
    expect(checked.stats[a].plays).toBe(verify(before.rounds, before.players).stats[a].plays);
  });

  test("開始すると選択を解除し、進行中と終了済みのタップ交換を保護する", async ({ page }) => {
    await seeded(page); await navigate(page, "MATCH SCHEDULE 組み合わせ表"); const before = await state(page), round = page.locator(".round-card").first();
    await round.locator(".participant-button").first().tap(); await page.getByRole("button", { name: "このラウンドを開始", exact: true }).tap();
    await expect(round.locator(".tap-selection")).toHaveCount(0);
    for (const button of await round.locator(".participant-button").all()) await expect(button).toBeDisabled();
    await page.getByRole("button", { name: "完了して次へ", exact: true }).tap(); await page.getByRole("button", { name: "確認して実行", exact: true }).tap();
    expect((await state(page)).rounds[0]).toEqual(before.rounds[0]);
    await expect(round.locator(".participant-button").first()).toBeDisabled(); await expect(page.locator(".round-card").nth(1).locator(".participant-button").first()).toBeEnabled();
  });
});
