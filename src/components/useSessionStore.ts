"use client";

import { useEffect, useRef, useState } from "react";
import { readData, recoveryMessage, STORAGE_KEY, type SavedData } from "../lib/storage";
import { readFencedSnapshot, resetFencedData, StorageConflictError, writeFencedData } from "../lib/storageFence";
import type { Session } from "../lib/model";

type Snapshot = { data: SavedData; raw: string | null; token: string | null; epoch: number; canPersist: boolean };
const lockName = `${STORAGE_KEY}:write`;
const unavailable = "このブラウザでは保存の競合防止を利用できないため、自動保存を停止しています。最新のブラウザをご利用ください。画面のデータはJSON書き出しで退避できます。";

export function useSessionStore(createInitial: () => Session) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const current = useRef<Snapshot | null>(null);
  const [storageError, setStorageError] = useState("");
  const [conflict, setConflict] = useState(false);
  const blocked = useRef(false);
  const alive = useRef(true);
  const adopt = (next: Snapshot) => { current.current = next; if (alive.current) setSnapshot(next); };
  const markConflict = () => { blocked.current = true; if (alive.current) setConflict(true); };

  useEffect(() => {
    alive.current = true;
    let active = true;
    const initialize = async () => {
      if (!active) return;
      let raw: string | null = null;
      let token: string | null = null;
      try {
        raw = localStorage.getItem(STORAGE_KEY);
        let canPersist = true;
        if (navigator.locks) {
          try { const checked = await readFencedSnapshot(localStorage); raw = checked.raw; token = checked.token; }
          catch (cause) { canPersist = false; setStorageError((cause as Error).message); }
        }
        if (!active) return;
        const data = readData({ getItem: () => raw });
        if (!data.current) data.current = createInitial();
        if (!raw && navigator.locks && canPersist) {
          try { const written = await writeFencedData(localStorage, data, { raw, token }); raw = written.raw; token = written.token; }
          catch (cause) { setStorageError((cause as Error).message); }
        }
        if (!navigator.locks) setStorageError(unavailable);
        if (active) adopt({ data, raw, token, epoch: (current.current?.epoch ?? 0) + 1, canPersist });
      } catch (cause) {
        setStorageError(`保存内容を読み込めませんでした。${(cause as Error).message} 元データを保護するため自動保存を停止しています。`);
        if (active) adopt({ data: { version: 1, current: createInitial(), history: [] }, raw, token, epoch: (current.current?.epoch ?? 0) + 1, canPersist: false });
      }
    };
    if (navigator.locks) void navigator.locks.request(lockName, initialize);
    else initialize();
    const changed = (event: StorageEvent) => {
      if (!current.current || (event.key !== STORAGE_KEY && event.key !== null) || event.storageArea !== localStorage) return;
      try { if (localStorage.getItem(STORAGE_KEY) !== current.current.raw) markConflict(); }
      catch { /* The next save reports unavailable storage. */ }
    };
    window.addEventListener("storage", changed);
    return () => { active = false; alive.current = false; window.removeEventListener("storage", changed); };
  }, [createInitial]);

  // Each handler is bound to the loaded document epoch. Even a worker or dialog
  // started before a reload cannot replace the newly loaded session.
  const epoch = snapshot?.epoch;
  const update = async (change: (data: SavedData) => SavedData | null, options?: { reset?: boolean }): Promise<boolean> => {
    const apply = async () => {
      const base = current.current;
      if (!alive.current || !base || epoch !== base.epoch || blocked.current) return false;
      if (options?.reset && !navigator.locks) { setStorageError(unavailable); return false; }
      let comparable = true;
      try {
        if (localStorage.getItem(STORAGE_KEY) !== base.raw) { markConflict(); return false; }
      } catch { comparable = false; setStorageError("保存領域を読み取れないため自動保存を停止しています。画面の表はJSONで退避できます。"); }
      const data = change(base.data);
      if (!data) return false;
      let raw = base.raw;
      let token = base.token;
      const canPersist = base.canPersist || !!options?.reset;
      if (!navigator.locks) setStorageError(unavailable);
      else if (canPersist && comparable) {
        try { const written = options?.reset && !token ? await resetFencedData(localStorage, data, raw) : await writeFencedData(localStorage, data, { raw, token }); raw = written.raw; token = written.token; setStorageError(""); }
        catch (cause) { if (cause instanceof StorageConflictError) { markConflict(); return false; } setStorageError((cause as Error).message); if (options?.reset) return false; }
      }
      adopt({ data, raw, token, epoch: base.epoch, canPersist });
      return true;
    };
    return navigator.locks ? navigator.locks.request(lockName, apply) : apply();
  };
  const reload = async () => {
    const load = async () => {
      try {
        const checked = navigator.locks ? await readFencedSnapshot(localStorage) : { raw: localStorage.getItem(STORAGE_KEY), token: null };
        const { raw, token } = checked, data = readData({ getItem: () => raw });
        if (!data.current) data.current = createInitial();
        adopt({ data, raw, token, epoch: (current.current?.epoch ?? 0) + 1, canPersist: true });
        blocked.current = false; setConflict(false); setStorageError(navigator.locks ? "" : unavailable);
        return true;
      } catch (cause) { setStorageError((cause as Error).message); return false; }
    };
    return navigator.locks ? navigator.locks.request(lockName, load) : load();
  };
  const exportSnapshot = () => {
    const saved = current.current;
    return { ...(saved?.data ?? { version: 1, current: null, history: [] }), ...(!saved?.canPersist && saved?.raw ? { unreadableSource: saved.raw } : {}) };
  };
  return { session: snapshot?.data.current ?? null, history: snapshot?.data.history ?? [], loaded: !!snapshot, epoch: snapshot?.epoch, storageError, storageConflict: conflict, recoveryWarning: snapshot ? recoveryMessage(snapshot.data) : "", update, reload, exportSnapshot };
}
