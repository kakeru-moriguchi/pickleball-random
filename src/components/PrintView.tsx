import { label, type Session } from "../lib/model";
import { verify } from "../lib/verify";
export default function PrintView({ session }: { session: Session }) {
  const report = verify(session.rounds, session.players, session.completed + (session.started ? 1 : 0));
  const name = (id: string) => { const p = session.players.find(p => p.id === id); return p ? label(p) : id; };
  return <div className="print-view"><header><p>KAKERUN PICKLE</p><h1>{session.title || "ダブルス乱数表"}</h1><p>{session.rounds.length}ラウンド / {report.totalMatches}試合 / {session.players.length}人</p></header>
    <section className="print-roster"><h2>参加者一覧</h2>{session.players.map(p => <span key={p.id}>{label(p)}（{p.absent ? "欠席" : `${p.from}〜${p.through}R`}）</span>)}</section>
    {session.rounds.map(r => <section className="print-round" key={r.number}><h2>ROUND {String(r.number).padStart(2, "0")}{r.number <= session.completed ? " / 終了" : ""}</h2>{r.courts.map(c => <div className="print-match" key={c.number}><b>COURT {c.number}</b><span>{c.a.map(name).join(" ・ ")}</span><em>VS</em><span>{c.b.map(name).join(" ・ ")}</span></div>)}<p>休憩：{r.resting.map(name).join(" / ") || "なし"}</p></section>)}
    <section><h2>出場・休憩の集計</h2><table><thead><tr><th>参加者</th><th>出場</th><th>休憩</th><th>参加可能</th><th>出場率</th></tr></thead><tbody>{session.players.map(p => { const s = report.stats[p.id]; return <tr key={p.id}><th>{label(p)}</th><td>{s.plays}</td><td>{s.rests}</td><td>{s.available}</td><td>{Math.round(s.rate * 100)}%</td></tr>; })}</tbody></table><p>参加者重複 {report.duplicateCount}回 / 連続休憩 {report.consecutiveRests}回 / ペア重複 {report.pairRepeats}回 / 対戦相手重複 {report.opponentRepeats}回</p></section>
  </div>;
}
