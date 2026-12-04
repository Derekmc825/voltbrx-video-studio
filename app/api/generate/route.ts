import { getModel, type Aspect, type Resolution } from "@/lib/models";
import { NEGATIVE_PROMPT } from "@/lib/presets";
import { demoMode, falFetch, QUEUE } from "@/lib/fal";

export const runtime = "nodejs";

type Body = { imageUrl: string; prompt: string; model: string; resolution: Resolution; aspect: Aspect; seconds?: number; seed?: number };

// Starts one video job on fal's queue and returns at once; the browser polls /api/status.
// (Videos take 1–5 minutes, longer than a Vercel function should wait.)
export async function POST(req: Request) {
  const b = (await req.json()) as Body;
  const m = getModel(b.model);
  if (!m) return Response.json({ error: "Unknown model" }, { status: 400 });
  if (!b.imageUrl || !b.prompt) return Response.json({ error: "Image and prompt are required" }, { status: 400 });
  if (!m.resolutions.includes(b.resolution)) return Response.json({ error: "Resolution not offered by this model" }, { status: 400 });

  const input: Record<string, unknown> = {
    image_url: b.imageUrl,
    prompt: b.prompt.slice(0, 1500),
    resolution: b.resolution,
    aspect_ratio: b.aspect,
  };
  if (typeof b.seed === "number") input.seed = b.seed;
  if (m.lengthControl) {
    const secs = Math.min(10, Math.max(2, Number(b.seconds) || 5));
    input.num_frames = Math.min(161, Math.max(17, Math.round(secs * m.fps) + 1));
    input.frames_per_second = m.fps;
    input.negative_prompt = NEGATIVE_PROMPT;
  }

  if (demoMode()) {
    return Response.json({ demo: true, requestId: `demo-${Date.now()}`, statusUrl: "", responseUrl: "" });
  }
  const r = await falFetch(`${QUEUE}/${m.id}`, { method: "POST", body: JSON.stringify(input) });
  if (!r.ok) return Response.json({ error: "fal rejected the job", detail: r.body }, { status: 502 });
  const q = r.body as { request_id: string; status_url: string; response_url: string };
  return Response.json({ requestId: q.request_id, statusUrl: q.status_url, responseUrl: q.response_url });
}
