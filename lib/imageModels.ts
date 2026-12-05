// Image models. SFW = fal.ai (prices as listed Dec 2026; check fal.ai before relying on them).
// NSFW = your RunPod ComfyUI endpoint, using the Wan 2.2 text-to-video checkpoint to make single frames.
import type { Aspect } from "@/lib/models";

export type ImageModel = {
  id: string;
  name: string;
  note: string;
  t2i: string; // endpoint for prompt-only
  i2i: string; // endpoint when a photo is given
  editStyle: "instruction" | "strength"; // instruction = "change X"; strength = how far to move away from the photo
  maxImages: number;
  price: (count: number) => number; // USD estimate
};

export const IMAGE_MODELS: ImageModel[] = [
  {
    id: "seedream4",
    name: "Seedream 4",
    note: "High quality, big images. Edits follow instructions (\"put this shirt on a model\"). ~$0.03 each.",
    t2i: "fal-ai/bytedance/seedream/v4/text-to-image",
    i2i: "fal-ai/bytedance/seedream/v4/edit",
    editStyle: "instruction",
    maxImages: 4,
    price: (n) => 0.03 * n,
  },
  {
    id: "nanobanana",
    name: "Nano Banana",
    note: "Best at editing a photo while keeping the product/print. ~$0.04 each.",
    t2i: "fal-ai/nano-banana",
    i2i: "fal-ai/nano-banana/edit",
    editStyle: "instruction",
    maxImages: 4,
    price: (n) => 0.0398 * n,
  },
  {
    id: "fluxdev",
    name: "FLUX dev",
    note: "Classic image model. With a photo: restyles it (strength slider). ~$0.03 each.",
    t2i: "fal-ai/flux/dev",
    i2i: "fal-ai/flux/dev/image-to-image",
    editStyle: "strength",
    maxImages: 4,
    price: (n) => 0.03 * n,
  },
];

export const RUNPOD_IMAGE_MODEL: ImageModel = {
  id: "runpod-wan-image",
  name: "Your RunPod · Wan 2.2 (single frame)",
  note: "Uses your Wan model to make stills. No outside filter. Cost = GPU seconds, shown on each image.",
  t2i: "runpod",
  i2i: "runpod",
  editStyle: "strength",
  maxImages: 4,
  price: () => 0,
};

export const RUNPOD_ZIMAGE_MODEL: ImageModel = {
  id: "runpod-zimage",
  name: "Your RunPod · Z-Image Turbo (photo)",
  note: "Photo model: real skin and hair, about 1080p. No outside filter. LoRAs don't apply. Cost = GPU seconds.",
  t2i: "runpod",
  i2i: "runpod",
  editStyle: "strength",
  maxImages: 4,
  price: () => 0,
};
export const RUNPOD_IMAGE_MODELS = [RUNPOD_ZIMAGE_MODEL, RUNPOD_IMAGE_MODEL];

export function getImageModel(id: string): ImageModel | undefined {
  return IMAGE_MODELS.find((m) => m.id === id) ?? RUNPOD_IMAGE_MODELS.find((m) => m.id === id);
}

// Pixel sizes per format (multiples of 16).
export function imageSize(model: string, aspect: Aspect): { width: number; height: number } {
  const a = aspect === "auto" ? "1:1" : aspect;
  if (model === "seedream4") return ({ "9:16": { width: 1152, height: 2048 }, "1:1": { width: 1536, height: 1536 }, "16:9": { width: 2048, height: 1152 } } as const)[a];
  if (model === "runpod-zimage") return ({ "9:16": { width: 1088, height: 1920 }, "1:1": { width: 1440, height: 1440 }, "16:9": { width: 1920, height: 1088 } } as const)[a];
  if (model === "runpod-wan-image") return ({ "9:16": { width: 720, height: 1280 }, "1:1": { width: 1024, height: 1024 }, "16:9": { width: 1280, height: 720 } } as const)[a];
  return ({ "9:16": { width: 768, height: 1360 }, "1:1": { width: 1024, height: 1024 }, "16:9": { width: 1360, height: 768 } } as const)[a];
}
