import { context, build } from "esbuild";

// Reuse esbuild's parsed modules. Each rebuild owns its resolver and buffers
// until it finishes. Concurrent requests never swap another job's callbacks.
const pool = new Map();
const limit = 12;

async function retire(key, slot) {
  if (pool.get(key) !== slot || slot.busy) return;
  pool.delete(key);
  clearTimeout(slot.timer);
  await slot.ctx?.dispose();
}

/** @param {string} entry
 * @param {{resolve: Function, load: Function}} handlers
 * @param {string} scope
 */
export async function bundleSlide(entry, handlers, scope) {
  const options = {
    entryPoints: [entry], bundle: true, write: false, format: "esm",
    jsx: "automatic", target: "es2020", logLevel: "silent",
  };
  function plugin(owner) {
    return {
      name: "studio",
      setup(api) {
        api.onResolve({ filter: /.*/ }, args => owner.handlers.resolve(args));
        api.onLoad({ filter: /.*/, namespace: "ss-virtual" }, args => owner.handlers.load(args));
      },
    };
  }
  const once = () => build({ ...options, plugins: [plugin({ handlers })] });
  if (!scope) return once();
  const key = JSON.stringify([scope, entry]);
  let slot = pool.get(key);
  if (slot?.busy) return once();
  if (!slot) {
    if (pool.size >= limit) {
      const idle = [...pool].find(([, value]) => !value.busy);
      if (!idle) return once();
      void retire(...idle);
    }
    slot = {};
  }
  clearTimeout(slot.timer);
  pool.delete(key);
  pool.set(key, slot);
  slot.busy = true;
  try {
    slot.handlers = handlers;
    slot.ctx ??= await context({ ...options, plugins: [plugin(slot)] });
    return await slot.ctx.rebuild();
  } finally {
    slot.handlers = undefined;
    slot.busy = false;
    slot.timer = setTimeout(() => void retire(key, slot), 60000);
    slot.timer.unref();
  }
}

export async function disposeCompilers() {
  await Promise.all([...pool].map(([key, slot]) => retire(key, slot)));
}
