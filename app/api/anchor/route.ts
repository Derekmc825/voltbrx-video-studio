// Face re-anchor at a clip hand-off: blends the face from the plan's original start image onto the previous clip's
// last frame (scripts/faceanchor.swift, Apple Vision). Local only. Returns the new start frame's URL.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { OUT_DIR } from "@/lib/store";

export const runtime = "nodejs";
const run = promisify(execFile);

async function tool(): Promise<string> {
  const src = path.join(process.cwd(), "scripts", "faceanchor.swift");
  const bin = path.join(process.cwd(), ".cache", "faceanchor");
  const [s, b] = await Promise.all([fs.stat(src), fs.stat(bin).catch(() => null)]);
  if (!b || b.mtimeMs < s.mtimeMs) {
    await fs.mkdir(path.dirname(bin), { recursive: true });
    await run("swiftc", ["-O", src, "-o", bin], { timeout: 240_000 });
  }
  return bin;
}

export async function POST(req: Request) {
  if (process.platform !== "darwin") return Response.json({ error: "Runs on your Mac only" }, { status: 501 });
  const { target, ref } = (await req.json()) as { target?: string; ref?: string };
  const t = /^\/api\/file\/([A-Za-z0-9-]{6,90})-(last|\d{1,2})\.png$/.exec(target || "");
  const r = /^data:image\/(jpeg|png|webp);base64,(.+)$/s.exec(ref || "");
  const rf = /^\/api\/file\/([A-Za-z0-9-]{6,90}-(?:last|\d{1,2})(?:-face)?)\.png$/.exec(ref || "");
  if (!t || (!r && !rf)) return Response.json({ error: "Bad request" }, { status: 400 });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vbx-anchor-"));
  try {
    let refFile: string;
    if (rf) refFile = path.join(OUT_DIR, `${rf[1]}.png`);
    else {
      refFile = path.join(dir, `ref.${r![1] === "jpeg" ? "jpg" : r![1]}`);
      await fs.writeFile(refFile, Buffer.from(r![2], "base64"));
    }
    const out = path.join(OUT_DIR, t[2] === "last" ? `${t[1]}-anchored.png` : `${t[1]}-${t[2]}-face.png`);
    const { stdout } = await run(await tool(), [refFile, path.join(OUT_DIR, `${t[1]}-${t[2]}.png`), out], { timeout: 60_000 });
    const note = stdout.trim().split("\n").pop() || "";
    return Response.json({ url: `/api/file/${path.basename(out)}`, applied: note.startsWith("ok"), note });
  } catch (e) {
    console.error("[anchor]", e);
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 200) : "Face re-anchor failed" }, { status: 500 });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
