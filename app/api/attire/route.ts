// Attire change on a still image. The mask is made on this Mac (scripts/attiremask.swift), the repaint runs on RunPod.
// Undress states only accept images this app generated from a description (an ".origin" marker written at that time),
// including the last frame of a clip made from one (see /api/generate);
// an uploaded image can only get a different clothed outfit.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ATTIRE, attirePrompt, regenWear, type AttireState } from "@/lib/attire";
import { imageSize } from "@/lib/imageModels";
import { bodyNegative, type Body } from "@/lib/body";
import { resolveLoras, withTriggers } from "@/lib/loras";
import { NSFW_NEGATIVE } from "@/lib/presets";
import { runpodFetch, runpodReady, wanAttireWorkflow, zImageAttireWorkflow, zImageWorkflow } from "@/lib/runpod";
import { OUT_DIR, track } from "@/lib/store";


export const runtime = "nodejs";
const run = promisify(execFile);

async function tool(): Promise<string> {
  const src = path.join(process.cwd(), "scripts", "attiremask.swift");
  const bin = path.join(process.cwd(), ".cache", "attiremask");
  const [s, b] = await Promise.all([fs.stat(src), fs.stat(bin).catch(() => null)]);
  if (!b || b.mtimeMs < s.mtimeMs) {
    await fs.mkdir(path.dirname(bin), { recursive: true });
    await run("swiftc", ["-O", src, "-o", bin], { timeout: 240_000 });
  }
  return bin;
}

export async function POST(req: Request) {
  if (process.platform !== "darwin") return Response.json({ error: "Runs on your Mac only" }, { status: 501 });
  const b = (await req.json()) as { source?: string; imageData?: string; state?: string; body?: Body; outfit?: string; seed?: number; engine?: string };
  const st = ATTIRE.find((x) => x.id === b.state);
  if (!st) return Response.json({ error: "Unknown attire state" }, { status: 400 });
  const src = /^\/api\/file\/([A-Za-z0-9-]{6,80}?)-(\d{1,2}|last|anchored)(-face)?\.png$/.exec(b.source || "");
  const up = /^data:image\/(jpeg|png|webp);base64,(.+)$/s.exec(b.imageData || "");
  const made = src ? await fs.stat(path.join(OUT_DIR, `${src[1]}.origin`)).then(() => true, () => false) : false;
  if (st.undress && !made) return Response.json({ error: "Undress states only work on images generated in this app from a description. An uploaded image can get a new outfit." }, { status: 403 });
  if (!src && !up) return Response.json({ error: "No image" }, { status: 400 });
  if (up && up[2].length > 9_000_000) return Response.json({ error: "Image too large" }, { status: 413 });

  // Prompt-only redraw (default for images made here with Z-Image): same seed and description, only the clothing
  // sentence swapped. Bodies come out natural; the app then pastes her original face back on (see Studio).
  if (src && made && b.engine !== "wan") {
    const o = await fs.readFile(path.join(OUT_DIR, `${src[1]}.origin`), "utf8").then((t) => { try { return JSON.parse(t); } catch { return null; } });
    if (o?.prompt && o.dress && typeof o.seed === "number" && o.prompt.includes(o.dress)) {
      const body = (b.body && typeof b.body === "object" ? b.body : {}) as Body;
      const wear = regenWear(st.id as AttireState, body, String(b.outfit || "").slice(0, 200));
      const prompt = String(o.prompt).replace(o.dress, wear).slice(0, 2600);
      const pick = Math.min(4, Math.max(1, Number(src[2]) || 1));
      const size = imageSize("runpod-zimage", o.aspect || "9:16");
      const input = zImageWorkflow({ prompt, seed: o.seed, ...size, count: pick, strength: 1 });
      if (!runpodReady()) return Response.json({ demo: true, requestId: `demo-${Date.now()}`, seed: o.seed, prompt });
      const r = await runpodFetch("/run", { method: "POST", body: JSON.stringify({ input }) });
      if (!r.ok) return Response.json({ error: "RunPod rejected the job", detail: r.body }, { status: 502 });
      const id = (r.body as { id: string }).id;
      await fs.writeFile(path.join(OUT_DIR, `${id}.origin`), JSON.stringify({ app: true, seed: o.seed, prompt, dress: wear, model: "runpod-zimage", aspect: o.aspect, count: pick }));
      track(id);
      return Response.json({ requestId: id, seed: o.seed, prompt, pick, faceRef: b.source, mode: "prompt" });
    }
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vbx-attire-"));
  try {
    const inFile = src ? path.join(OUT_DIR, `${src[1]}-${src[2]}${src[3] || ""}.png`) : path.join(dir, `in.${up![1] === "jpeg" ? "jpg" : up![1]}`);
    if (!src) await fs.writeFile(inFile, Buffer.from(up![2], "base64"));
    const maskFile = path.join(dir, "mask.png");
    const { stdout } = await run(await tool(), [inFile, maskFile, st.region], { timeout: 90_000 });
    const m = /^ok (\d+) (\d+) ([\d.]+)$/.exec(stdout.trim().split("\n").pop() || "");
    if (!m) return Response.json({ error: `Couldn't find her in the picture (${stdout.trim().slice(0, 80) || "no result"}).` }, { status: 422 });
    if (Number(m[3]) < 0.02) return Response.json({ error: "Couldn't find the clothed area in the picture." }, { status: 422 });
    // About 1080p: long side 1920, both sides a multiple of 16.
    const w0 = Number(m[1]), h0 = Number(m[2]), k = 1920 / Math.max(w0, h0);
    const width = Math.round((w0 * k) / 16) * 16, height = Math.round((h0 * k) / 16) * 16;
    const body = (b.body && typeof b.body === "object" ? b.body : {}) as Body;
    const { prompt, loras: picks } = attirePrompt(st.id as AttireState, body, String(b.outfit || "").slice(0, 200));
    const loras = resolveLoras(picks, "image");
    const seed = typeof b.seed === "number" ? b.seed : Math.floor(Math.random() * 2 ** 31);
    const data = async (f: string) => `data:image/png;base64,${(await fs.readFile(f)).toString("base64")}`;
    const image = src ? await data(inFile) : b.imageData!;
    // Repaint strength: default per state; the request may set 0.5-1 (used for tuning).
    const dIn = Number((b as { denoise?: unknown }).denoise);
    const denoise = Number.isFinite(dIn) && dIn >= 0.5 && dIn <= 1 ? dIn : st.id === "outfit" ? 0.88 : 0.92;
    const input = b.engine === "wan" ? wanAttireWorkflow({ prompt: withTriggers(prompt.slice(0, 2600), loras), negative: `${NSFW_NEGATIVE}, ${bodyNegative(body)}`, seed, width, height, denoise, image, mask: await data(maskFile), loras })
      : zImageAttireWorkflow({ prompt: prompt.slice(0, 2600), seed, width, height, denoise, image, mask: await data(maskFile) });
    if (!runpodReady()) return Response.json({ demo: true, requestId: `demo-${Date.now()}`, seed, prompt });
    const r = await runpodFetch("/run", { method: "POST", body: JSON.stringify({ input }) });
    if (!r.ok) {
      console.error(`[attire] runpod rejected (${r.status}):`, JSON.stringify(r.body).slice(0, 800));
      return Response.json({ error: "RunPod rejected the job", detail: r.body }, { status: 502 });
    }
    const id = (r.body as { id: string }).id;
    // The result of an app-made image is still an app-made image.
    if (made) await fs.writeFile(path.join(OUT_DIR, `${id}.origin`), "app\n");
    track(id);
    return Response.json({ requestId: id, seed, prompt, width, height });
  } catch (e) {
    console.error("[attire]", e);
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 200) : "Attire change failed" }, { status: 500 });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
