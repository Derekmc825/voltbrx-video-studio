// Server-only: the LoRA list for NSFW mode, read from loras.local.json (gitignored; see loras.example.json).
// Each file must already be in /models/loras on the RunPod network volume.
import "server-only";
import fs from "node:fs";
import path from "node:path";

export type Lora = {
  id: string;
  name: string;
  file: string; // file name in /models/loras (the Low noise / single file; used by the all-in-one model)
  fileHigh?: string; // High noise partner, used by the full Wan 2.2 model's first stage
  trigger?: string; // words added to the prompt when this LoRA is on
  strength?: number; // default 0.8
  for?: "video" | "image" | "both";
  note?: string;
};
export type PublicLora = Omit<Lora, "file" | "fileHigh"> & { hasHigh?: boolean };
// A saved combo: which LoRAs at which strengths, plus an optional starter prompt.
export type Preset = { id: string; name: string; loras: LoraPick[]; prompt?: string; note?: string; model?: string; accelHigh?: number; accelLow?: number };
export type LoraPick = { id: string; strength: number };

const safeName = (f: unknown) => typeof f === "string" && /^[\w.\- ()]+\.safetensors$/.test(f) && !f.includes("..");

function readConfig(): { loras?: unknown; presets?: unknown } | unknown[] | null {
  try { return JSON.parse(fs.readFileSync(path.join(process.cwd(), "loras.local.json"), "utf8")); } catch { return null; }
}

export function listPresets(): Preset[] {
  const raw = readConfig();
  const list = raw && !Array.isArray(raw) ? raw.presets : null;
  return (Array.isArray(list) ? list : []).filter((p: Preset) => p && typeof p.id === "string" && Array.isArray(p.loras));
}

export function listLoras(): Lora[] {
  try {
    const raw = readConfig() as { loras?: unknown } | unknown[] | null;
    const list = Array.isArray(raw) ? raw : raw?.loras;
    return (Array.isArray(list) ? list : []).filter(
      (l: Lora) => l && typeof l.id === "string" && typeof l.file === "string" && safeName(l.file) && (l.fileHigh === undefined || safeName(l.fileHigh)),
    );
  } catch {
    return [];
  }
}

// What the browser may see (no file paths needed there).
export const publicLoras = (): PublicLora[] => listLoras().map(({ file: _file, fileHigh, ...rest }) => ({ ...rest, hasHigh: !!fileHigh }));

// Turns the browser's picks into checked files + strengths (max 3; unknown ids dropped).
export function resolveLoras(picks: unknown, media: "video" | "image") {
  if (!Array.isArray(picks)) return [];
  const all = listLoras();
  const out: { file: string; fileHigh?: string; strength: number; trigger?: string }[] = [];
  for (const p of picks as LoraPick[]) {
    const l = all.find((x) => x.id === p?.id);
    if (!l || (l.for && l.for !== "both" && l.for !== media) || out.some((o) => o.file === l.file)) continue;
    const s = Number(p.strength);
    out.push({ file: l.file, fileHigh: l.fileHigh, strength: Number.isFinite(s) ? Math.min(2, Math.max(0, s)) : l.strength ?? 0.8, trigger: l.trigger });
    if (out.length === 3) break;
  }
  return out;
}

export const withTriggers = (prompt: string, loras: { trigger?: string }[]) =>
  [prompt, ...loras.map((l) => l.trigger?.trim()).filter(Boolean)].join(", ");
