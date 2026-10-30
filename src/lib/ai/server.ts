import { providerFromEnv, type AiProvider } from "./providers";

/**
 * Shared by the AI routes: the provider from the environment and the key
 * for this request — `x-ai-key` (bring-your-own-key, held in the browser)
 * or, as a fallback, the server's GROQ_API_KEY. The key is forwarded to the
 * provider and never logged or stored.
 */
export function resolveAiCall(req: Request): { provider: AiProvider; apiKey: string } | Response {
  const provider = providerFromEnv();
  const headerKey = (req.headers.get("x-ai-key") ?? "").trim();
  const apiKey = headerKey || (process.env.GROQ_API_KEY ?? "").trim();
  if (provider.needsKey && !apiKey) {
    return Response.json(
      { ok: false, status: 401, error: "No Groq API key. Add your free key (console.groq.com) in the AI panel." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  return { provider, apiKey };
}
