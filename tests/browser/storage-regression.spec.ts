import { test, expect, type Page } from "@playwright/test";
import { generate } from "../../src/lib/generate";
import { STORAGE_KEY } from "../../src/lib/storage";
import type { Session } from "../../src/lib/model";

const players = Array.from({ length: 4 }, (_, i) => ({ id: `regression${i}`, number: String(i + 1), name: "", from: 1, through: 30, absent: false }));
const original: Session = { version: 1, id: "regression", title: "保存の検証", savedAt: "2026-12-11T01:00:00.000Z", players, settings: { courts: 1, rounds: 3 }, rounds: generate({ players, settings: { courts: 1, rounds: 3 }, seed: 1, maxAttempts: 1 }).rounds, current: 0, completed: 0, started: false };
async function seed(page: Page, current: unknown = original, history: unknown[] = []) {
  await page.addInitScript(({ key, raw }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, raw); }, { key: STORAGE_KEY, raw: JSON.stringify({ version: 1, current, history }) });
  await page.goto("/"); await expect(page.getByRole("heading", { name: "今日の試合をつくる" })).toBeVisible();
}
const saved = (page: Page): Promise<Session> => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).current, STORAGE_KEY);
async function schedule(page: Page) { await page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click(); }
async function narrowWarning(page: Page, kind: string) {
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(page.locator(".messages")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  expect(await page.locator(".messages button").evaluateAll(buttons => buttons.filter(b => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height < 44).map(b => b.textContent))).toEqual([]);
  await page.screenshot({ path: `test-results/screenshots/320-storage-${kind}.png`, fullPage: true });
}
async function complete(page: Page) {
  await page.getByRole("button", { name: "このラウンドを開始", exact: true }).click();
  await page.getByRole("button", { name: "完了して次へ", exact: true }).click();
  await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect.poll(async () => (await saved(page)).completed).toBe(1);
}

test("9999番がいても人数設定と参加者追加で有効な空き番号を使い、復元できる", async ({ page }) => {
  await seed(page, { ...original, rounds: [] });
  await page.getByRole("button", { name: "PLAYERS 参加者", exact: true }).click();
  await page.getByRole("textbox", { name: "参加者1の番号", exact: true }).fill("9999");
  await page.getByRole("button", { name: "参加者設定を反映", exact: true }).click();
  await expect.poll(async () => (await saved(page)).players[0].number).toBe("9999");
  await page.getByRole("button", { name: "SETTINGS 試合設定", exact: true }).click();
  await page.getByRole("textbox", { name: "参加人数 / PLAYERS", exact: true }).fill("5");
  await page.getByRole("button", { name: "乱数表を生成する", exact: true }).click(); await expect(page.locator(".round-card")).toHaveCount(3);
  const first = await saved(page); expect(first.players.map(p => p.number)).toEqual(["9999", "2", "3", "4", "1"]);
  await page.reload(); await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
  await page.getByRole("button", { name: "PLAYERS 参加者", exact: true }).click(); await page.getByRole("button", { name: "参加者を追加", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "参加者6の番号", exact: true })).toHaveValue("5");
  await page.getByRole("button", { name: "参加者設定を反映", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect.poll(async () => (await saved(page)).players.length).toBe(6);
  expect(new Set((await saved(page)).players.map(p => p.number)).size).toBe(6);
});

test("別タブの終了状態を上書きせず、最新を読み込むと編集を再開できる", async ({ page }) => {
  await seed(page); const second = await page.context().newPage(); await second.goto("/"); await schedule(page); await schedule(second);
  await complete(page);
  await expect(second.locator(".messages [role=alert]")).toContainText("別のタブ");
  await expect(second.getByRole("button", { name: "次へ", exact: true })).toBeDisabled();
  await second.getByRole("button", { name: "最新の保存内容を読み込む", exact: true }).click();
  await second.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect(second.locator(".messages [role=alert]")).toHaveCount(0);
  await expect(second.locator(".round-card").first().locator(".participant-button").first()).toBeDisabled();
  await second.getByRole("button", { name: "次へ", exact: true }).click();
  await expect.poll(async () => (await saved(second)).current).toBe(2);
  expect((await saved(second)).completed).toBe(1); expect((await saved(second)).rounds[0]).toEqual(original.rounds[0]);
  await expect(page.locator(".messages [role=alert]")).toContainText("別のタブ");
  await narrowWarning(page, "conflict");
});

test("storageイベントが届かなくても保存直前の比較で古い変更を拒否する", async ({ page }) => {
  await seed(page); const second = await page.context().newPage();
  await second.addInitScript(() => window.addEventListener("storage", event => event.stopImmediatePropagation(), true));
  await second.goto("/"); await schedule(page); await schedule(second); await complete(page);
  await expect(second.getByRole("button", { name: "次へ", exact: true })).toBeEnabled();
  await second.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(second.locator(".messages [role=alert]")).toContainText("別のタブ");
  expect((await saved(second)).completed).toBe(1);
});

test("2タブの同時保存を直列化し、競合した側には通知する", async ({ page, context }) => {
  await context.addInitScript(() => window.addEventListener("storage", event => event.stopImmediatePropagation(), true));
  await seed(page); const second = await context.newPage(); await second.goto("/");
  await page.getByRole("button", { name: "HISTORY 保存履歴", exact: true }).click();
  await second.getByRole("button", { name: "HISTORY 保存履歴", exact: true }).click();
  const firstSave = page.getByRole("button", { name: "現在の表を履歴に保存", exact: true });
  const secondSave = second.getByRole("button", { name: "現在の表を履歴に保存", exact: true });
  await expect(firstSave).toBeEnabled(); await expect(secondSave).toBeEnabled();
  // Dispatch on each document so simultaneous mouse input cannot compete for
  // the browser's foreground tab. Both real React save handlers still run.
  await Promise.all([firstSave.dispatchEvent("click"), secondSave.dispatchEvent("click")]);
  try {
    await expect.poll(async () => await page.locator(".messages [role=alert]").count() + await second.locator(".messages [role=alert]").count()).toBe(1);
  } catch (cause) {
    const diagnostics = await Promise.all([page, second].map(async tab => ({ messages: await tab.locator(".messages").innerText(), rows: await tab.locator(".history-row").count(), saved: await tab.evaluate(key => localStorage.getItem(key), STORAGE_KEY) })));
    throw new Error(`${(cause as Error).message}\nStorage diagnostics: ${JSON.stringify(diagnostics)}`);
  }
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).history.length, STORAGE_KEY)).toBe(1);
});

test("破損履歴を隔離して正常な現在表・履歴を開き、元データも維持する", async ({ page }) => {
  const bad = { ...original, players: [] };
  await seed(page, original, [bad, original]);
  await expect(page.getByRole("textbox", { name: "参加人数 / PLAYERS", exact: true })).toHaveValue("4");
  await expect(page.locator(".messages")).toContainText("破損した履歴1件"); await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
  await page.getByRole("button", { name: "HISTORY 保存履歴", exact: true }).click(); await expect(page.locator(".history-row")).toHaveCount(1);
  const title = page.getByRole("textbox", { name: "現在の表のタイトル（任意）", exact: true });
  await title.fill(""); await title.pressSequentially("復元確認ABCD"); await expect(title).toHaveValue("復元確認ABCD");
  await expect.poll(async () => (await saved(page)).title).toBe("復元確認ABCD");
  const q = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).quarantine, STORAGE_KEY);
  expect(q.history).toEqual([bad]); expect((await saved(page)).rounds).toEqual(original.rounds);
  await page.reload(); await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
  await narrowWarning(page, "recovery");
});

test("現在の表が壊れていても正常な履歴を読み込める", async ({ page }) => {
  await seed(page, { ...original, players: [] }, [original]);
  await expect(page.locator(".messages")).toContainText("正常な履歴から復元");
  await expect(page.getByRole("textbox", { name: "参加人数 / PLAYERS", exact: true })).toHaveValue("4");
  await schedule(page); await expect(page.locator(".round-card")).toHaveCount(3);
});

test("旧版が保存した10000番もID・試合を保って修復できる", async ({ page }) => {
  const broken = structuredClone(original); broken.players[0].number = "10000";
  await seed(page, broken); await expect(page.locator(".messages")).toContainText("番号へ修復");
  await schedule(page); await page.getByRole("button", { name: "このラウンドを開始", exact: true }).click();
  await expect.poll(async () => (await saved(page)).players[0].number).toBe("1");
  expect((await saved(page)).rounds).toEqual(broken.rounds); expect((await saved(page)).players.map(p => p.id)).toEqual(broken.players.map(p => p.id));
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).quarantine.repairedNumbers[0].players[0].number, STORAGE_KEY)).toBe("10000");
  await page.reload(); await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
});

test("排他保存が非対応なら既存データを上書きせず画面で操作できる", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  await seed(page); await expect(page.locator(".messages [role=alert]")).toContainText("自動保存を停止");
  await schedule(page); await page.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(page.locator(".current-round strong")).toHaveText("02"); expect((await saved(page)).current).toBe(0);
});

test("別タブのlocalStorage読み取りが古いままでも保存世代で上書きを拒否する", async ({ page }) => {
  await seed(page); const second = await page.context().newPage();
  const raw = JSON.stringify({ version: 1, current: original, history: [] });
  await second.addInitScript(({ key, raw }) => {
    window.addEventListener("storage", event => event.stopImmediatePropagation(), true);
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) { return name === key ? raw : get.call(this, name); };
  }, { key: STORAGE_KEY, raw });
  await second.goto("/"); await schedule(page); await schedule(second); await complete(page);
  await second.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(second.locator(".messages [role=alert]")).toContainText("別のタブ"); expect((await saved(page)).completed).toBe(1);
});

test("保存世代の領域が使えなくても既存表を読み、警告して保存を停止する", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await seed(page); await expect(page.locator(".messages [role=alert]")).toContainText("競合確認を利用できない");
  await expect(page.getByRole("textbox", { name: "参加人数 / PLAYERS", exact: true })).toHaveValue("4");
  await schedule(page); await page.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(page.locator(".current-round strong")).toHaveText("02"); expect((await saved(page)).current).toBe(0);
});

test("表の保存後に世代確定が中断しても再読み込みで保存済みの表を復旧する", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put; let writes = 0;
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore["put"]>) { if (++writes === 3) throw new Error("commit interrupted"); return put.apply(this, args); };
  });
  await seed(page); await schedule(page); await page.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(page.locator(".messages [role=alert]")).toBeVisible(); expect((await saved(page)).current).toBe(1);
  await page.reload(); await schedule(page); await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
  await expect(page.locator(".current-round strong")).toHaveText("02"); expect((await saved(page)).rounds).toEqual(original.rounds);
});

test("保存本体と世代情報が一致しなくても確認後の全リセットで復旧できる", async ({ page }) => {
  await seed(page);
  await page.evaluate(key => localStorage.setItem(key, "{broken"), STORAGE_KEY);
  await page.reload(); await expect(page.locator(".messages [role=alert]")).toBeVisible();
  await page.getByRole("button", { name: "保存データをリセット", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await expect(page.locator(".messages [role=alert]")).toHaveCount(0); expect((await saved(page)).players.length).toBe(12);
  await page.reload(); await expect(page.locator(".messages [role=alert]")).toHaveCount(0);
});
