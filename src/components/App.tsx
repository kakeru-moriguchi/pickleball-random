"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { eligibleAt, integer, label, makePlayers, nextPlayerNumber, swap, type Player, type Session, type Settings } from "../lib/model";
import { verify, type Issue } from "../lib/verify";
import { useSessionStore } from "./useSessionStore";
import type { Request, Result } from "../lib/generate";
import PrintView from "./PrintView";
import { useMotion } from "./useMotion";
import ParticipantButton from "./ParticipantButton";
import ShareLinkDialog from "./ShareLinkDialog";
import CurrentMatchPreview from "./CurrentMatchPreview";

type View = "settings" | "players" | "schedule" | "statistics" | "history";
type Draft = Omit<Player, "from" | "through"> & { from: string; through: string };
type SessionUpdate = Session | ((current: Session) => Session | null);
const menu: { id: View; en: string; ja: string }[] = [
  { id: "settings", en: "SETTINGS", ja: "試合設定" }, { id: "players", en: "PLAYERS", ja: "参加者" },
  { id: "schedule", en: "MATCH SCHEDULE", ja: "組み合わせ表" }, { id: "statistics", en: "STATISTICS", ja: "出場回数・集計" }, { id: "history", en: "HISTORY", ja: "保存履歴" },
];
const drafts = (ps: Player[]): Draft[] => ps.map(p => ({ ...p, from: String(p.from), through: String(p.through) }));
const initial = (): Session => ({ version: 1, id: crypto.randomUUID(), title: "", savedAt: new Date().toISOString(), players: makePlayers(12), settings: { courts: 2, rounds: 10 }, rounds: [], current: 0, completed: 0, started: false });
const pad = (n: number) => String(n).padStart(2, "0");
function Numeric({ title, ...props }: InputHTMLAttributes<HTMLInputElement> & { title: string }) {
  const parts = title.split(" / ");
  return <label className="field"><span>{parts.length === 2 ? <><span className="label-chunk">{parts[0]}</span><span className="label-chunk"> / {parts[1]}</span></> : title}</span><input {...props} type="text" inputMode="numeric" autoComplete="off" onFocus={e => e.currentTarget.select()} /></label>;
}
function Heading({ en, ja, children }: { en: string; ja: string; children?: ReactNode }) { return <div className="section-heading"><div><p className="eyebrow">{en}</p><h2>{ja}</h2></div>{children}</div>; }
function Dialog({ title, message, onClose }: { title: string; message: ReactNode; onClose: (yes: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className="dialog" onCancel={e => { e.preventDefault(); onClose(false); }} aria-labelledby="dialog-title"><p className="eyebrow">PLEASE CONFIRM</p><h2 id="dialog-title">{title}</h2><div className="dialog-body">{message}</div><div className="actions"><button onClick={() => onClose(false)} autoFocus>キャンセル</button><button className="primary" onClick={() => onClose(true)}>確認して実行</button></div></dialog>;
}

export default function App() {
  const { session, history, loaded, epoch: storeEpoch, storageError, storageConflict, recoveryWarning, update, reload, exportSnapshot } = useSessionStore(initial);
  const draftEpoch = useRef<number | undefined>(undefined);
  const [view, setView] = useState<View>("settings"), [navOpen, setNavOpen] = useState(false);
  const motionRef = useMotion(loaded, view);
  const [count, setCount] = useState("12"), [courts, setCourts] = useState("2"), [rounds, setRounds] = useState("10");
  const [titleDraft, setTitleDraft] = useState("");
  const [roster, setRoster] = useState<Draft[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState({ attempt: 0, total: 32 });
  const worker = useRef<Worker | null>(null);
  const [dialog, setDialog] = useState<{ title: string; message: ReactNode } | null>(null);
  const resolveDialog = useRef<((yes: boolean) => void) | null>(null);
  const [editRound, setEditRound] = useState<number | null>(null), [first, setFirst] = useState(""), [second, setSecond] = useState(""), [swapMode, setSwapMode] = useState("player");
  const [tapSelection, setTapSelection] = useState<{ roundIndex: number; id: string } | null>(null);
  const [issueFilter, setIssueFilter] = useState("all");
  const [sharing, setSharing] = useState<Session | null>(null);
  function syncDraft(s: Session) { setCount(String(s.players.length)); setCourts(String(s.settings.courts)); setRounds(String(s.settings.rounds)); setRoster(drafts(s.players)); setTitleDraft(s.title); }
  useLayoutEffect(() => {
    if (loaded && session && draftEpoch.current !== storeEpoch) { syncDraft(session); draftEpoch.current = storeEpoch; }
  }, [loaded, session, storeEpoch]);
  useEffect(() => {
    if (!storageConflict) return;
    worker.current?.terminate(); worker.current = null; setBusy(false); setTapSelection(null);
    resolveDialog.current?.(false); resolveDialog.current = null; setDialog(null); setSharing(null);
  }, [storageConflict]);
  useEffect(() => () => worker.current?.terminate(), []);
  const report = useMemo(() => session ? verify(session.rounds, session.players, session.completed + (session.started ? 1 : 0)) : null, [session]);
  const playerMap = useMemo(() => new Map(session?.players.map(p => [p.id, p]) ?? []), [session?.players]);
  const name = (id: string) => { const p = playerMap.get(id); return p ? label(p) : "不明な参加者"; };
  const protectedCount = session ? session.completed + (session.started ? 1 : 0) : 0;
  function confirm(title: string, message: ReactNode) { return new Promise<boolean>(resolve => { resolveDialog.current = resolve; setDialog({ title, message }); }); }
  function closeDialog(yes: boolean) { setDialog(null); resolveDialog.current?.(yes); resolveDialog.current = null; }
  const historyEntry = (s: Session) => ({ ...structuredClone(s), id: crypto.randomUUID(), savedAt: new Date().toISOString() });
  async function commit(change: SessionUpdate, archive = false) {
    setTapSelection(null);
    let stale = false;
    const applied = await update(data => {
      const latest = data.current;
      if (!latest || latest.id !== session?.id) return null;
      // Progress/title actions run against the last applied state inside the
      // save lock. A whole-table result must still match the state it used.
      if (typeof change !== "function" && latest !== session) { stale = true; return null; }
      const next = typeof change === "function" ? change(latest) : change;
      if (!next) return null;
      return { ...data, current: { ...next, savedAt: new Date().toISOString() }, history: archive ? [historyEntry(latest), ...data.history].slice(0, 20) : data.history };
    });
    if (stale) setError("操作中に進行状況や設定が更新されました。古い内容で上書きしないよう変更を中止しました。最新の表示を確認し、もう一度操作してください。");
    return applied;
  }
  function snapshot() { return update(data => data.current && data.current.id === session?.id ? { ...data, history: [historyEntry(data.current), ...data.history].slice(0, 20) } : null); }
  function changeView(id: View) { setTapSelection(null); setView(id); setNavOpen(false); setError(""); }
  async function run(ps: Player[], settings: Settings) {
    if (!session || busy) return;
    setError(""); setNotice("");
    if (settings.rounds < protectedCount) { setError(`終了・進行中の${protectedCount}ラウンドより少なく設定できません。`); return; }
    const reductions: string[] = [];
    for (let r = protectedCount + 1; r <= settings.rounds; r++) {
      const n = ps.filter(p => eligibleAt(p, r)).length;
      if (n < 4) { setError(`ROUND ${pad(r)}は参加可能者が${n}人です。4人以上に設定してください。`); return; }
      if (n < settings.courts * 4) reductions.push(`ROUND ${pad(r)}：${n}人のため${Math.floor(n / 4)}面`);
    }
    if (protectedCount >= settings.rounds && session.rounds.length) {
      if (settings.rounds < session.rounds.length) {
        if (!await confirm("未実施ラウンドを減らしますか？", `終了・進行中の${protectedCount}ラウンドを保護し、それ以降の未実施分を除きます。変更前の表は保存履歴に残ります。`)) return;
      }
      const next = { ...session, players: ps, settings, rounds: session.rounds.slice(0, settings.rounds), current: Math.min(session.current, settings.rounds - 1) };
      if (await commit(next, settings.rounds < session.rounds.length)) { syncDraft(next); setNotice("終了・進行中の表を保護し、設定を更新しました。"); } return;
    }
    if ((session.rounds.length || reductions.length) && !await confirm("組み合わせを生成しますか？", <><p>{protectedCount ? `終了・進行中の${protectedCount}ラウンドを保護し、未実施分を生成します。` : "現在の表を置き換えます。変更前の表は保存履歴に残ります。"}</p>{reductions.length > 0 && <><p>人数不足のため、次のラウンドの使用コート数を調整します。</p><ul>{reductions.map(x => <li key={x}>{x}</li>)}</ul></>}</>)) return;
    setBusy(true); setProgress({ attempt: 0, total: 32 });
    try {
      const w = new Worker(new URL("../lib/generator.worker.ts", import.meta.url)); worker.current = w;
      w.onerror = () => { w.terminate(); worker.current = null; setBusy(false); setError("生成処理を起動できませんでした。ページを再読み込みしてください。"); };
      w.onmessage = async (event: MessageEvent<{ type: string; attempt: number; total: number; message: string; result: Result }>) => {
        const data = event.data;
        if (data.type === "progress") { setProgress({ attempt: data.attempt, total: data.total }); return; }
        w.terminate(); worker.current = null; setBusy(false);
        if (data.type === "error") { setError(data.message); return; }
        const result = data.result;
        const checked = verify(result.rounds, ps, protectedCount);
        if (checked.hardCount) { setError("検証で必須制約の違反が見つかりました。表は確定していません。"); return; }
        const next: Session = { ...session, players: ps, settings, rounds: result.rounds, current: Math.min(session.current, settings.rounds - 1), generation: { ms: result.ms, attempts: result.attempts, refinements: result.refinements, seed: result.seed } };
        if (!await commit(next, session.rounds.length > 0)) return;
        syncDraft(next); setView("schedule"); setEditRound(null);
        setNotice(`${settings.rounds}ラウンド・${checked.totalMatches}試合を生成しました。${result.ms.toLocaleString()}ms / ${result.attempts}候補を比較。`);
      };
      const req: Request = { players: ps, settings, prefix: session.rounds.slice(0, protectedCount), baseline: session.rounds, maxMs: 3000, maxAttempts: 32 };
      w.postMessage(req);
    } catch { setBusy(false); setError("このブラウザで生成処理を起動できません。最新のブラウザでお試しください。"); }
  }
  async function applySettings() {
    if (!session) return;
    try {
      const n = integer(count, "参加人数", 4, 128), c = integer(courts, "コート数", 1, 16), r = integer(rounds, "ラウンド数", 1, 30);
      let ps = [...session.players];
      if (n > ps.length && protectedCount >= 30) throw new Error("30ラウンドすべてが終了・進行中です。新しい練習会は履歴保存後にリセットして作成してください。");
      if (n < ps.length) {
        const removed = new Set(ps.slice(n).map(p => p.id));
        if (session.rounds.slice(0, protectedCount).some(round => round.eligible.some(id => removed.has(id)))) throw new Error("過去の履歴がある参加者は人数変更で削除できません。参加者画面で途中退出・欠席を設定してください。");
        ps = ps.slice(0, n);
      }
      while (ps.length < n) { const p = makePlayers(1)[0]; p.number = nextPlayerNumber(ps); p.from = protectedCount + 1; ps.push(p); }
      await run(ps, { courts: c, rounds: r });
    } catch (cause) { setError((cause as Error).message); }
  }
  async function applyRoster() {
    if (!session) return;
    try {
      if (roster.length < 4 || roster.length > 128) throw new Error("参加者は4〜128人で設定してください。");
      const ps = roster.map(p => {
        const number = String(integer(p.number, "参加者番号", 1, 9999));
        const from = integer(p.from, `${number}番の参加ラウンド`, 1, 30), through = integer(p.through, `${number}番の最終参加ラウンド`, 1, 30);
        if (through < from) throw new Error(`${number}番の最終参加ラウンドは、参加ラウンド以降に設定してください。`);
        return { ...p, number, name: p.name.trim(), from, through };
      });
      if (new Set(ps.map(p => p.number)).size !== ps.length) throw new Error("参加者番号が重複しています。それぞれ異なる番号を設定してください。");
      const ids = new Set(ps.map(p => p.id));
      if (session.rounds.slice(0, protectedCount).some(r => r.eligible.some(id => !ids.has(id)))) throw new Error("過去の履歴がある参加者は削除できません。欠席または最終参加ラウンドを設定してください。");
      if (!session.rounds.length) { const next = { ...session, players: ps }; if (await commit(next)) { syncDraft(next); setNotice("参加者を保存しました。試合設定から乱数表を生成できます。"); } return; }
      await run(ps, session.settings);
    } catch (cause) { setError((cause as Error).message); }
  }
  async function removePlayer(id: string) {
    if (!session) return;
    const referenced = session.rounds.slice(0, protectedCount).some(r => r.eligible.includes(id));
    if (!await confirm("参加者を変更しますか？", referenced ? "この参加者には履歴があります。履歴を残して、未実施ラウンドを欠席にします。「参加者設定を反映」で確定します。" : "参加者一覧から削除します。「参加者設定を反映」で確定します。")) return;
    setRoster(ps => referenced ? ps.map(p => p.id === id ? { ...p, absent: true } : p) : ps.filter(p => p.id !== id));
  }
  function tapPlayer(roundIndex: number, id: string) {
    if (!session || busy || dialog || roundIndex < protectedCount || !session.rounds[roundIndex]?.eligible.includes(id)) return;
    setError("");
    setEditRound(null);
    if (!tapSelection || tapSelection.roundIndex !== roundIndex) { setTapSelection({ roundIndex, id }); return; }
    if (tapSelection.id === id) { setTapSelection(null); return; }
    void manualSwap({ index: roundIndex, firstId: tapSelection.id, secondId: id });
  }
  async function manualSwap(tapped?: { index: number; firstId: string; secondId: string }) {
    const index = tapped?.index ?? editRound;
    const firstValue = tapped?.firstId ?? first, secondValue = tapped?.secondId ?? second;
    const mode = tapped ? "player" : swapMode;
    if (!session || index === null || index < protectedCount || busy || dialog) return;
    try {
      let nextRound = session.rounds[index];
      if (firstValue === secondValue || !firstValue || !secondValue) throw new Error("異なる2つの入れ替え対象を選択してください。");
      if (mode === "player") nextRound = swap(nextRound, firstValue, secondValue);
      else {
        const getIds = (value: string) => { const [ci, side] = value.split(":"); const c = nextRound.courts[Number(ci)]; return mode === "court" ? [...c.a, ...c.b] : side === "a" ? c.a : c.b; };
        const a = getIds(firstValue), b = getIds(secondValue);
        for (let i = 0; i < a.length; i++) nextRound = swap(nextRound, a[i], b[i]);
      }
      const nextRounds = session.rounds.map((r, i) => i === index ? nextRound : r), checked = verify(nextRounds, session.players, protectedCount);
      if (checked.hardCount) throw new Error("参加者の重複などの必須制約違反があります。変更は確定できません。");
      const warnings = checked.issues.filter(i => i.kind !== "hard");
      const describe = (value: string) => {
        if (mode === "player") return name(value);
        const [ci, side] = value.split(":"), c = session.rounds[index].courts[Number(ci)];
        return mode === "court" ? `COURT ${c.number}：${[...c.a, ...c.b].map(name).join("・")}` : `COURT ${c.number} ${side.toUpperCase()}：${(side === "a" ? c.a : c.b).map(name).join("・")}`;
      };
      if (!await confirm("手動変更を確定しますか？", <><p>ROUND {pad(index + 1)}の変更と集計を更新します。</p><p>入れ替え元：{describe(firstValue)}<br />入れ替え先：{describe(secondValue)}</p>{warnings.length > 0 ? <><p>変更後の警告（表全体）：連続休憩 {checked.consecutiveRests}回 / ペア重複 {checked.pairRepeats}回 / 対戦相手重複 {checked.opponentRepeats}回 / 同条件の出場回数差 {checked.cohortRange}回</p><ul>{warnings.slice(0, 8).map((i, n) => <li key={n}>{i.ids.map(name).join("・")}：{i.message}</li>)}</ul><p>すべての警告は集計画面で確認できます。</p></> : <p>変更後の表に警告はありません。</p>}</>)) return;
      if (await commit({ ...session, rounds: nextRounds }, true)) { setEditRound(null); setNotice("手動変更を保存し、すべての集計を更新しました。"); }
    } catch (cause) { setError((cause as Error).message); }
    finally { if (tapped) setTapSelection(null); }
  }
  async function resetAll() {
    if (!await confirm("すべてのデータをリセットしますか？", "このアプリの現在の設定・乱数表・保存履歴をこのブラウザから削除します。必要な場合は先にJSONを書き出してください。")) return;
    const s = initial();
    if (await update(() => ({ version: 1, current: s, history: [] }), { reset: true })) {
      setTapSelection(null); syncDraft(s); setView("settings"); setError(""); setNotice("データをリセットしました。");
    }
  }
  function exportJson() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(exportSnapshot(), null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `kakerun-pickle-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!loaded || !session || !report) return <main className="loading"><p className="wordmark">KAKERUN PICKLE</p><p>保存内容を確認しています。</p></main>;
  const currentRound = session.rounds[session.current];
  const draftCourtLimit = /^\d+$/.test(count) ? Math.floor(Number(count) / 4) : null;
  function issueText(issue: Issue) { return `${issue.round ? `ROUND ${pad(issue.round)} / ` : ""}${issue.ids.map(name).join("・")}：${issue.message}`; }

  return <>
    <div className="screen-view" ref={motionRef}>
      <div className="spectrum" aria-hidden="true" />
      <header className="site-header"><button className="brand" onClick={() => changeView("settings")} aria-label="KAKERUN PICKLE 試合設定"><span>KAKERUN</span><span>PICKLE<span className="brand-dot">.</span></span></button><div className="header-note"><span>PICKLEBALL RANDOM MATCH</span><span>ダブルス乱数表メーカー</span></div><button className="menu-toggle" aria-expanded={navOpen} aria-controls="main-nav" onClick={() => setNavOpen(!navOpen)}>{navOpen ? "CLOSE" : "MENU"}<span aria-hidden="true">{navOpen ? "×" : "☰"}</span></button></header>
      <nav id="main-nav" className={navOpen ? "main-nav is-open" : "main-nav"} aria-label="メインメニュー">{menu.map(m => <button key={m.id} aria-current={view === m.id ? "page" : undefined} onClick={() => changeView(m.id)}><span>{m.en}</span><small>{m.ja}</small></button>)}</nav>
      <main>
        <div className={view === "settings" ? "hero" : "hero compact"}><div><p className="eyebrow">A BETTER GAME, TOGETHER.</p><h1><span>FAIR PLAY.</span><span>FRESH PAIRS.</span></h1><p className="hero-caption"><span>組み合わせは、もっと自由に。</span><span>みんなの一球を、公平に。</span></p></div><div className="hero-index"><span>DOUBLES / {pad(session.settings.rounds)} ROUNDS</span><div className="court-mark" aria-hidden="true"><i /><i /><i /><i /></div><span>MAKE EVERY MATCH COUNT.</span></div></div>
        <div className="status-strip"><span>{session.players.length} PLAYERS</span><span>{session.settings.courts} COURTS</span><span>{session.settings.rounds} ROUNDS</span><span>{storageError ? "保存状態を確認" : "端末に自動保存"}</span></div>
        <div className="messages" aria-live="polite">{storageConflict && <div className="message warning" role="alert"><p>別のタブで保存内容が更新されました。古い内容で上書きしないよう、この画面の編集を停止しています。</p><div className="actions"><button onClick={async () => { if (await confirm("最新の保存内容を読み込みますか？", "未反映の入力内容を破棄し、別のタブで保存された最新の表と進行状況を読み込みます。必要な表は先にJSONで退避してください。") && await reload()) { setError(""); setNotice("最新の保存内容を読み込みました。"); setEditRound(null); } }}>最新の保存内容を読み込む</button><button onClick={exportJson}>現在の表をJSONで退避</button></div></div>}{recoveryWarning && <div className="message warning" role="status"><p>{recoveryWarning}</p><div className="actions"><button onClick={exportJson}>元データを含むJSONを書き出す</button></div></div>}{error && <p className="message error" role="alert">{error}</p>}{notice && <p className="message">{notice}</p>}{storageError && <div className="message error" role="alert"><p>{storageError}</p><div className="actions"><button onClick={exportJson}>JSONを書き出す</button><button disabled={busy} onClick={resetAll}>保存データをリセット</button></div></div>}</div>
        <fieldset disabled={storageConflict} className="session-controls">
        {busy && <section className="generation" aria-live="polite" aria-busy="true"><div><p className="eyebrow">GENERATING</p><h2>公平な組み合わせを探索中</h2><p>{progress.attempt} / 最大{progress.total}候補を検証済み。探索時間は約3秒が目安です。</p><small>候補数を表示しています。残り時間の割合ではありません。</small></div><button onClick={() => { worker.current?.terminate(); worker.current = null; setBusy(false); setNotice("生成をキャンセルしました。現在の表は保持しています。"); }}>生成をキャンセル</button></section>}

        {view === "settings" && <section className="content-section"><Heading en="SETTINGS" ja="今日の試合をつくる"><span className="section-note">01 — SET THE SESSION</span></Heading><div className="settings-layout"><div><p className="intro">人数とコート数を決めたら、あとはおまかせ。<br />全ラウンドを通して、出場と休憩のバランスを整えます。</p><form onSubmit={e => { e.preventDefault(); void applySettings(); }}><fieldset disabled={busy}><div className="settings-fields"><Numeric title="参加人数 / PLAYERS" value={count} onChange={e => setCount(e.target.value)} aria-describedby="count-help" /><Numeric title="コート数 / COURTS" value={courts} onChange={e => setCourts(e.target.value)} /><Numeric title="ラウンド数 / ROUNDS" value={rounds} onChange={e => setRounds(e.target.value)} /></div><p id="count-help" className="hint">参加者4〜128人・1〜16面・1〜30ラウンド。1ラウンドは全コートで同時に行う試合です。</p>{draftCourtLimit !== null && /^\d+$/.test(courts) && Number(courts) > draftCourtLimit && <p className="message warning">{count}人で使用できるコートは最大{draftCourtLimit}面です。各ラウンドの人数を確認し、調整内容をご案内します。</p>}<div className="actions"><button className="primary large" type="submit">{session.rounds.length ? "設定を反映して再生成" : "乱数表を生成する"}</button><button type="button" onClick={() => changeView("players")}>参加者名を設定</button></div></fieldset></form></div><aside className="editorial-note"><p className="eyebrow">DESIGNED FOR FAIRNESS</p><h3>一人ひとりに、<br />次の出番を。</h3><ol><li>同じラウンドの重複出場を禁止</li><li>実現可能なら連続休憩を禁止</li><li>出場回数を均等に</li><li>ペアと対戦相手の重複を減らす</li></ol><p>すべての表を生成後に検証します。避けられない重複や探索上の制約も、結果に表示します。</p></aside></div></section>}

        {view === "players" && <section className="content-section"><Heading en="PLAYERS" ja="参加者を整える"><span className="section-note">{roster.length} PLAYERS</span></Heading><p className="intro">名前は空欄でもOK。番号だけでも使えます。最終参加ラウンドの次から退出扱いになり、参加前・退出後は休憩に数えません。</p><p className="hint">終了・進行中の参加資格は当時の記録として保護します。番号・名前を変えても、過去の記録は引き継ぎます。</p><form onSubmit={e => { e.preventDefault(); void applyRoster(); }}><fieldset disabled={busy}><div className="player-list">{roster.map((p, index) => <article className="player-row" key={p.id}><div className="player-identity"><span className="player-index">{pad(index + 1)}</span><Numeric title="番号" aria-label={`参加者${index + 1}の番号`} value={p.number} onChange={e => setRoster(ps => ps.map(x => x.id === p.id ? { ...x, number: e.target.value } : x))} /><label className="field player-name"><span>名前（任意）</span><input value={p.name} maxLength={120} placeholder="番号のみでも利用できます" onChange={e => setRoster(ps => ps.map(x => x.id === p.id ? { ...x, name: e.target.value } : x))} /></label></div><div className="player-availability"><Numeric title="参加ラウンド" value={p.from} onChange={e => setRoster(ps => ps.map(x => x.id === p.id ? { ...x, from: e.target.value } : x))} /><Numeric title="最終参加ラウンド" value={p.through} onChange={e => setRoster(ps => ps.map(x => x.id === p.id ? { ...x, through: e.target.value } : x))} /><label className="checkbox"><input type="checkbox" checked={p.absent} onChange={e => setRoster(ps => ps.map(x => x.id === p.id ? { ...x, absent: e.target.checked } : x))} />欠席</label><button type="button" className="text-button" onClick={() => void removePlayer(p.id)}>削除</button></div></article>)}</div><div className="actions sticky-actions"><button type="button" disabled={roster.length >= 128 || protectedCount >= 30} onClick={() => { const p = makePlayers(1)[0]; setRoster(ps => [...ps, { ...p, number: nextPlayerNumber(ps), from: String(protectedCount + 1), through: "30" }]); }}>参加者を追加</button><button type="submit" className="primary">参加者設定を反映</button><button type="button" onClick={() => { syncDraft(session); setNotice("未反映の参加者編集を取り消しました。"); }}>編集を取り消す</button></div></fieldset></form></section>}

        {view === "schedule" && <section className="content-section"><Heading en="MATCH SCHEDULE" ja="コートで、会いましょう。"><div className="actions"><button disabled={busy || !session.rounds.length} onClick={() => setSharing(structuredClone(session))}>共有リンクを作成</button><button disabled={busy || !session.rounds.length} onClick={() => window.print()}>PDF・印刷</button><button disabled={busy || protectedCount >= session.settings.rounds} onClick={() => void run(session.players, session.settings)}>未実施分を再生成</button></div></Heading>{!currentRound ? <div className="empty"><p>まだ組み合わせ表がありません。</p><button className="primary" onClick={() => changeView("settings")}>試合設定へ</button></div> : <>
          <div className="round-control"><div><p className="eyebrow">{session.current < session.completed ? "COMPLETED" : session.started && session.current === session.completed ? "NOW PLAYING" : "UPCOMING"}</p><p className="current-round">ROUND <strong>{pad(session.current + 1)}</strong><span>/ {pad(session.rounds.length)}</span></p><p className="hint">次のラウンド：{session.current + 1 < session.rounds.length ? `ROUND ${pad(session.current + 2)}` : "最終ラウンドです"} / 終了 {session.completed}ラウンド</p></div><div className="round-buttons"><div className="actions"><button disabled={busy || session.current === 0} onClick={() => commit(s => s.rounds.length && s.current > 0 ? { ...s, current: s.current - 1 } : null)}>前へ</button><label className="field jump"><span className="sr-only">表示ラウンド</span><select aria-label="表示ラウンド" disabled={busy} value={session.current} onChange={e => { const current = Number(e.target.value); void commit(s => Number.isInteger(current) && current >= 0 && current < s.rounds.length ? { ...s, current } : null); }}>{session.rounds.map(r => <option key={r.number} value={r.number - 1}>ROUND {pad(r.number)}</option>)}</select></label><button disabled={busy || session.current === session.rounds.length - 1} onClick={() => commit(s => s.current + 1 < s.rounds.length ? { ...s, current: s.current + 1 } : null)}>次へ</button></div><div className="actions">{session.completed < session.rounds.length && (session.current !== session.completed ? <button disabled={busy} onClick={() => commit(s => s.completed < s.rounds.length ? { ...s, current: s.completed } : null)}>進行ラウンドへ</button> : !session.started ? <button className="primary" disabled={busy} onClick={() => commit(s => !s.started && s.current === session.current && s.completed === session.current && s.completed < s.rounds.length ? { ...s, started: true } : null)}>このラウンドを開始</button> : <button className="primary" disabled={busy} onClick={async () => { if (await confirm("ラウンドを完了しますか？", `ROUND ${pad(session.completed + 1)}を終了済みとして保護します。`)) commit(s => s.started && s.completed === session.completed && s.completed < s.rounds.length ? { ...s, completed: s.completed + 1, current: Math.min(s.completed + 1, s.rounds.length - 1), started: false } : null); }}>完了して次へ</button>)}</div></div></div>
          <CurrentMatchPreview round={currentRound} name={name} />
          <p className="hint" id="tap-swap-help">出場者・休憩者の名前を2人タップすると、同じラウンド内で入れ替えられます。終了・進行中のラウンドは変更できません。</p><div className="schedule-list">{session.rounds.map((r, index) => <article key={r.number} id={`round-${r.number}`} className={`round-card ${session.current === index ? "is-current" : ""} ${index < session.completed ? "is-completed" : ""}`}><div className="round-title"><h3>ROUND {pad(r.number)}</h3><span>{index < session.completed ? "終了済み" : index === session.completed && session.started ? "進行中・保護" : session.current === index ? "表示中" : index === session.current + 1 ? "次のラウンド" : "未実施"}</span><button disabled={busy || index < protectedCount} onClick={() => { setTapSelection(null); setEditRound(editRound === index ? null : index); setFirst(""); setSecond(""); setSwapMode("player"); }}>組み合わせを編集</button></div>{tapSelection?.roundIndex === index && <div className="tap-selection" role="status"><p>選択中：<strong>{name(tapSelection.id)}</strong><span>入れ替える相手をタップしてください。同じ人をもう一度タップすると解除できます。</span></p><button type="button" onClick={() => setTapSelection(null)}>選択を解除</button></div>}<div className="courts">{r.courts.map(c => <div className="court" key={c.number}><p className="court-label">COURT {pad(c.number)}</p><div className="match"><div className="team">{c.a.map(id => <ParticipantButton key={id} id={id} name={name(id)} location={`ROUND ${pad(r.number)}、COURT ${pad(c.number)}、チームA`} selected={tapSelection?.roundIndex === index && tapSelection.id === id} disabled={busy || index < protectedCount} onSelect={() => tapPlayer(index, id)} />)}</div><span className="vs">VS</span><div className="team">{c.b.map(id => <ParticipantButton key={id} id={id} name={name(id)} location={`ROUND ${pad(r.number)}、COURT ${pad(c.number)}、チームB`} selected={tapSelection?.roundIndex === index && tapSelection.id === id} disabled={busy || index < protectedCount} onSelect={() => tapPlayer(index, id)} />)}</div></div></div>)}</div><div className="rest"><span>REST<small>休憩</small></span><div>{r.resting.length ? r.resting.map(id => <ParticipantButton key={id} id={id} name={name(id)} location={`ROUND ${pad(r.number)}、休憩`} selected={tapSelection?.roundIndex === index && tapSelection.id === id} disabled={busy || index < protectedCount} resting onSelect={() => tapPlayer(index, id)} />) : <span>休憩なし</span>}</div></div>
            {editRound === index && <div className="swap-editor"><h4>ROUND {pad(r.number)}を入れ替える</h4><fieldset disabled={busy}><label className="field"><span>入れ替え単位</span><select value={swapMode} onChange={e => { setSwapMode(e.target.value); setFirst(""); setSecond(""); }}><option value="player">参加者（出場・休憩間も可）</option><option value="pair">ペア</option><option value="court">コート全体</option></select></label><div className="swap-fields">{[first, second].map((v, i) => <label className="field" key={i}><span>{i === 0 ? "入れ替え元" : "入れ替え先"}</span><select value={v} onChange={e => i === 0 ? setFirst(e.target.value) : setSecond(e.target.value)}><option value="">選択してください</option>{swapMode === "player" ? r.eligible.map(id => <option key={id} value={id}>{name(id)}{r.resting.includes(id) ? "（休憩）" : ""}</option>) : r.courts.flatMap((c, ci) => swapMode === "court" ? [<option key={ci} value={`${ci}:court`}>COURT {pad(c.number)}</option>] : [<option key={`${ci}:a`} value={`${ci}:a`}>COURT {c.number} A：{c.a.map(name).join("・")}</option>, <option key={`${ci}:b`} value={`${ci}:b`}>COURT {c.number} B：{c.b.map(name).join("・")}</option>])}</select></label>)}</div><div className="actions"><button className="primary" onClick={() => void manualSwap()}>変更を確認</button><button onClick={() => setEditRound(null)}>閉じる</button></div></fieldset></div>}
          </article>)}</div>
        </>}</section>}

        {view === "statistics" && <section className="content-section"><Heading en="GENERATION REPORT" ja="公平さを、確かめる。"><span className="section-note">ACTUAL RESULTS</span></Heading>{!session.rounds.length ? <div className="empty"><p>乱数表を生成すると、ここに検証結果を表示します。</p></div> : <>
          <div className="report-grid">{[{ label: "参加者重複", value: report.duplicateCount, ok: report.hardCount === 0 }, { label: "連続休憩", value: report.consecutiveRests, ok: report.consecutiveRests === 0 }, { label: "ペア重複", value: report.pairRepeats, ok: report.pairRepeats === 0 }, { label: "同条件の出場回数差", value: report.cohortRange, ok: report.cohortRange <= 1 }].map(item => <div className={item.ok ? "report-item" : "report-item warning"} key={item.label}><span>{item.label}</span><strong>{item.value}<small>回</small></strong><span className="result-label">{item.ok ? "達成" : "要確認"}</span></div>)}</div>
          <p className="hint">重複は初回を除いた追加回数です。ペア・対戦相手は順序を区別せず、1関係を1回として集計します。連続休憩は2回目以降の休憩ごとに1回と数えます。出場回数差は参加可能ラウンドが同じ参加者間で評価します。</p>
          {report.pairRepeats > 0 && <p className="message warning">{report.pairImpossible ? `ペア重複0回は数学的に不可能です。${report.pairBoundReason}` : "今回の探索ではペア重複0回を達成できませんでした。参加可能ラウンド・出場均等化・休憩制約の影響を含み、数学的に不可能と証明した結果ではありません。"} 連続休憩と出場均等化を優先しています。</p>}
          <details className="details"><summary>全体集計・生成条件</summary><dl className="metrics">{[["総ラウンド", session.rounds.length], ["総試合", report.totalMatches], ["最大 / 最小出場", `${report.maxPlays} / ${report.minPlays}`], ["出場回数差（全員）", report.playRange], ["最大 / 最小休憩", `${report.maxRests} / ${report.minRests}`], ["休憩回数差（全員）", report.restRange], ["連続休憩した人数", report.restPlayers], ["最大連続休憩", report.maxRest], ["対戦相手重複", report.opponentRepeats], ["同じ4人の試合重複", report.groupRepeats], ["必須制約違反", report.hardCount], ["生成時間", session.generation ? `${session.generation.ms}ms` : "未計測"], ["比較候補", session.generation?.attempts ?? "不明"], ["再現用シード", session.generation?.seed ?? "不明"]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><p className="hint">探索は全体候補最大32件と局所調整最大384回・約3秒。必須制約を検証した後、連続休憩の回数・人数・長さ、同条件の出場差・ばらつき、参加可能ラウンドに対する出場枠の過不足、ペア重複、対戦重複、重複集中、同じ4人、コート偏り、連続出場を辞書式に比較します。低い優先度の改善で高い優先度を悪化させません。最適解の証明は行いません。</p></details>
          <Heading en="PLAYER STATISTICS" ja="一人ずつの記録" /><div className="stats-list">{session.players.map(p => { const s = report.stats[p.id]; return <details className="player-stat" key={p.id}><summary><span className="stat-name">{label(p)}</span><span>出場 <b>{s.plays}</b></span><span>休憩 <b>{s.rests}</b></span><span>出場率 <b>{Math.round(s.rate * 100)}%</b></span></summary><div className="stat-detail"><dl className="metrics"><div><dt>参加可能</dt><dd>{s.available}ラウンド</dd></div><div><dt>最大連続出場</dt><dd>{s.maxPlay}回</dd></div><div><dt>最大連続休憩</dt><dd>{s.maxRest}回</dd></div></dl><h4>ペア履歴</h4><div className="relationship">{Object.entries(s.pairs).map(([id, n]) => <span key={id}>{name(id)} <b>×{n}</b></span>)}{!Object.keys(s.pairs).length && "なし"}</div><h4>対戦相手履歴</h4><div className="relationship">{Object.entries(s.opponents).map(([id, n]) => <span key={id}>{name(id)} <b>×{n}</b></span>)}{!Object.keys(s.opponents).length && "なし"}</div><h4>コート別出場</h4><div className="relationship">{Object.entries(s.courts).map(([c, n]) => <span key={c}>COURT {c} <b>×{n}</b></span>)}</div></div></details>; })}</div>
          <div className="section-heading"><h3>警告と詳細</h3><label className="field"><span className="sr-only">警告の種類</span><select aria-label="警告の種類" value={issueFilter} onChange={e => setIssueFilter(e.target.value)}><option value="all">すべて</option><option value="hard">必須制約</option><option value="rest">連続休憩</option><option value="pair">ペア重複</option><option value="opponent">対戦相手重複</option><option value="balance">出場の偏り</option></select></label></div><div className="issue-list">{report.issues.filter(i => issueFilter === "all" || i.kind === issueFilter).map((i, n) => <p className={`issue ${i.kind === "hard" || i.kind === "rest" ? "warning" : ""}`} key={n}>{issueText(i)}</p>)}{!report.issues.some(i => issueFilter === "all" || i.kind === issueFilter) && <p>該当する警告はありません。</p>}</div>
        </>}</section>}

        {view === "history" && <section className="content-section"><Heading en="HISTORY" ja="今日の続きを、いつでも。"><button disabled={busy} onClick={async () => { if (await snapshot()) setNotice("現在の設定と表を保存履歴に追加しました。"); }}>現在の表を履歴に保存</button></Heading><label className="field session-title"><span>現在の表のタイトル（任意）</span><input disabled={busy} value={titleDraft} maxLength={200} placeholder="例：日曜日の練習会" onChange={e => { const title = e.target.value; setTitleDraft(title); void commit(s => ({ ...s, title })); }} /></label><p className="intro">現在の設定・表・進行は自動保存されます。再生成・手動変更の直前にも履歴を保存します（最新20件）。</p><p className="hint">データはこの端末・ブラウザ内に保存され、別端末とは自動同期されません。ブラウザのデータ削除で失われます。必要に応じてJSONを書き出してください。</p><div className="history-list">{history.map(h => <article className="history-row" key={h.id}><div><h3>{h.title || "ダブルス練習会"}</h3><time dateTime={h.savedAt}>{new Date(h.savedAt).toLocaleString("ja-JP")}</time><p>{h.players.length}人 / {h.settings.courts}面 / {h.rounds.length}ラウンド / {h.completed}終了</p></div><div className="actions"><button disabled={busy} onClick={async () => { if (await confirm("保存履歴を復元しますか？", "現在の編集内容を履歴に退避して、選択した表と進行状況を復元します。")) { if (await commit({ ...structuredClone(h), id: crypto.randomUUID() }, true)) { syncDraft(h); setView(h.rounds.length ? "schedule" : "settings"); setNotice("保存履歴を復元しました。"); } } }}>復元</button><button disabled={busy} onClick={async () => { if (await confirm("履歴を削除しますか？", "この保存履歴1件を削除します。現在表示中の表には影響しません。")) await update(data => ({ ...data, history: data.history.filter(x => x.id !== h.id) })); }}>削除</button></div></article>)}{!history.length && <div className="empty"><p>保存履歴はまだありません。</p></div>}</div><div className="actions"><button onClick={exportJson}>JSONを書き出す</button><button className="danger" disabled={busy} onClick={resetAll}>すべてのデータをリセット</button></div></section>}
        </fieldset>
      </main>
      <footer><div className="footer-brand">KAKERUN PICKLE</div><p>PLAY FAIR. STAY TOGETHER.</p><span>ログイン不要 / データはこのブラウザに保存</span></footer>
    </div>
    {session.rounds.length > 0 && <PrintView session={session} />}
    {dialog && <Dialog {...dialog} onClose={closeDialog} />}
    {sharing && <ShareLinkDialog session={sharing} onClose={() => setSharing(null)} />}
  </>;
}
