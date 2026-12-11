import type { Round } from "../lib/model";

export default function CurrentMatchPreview({ round, name }: { round: Round; name: (id: string) => string }) {
  return <section className="current-match-preview" aria-label="表示中の試合" aria-live="polite" aria-atomic="true">
    <div className="current-match-heading"><h3>ROUND {String(round.number).padStart(2, "0")}</h3><span>表示中の組み合わせ</span></div>
    <div className="courts">{round.courts.map(c => <div className="court" key={c.number}>
      <p className="court-label">COURT {String(c.number).padStart(2, "0")}</p>
      <div className="match"><div className="team">{c.a.map(id => <span className="player-chip" key={id}>{name(id)}</span>)}</div><span className="vs">VS</span><div className="team">{c.b.map(id => <span className="player-chip" key={id}>{name(id)}</span>)}</div></div>
    </div>)}</div>
    <div className="rest"><span>REST<small>休憩</small></span><div>{round.resting.length ? round.resting.map(id => <span className="rest-player" key={id}>{name(id)}</span>) : <span>休憩なし</span>}</div></div>
  </section>;
}
