import { deckExists, validDeckId } from "@/lib/stagesmith/store";
import { gitPublish, gitStatus } from "@/lib/stagesmith/git";

/**
 * Git for SERVER decks (local runs only — the folder must exist on this
 * machine; browser and desktop decks never reach this route).
 *
 *   GET  /api/decks/<id>/git                  → GitStatus ({repo:false} when
 *                                               the folder is not in a repo
 *                                               or git is not installed)
 *   POST /api/decks/<id>/git {action:"publish"} → GitPublishResult
 *        stage the deck folder · commit "chasse: update <date time>" · push
 */

export async function GET(_req: Request, { params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  if (!validDeckId(deckId) || !(await deckExists(deckId))) {
    return Response.json({ error: "Deck not found" }, { status: 404 });
  }
  try {
    return Response.json(await gitStatus(deckId), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ repo: false, reason: "error", error: (e as Error).message }, { status: 200 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  if (!validDeckId(deckId) || !(await deckExists(deckId))) {
    return Response.json({ error: "Deck not found" }, { status: 404 });
  }
  let action = "publish";
  try {
    const body = (await req.json()) as { action?: string };
    if (body?.action) action = String(body.action);
  } catch {
    /* empty body → publish */
  }
  if (action !== "publish") {
    return Response.json({ error: `Unknown action: ${action}` }, { status: 400 });
  }
  try {
    return Response.json(await gitPublish(deckId));
  } catch (e) {
    return Response.json(
      { ok: false, committed: false, pushed: false, error: { code: "GIT_ERROR", message: (e as Error).message } },
      { status: 500 },
    );
  }
}
