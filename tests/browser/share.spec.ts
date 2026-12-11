import { test, expect, type Page } from "@playwright/test";
import { createShareUrl } from "../../src/lib/share";
import { STORAGE_KEY } from "../../src/lib/storage";
import { makePlayers, type Session } from "../../src/lib/model";
import { generate } from "../../src/lib/generate";

const players = makePlayers(12);
players[0].name = "とても長い参加者名のレイアウト確認用サンプル山田太郎";
players[1].name = "Alexanderthegreat".repeat(7);
players[2].name = '<img src=x onerror="window.shareInjected=true">';
const fixture: Session = { version: 1, id: "share-source", title: "日曜日のみんなの練習会", savedAt: "2026-12-11T01:00:00.000Z", players, settings: { courts: 2, rounds: 30 }, rounds: generate({ players, settings: { courts: 2, rounds: 30 }, seed: 17, maxAttempts: 1 }).rounds, current: 4, completed: 2, started: true };
const local = { ...fixture, id: "receiver-table", title: "受信者の大切な表", current: 1, completed: 0, started: false };
const rawLocal = JSON.stringify({ version: 1, current: local, history: [] });
const link = async () => new URL(await createShareUrl(fixture, "http://127.0.0.1:3100/")).hash;
async function seed(page: Page, raw = rawLocal) { await page.addInitScript(({ key, raw }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, raw); }, { key: STORAGE_KEY, raw }); }
const read = (page: Page) => page.evaluate(key => localStorage.getItem(key), STORAGE_KEY);
async function noOverflow(page: Page) {
  const bad = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return { scroll: document.documentElement.scrollWidth > width + 1, elements: [...document.querySelectorAll<HTMLElement>(".screen-view *")].filter(el => { const b = el.getBoundingClientRect(); return b.width && (b.right > width + 1 || b.left < -1); }).map(el => el.className) };
  });
  expect(bad).toEqual({ scroll: false, elements: [] });
  expect(await page.locator(".screen-view button:visible").evaluateAll(bs => bs.filter(b => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height < 44).map(b => b.textContent))).toEqual([]);
}

test("実際に作成・コピーしたリンクを別ブラウザで開き、保存せず全30Rを閲覧する", async ({ page, browser, context }) => {
  await seed(page, JSON.stringify({ version: 1, current: fixture, history: [{ ...fixture, title: "共有に含めない履歴" }] }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/"); await page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click();
  await page.getByRole("button", { name: "共有リンクを作成", exact: true }).click();
  const field = page.getByRole("textbox", { name: "共有リンク", exact: true }); await expect(field).toHaveValue(/#share=1\./);
  const url = await field.inputValue(); await page.getByRole("button", { name: "リンクをコピー", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("コピーしました"); expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("button", { name: "次へ", exact: true }).click();
  const receiver = await browser.newContext();
  try {
    const tab = await receiver.newPage(), requests: string[] = []; tab.on("request", r => requests.push(r.url()));
    await tab.goto(url); await expect(tab.getByRole("heading", { name: fixture.title, exact: true })).toBeVisible();
    await expect(tab.locator(".round-card")).toHaveCount(30); await expect(tab.locator(".current-round strong")).toHaveText("05");
    await expect(tab.locator(".round-card.is-completed")).toHaveCount(2); await expect(tab.locator(".round-card").nth(2)).toContainText("共有時点で進行中");
    await expect(tab.locator(".round-card").first()).toContainText(players[0].name);
    await expect(tab.locator(".shared-view img")).toHaveCount(0); await expect(tab.locator(".participant-button")).toHaveCount(0);
    expect(await read(tab)).toBe(null); await tab.getByRole("button", { name: "次へ", exact: true }).click(); expect(await read(tab)).toBe(null);
    await tab.reload(); await expect(tab.locator(".current-round strong")).toHaveText("05"); expect(await read(tab)).toBe(null);
    expect(requests.filter(u => !u.startsWith("http://127.0.0.1:3100/"))).toEqual([]); expect(requests.some(u => u.includes("#share"))).toBe(false);
  } finally { await receiver.close(); }
});

test("共有の閲覧・取消で既存データは不変、確認したコピーは元表を履歴へ退避する", async ({ page }) => {
  await seed(page); await page.goto("/" + await link());
  await expect(page.getByRole("heading", { name: fixture.title, exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "共有表メニュー" }).getByRole("button", { name: /STATISTICS/ }).click(); expect(await read(page)).toBe(rawLocal);
  await page.getByRole("button", { name: "自分用にコピー", exact: true }).click(); await page.getByRole("button", { name: "キャンセル", exact: true }).click(); expect(await read(page)).toBe(rawLocal);
  await page.getByRole("button", { name: "自分用にコピー", exact: true }).click(); await page.getByRole("button", { name: "確認してコピー", exact: true }).click();
  await expect(page.getByRole("heading", { name: "今日の試合をつくる", exact: true })).toBeVisible(); expect(new URL(page.url()).hash).toBe("");
  const data = JSON.parse((await read(page))!); expect(data.current.title).toBe(fixture.title); expect(data.current.completed).toBe(2); expect(data.current.started).toBe(true); expect(data.current.rounds.length).toBe(30);
  expect(data.history.length).toBe(1); expect(data.history[0].title).toBe(local.title); expect(data.history[0].rounds).toEqual(local.rounds);
  await page.reload(); await page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click(); await expect(page.locator(".round-card")).toHaveCount(30);
  await expect(page.locator(".round-card").nth(3).locator(".participant-button").first()).toBeEnabled();
});

test("切れたリンクでも保存内容を上書きせず、自分のアプリへ戻れる", async ({ page }) => {
  await seed(page); await page.goto("/#share=1.broken"); await expect(page.locator(".share-landing").getByRole("alert")).toContainText("共有リンクを読み込めません");
  expect(await read(page)).toBe(rawLocal); await page.getByRole("button", { name: "自分のアプリを開く", exact: true }).click();
  await expect(page.getByRole("heading", { name: "今日の試合をつくる" })).toBeVisible(); expect(await read(page)).toBe(rawLocal);
});

test("共有閲覧はlocalStorage禁止でも動き、コピーの保存失敗は元データを保護する", async ({ page }) => {
  await seed(page); await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("quota"); }; });
  await page.goto("/" + await link()); await expect(page.locator(".round-card")).toHaveCount(30);
  await page.getByRole("button", { name: "自分用にコピー", exact: true }).click(); await page.getByRole("button", { name: "確認してコピー", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("コピーを保存できません"); expect(await read(page)).toBe(rawLocal);
  await page.getByRole("button", { name: "キャンセル", exact: true }).click(); await expect(page.locator(".round-card")).toHaveCount(30);
});

test("コピー先が破損していたら上書きせず説明する", async ({ page }) => {
  await seed(page, "{broken"); await page.goto("/" + await link()); await page.getByRole("button", { name: "自分用にコピー", exact: true }).click();
  await page.getByRole("button", { name: "確認してコピー", exact: true }).click(); await expect(page.getByRole("dialog").getByRole("alert")).toContainText("コピーを保存できません"); expect(await read(page)).toBe("{broken");
});

test("保存領域の読み取り自体が禁止されても共有表は閲覧できる", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get: () => { throw new Error("storage denied"); } }));
  await page.goto("/" + await link()); await expect(page.locator(".round-card")).toHaveCount(30);
  await page.getByRole("button", { name: "自分用にコピー", exact: true }).click(); await page.getByRole("button", { name: "確認してコピー", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("コピーを保存できません");
});

test("排他保存非対応ならコピーせず、共有閲覧を維持する", async ({ page }) => {
  await seed(page); await page.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  await page.goto("/" + await link()); await page.getByRole("button", { name: "自分用にコピー", exact: true }).click(); await page.getByRole("button", { name: "確認してコピー", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("安全に保存できません"); expect(await read(page)).toBe(rawLocal);
});

test("展開機能非対応を説明し、既存データに触れない", async ({ page }) => {
  await seed(page); await page.addInitScript(() => Object.defineProperty(window, "DecompressionStream", { value: undefined }));
  await page.goto("/" + await link()); await expect(page.locator(".share-landing").getByRole("alert")).toContainText("共有リンクの表示に対応していません"); expect(await read(page)).toBe(rawLocal);
});

test("同じタブで別の共有リンクに移動しても表示状態を引き継がず、保存表を保護する", async ({ page }) => {
  await seed(page); await page.goto("/"); await expect(page.getByRole("heading", { name: "今日の試合をつくる" })).toBeVisible();
  await page.goto("/" + await link()); await expect(page.locator(".current-round strong")).toHaveText("05");
  const short = { ...fixture, title: "別の1ラウンド表", settings: { ...fixture.settings, rounds: 1 }, rounds: fixture.rounds.slice(0, 1), current: 0, completed: 0, started: false };
  await page.goto("/" + new URL(await createShareUrl(short, "http://127.0.0.1:3100/")).hash);
  await expect(page.getByRole("heading", { name: short.title, exact: true })).toBeVisible(); await expect(page.locator(".current-round strong")).toHaveText("01"); await expect(page.locator(".round-card")).toHaveCount(1); expect(await read(page)).toBe(rawLocal);
});

test("クリップボード禁止時はリンク欄の手動コピーを案内する", async ({ page }) => {
  await seed(page); await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) } }));
  await page.setViewportSize({ width: 320, height: 900 }); await page.goto("/"); await page.getByRole("button", { name: "MENU", exact: true }).click();
  await page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click(); await page.getByRole("button", { name: "共有リンクを作成", exact: true }).click();
  const field = page.getByRole("textbox", { name: "共有リンク", exact: true }); await expect(field).toHaveValue(/#share=1\./);
  await page.getByRole("button", { name: "リンクをコピー", exact: true }).click(); await expect(page.getByRole("dialog").getByRole("alert")).toContainText("自動コピーできません");
  expect(await page.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await field.evaluate(el => (el as HTMLTextAreaElement).selectionEnd - (el as HTMLTextAreaElement).selectionStart)).toBe((await field.inputValue()).length);
  await page.screenshot({ path: "test-results/screenshots/320-share-link-dialog.png" });
});

test("128人16面30Rの共有を表示・印刷でき、端末に保存しない", async ({ page }) => {
  const ps = makePlayers(128), settings = { courts: 16, rounds: 30 };
  const table: Session = { ...fixture, settings, players: ps, rounds: generate({ players: ps, settings, seed: 2, maxAttempts: 1 }).rounds };
  await page.goto("/" + new URL(await createShareUrl(table, "http://127.0.0.1:3100/")).hash);
  await expect(page.locator(".round-card")).toHaveCount(30); await expect(page.locator(".schedule-list .court")).toHaveCount(480); expect(await read(page)).toBe(null);
  await page.emulateMedia({ media: "print" }); await expect(page.locator(".screen-view")).toBeHidden(); await expect(page.locator(".print-round")).toHaveCount(30);
  await expect(page.locator(".print-view")).toBeVisible(); await expect(page.locator(".print-match")).toHaveCount(480);
});

for (const width of [320, 360, 375, 390, 414, 768, 1024, 1440]) test(`${width}px 共有の組み合わせ・参加者・集計・コピー確認がはみ出さない`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await seed(page); await page.goto("/" + await link());
  await expect(page.locator(".round-card")).toHaveCount(30);
  for (const view of ["MATCH SCHEDULE", "PLAYERS", "STATISTICS"]) {
    await page.getByRole("navigation", { name: "共有表メニュー" }).getByRole("button", { name: new RegExp(view) }).click();
    if (view === "STATISTICS") await page.locator(".player-stat").first().locator("summary").click();
    await noOverflow(page);
    if (view === "MATCH SCHEDULE" && (width === 390 || width === 1440)) {
      await page.screenshot({ path: `test-results/screenshots/${width}-shared-schedule.png` });
      await page.locator(".round-card").first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/screenshots/${width}-shared-matches.png` });
    }
  }
  await page.getByRole("button", { name: "自分用にコピー", exact: true }).click();
  const dialog = page.getByRole("dialog"); await expect(dialog).toBeVisible(); expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(width);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true); expect(await read(page)).toBe(rawLocal);
});
