"use client";

import { useEffect, useRef, useState } from "react";
import type { Session } from "../lib/model";
import { createShareUrl } from "../lib/share";

export default function ShareLinkDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const [url, setUrl] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [nativeShare, setNativeShare] = useState(false);
  useEffect(() => {
    const dialog = ref.current!; let active = true;
    dialog.showModal(); setNativeShare(typeof navigator.share === "function");
    void createShareUrl(session, window.location.href).then(link => { if (active) setUrl(link); }, cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; dialog.close(); };
  }, [session]);
  async function copy() {
    try { await navigator.clipboard.writeText(url); setNotice("共有リンクをコピーしました。"); setError(""); }
    catch { field.current?.focus(); field.current?.select(); setError("自動コピーできませんでした。リンク欄を長押し、または選択してコピーしてください。"); }
  }
  async function share() {
    try { await navigator.share({ title: session.title || "KAKERUN PICKLE 進行表", url }); }
    catch (cause) { if ((cause as Error).name !== "AbortError") setError("共有メニューを開けませんでした。「リンクをコピー」をご利用ください。"); }
  }
  return <dialog ref={ref} className="dialog share-dialog" aria-labelledby="share-title" onCancel={e => { e.preventDefault(); onClose(); }}>
    <p className="eyebrow">SHARE THE GAME</p><h2 id="share-title">進行表を、みんなに。</h2>
    <div className="dialog-body"><p>この時点の参加者・組み合わせ・進行状況を閲覧専用で共有します。変更後は新しいリンクを作成してください。</p><p>参加者名もリンクに含まれます。リンクを知っている人が閲覧でき、受け取った人は自分用にコピーできます。</p>
      {url ? <label className="field share-field"><span>共有リンク</span><textarea ref={field} readOnly value={url} onFocus={e => e.currentTarget.select()} spellCheck={false} /></label> : !error && <p role="status">共有リンクを作成しています。</p>}
      {notice && <p className="message" role="status">{notice}</p>}{error && <p className="message error" role="alert">{error}</p>}
    </div>
    <div className="actions"><button onClick={onClose}>閉じる</button>{nativeShare && <button disabled={!url} onClick={() => void share()}>端末で共有</button>}<button className="primary" disabled={!url} onClick={() => void copy()}>リンクをコピー</button></div>
  </dialog>;
}
