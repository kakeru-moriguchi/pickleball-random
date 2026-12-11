"use client";

import { useEffect, useState } from "react";
import type { Session } from "../lib/model";
import { readShareHash } from "../lib/share";
import App from "./App";
import SharedView from "./SharedView";

type Mode = { kind: "loading" | "local" } | { kind: "shared"; session: Session; source: string } | { kind: "error"; message: string };
export default function AppEntry() {
  const [mode, setMode] = useState<Mode>({ kind: "loading" });
  useEffect(() => {
    let revision = 0;
    const load = () => {
      const own = ++revision, hash = window.location.hash;
      if (!hash.startsWith("#share")) { setMode({ kind: "local" }); return; }
      setMode({ kind: "loading" });
      void readShareHash(hash).then(session => { if (own === revision) setMode({ kind: "shared", session, source: hash }); }, cause => { if (own === revision) setMode({ kind: "error", message: (cause as Error).message }); });
    };
    load(); window.addEventListener("hashchange", load); window.addEventListener("popstate", load);
    return () => { revision++; window.removeEventListener("hashchange", load); window.removeEventListener("popstate", load); };
  }, []);
  function openLocal() {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setMode({ kind: "local" });
  }
  if (mode.kind === "local") return <App />;
  if (mode.kind === "shared") return <SharedView key={mode.source} session={mode.session} onOpenLocal={openLocal} />;
  return <div className="screen-view"><div className="spectrum" /><main className="share-landing"><p className="wordmark">KAKERUN PICKLE</p><p className="eyebrow">SHARED MATCH SCHEDULE</p>{mode.kind === "error" ? <><h1>共有リンクを確認してください</h1><p className="message error" role="alert">{mode.message}</p><p>端末内の進行表・保存履歴は変更していません。</p><button onClick={openLocal}>自分のアプリを開く</button></> : <p role="status">共有内容を確認しています。</p>}</main></div>;
}
