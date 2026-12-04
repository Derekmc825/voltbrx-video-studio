// Serves saved clips / images from ./outputs (with Range support so videos can seek).
import fs from "node:fs/promises";
import path from "node:path";
import { OUT_DIR } from "@/lib/store";

export const runtime = "nodejs";
const TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", webp: "image/webp", gif: "image/gif", png: "image/png", jpg: "image/jpeg" };

export async function GET(req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const m = /^[A-Za-z0-9-]{6,90}\.(mp4|webm|webp|gif|png|jpg)$/.exec(name);
  if (!m) return new Response("Not found", { status: 404 });
  const file = path.join(OUT_DIR, name);
  let buf: Buffer;
  try { buf = await fs.readFile(file); } catch { return new Response("Not found", { status: 404 }); }
  const type = TYPES[m[1]];
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, buf.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), buf.length - 1) : buf.length - 1;
    if (start > end || start >= buf.length) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${buf.length}` } });
    return new Response(new Uint8Array(buf.subarray(start, end + 1)), {
      status: 206,
      headers: { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${buf.length}`, "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(buf.length), "Cache-Control": "private, max-age=3600" } });
}
