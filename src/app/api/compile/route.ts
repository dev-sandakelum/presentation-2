import { compileFile, compileUrlFor, compileVirtual } from "@/lib/stagesmith/compile";
import { deckExists, deckFiles, readFileInDeck, validDeckId, validRelPath } from "@/lib/stagesmith/store";
import { sourceIndex } from "@/lib/stagesmith/compiler/source-index.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
};

/** limits for the stateless POST compile (browser-stored decks) */
const MAX_FILES = 600;
const MAX_TOTAL_CHARS = 12 * 1024 * 1024;

/**
 * GET /api/compile?deck=<id>&file=<rel>&meta=1 → compile result (JSON)
 * GET /api/compile?deck=<id>&file=<rel>&v=<ver> → compiled ESM module
 *
 * The parent (StageFrame) fetches meta first so compile errors surface in
 * the dashboard; the sandboxed runtime imports the module URL directly.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const deckId = url.searchParams.get("deck") || "";
  const file = url.searchParams.get("file") || "";
  const meta = url.searchParams.get("meta");
  const v = url.searchParams.get("v");

  if (!validDeckId(deckId) || !file) {
    return Response.json({ ok: false, error: "Bad request" }, { status: 400, headers: CORS });
  }
  if (!(await deckExists(deckId))) {
    return Response.json({ ok: false, error: "Deck not found" }, { status: 404, headers: CORS });
  }

  try {
    const entry = await compileFile(deckId, file);

    if (meta) {
      if (entry.error) {
        return Response.json({ ok: false, error: entry.error, hash: entry.ver }, { headers: CORS });
      }
      return Response.json(
        { ok: true, url: compileUrlFor(deckId, file, entry.ver), steps: entry.steps, hash: entry.ver },
        { headers: CORS },
      );
    }

    if (entry.error) {
      // a module URL that fails: return a module that throws on import
      const safe = JSON.stringify(entry.error).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      return new Response(`throw new Error('Compile failed: ' + ${safe});`, {
        status: 200,
        headers: { "Content-Type": "application/javascript; charset=utf-8", ...CORS },
      });
    }
    return new Response(entry.js, {
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        ...CORS,
        "Cache-Control": v === entry.ver ? "public, max-age=31536000, immutable" : "no-store",
      },
    });
  } catch (e) {
    const msg = (e as Error)?.message || "Compile failed";
    return Response.json({ ok: false, error: msg }, { status: 400, headers: CORS });
  }
}

/**
 * POST /api/compile — server decks read imports on demand from a file index.
 * Browser decks send { files: Record<relPath, content>, entry: relPath }.
 * → { ok, js, steps, ver } — a single self-contained ESM module the runtime
 * imports from a blob URL. Browser decks need no disk access on read-only
 * serverless deployments.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { files?: unknown; entry?: unknown; deckId?: unknown; overrides?: unknown };
    let files = body.files as Record<string, string> | undefined;
    const entry = String(body.entry || "");
    let sources: ReturnType<typeof sourceIndex> | undefined;
    if (body.deckId !== undefined) {
      const deckId = String(body.deckId);
      if (!validDeckId(deckId) || !(await deckExists(deckId)) || !validRelPath(entry)) {
        return Response.json({ ok: false, error: "Bad deck or entry path" }, { status: 400, headers: CORS });
      }
      const overrides = (body.overrides ?? {}) as Record<string, unknown>;
      for (const [path, content] of Object.entries(overrides)) {
        if (!validRelPath(path) || typeof content !== "string") {
          return Response.json({ ok: false, error: `Invalid live override: ${path}` }, { status: 400, headers: CORS });
        }
      }
      sources = sourceIndex(await deckFiles(deckId), overrides as Record<string, string>, (path) => readFileInDeck(deckId, path));
      files = sources.files;
    }
    if (!files || typeof files !== "object" || Array.isArray(files)) {
      return Response.json({ ok: false, error: "Bad request" }, { status: 400, headers: CORS });
    }
    const keys = Object.keys(files);
    if (keys.length === 0 || keys.length > MAX_FILES) {
      return Response.json(
        { ok: false, error: `Project must have 1–${MAX_FILES} files` },
        { status: 400, headers: CORS },
      );
    }
    let total = sources?.diskBytes ?? 0;
    for (const [k, v] of Object.entries(files)) {
      if (typeof k !== "string" || k.length > 200 || k.includes("\\") || k.includes("\0") || k.startsWith("/") || k.split("/").some((s) => s === "" || s === "." || s === "..")) {
        return Response.json({ ok: false, error: `Illegal path: ${k}` }, { status: 400, headers: CORS });
      }
      if (typeof v !== "string") {
        return Response.json({ ok: false, error: `File ${k} is not text` }, { status: 400, headers: CORS });
      }
      total += v.length;
    }
    if (total > MAX_TOTAL_CHARS) {
      return Response.json({ ok: false, error: "Project too large to compile" }, { status: 400, headers: CORS });
    }

    const result = await compileVirtual(files, entry, sources?.load, sources ? String(body.deckId) : "");
    return Response.json(result, { headers: CORS });
  } catch (e) {
    return Response.json(
      { ok: false, error: (e as Error)?.message || "Compile failed" },
      { status: 400, headers: CORS },
    );
  }
}
