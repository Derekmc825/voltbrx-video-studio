// Server-only: saves finished RunPod results to ./outputs and keeps checking running jobs in the background,
// so clips survive page reloads and background tabs. Local use only (next start on your Mac).
import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { runpodFetch } from "@/lib/runpod";

export const OUT_DIR = path.join(process.cwd(), "outputs");
export const SAFE_ID = /^[A-Za-z0-9-]{6,80}$/;

export type JobResult = {
  state: "queued" | "running" | "done" | "failed";
  videoUrl?: string; lastFrame?: string; images?: string[]; kind?: "video" | "image";
  seconds?: number; cost?: number; error?: unknown; finishedAt?: number;
};

type RpImage = { filename?: string; type?: string; data?: string };
type RpStatus = { status: string; executionTime?: number; error?: unknown; output?: { images?: RpImage[]; error?: unknown; details?: unknown; errors?: unknown } };

const metaPath = (id: string) => path.join(OUT_DIR, `${id}.json`);
const extOf = (i: RpImage) => (i.filename || "").split(".").pop()?.toLowerCase() || "";

async function bytes(i: RpImage): Promise<Buffer> {
  if (i.type === "s3_url") return Buffer.from(await (await fetch(i.data!, { cache: "no-store" })).arrayBuffer());
  return Buffer.from(i.data!, "base64");
}

async function readSaved(id: string): Promise<JobResult | null> {
  try { return JSON.parse(await fs.readFile(metaPath(id), "utf8")); } catch { return null; }
}

// One check of a RunPod job. On a finished job: writes the files + a small .json, and returns local /api/file URLs.
export async function checkJob(id: string): Promise<JobResult> {
  const saved = await readSaved(id);
  if (saved) return saved;
  const r = await runpodFetch(`/status/${id}`, { method: "GET" });
  if (!r.ok) {
    console.error(`[status] runpod ${id} (${r.status}):`, JSON.stringify(r.body).slice(0, 800));
    return { state: "failed", error: r.body };
  }
  const st = r.body as RpStatus;
  if (st.status === "IN_QUEUE") return { state: "queued" };
  if (st.status === "IN_PROGRESS") return { state: "running" };
  const seconds = st.executionTime ? st.executionTime / 1000 : undefined;
  const rate = Number(process.env.RUNPOD_USD_PER_SEC || 0);
  const cost = seconds && rate ? Math.round(seconds * rate * 1000) / 1000 : undefined;
  const all = (st.output?.images || []).filter((i) => i.data);
  let res: JobResult;
  if (st.status !== "COMPLETED" || !all.length) {
    const err = st.error ?? st.output?.error ?? st.output?.details ?? st.output?.errors ?? st.status;
    console.error(`[status] runpod ${id} failed:`, JSON.stringify(err).slice(0, 800));
    res = { state: "failed", error: err, seconds, cost, finishedAt: Date.now() };
  } else {
    await fs.mkdir(OUT_DIR, { recursive: true });
    const video = all.find((i) => ["mp4", "webm", "webp", "gif"].includes(extOf(i)));
    const stills = all.filter((i) => ["png", "jpg", "jpeg"].includes(extOf(i)));
    res = { state: "done", seconds, cost, finishedAt: Date.now() };
    if (video) {
      const ext = extOf(video);
      await fs.writeFile(path.join(OUT_DIR, `${id}.${ext}`), await bytes(video));
      res.videoUrl = `/api/file/${id}.${ext}`;
      res.kind = ext === "mp4" || ext === "webm" ? "video" : "image";
      // The clip's final frame, saved losslessly by the workflow (filename prefix "lab-last"): the next clip starts from it.
      const last = stills.find((i) => (i.filename || "").startsWith("lab-last"));
      if (last) {
        await fs.writeFile(path.join(OUT_DIR, `${id}-last.png`), await bytes(last));
        res.lastFrame = `/api/file/${id}-last.png`;
      }
    } else {
      res.images = [];
      for (let n = 0; n < stills.length; n++) {
        const ext = extOf(stills[n]) === "png" ? "png" : "jpg";
        await fs.writeFile(path.join(OUT_DIR, `${id}-${n + 1}.${ext}`), await bytes(stills[n]));
        res.images.push(`/api/file/${id}-${n + 1}.${ext}`);
      }
    }
  }
  if (res.state === "done" || st.status === "FAILED" || st.status === "CANCELLED" || st.status === "TIMED_OUT") {
    await fs.mkdir(OUT_DIR, { recursive: true });
    await fs.writeFile(metaPath(id), JSON.stringify(res));
  }
  return res;
}

// Keeps checking a job every 5 s (up to 25 min) even if the browser tab is asleep, so the result is saved when it lands.
const g = globalThis as unknown as { __vbxTracked?: Set<string> };
const tracked = (g.__vbxTracked ??= new Set<string>());
export function track(id: string) {
  if (!SAFE_ID.test(id) || tracked.has(id)) return;
  tracked.add(id);
  const started = Date.now();
  const tick = async () => {
    try {
      const r = await checkJob(id);
      if (r.state === "done" || r.state === "failed" || Date.now() - started > 25 * 60_000) { tracked.delete(id); return; }
    } catch (e) {
      console.error("[track]", id, e);
    }
    setTimeout(tick, 5000);
  };
  setTimeout(tick, 5000);
}
