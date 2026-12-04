// Combines a sequence's clips into one MP4, on this Mac, with scripts/combine.swift (AVFoundation).
// Local only: needs macOS + Swift (Xcode command line tools). Clips arrive as data: URLs from the page.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { OUT_DIR } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 300;
const run = promisify(execFile);

async function combiner(): Promise<string> {
  const src = path.join(process.cwd(), "scripts", "combine.swift");
  const bin = path.join(process.cwd(), ".cache", "combine");
  const [s, b] = await Promise.all([fs.stat(src), fs.stat(bin).catch(() => null)]);
  if (!b || b.mtimeMs < s.mtimeMs) {
    await fs.mkdir(path.dirname(bin), { recursive: true });
    await run("swiftc", ["-O", src, "-o", bin], { timeout: 180_000 }); // first use only (~20-60 s)
  }
  return bin;
}

async function clipBytes(u: unknown): Promise<Buffer> {
  if (typeof u !== "string") throw new Error("bad clip");
  const m = /^data:video\/mp4;base64,(.+)$/s.exec(u);
  if (m) return Buffer.from(m[1], "base64");
  const local = /^\/api\/file\/([A-Za-z0-9-]{6,90}\.mp4)$/.exec(u);
  if (local) return fs.readFile(path.join(OUT_DIR, local[1]));
  const url = new URL(u);
  if (url.protocol !== "https:" || !/(^|\.)fal\.media$/.test(url.hostname)) throw new Error("Only clips made in this app can be combined");
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("Couldn't fetch a clip (link expired?)");
  return Buffer.from(await r.arrayBuffer());
}

export async function POST(req: Request) {
  if (process.platform !== "darwin") return Response.json({ error: "Combining runs on your Mac only" }, { status: 501 });
  const { clips } = (await req.json()) as { clips?: unknown[] };
  if (!Array.isArray(clips) || clips.length < 2 || clips.length > 60) return Response.json({ error: "Send 2–60 clips" }, { status: 400 });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vbx-combine-"));
  try {
    const files: string[] = [];
    for (let i = 0; i < clips.length; i++) {
      const buf = await clipBytes(clips[i]);
      if (buf.length > 200_000_000) throw new Error("Clip too large");
      const f = path.join(dir, `${String(i).padStart(3, "0")}.mp4`);
      await fs.writeFile(f, buf);
      files.push(f);
    }
    const out = path.join(dir, "combined.mp4");
    const { stdout } = await run(await combiner(), [out, ...files], { timeout: 240_000 });
    const data = await fs.readFile(out);
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "video/mp4", "X-Combine": stdout.trim().slice(0, 80) } });
  } catch (e) {
    console.error("[combine]", e);
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 300) : "Combine failed" }, { status: 500 });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
