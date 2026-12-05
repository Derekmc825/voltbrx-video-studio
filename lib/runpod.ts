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
export const SAMPLERS = ["euler_ancestral", "euler", "sa_solver", "dpmpp_sde", "dpmpp_2m", "uni_pc", "lcm"];

// Smoothing: RIFE frame interpolation (ComfyUI-Frame-Interpolation) doubles 16 fps to 32 fps.
// Needs the custom worker image (worker/Dockerfile); COMFY_RIFE=1 says the endpoint has it.
export const smoothReady = () => process.env.COMFY_RIFE === "1";

// These two need ComfyUI-KJNodes in the worker image (worker/Dockerfile); the env flags say the endpoint has it.
// NAG makes the negative prompt work at CFG 1 (ComfyUI skips the negative pass at CFG 1, so without NAG it does nothing).
export const nagReady = () => process.env.COMFY_NAG === "1";
export const colorReady = () => process.env.COMFY_COLORMATCH === "1";

type Wf = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
type LoraUse = { file: string; fileHigh?: string; strength: number };

// Chains LoraLoaderModelOnly nodes after the checkpoint and points the sampler at the last one.
function applyLoras(wf: Wf, loras: LoraUse[] = [], negative: [string, number] = ["3", 0]) {
  let model: [string, number] = ["1", 0];
  loras.slice(0, 3).forEach((l, i) => {
    const id = String(20 + i);
    wf[id] = { class_type: "LoraLoaderModelOnly", inputs: { model, lora_name: l.file, strength_model: l.strength } };
    model = [id, 0];
  });
  if (nagReady()) {
    wf["26"] = {
      class_type: "WanVideoNAG",
      inputs: { model, conditioning: negative, nag_scale: Number(process.env.NAG_SCALE || 9), nag_alpha: Number(process.env.NAG_ALPHA || 0.25), nag_tau: Number(process.env.NAG_TAU || 2.5) },
    };
    model = ["26", 0];
  }
  wf["6"].inputs.model = model;
}

// Shared ending: optional colour match to the start image, the last frame saved as a lossless PNG (the next clip
// starts from it), optional RIFE 2x frames, then MP4 (or animated WebP). Writes nodes 30-33, 8, 9.
function addOutput(wf: Wf, decoded: [string, number], smooth?: boolean, extra: { ref?: [string, number]; length?: number } = {}) {
  let frames = decoded;
  let fps = FPS;
  if (extra.ref && colorReady()) {
    // Gentle by default: an undress clip legitimately changes the colour mix, so a full match would tint it.
    wf["31"] = { class_type: "ColorMatch", inputs: { image_ref: extra.ref, image_target: frames, method: "mkl", strength: Number(process.env.COLORMATCH_STRENGTH || 0.5) } };
    frames = ["31", 0];
  }
  if (extra.length) {
    // The hand-off frame gets a light sharpen: each encode/decode softens it a little, and that adds up over a chain.
    wf["32"] = { class_type: "ImageFromBatch", inputs: { image: frames, batch_index: extra.length - 1, length: 1 } };
    wf["35"] = { class_type: "ImageSharpen", inputs: { image: ["32", 0], sharpen_radius: 1, sigma: 0.6, alpha: Number(process.env.HANDOFF_SHARPEN || 0.35) } };
    wf["33"] = { class_type: "SaveImage", inputs: { images: ["35", 0], filename_prefix: "lab-last" } };
  }
  if (smooth && smoothReady()) {
    wf["30"] = {
      class_type: "RIFE VFI",
      inputs: { frames, ckpt_name: "rife47.pth", clear_cache_after_n_frames: 10, multiplier: 2, fast_mode: true, ensemble: true, scale_factor: 1, dtype: "float32", torch_compile: false, batch_size: 1 },
    };
    frames = ["30", 0];
    fps = FPS * 2;
  }
  if (process.env.COMFY_OUTPUT === "webp") {
    wf["8"] = { class_type: "SaveAnimatedWEBP", inputs: { images: frames, filename_prefix: "lab", fps, lossless: false, quality: 85, method: "default" } };
  } else {
    wf["9"] = { class_type: "CreateVideo", inputs: { images: frames, fps } };
    wf["8"] = { class_type: "SaveVideo", inputs: { video: ["9", 0], filename_prefix: "lab", format: "mp4", codec: "h264" } };
  }
}

// Full Wan 2.2 image-to-video, the way most Wan 2.2 LoRAs are made to be used: High noise model for the first half of
// the steps, Low noise model for the rest. Each stage gets the lightx2v speed LoRA plus its half of every LoRA pair
// (High file on stage 1, Low file on stage 2). Files live on the volume in diffusion_models / text_encoders / vae / loras.
export function wanFullWorkflow(o: {
  prompt: string; negative: string; seed: number; resolution: string; aspect: Aspect; seconds: number; image: string;
  loras?: LoraUse[]; smooth?: boolean; accelHigh?: number; accelLow?: number;
}) {
  const [width, height] = SIZES[o.resolution]?.[o.aspect === "auto" ? "9:16" : o.aspect] ?? SIZES["480p"]["9:16"];
  const length = Math.min(161, Math.max(17, Math.round(o.seconds * FPS) + 1));
  const steps = Number(process.env.WAN_FULL_STEPS || 8);
  const sampler = { cfg: 1, sampler_name: process.env.WAN_FULL_SAMPLER || "euler", scheduler: process.env.WAN_FULL_SCHEDULER || "beta" };
  const wf: Wf = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: process.env.WAN_FULL_HIGH || "wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors", weight_dtype: "default" } },
    "2": { class_type: "UNETLoader", inputs: { unet_name: process.env.WAN_FULL_LOW || "wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors", weight_dtype: "default" } },
    "3": { class_type: "CLIPLoader", inputs: { clip_name: process.env.WAN_FULL_TEXT || "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan", device: "default" } },
    "4": { class_type: "VAELoader", inputs: { vae_name: process.env.WAN_FULL_VAE || "wan_2.1_vae.safetensors" } },
    "5": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["3", 0] } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: o.negative, clip: ["3", 0] } },
    "7": { class_type: "LoadImage", inputs: { image: "input.png" } },
    "10": { class_type: "WanImageToVideo", inputs: { positive: ["5", 0], negative: ["6", 0], vae: ["4", 0], start_image: ["7", 0], width, height, length, batch_size: 1 } },
  };
  const chain = (start: [string, number], first: number, items: { file: string; strength: number }[]) => {
    let model = start;
    items.filter((l) => l.file && l.strength > 0).slice(0, 5).forEach((l, i) => {
      const id = String(first + i);
      wf[id] = { class_type: "LoraLoaderModelOnly", inputs: { model, lora_name: l.file, strength_model: l.strength } };
      model = [id, 0];
    });
    return model;
  };
  const user = (o.loras || []).slice(0, 3);
  const high = chain(["1", 0], 40, [
    { file: process.env.WAN_ACCEL_HIGH || "Wan_2_2_I2V_A14B_HIGH_lightx2v_4step_lora_v1030_rank_64_bf16.safetensors", strength: o.accelHigh ?? 0.5 },
    ...user.filter((l) => l.fileHigh).map((l) => ({ file: l.fileHigh!, strength: l.strength })),
  ]);
  const low = chain(["2", 0], 60, [
    { file: process.env.WAN_ACCEL_LOW || "wan21-lightx2v-i2v-14b-480p-cfg-step-distill-rank256-bf16.safetensors", strength: o.accelLow ?? 1 },
    ...user.map((l) => ({ file: l.file, strength: l.strength })),
  ]);
  wf["50"] = { class_type: "ModelSamplingSD3", inputs: { model: high, shift: 8 } };
  wf["70"] = { class_type: "ModelSamplingSD3", inputs: { model: low, shift: 8 } };
  const split = Math.floor(steps / 2);
  wf["80"] = { class_type: "KSamplerAdvanced", inputs: { model: ["50", 0], add_noise: "enable", noise_seed: o.seed, steps, ...sampler, positive: ["10", 0], negative: ["10", 1], latent_image: ["10", 2], start_at_step: 0, end_at_step: split, return_with_leftover_noise: "enable" } };
  wf["81"] = { class_type: "KSamplerAdvanced", inputs: { model: ["70", 0], add_noise: "disable", noise_seed: o.seed, steps, ...sampler, positive: ["10", 0], negative: ["10", 1], latent_image: ["80", 0], start_at_step: split, end_at_step: 10000, return_with_leftover_noise: "disable" } };
  wf["82"] = { class_type: "VAEDecode", inputs: { samples: ["81", 0], vae: ["4", 0] } };
  addOutput(wf, ["82", 0], o.smooth, { ref: ["7", 0], length });
  return { workflow: wf, images: [{ name: "input.png", image: o.image }] };
}

// ComfyUI API-format graph for a single-file Wan 2.2 "all-in-one" checkpoint (model + text encoder + VAE in one file).
// The file name and sampler settings come from env so they match whatever you put on the network volume.
// Output is an H.264 MP4 (CreateVideo + SaveVideo; worker-comfyui returns it in output.images, tested 2026-12-04).
// COMFY_OUTPUT=webp falls back to an animated WebP, which only previews on a Mac and isn't a real video file.
export function wanAioWorkflow(o: { prompt: string; negative: string; seed: number; resolution: string; aspect: Aspect; seconds: number; image?: string; loras?: LoraUse[]; smooth?: boolean; steps?: number; sampler?: string; ref?: string }) {
  const [width, height] = SIZES[o.resolution]?.[o.aspect === "auto" ? "9:16" : o.aspect] ?? SIZES["480p"]["9:16"];
  const length = Math.min(161, Math.max(17, Math.round(o.seconds * FPS) + 1));
  const steps = Math.min(12, Math.max(2, Math.round(o.steps || Number(process.env.COMFY_STEPS || 4))));
  const samplerName = o.sampler && SAMPLERS.includes(o.sampler) ? o.sampler : process.env.COMFY_SAMPLER || "euler_ancestral";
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
        steps, cfg: Number(process.env.COMFY_CFG || 1),
        sampler_name: samplerName, scheduler: process.env.COMFY_SCHEDULER || "beta", denoise: 1,
      },
    },
    "7": { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["1", 2] } },
  };
  if (o.image) {
    wf["4"] = { class_type: "LoadImage", inputs: { image: "input.png" } };
    wf["5"].inputs.start_image = ["4", 0];
  }
  // Colour reference: the run's original start image when given (so colour can't drift clip to clip), else this clip's own.
  if (o.ref) wf["34"] = { class_type: "LoadImage", inputs: { image: "ref.png" } };
  addOutput(wf, ["7", 0], o.smooth, { ref: o.ref ? ["34", 0] : o.image ? ["4", 0] : undefined, length });
  applyLoras(wf, o.loras);
  const images = [...(o.image ? [{ name: "input.png", image: o.image }] : []), ...(o.ref ? [{ name: "ref.png", image: o.ref }] : [])];
  return { workflow: wf, images: images.length ? images : undefined };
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

// Attire change (image to image): only the masked area (her clothed body) is repainted; everything outside the mask
// (face, hair around it, background) is the original pixels, pasted back after decoding. Core ComfyUI nodes only.
export function wanAttireWorkflow(o: { prompt: string; negative: string; seed: number; width: number; height: number; denoise: number; image: string; mask: string; loras?: LoraUse[] }) {
  const ckpt = process.env.WAN_AIO_CKPT_T2V || process.env.WAN_AIO_CKPT || "wan2.2-aio.safetensors";
  const wf: Wf = {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: ckpt } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["1", 1] } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: o.negative, clip: ["1", 1] } },
    "4": { class_type: "LoadImage", inputs: { image: "input.png" } },
    "10": { class_type: "ImageScale", inputs: { image: ["4", 0], upscale_method: "lanczos", width: o.width, height: o.height, crop: "center" } },
    "40": { class_type: "LoadImage", inputs: { image: "mask.png" } },
    "41": { class_type: "ImageScale", inputs: { image: ["40", 0], upscale_method: "bilinear", width: o.width, height: o.height, crop: "center" } },
    "42": { class_type: "ImageToMask", inputs: { image: ["41", 0], channel: "red" } },
    "11": { class_type: "VAEEncode", inputs: { pixels: ["10", 0], vae: ["1", 2] } },
    "12": { class_type: "SetLatentNoiseMask", inputs: { samples: ["11", 0], mask: ["42", 0] } },
    "6": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["12", 0], seed: o.seed,
        steps: 8, cfg: Number(process.env.COMFY_CFG || 1),
        sampler_name: process.env.COMFY_SAMPLER || "euler_ancestral", scheduler: process.env.COMFY_SCHEDULER || "beta",
        denoise: Math.min(1, Math.max(0.3, o.denoise)),
      },
    },
    "7": { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["1", 2] } },
    "43": { class_type: "ImageCompositeMasked", inputs: { destination: ["10", 0], source: ["7", 0], x: 0, y: 0, resize_source: false, mask: ["42", 0] } },
    "8": { class_type: "SaveImage", inputs: { images: ["43", 0], filename_prefix: "lab-img" } },
  };
  applyLoras(wf, o.loras);
  return { workflow: wf, images: [{ name: "input.png", image: o.image }, { name: "mask.png", image: o.mask }] };
}

// Z-Image Turbo (photo model) for stills: files on the network volume in models/unet, models/clip, models/vae.
// CFG 1, so the negative prompt has no effect here; wording in the positive prompt does the work.
function zBase(o: { prompt: string; seed: number; denoise: number }, latent: [string, number]): Wf {
  return {
    "51": { class_type: "UNETLoader", inputs: { unet_name: process.env.ZIMAGE_UNET || "z_image_turbo_bf16.safetensors", weight_dtype: "default" } },
    "52": { class_type: "CLIPLoader", inputs: { clip_name: process.env.ZIMAGE_TE || "qwen_3_4b.safetensors", type: "lumina2" } },
    "53": { class_type: "VAELoader", inputs: { vae_name: process.env.ZIMAGE_VAE || "z_image_ae.safetensors" } },
    "54": { class_type: "ModelSamplingAuraFlow", inputs: { model: ["51", 0], shift: 3 } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["52", 0] } },
    "3": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["2", 0] } },
    "6": { class_type: "KSampler", inputs: { model: ["54", 0], positive: ["2", 0], negative: ["3", 0], latent_image: latent, seed: o.seed, steps: 9, cfg: 1, sampler_name: "res_multistep", scheduler: "simple", denoise: o.denoise } },
    "7": { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["53", 0] } },
  };
}
export function zImageWorkflow(o: { prompt: string; seed: number; width: number; height: number; count: number; strength: number; image?: string }) {
  const n = Math.min(4, Math.max(1, o.count));
  const wf = zBase({ prompt: o.prompt, seed: o.seed, denoise: o.image ? Math.min(1, Math.max(0.05, o.strength)) : 1 }, ["12", 0]);
  if (o.image) {
    wf["4"] = { class_type: "LoadImage", inputs: { image: "input.png" } };
    wf["10"] = { class_type: "ImageScale", inputs: { image: ["4", 0], upscale_method: "lanczos", width: o.width, height: o.height, crop: "center" } };
    wf["11"] = { class_type: "VAEEncode", inputs: { pixels: ["10", 0], vae: ["53", 0] } };
    wf["12"] = { class_type: "RepeatLatentBatch", inputs: { samples: ["11", 0], amount: n } };
  } else wf["12"] = { class_type: "EmptySD3LatentImage", inputs: { width: o.width, height: o.height, batch_size: n } };
  wf["8"] = { class_type: "SaveImage", inputs: { images: ["7", 0], filename_prefix: "lab-img" } };
  return { workflow: wf, images: o.image ? [{ name: "input.png", image: o.image }] : undefined };
}
export function zImageAttireWorkflow(o: { prompt: string; seed: number; width: number; height: number; denoise: number; image: string; mask: string }) {
  const wf = zBase({ prompt: o.prompt, seed: o.seed, denoise: Math.min(1, Math.max(0.3, o.denoise)) }, ["12", 0]);
  wf["4"] = { class_type: "LoadImage", inputs: { image: "input.png" } };
  wf["10"] = { class_type: "ImageScale", inputs: { image: ["4", 0], upscale_method: "lanczos", width: o.width, height: o.height, crop: "center" } };
  wf["40"] = { class_type: "LoadImage", inputs: { image: "mask.png" } };
  wf["41"] = { class_type: "ImageScale", inputs: { image: ["40", 0], upscale_method: "bilinear", width: o.width, height: o.height, crop: "center" } };
  wf["42"] = { class_type: "ImageToMask", inputs: { image: ["41", 0], channel: "red" } };
  // Let the redraw paint a band past her old outline: a new outfit can move her arms/hands (e.g. out of pockets), and
  // anything drawn outside the mask got the original background pasted over it, cutting her arms off (12-05).
  // The blur below stays inside the old outline, so the background in that band is kept as a guide.
  wf["48"] = { class_type: "GrowMask", inputs: { mask: ["42", 0], expand: Math.round(Math.max(o.width, o.height) / 28), tapered_corners: true } };
  // Blur the area being repainted first, so the old clothes' print/wash pattern doesn't carry into the new ones (12-05).
  wf["44"] = { class_type: "ImageBlur", inputs: { image: ["10", 0], blur_radius: 31, sigma: 10 } };
  wf["46"] = { class_type: "ImageBlur", inputs: { image: ["44", 0], blur_radius: 31, sigma: 10 } };
  wf["45"] = { class_type: "ImageCompositeMasked", inputs: { destination: ["10", 0], source: ["46", 0], x: 0, y: 0, resize_source: false, mask: ["42", 0] } };
  wf["11"] = { class_type: "VAEEncode", inputs: { pixels: ["45", 0], vae: ["53", 0] } };
  wf["12"] = { class_type: "SetLatentNoiseMask", inputs: { samples: ["11", 0], mask: ["48", 0] } };
  wf["43"] = { class_type: "ImageCompositeMasked", inputs: { destination: ["10", 0], source: ["7", 0], x: 0, y: 0, resize_source: false, mask: ["48", 0] } };
  wf["8"] = { class_type: "SaveImage", inputs: { images: ["43", 0], filename_prefix: "lab-img" } };
  return { workflow: wf, images: [{ name: "input.png", image: o.image }, { name: "mask.png", image: o.mask }] };
}
