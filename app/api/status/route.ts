import { demoMode, falFetch, isQueueUrl } from "@/lib/fal";

export const runtime = "nodejs";

// Polls one job. Returns { state: "queued" | "running" | "done" | "failed", videoUrl?, position? }.
export async function POST(req: Request) {
  const { requestId, statusUrl, responseUrl } = (await req.json()) as { requestId: string; statusUrl: string; responseUrl: string };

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
  const out = r.body as { video?: { url?: string }; seed?: number; detail?: unknown };
  if (!r.ok || !out?.video?.url) {
    console.error(`[status] ${requestId} failed (${r.status}):`, JSON.stringify(out?.detail ?? r.body).slice(0, 800));
    return Response.json({ state: "failed", error: out?.detail ?? r.body });
  }
  return Response.json({ state: "done", videoUrl: out.video.url, seed: out.seed });
}
