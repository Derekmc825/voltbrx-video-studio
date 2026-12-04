import { demoMode, falFetch, isQueueUrl } from "@/lib/fal";
import { runpodFetch, runpodReady } from "@/lib/runpod";

export const runtime = "nodejs";

// Polls one job. Returns { state: "queued" | "running" | "done" | "failed", videoUrl?, position? }.
export async function POST(req: Request) {
  const { requestId, statusUrl, responseUrl, backend } = (await req.json()) as { requestId: string; statusUrl: string; responseUrl: string; backend?: string };
  if (backend === "runpod") return runpodStatus(requestId);

  if (demoMode() || requestId?.startsWith("demo-")) {
    const age = Date.now() - Number(requestId.slice(5));
    return Response.json(age > 6000 ? { state: "done", demo: true } : { state: age > 2000 ? "running" : "queued", position: 0 });
  }
  if (!isQueueUrl(statusUrl) || !isQueueUrl(responseUrl)) return Response.json({ error: "Bad job URL" }, { status: 400 });

  const s = await falFetch(statusUrl, { method: "GET" });
  if (!s.ok) {
    console.error(`[status] ${requestId} status check failed (${s.status}):`, JSON.stringify(s.body).slice(0, 800));
    return Response.json({ state: "failed", error: s.body }, { status: 200 });
  }
  const st = s.body as { status: string; queue_position?: number };
  if (st.status === "IN_QUEUE") return Response.json({ state: "queued", position: st.queue_position ?? null });
  if (st.status === "IN_PROGRESS") return Response.json({ state: "running" });

  const r = await falFetch(responseUrl, { method: "GET" });
  const out = r.body as { video?: { url?: string }; images?: { url?: string }[]; seed?: number; detail?: unknown };
  const imgs = (out?.images || []).map((i) => i.url).filter(Boolean) as string[];
  if (r.ok && imgs.length) return Response.json({ state: "done", images: imgs, seed: out.seed });
  if (!r.ok || !out?.video?.url) {
    console.error(`[status] ${requestId} failed (${r.status}):`, JSON.stringify(out?.detail ?? r.body).slice(0, 800));
    return Response.json({ state: "failed", error: out?.detail ?? r.body });
  }
  return Response.json({ state: "done", videoUrl: out.video.url, seed: out.seed });
}

type RpImage = { filename?: string; type?: string; data?: string };
type RpStatus = { status: string; executionTime?: number; error?: unknown; output?: { images?: RpImage[]; error?: unknown; details?: unknown; errors?: unknown } };

async function runpodStatus(id: string) {
  if (id?.startsWith("demo-") || !runpodReady()) {
    const age = Date.now() - Number(id.slice(5));
    return Response.json(age > 6000 ? { state: "done", demo: true } : { state: age > 2000 ? "running" : "queued" });
  }
  if (!/^[A-Za-z0-9-]+$/.test(id)) return Response.json({ error: "Bad job id" }, { status: 400 });
  const r = await runpodFetch(`/status/${id}`, { method: "GET" });
  if (!r.ok) {
    console.error(`[status] runpod ${id} (${r.status}):`, JSON.stringify(r.body).slice(0, 800));
    return Response.json({ state: "failed", error: r.body });
  }
  const st = r.body as RpStatus;
  if (st.status === "IN_QUEUE") return Response.json({ state: "queued" });
  if (st.status === "IN_PROGRESS") return Response.json({ state: "running" });
  const seconds = st.executionTime ? st.executionTime / 1000 : undefined;
  const rate = Number(process.env.RUNPOD_USD_PER_SEC || 0);
  const cost = seconds && rate ? Math.round(seconds * rate * 1000) / 1000 : undefined;
  const all = (st.output?.images || []).filter((i) => i.data);
  const img = all[0];
  if (st.status !== "COMPLETED" || !img?.data) {
    const err = st.error ?? st.output?.error ?? st.output?.details ?? st.output?.errors ?? st.status;
    console.error(`[status] runpod ${id} failed:`, JSON.stringify(err).slice(0, 800));
    return Response.json({ state: "failed", error: err, seconds, cost });
  }
  const ext = (img.filename || "").split(".").pop()?.toLowerCase();
  const mime = ext === "mp4" ? "video/mp4" : ext === "webm" ? "video/webm" : ext === "gif" ? "image/gif" : ext === "png" ? "image/png" : "image/webp";
  const toUrl = (i: RpImage, mt: string) => (i.type === "s3_url" ? i.data! : `data:${mt};base64,${i.data}`);
  // Stills (PNG from SaveImage) come back as a list; clips come back as one animated WebP / MP4.
  if (ext === "png" || ext === "jpg" || ext === "jpeg") {
    return Response.json({ state: "done", images: all.map((i) => toUrl(i, ext === "png" ? "image/png" : "image/jpeg")), seconds, cost });
  }
  const videoUrl = toUrl(img, mime);
  return Response.json({ state: "done", videoUrl, kind: mime.startsWith("video/") ? "video" : "image", seconds, cost });
}
