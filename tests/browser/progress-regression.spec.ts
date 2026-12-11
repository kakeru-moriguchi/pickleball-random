import { test, expect, type Page } from "@playwright/test";
import { generate } from "../../src/lib/generate";
import { STORAGE_KEY } from "../../src/lib/storage";
import type { Session } from "../../src/lib/model";

const players = Array.from({ length: 8 }, (_, i) => ({ id: `progress${i}`, number: String(i + 1), name: "", from: 1, through: 30, absent: false }));
const settings = { courts: 1, rounds: 5 };
const fixture: Session = { version: 1, id: "progress-regression", title: "進行テスト", savedAt: "2026-12-12T01:00:00.000Z", players, settings, rounds: generate({ players, settings, seed: 1, maxAttempts: 1 }).rounds, current: 0, completed: 0, started: false };
async function seed(page: Page, session = fixture) {
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, { key: STORAGE_KEY, value: JSON.stringify({ version: 1, current: session, history: [] }) });
  await page.goto("/"); await expect(page.getByRole("heading", { name: "今日の試合をつくる", exact: true })).toBeVisible();
}
const saved = (page: Page): Promise<Session> => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current, STORAGE_KEY);
const schedule = (page: Page) => page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click();
async function rapid(page: Page, labels: string[]) {
  await page.evaluate(labels => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
    for (const label of labels) {
      const button = buttons.find(b => b.textContent === label);
      if (!button) throw new Error(`Button missing: ${label}`);
      button.click();
    }
  }, labels);
}
type BlockWindow = Window & { releaseTestSave?: () => void };
async function blockSaving(page: Page) {
  await page.evaluate(key => {
    void navigator.locks.request(`${key}:write`, () => new Promise<void>(resolve => { (window as BlockWindow).releaseTestSave = resolve; }));
  }, STORAGE_KEY);
  await expect.poll(() => page.evaluate(() => !!(window as BlockWindow).releaseTestSave)).toBe(true);
}
async function releaseSaving(page: Page) {
  await page.evaluate(() => { (window as BlockWindow).releaseTestSave!(); delete (window as BlockWindow).releaseTestSave; });
}

test("開始直後の次へで開始状態を失わず、再生成・再読み込み後も進行中の試合を保護する", async ({ page }) => {
  await seed(page); await schedule(page); await rapid(page, ["このラウンドを開始", "次へ"]);
  await expect.poll(async () => ({ started: (await saved(page)).started, current: (await saved(page)).current })).toEqual({ started: true, current: 1 });
  await expect(page.locator(".round-card").first().locator(".participant-button").first()).toBeDisabled();
  await page.getByRole("button", { name: "未実施分を再生成", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect(page.locator(".messages")).toContainText("生成しました");
  const result = await saved(page); expect(result.started).toBe(true); expect(result.rounds[0]).toEqual(fixture.rounds[0]);
  await page.reload(); await schedule(page); await expect(page.locator(".round-card").first().locator(".participant-button").first()).toBeDisabled(); expect((await saved(page)).started).toBe(true);
});

test("保存処理を待たせても開始と次への両方を順番に適用する", async ({ page }) => {
  await seed(page); await schedule(page); await blockSaving(page); await rapid(page, ["このラウンドを開始", "次へ"]);
  expect((await saved(page)).started).toBe(false); expect((await saved(page)).current).toBe(0);
  await releaseSaving(page); await expect.poll(async () => (await saved(page)).current).toBe(1);
  expect((await saved(page)).started).toBe(true); await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
});

test("次へ・前への連打を取りこぼさず、ラウンドの範囲内で移動する", async ({ page }) => {
  await seed(page); await schedule(page); await blockSaving(page); await rapid(page, ["次へ", "次へ", "次へ"]); await releaseSaving(page);
  await expect.poll(async () => (await saved(page)).current).toBe(3);
  await blockSaving(page); await rapid(page, ["前へ", "前へ"]); await releaseSaving(page); await expect.poll(async () => (await saved(page)).current).toBe(1);
  await blockSaving(page); await rapid(page, Array(8).fill("次へ")); await releaseSaving(page); await expect.poll(async () => (await saved(page)).current).toBe(4);
  await expect(page.getByRole("button", { name: "次へ", exact: true })).toBeDisabled(); expect((await saved(page)).rounds).toEqual(fixture.rounds);
});

test("保存待ちの開始・タイトル編集・履歴保存が互いの状態を上書きしない", async ({ page }) => {
  await seed(page); await schedule(page); await blockSaving(page); await page.getByRole("button", { name: "このラウンドを開始", exact: true }).click();
  await page.getByRole("button", { name: "HISTORY 保存履歴", exact: true }).click(); await page.getByRole("textbox", { name: "現在の表のタイトル（任意）", exact: true }).fill("更新したタイトル");
  await page.getByRole("button", { name: "現在の表を履歴に保存", exact: true }).click(); await releaseSaving(page);
  await expect(page.locator(".history-row")).toHaveCount(1);
  const data = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), STORAGE_KEY);
  expect(data.current.started).toBe(true); expect(data.current.title).toBe("更新したタイトル"); expect(data.history[0].started).toBe(true); expect(data.history[0].title).toBe("更新したタイトル");
});

test("完了の保存待ちに次へを押しても終了状態を戻さない", async ({ page }) => {
  await seed(page, { ...fixture, started: true }); await schedule(page); await blockSaving(page);
  await page.getByRole("button", { name: "完了して次へ", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await page.getByRole("button", { name: "次へ", exact: true }).click(); await releaseSaving(page);
  await expect.poll(async () => (await saved(page)).current).toBe(2); const result = await saved(page);
  expect(result.completed).toBe(1); expect(result.started).toBe(false); expect(result.rounds).toEqual(fixture.rounds);
  await expect(page.locator(".round-card").first().locator(".participant-button").first()).toBeDisabled();
});

test("開始を重複操作しても進行を二重に変更しない", async ({ page }) => {
  await seed(page); await schedule(page); await blockSaving(page); await rapid(page, ["このラウンドを開始", "このラウンドを開始", "次へ"]); await releaseSaving(page);
  await expect.poll(async () => (await saved(page)).current).toBe(1); expect((await saved(page)).started).toBe(true); expect((await saved(page)).completed).toBe(0);
});

test("設定の全置換が古い場合は拒否し、直前に保存されたタイトルを保護する", async ({ page }) => {
  await seed(page, { ...fixture, rounds: [] }); await blockSaving(page);
  await page.getByRole("button", { name: "HISTORY 保存履歴", exact: true }).click(); await page.getByRole("textbox", { name: "現在の表のタイトル（任意）", exact: true }).fill("保護するタイトル");
  await page.getByRole("button", { name: "PLAYERS 参加者", exact: true }).click(); await page.getByRole("textbox", { name: "参加者1の番号", exact: true }).fill("99");
  await page.getByRole("button", { name: "参加者設定を反映", exact: true }).click(); await releaseSaving(page);
  await expect(page.locator(".messages [role=alert]")).toContainText("古い内容で上書きしない"); expect((await saved(page)).title).toBe("保護するタイトル"); expect((await saved(page)).players[0].number).toBe("1");
});

test("リセット前に押した遅い操作を新しい練習会に適用しない", async ({ page }) => {
  await seed(page); await blockSaving(page); await page.getByRole("button", { name: "HISTORY 保存履歴", exact: true }).click();
  await page.getByRole("button", { name: "すべてのデータをリセット", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await schedule(page); await page.getByRole("button", { name: "次へ", exact: true }).click(); await releaseSaving(page);
  await expect(page.getByRole("heading", { name: "今日の試合をつくる", exact: true })).toBeVisible(); const result = await saved(page);
  expect(result.id).not.toBe(fixture.id); expect(result.current).toBe(0); expect(result.started).toBe(false); expect(result.rounds).toEqual([]);
});

test("排他保存非対応のメモリ操作でも開始と移動を両立する", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined })); await seed(page); await schedule(page); await rapid(page, ["このラウンドを開始", "次へ"]);
  await expect(page.locator(".current-round strong")).toHaveText("02"); await expect(page.locator(".round-card").first().locator(".participant-button").first()).toBeDisabled();
  expect((await saved(page)).current).toBe(0); expect((await saved(page)).started).toBe(false);
});

test("保存容量不足でも画面内の開始状態を次への操作で戻さない", async ({ page }) => {
  await seed(page); await schedule(page); await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("quota"); }; });
  await rapid(page, ["このラウンドを開始", "次へ"]); await expect(page.locator(".current-round strong")).toHaveText("02");
  await expect(page.locator(".messages [role=alert]")).toContainText("保存容量"); await expect(page.locator(".round-card").first().locator(".participant-button").first()).toBeDisabled(); expect((await saved(page)).current).toBe(0);
});
