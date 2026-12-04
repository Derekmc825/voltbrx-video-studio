// Server-only: your own ComfyUI on a RunPod Serverless endpoint (runpod-workers/worker-comfyui).
import "server-only";
import type { Aspect } from "@/lib/models";

export function runpodConfig() {
  const key = process.env.RUNPOD_API_KEY?.trim();
  const endpoint = process.env.RUNPOD_ENDPOINT_ID?.trim();
  return key && endpoint ? { key, endpoint } : null;
}
export const runpodReady = () => runpodConfig() !== null;

export async function runpodFetch(path: string, init: RequestInit = {}) {
  const cfg = runpodConfig();
  if (!cfg) throw new Error("RunPod is not set up");
  const res = await fetch(`https://api.runpod.ai/v2/${cfg.endpoint}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
    cache: "no-store",
  });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { ok: res.ok, status: res.status, body };
}

// Output size per resolution and format (multiples of 16, as Wan expects).
const SIZES: Record<string, Record<Exclude<Aspect, "auto">, [number, number]>> = {
  "480p": { "9:16": [480, 832], "1:1": [640, 640], "16:9": [832, 480] },
  "720p": { "9:16": [720, 1280], "1:1": [960, 960], "16:9": [1280, 720] },
};
export const FPS = 16;

// Smoothing: RIFE frame interpolation (ComfyUI-Frame-Interpolation) doubles 16 fps to 32 fps.
// Needs the custom worker image (worker/Dockerfile); COMFY_RIFE=1 says the endpoint has it.
export const smoothReady = () => process.env.COMFY_RIFE === "1";

type Wf = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
type LoraUse = { file: string; strength: number };

// Chains LoraLoaderModelOnly nodes after the checkpoint and points the sampler at the last one.
function applyLoras(wf: Wf, loras: LoraUse[] = []) {
  let model: [string, number] = ["1", 0];
  loras.slice(0, 3).forEach((l, i) => {
    const id = String(20 + i);
    wf[id] = { class_type: "LoraLoaderModelOnly", inputs: { model, lora_name: l.file, strength_model: l.strength } };
    model = [id, 0];
  });
  wf["6"].inputs.model = model;
}

// ComfyUI API-format graph for a single-file Wan 2.2 "all-in-one" checkpoint (model + text encoder + VAE in one file).
// The file name and sampler settings come from env so they match whatever you put on the network volume.
// Output is an H.264 MP4 (CreateVideo + SaveVideo; worker-comfyui returns it in output.images, tested 2026-12-04).
// COMFY_OUTPUT=webp falls back to an animated WebP, which only previews on a Mac and isn't a real video file.
export function wanAioWorkflow(o: { prompt: string; negative: string; seed: number; resolution: string; aspect: Aspect; seconds: number; image?: string; loras?: LoraUse[]; smooth?: boolean }) {
  const [width, height] = SIZES[o.resolution]?.[o.aspect === "auto" ? "9:16" : o.aspect] ?? SIZES["480p"]["9:16"];
  const length = Math.min(161, Math.max(17, Math.round(o.seconds * FPS) + 1));
  const wf: Wf = {
    // Separate image-to-video and text-to-video checkpoints (e.g. Rapid AIO v10); WAN_AIO_CKPT is the fallback for both.
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: (o.image ? process.env.WAN_AIO_CKPT_I2V : process.env.WAN_AIO_CKPT_T2V) || process.env.WAN_AIO_CKPT || "wan2.2-aio.safetensors" } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["1", 1] } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: o.negative, clip: ["1", 1] } },
    "5": {
      class_type: "WanImageToVideo",
      inputs: { positive: ["2", 0], negative: ["3", 0], vae: ["1", 2], width, height, length, batch_size: 1 },
    },
    "6": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0], positive: ["5", 0], negative: ["5", 1], latent_image: ["5", 2], seed: o.seed,
        steps: Number(process.env.COMFY_STEPS || 4), cfg: Number(process.env.COMFY_CFG || 1),
        sampler_name: process.env.COMFY_SAMPLER || "euler_ancestral", scheduler: process.env.COMFY_SCHEDULER || "beta", denoise: 1,
      },
    },
    "7": { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["1", 2] } },
    "8": { class_type: "SaveAnimatedWEBP", inputs: { images: ["7", 0], filename_prefix: "lab", fps: FPS, lossless: false, quality: 85, method: "default" } },
  };
  let frames: [string, number] = ["7", 0];
  let fps = FPS;
  if (o.smooth && smoothReady()) {
    wf["30"] = {
      class_type: "RIFE VFI",
      inputs: { frames, ckpt_name: "rife47.pth", clear_cache_after_n_frames: 10, multiplier: 2, fast_mode: true, ensemble: true, scale_factor: 1, dtype: "float32", torch_compile: false, batch_size: 1 },
    };
    frames = ["30", 0];
    fps = FPS * 2;
  }
  wf["8"].inputs.images = frames;
  wf["8"].inputs.fps = fps;
  if (process.env.COMFY_OUTPUT !== "webp") {
    wf["9"] = { class_type: "CreateVideo", inputs: { images: frames, fps } };
    wf["8"] = { class_type: "SaveVideo", inputs: { video: ["9", 0], filename_prefix: "lab", format: "mp4", codec: "h264" } };
  }
  if (o.image) {
    wf["4"] = { class_type: "LoadImage", inputs: { image: "input.png" } };
    wf["5"].inputs.start_image = ["4", 0];
  }
  applyLoras(wf, o.loras);
  return { workflow: wf, images: o.image ? [{ name: "input.png", image: o.image }] : undefined };
}

// Stills from the Wan 2.2 text-to-video checkpoint: a 1-frame "video". With a photo: encode it and re-sample
// with `strength` (0.1 = small touch-ups, 1 = ignore the photo). Output: PNG via SaveImage.
export function wanImageWorkflow(o: { prompt: string; negative: string; seed: number; width: number; height: number; count: number; strength: number; image?: string; loras?: LoraUse[] }) {
  const ckpt = process.env.WAN_AIO_CKPT_T2V || process.env.WAN_AIO_CKPT || "wan2.2-aio.safetensors";
  const n = Math.min(4, Math.max(1, o.count));
  const wf: Wf = {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: ckpt } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["1", 1] } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: o.negative, clip: ["1", 1] } },
    "6": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["12", 0], seed: o.seed,
        steps: Number(process.env.COMFY_STEPS || 4), cfg: Number(process.env.COMFY_CFG || 1),
        sampler_name: process.env.COMFY_SAMPLER || "euler_ancestral", scheduler: process.env.COMFY_SCHEDULER || "beta",
        denoise: o.image ? Math.min(1, Math.max(0.05, o.strength)) : 1,
      },
    },
    "7": { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["1", 2] } },
    "8": { class_type: "SaveImage", inputs: { images: ["7", 0], filename_prefix: "lab-img" } },
  };
  if (o.image) {
    wf["4"] = { class_type: "LoadImage", inputs: { image: "input.png" } };
    wf["10"] = { class_type: "ImageScale", inputs: { image: ["4", 0], upscale_method: "lanczos", width: o.width, height: o.height, crop: "center" } };
    wf["11"] = { class_type: "VAEEncode", inputs: { pixels: ["10", 0], vae: ["1", 2] } };
    wf["12"] = { class_type: "RepeatLatentBatch", inputs: { samples: ["11", 0], amount: n } };
  } else {
    wf["12"] = { class_type: "EmptyHunyuanLatentVideo", inputs: { width: o.width, height: o.height, length: 1, batch_size: n } };
  }
  applyLoras(wf, o.loras);
  return { workflow: wf, images: o.image ? [{ name: "input.png", image: o.image }] : undefined };
}
