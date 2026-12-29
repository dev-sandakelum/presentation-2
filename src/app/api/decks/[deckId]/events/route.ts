import { deckExists, deckRoot, validDeckId } from "@/lib/stagesmith/store";
import { watchFolder } from "../../../../../../studio/engine/watcher.mjs";

export async function GET(req: Request, { params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  if (!validDeckId(deckId) || !(await deckExists(deckId))) return new Response(null, { status: 404 });
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      let unsubscribe: (() => void) | undefined;
      let heartbeat: ReturnType<typeof setInterval>;
      stop = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe?.();
        req.signal.removeEventListener("abort", stop);
      };
      if (req.signal.aborted) return controller.close();
      req.signal.addEventListener("abort", stop, { once: true });
      function send(event: string) {
        if (closed) return;
        controller.enqueue(encoder.encode("data: " + event + "\n\n"));
        if (event === "fallback") {
          stop();
          controller.close();
        }
      }
      try {
        unsubscribe = watchFolder(deckRoot(deckId), send);
        heartbeat = setInterval(() => send("alive"), 15000);
        send("ready");
      } catch { send("fallback"); }
    },
    cancel() { stop(); },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no",
  } });
}
