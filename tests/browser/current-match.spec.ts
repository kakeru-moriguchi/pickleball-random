import { test, expect, type Page } from "@playwright/test";
import { generate } from "../../src/lib/generate";
import { createShareUrl } from "../../src/lib/share";
import { label, type Session, type Round } from "../../src/lib/model";
import { STORAGE_KEY } from "../../src/lib/storage";

const players = Array.from({ length: 12 }, (_, i) => ({ id: `current${i}`, number: String(i + 1), name: i === 0 ? "とても長い参加者名の表示確認用サンプル山田太郎" : i === 1 ? "Alexanderthegreat".repeat(7) : "", from: 1, through: 30, absent: false }));
const settings = { courts: 2, rounds: 30 };
const fixture: Session = { version: 1, id: "current-preview", title: "表示中の試合テスト", savedAt: "2026-12-11T01:00:00.000Z", players, settings, rounds: generate({ players, settings, seed: 17, maxAttempts: 1 }).rounds, current: 0, completed: 0, started: false };
const raw = JSON.stringify({ version: 1, current: fixture, history: [] });
const names = new Map(players.map(p => [p.id, label(p)]));
const preview = (page: Page) => page.getByRole("region", { name: "表示中の試合", exact: true });
const stored = (page: Page) => page.evaluate(key => localStorage.getItem(key), STORAGE_KEY);
async function open(page: Page, session = fixture) {
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, { key: STORAGE_KEY, value: JSON.stringify({ version: 1, current: session, history: [] }) });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "今日の試合をつくる", exact: true })).toBeVisible();
  if (await page.getByRole("button", { name: "MENU", exact: true }).isVisible()) await page.getByRole("button", { name: "MENU", exact: true }).click();
  await page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click();
}
async function check(page: Page, r: Round) {
  const panel = preview(page);
  await expect(panel.getByRole("heading", { name: `ROUND ${String(r.number).padStart(2, "0")}`, exact: true })).toBeVisible();
  await expect(panel.locator(".court")).toHaveCount(r.courts.length);
  for (const [i, c] of r.courts.entries()) {
    const court = panel.locator(".court").nth(i);
    await expect(court.locator(".team").nth(0).locator(".player-chip")).toHaveText(c.a.map(id => names.get(id)!));
    await expect(court.locator(".team").nth(1).locator(".player-chip")).toHaveText(c.b.map(id => names.get(id)!));
  }
  if (r.resting.length) await expect(panel.locator(".rest-player")).toHaveText(r.resting.map(id => names.get(id)!));
  else await expect(panel.locator(".rest")).toContainText("休憩なし");
  await expect(page.locator(".schedule-list .round-card")).toHaveCount(fixture.rounds.length);
}

for (const width of [320, 360, 375, 390, 414, 768, 1024, 1440]) for (const shared of [false, true]) test(`${width}px ${shared ? "共有" : "通常"}の表示中の表が切り替わり、全30Rの一覧を維持する`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  if (shared) {
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), { key: STORAGE_KEY, value: raw });
    await page.goto("/" + new URL(await createShareUrl(fixture, "http://127.0.0.1:3100/")).hash);
  } else await open(page);
  await check(page, fixture.rounds[0]);
  const originalList = await page.locator(".schedule-list .round-card .courts").allTextContents();
  await page.getByRole("button", { name: "次へ", exact: true }).click(); await check(page, fixture.rounds[1]);
  await page.getByRole("button", { name: "前へ", exact: true }).click(); await check(page, fixture.rounds[0]);
  await page.getByRole("combobox", { name: "表示ラウンド", exact: true }).selectOption("29"); await check(page, fixture.rounds[29]);
  await expect(page.getByRole("button", { name: "次へ", exact: true })).toBeDisabled();
  expect(await page.locator(".schedule-list .round-card .courts").allTextContents()).toEqual(originalList);
  const data = JSON.parse((await stored(page))!);
  expect(data.current.rounds).toEqual(fixture.rounds); expect(data.current.completed).toBe(0); expect(data.current.started).toBe(false);
  if (shared) expect(await stored(page)).toBe(raw);
  else expect(data.current.current).toBe(29);
  const overflow = await preview(page).evaluate(el => {
    const width = document.documentElement.clientWidth;
    return [...el.querySelectorAll<HTMLElement>("*")].some(node => { const b = node.getBoundingClientRect(); return b.width > 0 && (b.left < -1 || b.right > width + 1); }) || document.documentElement.scrollWidth > width + 1;
  });
  expect(overflow).toBe(false);
  if (width === 390 || width === 1440) {
    await page.getByRole("combobox", { name: "表示ラウンド", exact: true }).selectOption("0");
    await page.locator(".round-control").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/screenshots/${width}-current-match-${shared ? "shared" : "local"}.png` });
    await preview(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/screenshots/${width}-current-match-table-${shared ? "shared" : "local"}.png` });
  }
});

test("完了して次へでも直後に次の表が表示され、前の試合の内容は維持する", async ({ page }) => {
  await open(page, { ...fixture, started: true }); await check(page, fixture.rounds[0]);
  await page.getByRole("button", { name: "完了して次へ", exact: true }).click(); await page.getByRole("button", { name: "確認して実行", exact: true }).click();
  await check(page, fixture.rounds[1]);
  const data = JSON.parse((await stored(page))!); expect(data.current.completed).toBe(1); expect(data.current.rounds).toEqual(fixture.rounds);
  await page.reload(); await page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click(); await check(page, fixture.rounds[1]);
});

test("未生成なら表を出さず、1ラウンド・休憩なしでも正しく表示する", async ({ page }) => {
  const ps = players.slice(0, 4), settings = { courts: 1, rounds: 1 };
  await open(page, { ...fixture, players: ps, settings, rounds: generate({ players: ps, settings, seed: 1, maxAttempts: 1 }).rounds });
  await expect(preview(page)).toBeVisible(); await expect(preview(page).locator(".court")).toHaveCount(1); await expect(preview(page).locator(".rest")).toContainText("休憩なし");
  await expect(page.getByRole("button", { name: "前へ", exact: true })).toBeDisabled(); await expect(page.getByRole("button", { name: "次へ", exact: true })).toBeDisabled();
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ version: 1, current: { ...JSON.parse(localStorage.getItem(key)!).current, rounds: [] }, history: [] })), STORAGE_KEY);
  await page.reload(); await page.getByRole("button", { name: "MATCH SCHEDULE 組み合わせ表", exact: true }).click();
  await expect(preview(page)).toHaveCount(0); await expect(page.getByText("まだ組み合わせ表がありません。", { exact: true })).toBeVisible();
});
