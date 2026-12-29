import { readFile } from "node:fs/promises";
import path from "node:path";

// The sandbox has an opaque origin. Allow reads of only the bundled stage fonts.
const families = new Set(["space-grotesk", "instrument-sans", "jetbrains-mono", "fraunces"]);

export async function GET(_request: Request, { params }: { params: Promise<{ font: string }> }) {
  const { font } = await params;
  if (!families.has(font)) return new Response(null, { status: 404 });
  const style = font === "fraunces" ? "italic" : "normal";
  const name = `${font}-latin-wght-${style}.woff2`;
  const file = path.join(process.cwd(), "node_modules", "@fontsource-variable", font, "files", name);
  return new Response(await readFile(file), {
    headers: {
      "Content-Type": "font/woff2",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
