// Wan image-to-video models on fal.ai. Prices are fal's listed rates when this was written (Dec 2026);
// check fal.ai before relying on them.

export type Resolution = "480p" | "580p" | "720p" | "1080p";
export type Aspect = "9:16" | "1:1" | "16:9" | "auto";

export type Length =
  | { kind: "fixed"; seconds: number } // model picks its own length
  | { kind: "slider"; fps: number; max: number } // num_frames = seconds × fps + 1 (max 161 frames)
  | { kind: "choice"; options: number[] }; // duration enum

export type ModelInfo = {
  id: string; // fal endpoint id (image-to-video)
  t2vId?: string; // text-to-video endpoint, used when no photo is given
  family: "2.2" | "2.6" | "runpod";
  name: string;
  note: string;
  resolutions: Resolution[];
  length: Length;
  sound: "none" | "toggle"; // toggle = generate_audio on/off
  price: (res: Resolution, seconds: number, sound: boolean) => number; // USD estimate
};

export const MODELS: ModelInfo[] = [
  {
    id: "fal-ai/wan/v2.2-a14b/image-to-video/turbo",
    t2vId: "fal-ai/wan/v2.2-a14b/text-to-video/turbo",
    family: "2.2",
    name: "Wan 2.2 Turbo",
    note: "Fast and cheapest, ~5 s, no sound, max 720p. Best for drafts.",
    resolutions: ["480p", "580p", "720p"],
    length: { kind: "fixed", seconds: 5 },
    sound: "none",
    price: (r) => ({ "480p": 0.05, "580p": 0.075, "720p": 0.1, "1080p": 0 })[r],
  },
  {
    id: "fal-ai/wan/v2.2-a14b/image-to-video",
    t2vId: "fal-ai/wan/v2.2-a14b/text-to-video",
    family: "2.2",
    name: "Wan 2.2 A14B",
    note: "Wan 2.2 best quality, 2–10 s, no sound, max 720p.",
    resolutions: ["480p", "580p", "720p"],
    length: { kind: "slider", fps: 16, max: 10 },
    sound: "none",
    price: (r, s) => ({ "480p": 0.04, "580p": 0.06, "720p": 0.08, "1080p": 0 })[r] * s,
  },
  {
    id: "wan/v2.6/image-to-video/flash",
    family: "2.6",
    name: "Wan 2.6 Flash",
    note: "1080p, 5/10/15 s, optional sound. Sound off costs half. Needs a photo.",
    resolutions: ["720p", "1080p"],
    length: { kind: "choice", options: [5, 10, 15] },
    sound: "toggle",
    price: (r, s, snd) => (r === "1080p" ? 0.075 : 0.05) * s * (snd ? 1 : 0.5),
  },
  {
    id: "wan/v2.6/image-to-video",
    t2vId: "wan/v2.6/text-to-video",
    family: "2.6",
    name: "Wan 2.6",
    note: "Wan 2.6 full model, 1080p, 5/10/15 s. Highest quality, highest price.",
    resolutions: ["720p", "1080p"],
    length: { kind: "choice", options: [5, 10, 15] },
    sound: "none",
    price: (r, s) => (r === "1080p" ? 0.15 : 0.1) * s,
  },
];

// NSFW mode: your own ComfyUI on RunPod Serverless (see lib/runpod.ts). Billed by GPU time, shown per clip.
export const RUNPOD_MODEL: ModelInfo = {
  id: "runpod/wan22-aio",
  t2vId: "runpod/wan22-aio",
  family: "runpod",
  name: "Your RunPod · Wan 2.2 AIO",
  note: "Your own ComfyUI endpoint. No outside content filter. Cost = GPU time, shown on each clip.",
  resolutions: ["480p", "720p"],
  length: { kind: "slider", fps: 16, max: 10 },
  sound: "none",
  price: () => 0,
};

// Full Wan 2.2 image-to-video: separate High + Low noise models, 8 steps split 4/4, lightx2v speed LoRAs.
// Higher quality and runs High/Low LoRA pairs as their makers intended. Needs a start image.
export const RUNPOD_FULL_MODEL: ModelInfo = {
  id: "runpod/wan22-full",
  family: "runpod",
  name: "Your RunPod · Wan 2.2 full (High + Low)",
  note: "Two-stage Wan 2.2 image-to-video with High + Low LoRA pairs. Better quality, about 2x slower. Needs a start image.",
  resolutions: ["480p", "720p"],
  length: { kind: "slider", fps: 16, max: 10 },
  sound: "none",
  price: () => 0,
};
export const RUNPOD_MODELS = [RUNPOD_MODEL, RUNPOD_FULL_MODEL];

export function getModel(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id) ?? RUNPOD_MODELS.find((m) => m.id === id);
}

export function lengthOf(m: ModelInfo, seconds: number): number {
  if (m.length.kind === "fixed") return m.length.seconds;
  if (m.length.kind === "slider") return Math.min(m.length.max, Math.max(2, Math.round(seconds)));
  const opts = m.length.options;
  return opts.reduce((best, o) => (Math.abs(o - seconds) < Math.abs(best - seconds) ? o : best), opts[0]);
}

// RunPod (your GPU) cost estimate, in GPU seconds. Rough, from test clips on an RTX 4090 (Dec 2026):
// a 2 s 480p clip took ~80-110 s with a cold start, most of it loading the 23 GB model. "cold" adds that start-up;
// "warm" is a worker that just finished another job. 720p costs ~2.5x per frame; smoothing adds a little.
export function runpodEstimate(o: { media: "video" | "image"; resolution: string; seconds: number; count: number; smooth?: boolean; steps?: number }) {
  const STARTUP = 55;
  let warm: number;
  if (o.media === "image") warm = 8 + 5 * Math.max(1, o.count);
  else {
    // Measured on an RTX 4090: 81 frames at 720p / 8 steps = ~420 s, 49 frames = ~215 s (grows faster than the frame count);
    // 480p / 4 steps / 81 frames = ~64 s. Steps scale the sampling part.
    const frames = Math.round(o.seconds * 16) + 1;
    const k = o.resolution === "720p" ? 420 : 140;
    const stepFactor = 0.35 + 0.65 * ((o.steps || 4) / 8);
    warm = k * Math.pow(frames / 81, 1.3) * stepFactor * (o.smooth ? 1 : 0.95) * Math.max(1, o.count);
  }
  return { warm: Math.round(warm), cold: Math.round(warm + STARTUP) };
}
