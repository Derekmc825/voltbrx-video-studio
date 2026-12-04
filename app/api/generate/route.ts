import { getModel, lengthOf, type Aspect, type Resolution } from "@/lib/models";
import { NEGATIVE_PROMPT } from "@/lib/presets";
import { demoMode, falFetch, QUEUE } from "@/lib/fal";

export const runtime = "nodejs";

type Body = { imageUrl: string; prompt: string; model: string; resolution: Resolution; aspect: Aspect; seconds?: number; sound?: boolean; seed?: number };

// Starts one video job on fal's queue and returns at once; the browser polls /api/status.
// (Videos take 1–5 minutes, longer than a Vercel function should wait.)
export async function POST(req: Request) {
  const b = (await req.json()) as Body;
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
