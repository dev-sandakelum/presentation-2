/** Resolve only files esbuild imports. Never share edit buffers across requests. */
type Row = { path: string; size: number };

export function sourceIndex(rows: Row[], overrides: Record<string, string>, read: (path: string) => Promise<string>) {
  const files: Record<string, string> = Object.create(null);
  const disk = new Map<string, number>();
  for (const row of rows) {
    if (/\.(tsx?|jsx?|css|json)$/i.test(row.path) && row.size <= 1_500_000 && !Object.hasOwn(overrides, row.path)) {
      files[row.path] = "";
      disk.set(row.path, row.size);
    }
  }
  Object.assign(files, overrides);
  const pending = new Map<string, Promise<string>>();
  function load(path: string): Promise<string> {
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
