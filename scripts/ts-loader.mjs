/**
 * Minimal Node.js ESM loader that resolves extension-less relative TypeScript
 * imports (e.g. `from "./types"` → `./types.ts`) so that
 * `node --experimental-strip-types --loader <abs-path> --test` can run source
 * files that use the short form (TypeScript module resolution convention).
 *
 * Also maps `@/` imports to `src/` (Next.js tsconfig path alias).
 *
 * Only patches relative specifiers or @/ — bare npm packages and node:
 * built-ins are untouched.
 */
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

export async function resolve(specifier, context, nextResolve) {
  // Map @/ → <root>/src/
  let spec = specifier;
  if (spec.startsWith("@/")) {
    spec = pathToFileURL(path.join(ROOT, "src", spec.slice(2))).href;
  }

  // Add .ts extension to extensionless relative or file: specifiers
  const isRelative = spec.startsWith("./") || spec.startsWith("../");
  const isFile = spec.startsWith("file://");
  if ((isRelative || isFile) && !path.extname(isFile ? fileURLToPath(spec) : spec)) {
    const parentDir = context.parentURL
      ? path.dirname(fileURLToPath(context.parentURL))
      : process.cwd();
    const base = isFile ? fileURLToPath(spec) : path.resolve(parentDir, spec);
    for (const ext of [".ts", ".tsx", ".js", ".mjs"]) {
      if (existsSync(base + ext)) {
        return nextResolve(pathToFileURL(base + ext).href, context);
      }
    }
  }

  return nextResolve(spec, context);
}
