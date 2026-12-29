/**
 * Resolve only files esbuild imports. Never share edit buffers across requests.
 * @param {{path: string, size: number}[]} rows
 * @param {Record<string,string>} overrides
 * @param {(path: string) => Promise<string>} read
 */
export function sourceIndex(rows, overrides, read) {
  /** @type {Record<string,string>} */
  const files = Object.create(null);
  /** @type {Map<string,number>} */
  const disk = new Map();
  for (const row of rows) {
    if (/\.(tsx?|jsx?|css|json)$/i.test(row.path) && row.size <= 1_500_000 && !Object.hasOwn(overrides, row.path)) {
      files[row.path] = "";
      disk.set(row.path, row.size);
    }
  }
  Object.assign(files, overrides);
  /** @type {Map<string,Promise<string>>} */
  const pending = new Map();
  /** @param {string} path */
  function load(path) {
    if (!Object.hasOwn(files, path)) throw new Error("Unknown source file");
    if (!disk.has(path)) return Promise.resolve(files[path]);
    let job = pending.get(path);
    if (!job) {
      job = read(path);
      pending.set(path, job);
    }
    return job;
  }
  return { files, load, diskBytes: [...disk.values()].reduce((a, b) => a + b, 0) };
}
