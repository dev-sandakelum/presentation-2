import { useEffect, useState, type RefObject } from "react";
import { api } from "@/lib/stagesmith/client";
import { pollDelay } from "@/lib/stagesmith/compiler/timing";
import { isExternalSignature } from "@/lib/stagesmith/save-safety";

/** One outstanding poll, including the stability check and file refresh. */
export function useFolderWatch(
  deckId: string, enabled: boolean, version: RefObject<string>,
  refresh: (signature: string) => Promise<void>,
) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let busy = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const active = () => !disposed && !document.hidden;
    async function poll() {
      if (!active() || busy) return;
      busy = true;
      try {
        const sig = await api.poll(deckId);
        if (!active()) return;
        if (isExternalSignature(sig, version.current)) {
          await new Promise(resolve => setTimeout(resolve, 400));
          if (!active()) return;
          const stable = await api.poll(deckId);
          if (active() && stable === sig && isExternalSignature(stable, version.current)) await refresh(stable);
        }
        failures = 0;
        if (!disposed) setOffline(false);
      } catch (error) {
        if (++failures === 1) console.warn("[folder-poll] refresh failed", error);
        if (!disposed && failures >= 2) setOffline(true);
      } finally {
        busy = false;
        if (active()) timer = setTimeout(poll, pollDelay(failures));
      }
    }
    function resume() {
      clearTimeout(timer);
      if (active()) void poll();
    }
    if (active()) timer = setTimeout(poll, pollDelay(0));
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [deckId, enabled, version, refresh]);
  return offline;
}
