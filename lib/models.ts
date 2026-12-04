// Wan 2.2 image-to-video models on fal.ai. Prices are fal's listed rates when this was written (Dec 2026);
// check fal.ai before relying on them.

export type Resolution = "480p" | "580p" | "720p";
export type Aspect = "9:16" | "1:1" | "16:9" | "auto";

export type ModelInfo = {
  id: string; // fal endpoint id
  name: string;
  note: string;
  resolutions: Resolution[];
  lengthControl: boolean; // true = seconds slider (num_frames)
  fps: number;
  price: (res: Resolution, seconds: number) => number; // USD estimate
};

export const MODELS: ModelInfo[] = [
  {
    id: "fal-ai/wan/v2.2-a14b/image-to-video/turbo",
    name: "Wan 2.2 Turbo",
    note: "Fast and cheap, ~5 s clips. Best for drafts.",
    resolutions: ["480p", "580p", "720p"],
    lengthControl: false,
    fps: 16,
    price: (r) => ({ "480p": 0.05, "580p": 0.075, "720p": 0.1 })[r],
  },
  {
    id: "fal-ai/wan/v2.2-a14b/image-to-video",
    name: "Wan 2.2 A14B",
    note: "Best quality, choose the length. Billed per second.",
    resolutions: ["480p", "580p", "720p"],
    lengthControl: true,
    fps: 16,
    price: (r, s) => ({ "480p": 0.04, "580p": 0.06, "720p": 0.08 })[r] * s,
  },
  {
    id: "fal-ai/wan/v2.2-5b/image-to-video",
    name: "Wan 2.2 5B",
    note: "Smaller model, 24 fps.",
    resolutions: ["580p", "720p"],
    lengthControl: true,
    fps: 24,
    price: () => 0.15,
  },
];

export function getModel(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id);
}
