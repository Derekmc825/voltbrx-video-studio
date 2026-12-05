import { getImageModel, imageSize } from "@/lib/imageModels";
import type { Aspect } from "@/lib/models";
import { NEGATIVE_PROMPT, NSFW_NEGATIVE } from "@/lib/presets";
import { demoMode, falFetch, QUEUE } from "@/lib/fal";
import { runpodFetch, runpodReady, wanImageWorkflow, zImageWorkflow } from "@/lib/runpod";
import { resolveLoras, withTriggers } from "@/lib/loras";
import { OUT_DIR, track } from "@/lib/store";
import fs from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";

type Body = { backend?: "fal" | "runpod"; model: string; prompt: string; aspect: Aspect; count?: number; strength?: number; imageUrl?: string; imageData?: string; seed?: number; loras?: unknown; negative?: string; dress?: string };

// Starts an image job (text-to-image, or image-to-image when a photo is given). Polled via /api/status like videos.
export async function POST(req: Request) {
  const b = (await req.json()) as Body;
  if (!b.prompt?.trim()) return Response.json({ error: "Write a prompt" }, { status: 400 });
  const m = getImageModel(b.model);
  if (!m) return Response.json({ error: "Unknown image model" }, { status: 400 });
  const count = Math.min(m.maxImages, Math.max(1, Number(b.count) || 1));
  const seed = typeof b.seed === "number" ? b.seed : Math.floor(Math.random() * 2 ** 31);
  const size = imageSize(m.id, b.aspect);

  if (b.backend === "runpod") {
    const image = b.imageData && /^data:image\/(jpeg|png|webp);base64,/.test(b.imageData) ? b.imageData : undefined;
    const loras = resolveLoras(b.loras, "image");
    const input = m.id === "runpod-zimage"
      ? zImageWorkflow({ prompt: b.prompt.slice(0, 2600), seed, ...size, count, strength: Number(b.strength ?? 0.6), image })
      : wanImageWorkflow({ loras, prompt: withTriggers(b.prompt.slice(0, 2000), loras), negative: [NSFW_NEGATIVE, typeof b.negative === "string" ? b.negative.replace(/[^a-zA-Z0-9 ,'-]/g, "").slice(0, 300) : ""].filter(Boolean).join(", "), seed, ...size, count, strength: Number(b.strength ?? 0.6), image });
    if (!runpodReady()) return Response.json({ demo: true, requestId: `demo-${Date.now()}`, seed });
    const r = await runpodFetch("/run", { method: "POST", body: JSON.stringify({ input }) });
    if (!r.ok) {
      console.error(`[image] runpod rejected (${r.status}):`, JSON.stringify(r.body).slice(0, 800));
      return Response.json({ error: "RunPod rejected the job", detail: r.body }, { status: 502 });
    }
    const id = (r.body as { id: string }).id;
    // Made from a description alone (no input photo): mark it, so the attire tool knows this person is app-generated.
    // It also keeps the seed, prompt and clothing sentence, so the attire buttons can redraw her with only the clothes changed.
    if (!image) {
      const dress = typeof b.dress === "string" && b.dress && b.prompt.includes(b.dress) ? b.dress : "";
      await fs.mkdir(OUT_DIR, { recursive: true });
      await fs.writeFile(path.join(OUT_DIR, `${id}.origin`), JSON.stringify({ app: true, seed, prompt: b.prompt.slice(0, 2600), dress, model: m.id, aspect: b.aspect, count }));
    }
    track(id);
    return Response.json({ requestId: id, seed });
  }

  const edit = !!b.imageUrl && b.imageUrl !== "demo-photo";
  const endpoint = b.imageUrl ? m.i2i : m.t2i;
  const input: Record<string, unknown> = { prompt: b.prompt.slice(0, 1500), num_images: count, seed };
  if (m.id === "nanobanana") {
    input.aspect_ratio = b.aspect === "auto" ? (edit ? "auto" : "1:1") : b.aspect;
    if (edit) input.image_urls = [b.imageUrl];
  } else if (m.id === "seedream4") {
    input.image_size = size;
    input.enable_safety_checker = false;
    if (edit) input.image_urls = [b.imageUrl];
  } else {
    input.enable_safety_checker = false;
    if (edit) { input.image_url = b.imageUrl; input.strength = Math.min(1, Math.max(0.05, Number(b.strength ?? 0.75))); }
    else input.image_size = size;
  }

  if (demoMode()) return Response.json({ demo: true, requestId: `demo-${Date.now()}`, statusUrl: "", responseUrl: "", seed });
  const r = await falFetch(`${QUEUE}/${endpoint}`, { method: "POST", body: JSON.stringify(input) });
  if (!r.ok) {
    console.error(`[image] ${endpoint} rejected (${r.status}):`, JSON.stringify(r.body).slice(0, 800));
    return Response.json({ error: "fal rejected the job", detail: r.body }, { status: 502 });
  }
  const q = r.body as { request_id: string; status_url: string; response_url: string };
  console.log(`[image] ${endpoint} queued ${q.request_id}`);
  return Response.json({ requestId: q.request_id, statusUrl: q.status_url, responseUrl: q.response_url, seed });
}
