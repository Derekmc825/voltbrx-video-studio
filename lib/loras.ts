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
export type Preset = {
  id: string; name: string; loras: LoraPick[];
  group?: string; // button group ("Reveal & tease", "Positions", "My presets", ...)
  action?: string; // text added after your idea
  prompt?: string; // older presets: starter prompt (used only when your idea box is empty)
  seconds?: number; note?: string; custom?: boolean; // custom = saved by you (deletable)
  body?: Record<string, string>; // Body & look picks saved with your preset
  pose?: string; endPose?: string; // body position at the start / end of the clip (plan transitions)
  model?: string; accelHigh?: number; accelLow?: number;
};
export type LoraPick = { id: string; strength: number };

const safeName = (f: unknown) => typeof f === "string" && /^[\w.\- ()]+\.safetensors$/.test(f) && !f.includes("..");

function readConfig(): { loras?: unknown; presets?: unknown } | unknown[] | null {
  try { return JSON.parse(fs.readFileSync(path.join(process.cwd(), "loras.local.json"), "utf8")); } catch { return null; }
}

const USER_FILE = () => path.join(process.cwd(), "presets.local.json");
const validPreset = (p: Preset) => p && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.loras);

export function listUserPresets(): Preset[] {
  try {
    const list = JSON.parse(fs.readFileSync(USER_FILE(), "utf8"));
    return (Array.isArray(list) ? list : []).filter(validPreset).map((p: Preset) => ({ ...p, group: "My presets", custom: true }));
  } catch {
    return [];
  }
}

// Built-in presets (loras.local.json) followed by the ones you saved (presets.local.json).
export function listPresets(): Preset[] {
  const raw = readConfig();
  const list = raw && !Array.isArray(raw) ? raw.presets : null;
  return [...(Array.isArray(list) ? list : []).filter(validPreset), ...listUserPresets()];
}

// Saves (or overwrites by name) one of your presets. Returns the full list.
export function saveUserPreset(input: { name: unknown; loras: unknown; action?: unknown; seconds?: unknown; body?: unknown }) {
  const name = String(input.name ?? "").trim().slice(0, 40);
  if (!name) throw new Error("Give the preset a name");
  const known = listLoras();
  const loras = (Array.isArray(input.loras) ? input.loras : [])
    .filter((l: LoraPick) => known.some((k) => k.id === l?.id))
    .slice(0, 3)
    .map((l: LoraPick) => ({ id: l.id, strength: Math.round(Math.min(1.5, Math.max(0, Number(l.strength) || 0)) * 100) / 100 }));
  const action = typeof input.action === "string" ? input.action.slice(0, 2000) : "";
  const secs = Number(input.seconds);
  const mine = listUserPresets().filter((p) => p.name.toLowerCase() !== name.toLowerCase());
  const id = "my-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) + "-" + Date.now().toString(36);
  const body: Record<string, string> = {};
  if (input.body && typeof input.body === "object") {
    for (const [k, v] of Object.entries(input.body as Record<string, unknown>)) {
      if (/^[a-zA-Z]{1,20}$/.test(k) && typeof v === "string" && v.length <= 40) body[k] = v;
    }
  }
  mine.push({ id, name, loras, action, ...(Object.keys(body).length ? { body } : {}), ...(secs >= 2 && secs <= 10 ? { seconds: Math.round(secs) } : {}) });
  fs.writeFileSync(USER_FILE(), JSON.stringify(mine.map(({ group: _g, custom: _c, ...p }) => p), null, 2));
  return listPresets();
}

export function deleteUserPreset(id: string) {
  const mine = listUserPresets().filter((p) => p.id !== id);
  fs.writeFileSync(USER_FILE(), JSON.stringify(mine.map(({ group: _g, custom: _c, ...p }) => p), null, 2));
  return listPresets();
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
