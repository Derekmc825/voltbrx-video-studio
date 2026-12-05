import { getModel, lengthOf, type Aspect, type Resolution } from "@/lib/models";
import { NEGATIVE_PROMPT, NSFW_NEGATIVE } from "@/lib/presets";
import { demoMode, falFetch, QUEUE } from "@/lib/fal";
import { runpodFetch, runpodReady, wanAioWorkflow, wanFullWorkflow } from "@/lib/runpod";
import { resolveLoras, withTriggers } from "@/lib/loras";
import fs from "node:fs/promises";
import path from "node:path";
import { OUT_DIR, track } from "@/lib/store";
import { sentFromApp } from "@/lib/provenance";

export const runtime = "nodejs";

type Body = { backend?: "fal" | "runpod"; imageData?: string; imageUrl: string; prompt: string; model: string; resolution: Resolution; aspect: Aspect; seconds?: number; sound?: boolean; seed?: number; loras?: unknown; smooth?: boolean; accelHigh?: number; accelLow?: number; steps?: number; sampler?: string; refData?: string; negative?: string; startFrom?: string; refFrom?: string };

// Starts one video job on fal's queue and returns at once; the browser polls /api/status.
// (Videos take 1–5 minutes, longer than a Vercel function should wait.)
export async function POST(req: Request) {
  const b = (await req.json()) as Body;
  if (b.backend === "runpod") return runpodJob(b);
  const m = getModel(b.model);
  if (!m) return Response.json({ error: "Unknown model" }, { status: 400 });
  if (!b.prompt?.trim()) return Response.json({ error: "Write a prompt" }, { status: 400 });
  // No photo = text-to-video (the model invents the shirt; your real print won't appear).
  const t2v = !b.imageUrl;
  const endpoint = t2v ? m.t2vId : m.id;
  if (!endpoint) return Response.json({ error: `${m.name} needs a product photo` }, { status: 400 });
  if (!m.resolutions.includes(b.resolution)) return Response.json({ error: "Resolution not offered by this model" }, { status: 400 });

  const secs = lengthOf(m, Number(b.seconds) || 5);
  const input: Record<string, unknown> = { prompt: b.prompt.slice(0, 1500), resolution: b.resolution };
  if (!t2v) input.image_url = b.imageUrl;
  if (typeof b.seed === "number") input.seed = b.seed;
  // Content filters: off wherever fal lets an account choose. Wan 2.2 accepts this for everyone.
  // Wan 2.6 only accepts "off" once fal has approved the account, so it's opt-in via FAL_WAN26_FILTER_OFF=1.
  if (m.family === "2.2") { input.enable_safety_checker = false; input.enable_output_safety_checker = false; }
  else if (process.env.FAL_WAN26_FILTER_OFF === "1") input.enable_safety_checker = false;

  if (m.family === "2.2") {
    input.aspect_ratio = t2v && b.aspect === "auto" ? "16:9" : b.aspect;
    if (m.length.kind === "slider") {
      input.num_frames = Math.min(161, Math.max(17, secs * m.length.fps + 1));
      input.frames_per_second = m.length.fps;
      input.negative_prompt = NEGATIVE_PROMPT;
    }
  } else {
    // Wan 2.6 image-to-video has no aspect setting: the browser pads the photo to the chosen shape before upload.
    if (t2v) input.aspect_ratio = b.aspect === "auto" ? "16:9" : b.aspect;
    input.duration = String(secs);
    input.negative_prompt = NEGATIVE_PROMPT.slice(0, 500);
    input.enable_prompt_expansion = false; // keep our product wording as written
    if (m.sound === "toggle") input.generate_audio = !!b.sound;
  }

  if (demoMode()) {
    return Response.json({ demo: true, t2v, requestId: `demo-${Date.now()}`, statusUrl: "", responseUrl: "" });
  }
  const r = await falFetch(`${QUEUE}/${m.id}`, { method: "POST", body: JSON.stringify(input) });
  if (!r.ok) {
    console.error(`[generate] ${endpoint} rejected (${r.status}):`, JSON.stringify(r.body).slice(0, 800));
    return Response.json({ error: "fal rejected the job", detail: r.body }, { status: 502 });
  }
  console.log(`[generate] ${endpoint} queued ${(r.body as { request_id: string }).request_id} photo=${!t2v}`);
  const q = r.body as { request_id: string; status_url: string; response_url: string };
  return Response.json({ requestId: q.request_id, statusUrl: q.status_url, responseUrl: q.response_url });
}

// NSFW mode: your own ComfyUI on RunPod Serverless. No outside content filter; your endpoint, your rules
// (still never minors or real people without consent).
async function runpodJob(b: Body) {
  if (!b.prompt?.trim()) return Response.json({ error: "Write a prompt" }, { status: 400 });
  const seconds = Math.min(10, Math.max(2, Number(b.seconds) || 5));
  const resolution = b.resolution === "720p" ? "720p" : "480p";
  const seed = typeof b.seed === "number" ? b.seed : Math.floor(Math.random() * 2 ** 31);
  const image = b.imageData && /^data:image\/(jpeg|png|webp);base64,/.test(b.imageData) ? b.imageData : undefined;
  if (image && image.length > 7_000_000) return Response.json({ error: "Photo too large" }, { status: 413 });
  const ref = b.refData && /^data:image\/(jpeg|png|webp);base64,/.test(b.refData) && b.refData.length < 3_000_000 ? b.refData : undefined;
  const loras = resolveLoras(b.loras, "video");
  const prompt = withTriggers(b.prompt.slice(0, 2600), loras);
  // Extra negatives from the body picks (plain words only).
  const negative = [NSFW_NEGATIVE, typeof b.negative === "string" ? b.negative.replace(/[^a-zA-Z0-9 ,'-]/g, "").slice(0, 400) : ""].filter(Boolean).join(", ");
  const full = b.model === "runpod/wan22-full" && process.env.WAN_FULL === "1";
  if (full && !image) return Response.json({ error: "Wan 2.2 full needs a start image" }, { status: 400 });
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(2, Math.max(0, v)) : d);
  const input = full
    ? wanFullWorkflow({ prompt, negative, seed, resolution, aspect: b.aspect, seconds, image: image!, loras, smooth: !!b.smooth, accelHigh: num(b.accelHigh, 0.5), accelLow: num(b.accelLow, 1) })
    : wanAioWorkflow({ prompt, negative, seed, resolution, aspect: b.aspect, seconds, image, loras, smooth: !!b.smooth, steps: Number(b.steps) || undefined, sampler: typeof b.sampler === "string" ? b.sampler : undefined, ref });

  if (!runpodReady()) return Response.json({ demo: true, requestId: `demo-${Date.now()}`, seed });
  const r = await runpodFetch("/run", { method: "POST", body: JSON.stringify({ input }) });
  if (!r.ok) {
    console.error(`[generate] runpod rejected (${r.status}):`, JSON.stringify(r.body).slice(0, 800));
    return Response.json({ error: "RunPod rejected the job", detail: r.body }, { status: 502 });
  }
  const id = (r.body as { id: string }).id;

  const made =
    (!image || (await sentFromApp(image, b.startFrom))) &&
    (!ref || (await sentFromApp(ref, b.refFrom)));

  // Save an origin marker for every generated clip.
  await fs
    .writeFile(
      path.join(OUT_DIR, `${id}.origin`),
      JSON.stringify({
        app: made,
        from: "video",
      }),
    )
    .catch((e) => console.error("[generate] origin", e));

  track(id); // Keep checking in the background and save the clip.

  console.log(
    `[generate] runpod queued ${id} model=${full ? "full" : "aio"} photo=${!!image} loras=${loras.length} smooth=${!!b.smooth} steps=${b.steps ?? "default"} appMade=${made}`,
  );

  return Response.json({ requestId: id, seed });
}