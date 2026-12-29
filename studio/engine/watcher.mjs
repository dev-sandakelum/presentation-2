import { watch } from "node:fs";

/** One native watcher per open folder, shared across tabs. */
const folders = new Map();

export function watchFolder(root, notify) {
  let state = folders.get(root);
  if (!state) {
    const listeners = new Set();
    const send = event => {
      for (const listener of [...listeners]) listener(event);
    };
    let timer;
    const watcher = watch(root, { recursive: true, persistent: false }, (_, file) => {
      if (file && /\.tmp-[a-f0-9]+$/.test(file)) return;
      clearTimeout(timer);
      timer = setTimeout(() => send("change"), 150);
    });
    watcher.on("error", () => send("fallback"));
    state = { listeners, close() { clearTimeout(timer); watcher.close(); } };
    folders.set(root, state);
  }
  state.listeners.add(notify);
  return () => {
    if (!state.listeners.delete(notify) || state.listeners.size) return;
    state.close();
    folders.delete(root);
  };
}
