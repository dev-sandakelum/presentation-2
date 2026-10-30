import { handleOutlineRequest } from "@/lib/ai/generate";
import { resolveAiCall } from "@/lib/ai/server";

/**
 * POST /api/ai/outline — one stateless model call that plans a deck
 * (AI_FEATURE_PLAN.md §5): { prompt, title?, count?, source?, style? }
 * → OutlineOk { title, outline[], usage, limits } | AiFail.
 *
 * The browser shows the outline for editing and then runs the per-slide
 * loop against /api/ai/generate. Nothing here touches the file system.
 */
export async function POST(req: Request) {
  const call = resolveAiCall(req);
  if (call instanceof Response) return call;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, status: 400, error: "Bad JSON body." }, { status: 400 });
  }
  const result = await handleOutlineRequest(body, call.provider, call.apiKey, req.signal);
  return Response.json(result, { status: result.ok ? 200 : result.status, headers: { "Cache-Control": "no-store" } });
}
