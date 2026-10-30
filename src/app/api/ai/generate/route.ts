import { handleAiRequest } from "@/lib/ai/generate";
import { providerFromEnv } from "@/lib/ai/providers";

/**
 * POST /api/ai/generate — one stateless model call (AI_FEATURE_PLAN.md §3).
 *
 * body: AiRequest (kind, mode, path, brief, instruction?, current?, layout?, error?)
 * → AiOk { code, issues, usage, limits, model } | AiFail { error, status, retryAfterMs? }
 *
 * The key comes from the `x-ai-key` header (bring-your-own-key, held in the
 * browser's settings) or, as a fallback, the server's GROQ_API_KEY. It is
 * forwarded to the provider and never logged or stored. Nothing here touches
 * the file system: the browser writes the result through its deck store, so
 * the hosted read-only deployment works too. AI_PROVIDER=mock swaps in the
 * offline mock provider (tests, demos without a key).
 */
export async function POST(req: Request) {
  const provider = providerFromEnv();
  const headerKey = (req.headers.get("x-ai-key") ?? "").trim();
  const apiKey = headerKey || (process.env.GROQ_API_KEY ?? "").trim();
  if (provider.needsKey && !apiKey) {
    return Response.json(
      { ok: false, status: 401, error: "No Groq API key. Add your free key (console.groq.com) in the AI panel." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, status: 400, error: "Bad JSON body." }, { status: 400 });
  }
  const result = await handleAiRequest(body, provider, apiKey, req.signal);
  return Response.json(result, {
    status: result.ok ? 200 : result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
