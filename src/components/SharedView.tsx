"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { label, type Session } from "../lib/model";
import { saveSharedCopy } from "../lib/share";
import { verify } from "../lib/verify";
import PrintView from "./PrintView";
import CurrentMatchPreview from "./CurrentMatchPreview";

const pad = (n: number) => String(n).padStart(2, "0");
function CopyDialog({ session, onClose, onCopied }: { session: Session; onClose: () => void; onCopied: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  async function copy() {
    if (busy) return;
    setBusy(true); setError("");
    try { await saveSharedCopy(session); onCopied(); }
    catch (cause) { setError(`コピーを保存できませんでした。${(cause as Error).message}`); setBusy(false); }
  }
  return <dialog ref={ref} className="dialog" aria-labelledby="copy-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
    <p className="eyebrow">MAKE IT YOURS</p><h2 id="copy-title">自分用にコピーしますか？</h2>
    <div className="dialog-body"><p>この進行表を自分のアプリに保存して編集できるようにします。現在の表がある場合は保存履歴に退避します（最新20件）。共有元の表は変更されません。</p>{error && <p className="message error" role="alert">{error}</p>}</div>
    <div className="actions"><button autoFocus disabled={busy} onClick={onClose}>キャンセル</button><button className="primary" disabled={busy} onClick={() => void copy()}>{busy ? "保存しています" : "確認してコピー"}</button></div>
  </dialog>;
}

export default function SharedView({ session, onOpenLocal }: { session: Session; onOpenLocal: () => void }) {
  const [view, setView] = useState<"schedule" | "players" | "statistics">("schedule");
  const [current, setCurrent] = useState(session.current), [copying, setCopying] = useState(false);
  const report = useMemo(() => verify(session.rounds, session.players, session.completed + (session.started ? 1 : 0)), [session]);
  const names = useMemo(() => new Map(session.players.map(p => [p.id, label(p)])), [session.players]);
  const name = (id: string) => names.get(id) ?? "不明な参加者";
  return <>
    <div className="screen-view shared-view"><div className="spectrum" aria-hidden="true" />
      <header className="site-header"><div className="brand"><span>KAKERUN</span><span>PICKLE<span className="brand-dot">.</span></span></div><div className="header-note"><span>SHARED MATCH SCHEDULE</span><span>共有された進行表</span></div></header>
      <main>
        <section className="shared-intro"><p className="eyebrow">SHARED SCHEDULE / READ ONLY</p><h1>{session.title || "みんなの、進行表。"}</h1><p>共有時点：<time dateTime={session.savedAt}>{new Date(session.savedAt).toLocaleString("ja-JP")}</time></p><p className="hint">閲覧専用です。共有後の変更は自動反映されません。この画面を見るだけでは、端末内の表・保存履歴は変わりません。</p><div className="actions"><button className="primary" onClick={() => setCopying(true)}>自分用にコピー</button><button onClick={onOpenLocal}>自分のアプリを開く</button><button onClick={() => window.print()}>PDF・印刷</button></div></section>
        <div className="status-strip"><span>{session.players.length} PLAYERS</span><span>{session.settings.courts} COURTS</span><span>{session.rounds.length} ROUNDS</span><span>共有時点：終了 {session.completed}ラウンド</span></div>
        <nav className="shared-nav actions" aria-label="共有表メニュー">{([{ id: "schedule", en: "MATCH SCHEDULE", ja: "組み合わせ表" }, { id: "players", en: "PLAYERS", ja: "参加者" }, { id: "statistics", en: "STATISTICS", ja: "集計" }] as const).map(item => <button key={item.id} aria-current={view === item.id ? "page" : undefined} onClick={() => setView(item.id)}><span>{item.en}</span><small>{item.ja}</small></button>)}</nav>
        {view === "schedule" && <section className="content-section"><div className="section-heading"><div><p className="eyebrow">MATCH SCHEDULE</p><h2>コートで、会いましょう。</h2></div></div>
          <div className="round-control"><div><p className="eyebrow">{current < session.completed ? "COMPLETED" : session.started && current === session.completed ? "NOW PLAYING AT SHARING" : "UPCOMING AT SHARING"}</p><p className="current-round">ROUND <strong>{pad(current + 1)}</strong><span>/ {pad(session.rounds.length)}</span></p><p className="hint">次のラウンド：{current + 1 < session.rounds.length ? `ROUND ${pad(current + 2)}` : "最終ラウンドです"}</p></div><div className="round-buttons"><div className="actions"><button disabled={current === 0} onClick={() => setCurrent(n => n - 1)}>前へ</button><label className="field jump"><span className="sr-only">表示ラウンド</span><select aria-label="表示ラウンド" value={current} onChange={e => setCurrent(Number(e.target.value))}>{session.rounds.map(r => <option key={r.number} value={r.number - 1}>ROUND {pad(r.number)}</option>)}</select></label><button disabled={current === session.rounds.length - 1} onClick={() => setCurrent(n => n + 1)}>次へ</button></div><button onClick={() => document.getElementById(`shared-round-${current + 1}`)?.scrollIntoView({ block: "start" })}>表示ラウンドを見る</button></div></div>
          <CurrentMatchPreview round={session.rounds[current]} name={name} />
          <div className="schedule-list">{session.rounds.map((r, i) => <article id={`shared-round-${r.number}`} key={r.number} className={`round-card${i === current ? " is-current" : ""}${i < session.completed ? " is-completed" : ""}`}><div className="round-title"><h3>ROUND {pad(r.number)}</h3><span>{i < session.completed ? "終了済み" : i === session.completed && session.started ? "共有時点で進行中" : "未実施"}</span>{i === session.current && <span>共有時点の表示ラウンド</span>}</div><div className="courts">{r.courts.map(c => <div className="court" key={c.number}><p className="court-label">COURT {pad(c.number)}</p><div className="match"><div className="team">{c.a.map(id => <span className="player-chip" key={id}>{name(id)}</span>)}</div><span className="vs">VS</span><div className="team">{c.b.map(id => <span className="player-chip" key={id}>{name(id)}</span>)}</div></div></div>)}</div><div className="rest"><span>REST<small>休憩</small></span><div>{r.resting.length ? r.resting.map(id => <span className="rest-player" key={id}>{name(id)}</span>) : <span>休憩なし</span>}</div></div></article>)}</div>
        </section>}
        {view === "players" && <section className="content-section"><div className="section-heading"><div><p className="eyebrow">PLAYERS</p><h2>参加者一覧</h2></div></div><div className="shared-roster">{session.players.map(p => <article key={p.id}><h3>{label(p)}</h3><p>{p.absent ? "欠席" : `ROUND ${pad(p.from)}〜${pad(p.through)} 参加可能`}</p></article>)}</div></section>}
        {view === "statistics" && <section className="content-section"><div className="section-heading"><div><p className="eyebrow">GENERATION REPORT</p><h2>公平さを、確かめる。</h2></div></div><div className="report-grid">{[{ label: "参加者重複", value: report.duplicateCount, ok: report.hardCount === 0 }, { label: "連続休憩", value: report.consecutiveRests, ok: report.consecutiveRests === 0 }, { label: "ペア重複", value: report.pairRepeats, ok: report.pairRepeats === 0 }, { label: "同条件の出場回数差", value: report.cohortRange, ok: report.cohortRange <= 1 }].map(item => <div className={item.ok ? "report-item" : "report-item warning"} key={item.label}><span>{item.label}</span><strong>{item.value}<small>回</small></strong><span className="result-label">{item.ok ? "達成" : "要確認"}</span></div>)}</div>
          <p className="hint">集計は表全体が対象です。重複は初回を除く追加回数で、ペア・対戦相手の順序を区別せず二重計上しません。出場回数差は参加可能ラウンドが同じ参加者間で評価します。</p>
          <dl className="metrics"><div><dt>総試合数</dt><dd>{report.totalMatches}</dd></div><div><dt>対戦相手重複</dt><dd>{report.opponentRepeats}回</dd></div><div><dt>同じ4人の試合重複</dt><dd>{report.groupRepeats}回</dd></div></dl>
          <div className="stats-list">{session.players.map(p => { const s = report.stats[p.id]; return <details key={p.id} className="player-stat"><summary><span className="stat-name">{label(p)}</span><span>出場 <b>{s.plays}</b></span><span>休憩 <b>{s.rests}</b></span><span>出場率 <b>{Math.round(s.rate * 100)}%</b></span></summary><div className="stat-detail"><p>参加可能 {s.available}ラウンド / 最大連続出場 {s.maxPlay}回 / 最大連続休憩 {s.maxRest}回</p><h4>ペア履歴</h4><div className="relationship">{Object.entries(s.pairs).map(([id, n]) => <span key={id}>{name(id)} <b>×{n}</b></span>)}</div><h4>対戦相手履歴</h4><div className="relationship">{Object.entries(s.opponents).map(([id, n]) => <span key={id}>{name(id)} <b>×{n}</b></span>)}</div><h4>コート別出場</h4><div className="relationship">{Object.entries(s.courts).map(([c, n]) => <span key={c}>COURT {c} <b>×{n}</b></span>)}</div></div></details>; })}</div>
          <details className="details"><summary>警告の参加者・ラウンドを確認</summary><div className="issue-list">{report.issues.map((issue, i) => <p key={i} className="issue">{issue.round ? `ROUND ${pad(issue.round)} / ` : ""}{issue.ids.map(name).join("・")}：{issue.message}</p>)}{!report.issues.length && <p>該当する警告はありません。</p>}</div></details>
        </section>}
      </main><footer><div className="footer-brand">KAKERUN PICKLE</div><p>PLAY FAIR. STAY TOGETHER.</p><span>共有リンク / 閲覧専用 / 自動同期なし</span></footer>
    </div><PrintView session={session} />{copying && <CopyDialog session={session} onClose={() => setCopying(false)} onCopied={onOpenLocal} />}
  </>;
}
