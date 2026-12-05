"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MODELS, RUNPOD_MODEL, RUNPOD_MODELS, getModel, runpodEstimate, lengthOf, type Aspect, type Resolution } from "@/lib/models";
import { PRESETS, buildPrompt } from "@/lib/presets";
import { IMAGE_MODELS, RUNPOD_IMAGE_MODEL, getImageModel, RUNPOD_IMAGE_MODELS } from "@/lib/imageModels";
import type { Preset, PublicLora } from "@/lib/loras";
import { ATTIRE, type AttireState } from "@/lib/attire";
import { BODY_FIELDS, bodyNegative, describeBody, describeScene, stripClothes, wornBottom, wornTop, type Body } from "@/lib/body";
import { expandPlan, itemLabel, stepAction, type PlanItem, type Step } from "@/lib/plan";
import { BOTTOMS, DEFAULT_OUTFIT, FINALES, PANTY_VIEWS, POSES, TOPS, holdAction, nextStage, stageAction, stages, stillWearing, type Outfit } from "@/lib/sequence";


type JobState = "uploading" | "queued" | "running" | "done" | "failed";
type Job = {
  id: string;
  presetName: string;
  prompt: stringxx;
  model: string;
  resolution: Resolution;
  aspect: Aspect;
  seconds: number;
  sound?: boolean;
  t2v?: boolean; // made from the prompt only, no photo
  backend?: "fal" | "runpod";
  kind?: "video" | "image"; // "image" = old animated-WebP RunPod clips; new ones are MP4 video
  cost?: number; // RunPod: actual cost from GPU seconds
  gpuSeconds?: number;
  expired?: boolean;
  media?: "video" | "image";
  images?: string[]; // image jobs: one URL / data URL per image
  count?: number;
  strength?: number;
  loras?: { id: string; strength: number }[]; // NSFW: LoRAs used (ids + strengths)
  loraNames?: string[];
  smooth?: boolean; // NSFW clip: RIFE 32 fps
  stage?: number; // undress sequence stage this clip was made for
  hold?: boolean; // the 3 s pause clip after that stage
  run?: string; // sequence run id: clips of one run can be combined into one video
  planIdx?: number; // step of the plan this clip was made for
  lastFrame?: string; // the clip's final frame as a lossless PNG (saved by the worker); the next clip starts from it
  steps?: number; // NSFW: sampling steps (4 = fast, 8 = realism)
  pick?: number; // prompt-only attire edit: which image of the batch is hers
  faceRef?: string; // prompt-only attire edit: her original image, whose face is pasted back
  faced?: boolean;
  accelHigh?: number; // full Wan 2.2: lightx2v strengths
  accelLow?: number;
  thumb: string; // small data URL of the product photo
  imageUrl: string; // fal storage URL (empty in demo mode)
  requestId?: string;
  statusUrl?: string;
  responseUrl?: string;
  state: JobState;
  videoUrl?: string;
  seed?: number;
  error?: string;
  demo?: boolean;
  createdAt: number;
  finishedAt?: number; // when it came back done or failed (checked every 5 s)
};

const STORE = "vbx-video-jobs-v1";
const MODE = "vbx-video-nsfw";
const MEDIA = "vbx-media";
const LORAS = "vbx-loras";
const SMOOTH = "vbx-smooth";

// Shrink the photo in the browser (max 1600 px, JPEG) so uploads stay under Vercel's request limit.
// With a format picked, pad the photo (never crop) to that shape, so the whole shirt stays in frame and
// models without an aspect setting (Wan 2.6) still make a 9:16 / 1:1 / 16:9 video.
async function resize(file: File, max: number, quality = 0.9, aspect: Aspect = "auto"): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const ratio = aspect === "auto" ? bmp.width / bmp.height : ({ "9:16": 9 / 16, "1:1": 1, "16:9": 16 / 9 } as const)[aspect];
  let cw = bmp.width, ch = bmp.height;
  if (cw / ch < ratio) cw = Math.round(ch * ratio); else ch = Math.round(cw / ratio);
  const scale = Math.min(1, max / Math.max(cw, ch));
  const c = document.createElement("canvas");
  c.width = Math.round(cw * scale);
  c.height = Math.round(ch * scale);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  const w = bmp.width * scale, h = bmp.height * scale;
  ctx.drawImage(bmp, (c.width - w) / 2, (c.height - h) / 2, w, h);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("resize failed"))), "image/jpeg", quality));
}
const toDataUrl = (b: Blob) =>
  new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(b); });

export default function Studio({ demo: falDemo, nsfwReady, loras = [], presets = [], smoothReady = false, fullReady = false, gpuRate = 0 }: { gpuRate?: number; demo: boolean; nsfwReady: boolean; loras?: PublicLora[]; presets?: Preset[]; smoothReady?: boolean; fullReady?: boolean }) {
  const [loraOn, setLoraOn] = useState<Record<string, number>>({}); // id -> strength, for the LoRAs switched on
  const [smooth, setSmooth] = useState(true);
  const [nsfwModelId, setNsfwModelId] = useState(RUNPOD_MODEL.id);
  const [presetList, setPresetList] = useState<Preset[]>(presets);
  const [activePreset, setActivePreset] = useState("");
  const [action, setAction] = useState(""); // NSFW quick action text, added after your idea
  const [body, setBodyState] = useState<Body>({}); // NSFW Body & look picks
  const setBody = (b: Body) => { setBodyState(b); localStorage.setItem("vbx-body", JSON.stringify(b)); };
  useEffect(() => { try { setBodyState(JSON.parse(localStorage.getItem("vbx-body") || "{}")); } catch {} }, []);
  // Undress sequence: outfit settings + the stage currently loaded (null = not using the sequence).
  const [outfit, setOutfitState] = useState<Outfit>(DEFAULT_OUTFIT);
  const setOutfit = (o: Outfit) => { setOutfitState(o); localStorage.setItem("vbx-outfit", JSON.stringify(o)); };
  useEffect(() => { try { setOutfitState({ ...DEFAULT_OUTFIT, ...JSON.parse(localStorage.getItem("vbx-outfit") || "{}") }); } catch {} }, []);
  const [seqStage, setSeqStage] = useState<number | null>(null);
  const [seqHold, setSeqHold] = useState(false); // loaded stage is its 3 s pause clip
  // Edit panel for an image this app generated: it becomes the reference, you pick what she wears and every body
  // setting, then generate. Only app-made images open it (the server checks that too).
  const [attireSrc, setAttireSrc] = useState("");
  const [attireState, setAttireState] = useState<AttireState>("naked");
  const [attireUpload, setAttireUpload] = useState(false);
  const [upBuild, setUpBuild] = useState(""); // body type for an uploaded photo's outfit edit ("" = keep as in the photo) // the panel is showing your uploaded photo: New outfit only
  const [seqRun, setSeqRun] = useState(""); // groups the clips of one sequence run
  // Plan: an ordered list of actions. "Start plan" expands it into steps (with pauses + transitions) that Continue walks through.
  const [plan, setPlanState] = useState<PlanItem[]>([]);
  const setPlan = (p: PlanItem[]) => { setPlanState(p); localStorage.setItem("vbx-plan", JSON.stringify(p)); };
  useEffect(() => { try { setPlanState(JSON.parse(localStorage.getItem("vbx-plan") || "[]")); } catch {} }, []);
  const [planSteps, setPlanSteps] = useState<Step[]>([]); // the running plan
  const [planIdx, setPlanIdx] = useState<number | null>(null); // step loaded now
  const [stepWear, setStepWear] = useState<{ top: boolean; bottom: boolean } | null>(null);
  const [runRef, setRunRef] = useState(""); // the plan's original start image (small), the colour reference for every clip
  // The running plan survives a reload (steps, run id, colour reference).
  useEffect(() => {
    try {
      const r = JSON.parse(localStorage.getItem("vbx-run") || "null");
      if (r?.run && Array.isArray(r.steps)) { setPlanSteps(r.steps); setSeqRun(r.run); setRunRef(r.ref || ""); }
    } catch {}
  }, []);
  useEffect(() => {
    if (!planSteps.length || !seqRun) return;
    try { localStorage.setItem("vbx-run", JSON.stringify({ steps: planSteps, run: seqRun, ref: runRef })); } catch {}
  }, [planSteps, seqRun, runRef]);
  // Guided setup pop-up
  const [wiz, setWiz] = useState<number | null>(null);
  const [goal, setGoal] = useState<"clip" | "undress" | "plan">("undress");
  const [wizPick, setWizPick] = useState("");
  // NSFW look: "fast" = 4 steps, "real" = 8 steps (more skin detail, about 2x the time per clip).
  const [look, setLookState] = useState<"fast" | "real">("real");
  const setLook = (l: "fast" | "real") => { setLookState(l); localStorage.setItem("vbx-look", l); };
  useEffect(() => { if (localStorage.getItem("vbx-look") === "fast") setLookState("fast"); }, []);
  const nsfwSteps = look === "real" ? 8 : 4;
  const [accel, setAccel] = useState<{ high: number; low: number }>({ high: 0.5, low: 1 });
  const [nsfw, setNsfw] = useState(false);
  const [media, setMediaState] = useState<"video" | "image">("video");
  const [imgModelId, setImgModelId] = useState(IMAGE_MODELS[1].id);
  // NSFW stills: Z-Image Turbo (photo model, default) or Wan 2.2 single frame. Remembered on this browser.
  const [nsfwImgId, setNsfwImgId] = useState("runpod-zimage");
  useEffect(() => { const v = localStorage.getItem("vbx-nsfw-img"); if (v) setNsfwImgId(v); }, []);
  const pickNsfwImg = (v: string) => { setNsfwImgId(v); try { localStorage.setItem("vbx-nsfw-img", v); } catch {} };
  const [imgCount, setImgCount] = useState(1);
  const [strength, setStrength] = useState(0.6);
  const setMedia = (m: "video" | "image") => { setMediaState(m); localStorage.setItem(MEDIA, m); };
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>("");
  const [over, setOver] = useState(false);
  const [product, setProduct] = useState("black oversized VOLT BRX graphic t-shirt");
  const [extra, setExtra] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [modelId, setModelId] = useState(MODELS[0].id);
  const [resolution, setResolution] = useState<Resolution>("720p");
  const [aspect, setAspect] = useState<Aspect>("9:16");
  const [seconds, setSeconds] = useState(5);
  const [sound, setSound] = useState(true);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const loaded = useRef(false);

  const backend = nsfw ? "runpod" : "fal";
  const demo = nsfw ? !nsfwReady : falDemo;
  const model = nsfw ? (fullReady ? getModel(nsfwModelId) : undefined) ?? RUNPOD_MODEL : getModel(modelId) ?? MODELS[0];
  const fullModel = nsfw && model.id === "runpod/wan22-full";
  useEffect(() => {
    try { setLoraOn(JSON.parse(localStorage.getItem(LORAS) || "{}")); } catch {}
    setSmooth(localStorage.getItem(SMOOTH) !== "0");
  }, []);
  const saveLoras = (next: Record<string, number>) => { setLoraOn(next); localStorage.setItem(LORAS, JSON.stringify(next)); };
  useEffect(() => { setNsfw(localStorage.getItem(MODE) === "1"); setMediaState(localStorage.getItem(MEDIA) === "image" ? "image" : "video"); }, []);
  const imgModel = nsfw ? RUNPOD_IMAGE_MODELS.find((m) => m.id === nsfwImgId) ?? RUNPOD_IMAGE_MODELS[0] : getImageModel(imgModelId) ?? IMAGE_MODELS[0];
  const isImage = media === "image";
  // LoRAs offered for this mode, and the ones switched on (max 3).
  const lorasHere = loras.filter((l) => !l.for || l.for === "both" || l.for === media);
  const lorasPicked = nsfw ? lorasHere.filter((l) => l.id in loraOn).slice(0, 3) : [];
  const loraPayload = lorasPicked.map((l) => ({ id: l.id, strength: loraOn[l.id] }));
  const loraExtra = lorasPicked.length ? { loras: loraPayload, loraNames: lorasPicked.map((l) => l.name) } : {};
  const useSmooth = nsfw && !isImage && smoothReady && smooth;
  function toggleNsfw() {
    if (!nsfw && !confirm("NSFW mode: adults only (18+).\n\nNever minors or anyone who looks underage, and no real, identifiable people without their consent.\n\nSwitch to NSFW mode?")) return;
    const next = !nsfw;
    setNsfw(next);
    setPicked([]);
    localStorage.setItem(MODE, next ? "1" : "0");
  }
  useEffect(() => { if (!model.resolutions.includes(resolution)) setResolution(model.resolutions[model.resolutions.length - 1]); }, [model, resolution]);

  // Keep the job list between visits (this browser only).
  useEffect(() => {
    try { setJobs(JSON.parse(localStorage.getItem(STORE) || "[]")); } catch {}
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    // Inline (data:) clips are megabytes: keep them only until the page closes.
    const keep = jobs.slice(0, 60).map((j) =>
      j.videoUrl?.startsWith("data:") || j.images?.some((u) => u.startsWith("data:")) ? { ...j, videoUrl: undefined, images: undefined, expired: true } : j);
    try { localStorage.setItem(STORE, JSON.stringify(keep)); } catch {}
  }, [jobs]);

  // Live clock for the "running 0:42" timer on unfinished jobs.
  const [now, setNow] = useState(() => Date.now());
  const anyRunning = jobs.some((j) => j.state === "queued" || j.state === "running");
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [anyRunning]);
  const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`; };

  const patch = useCallback((id: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j))), []);

  // Poll unfinished jobs every 5 s.
  useEffect(() => {
    const t = setInterval(() => {
      jobs.filter((j) => (j.state === "queued" || j.state === "running") && j.requestId).forEach(async (j) => {
        try {
          const r = await fetch("/api/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: j.requestId, statusUrl: j.statusUrl, responseUrl: j.responseUrl, backend: j.backend }) });
          const s = await r.json();
          if (s.state === "done") patch(j.id, { finishedAt: s.finishedAt ?? Date.now(), lastFrame: s.lastFrame, state: "done", videoUrl: s.videoUrl, images: s.images, seed: s.seed ?? j.seed, demo: s.demo, kind: s.kind, cost: s.cost, gpuSeconds: s.seconds });
          else if (s.state === "failed") {
            const raw = typeof s.error === "string" ? s.error : JSON.stringify(s.error ?? "Failed").slice(0, 300);
            // The RunPod worker's ComfyUI sometimes crashes; retries within a few minutes hit the same broken worker.
            const crashed = /ComfyUI (server|HTTP).*(not reachable|unreachable)/i.test(raw);
            patch(j.id, { finishedAt: Date.now(), state: "failed", error: crashed ? "The GPU worker crashed (not your prompt). Wait about 5 minutes without sending anything, then press Redo this step / Generate again." : raw });
          }
          else if (s.state !== j.state) patch(j.id, { state: s.state });
        } catch {}
      });
    }, 5000);
    return () => clearInterval(t);
  }, [jobs, patch]);

  // upload = you picked or dropped the photo yourself (not a video frame / "Animate this"): it opens "Edit this woman"
  // with only New outfit, since undress edits only run on women made here from a description (Derek 12-05).
  const onFile = async (f: File | undefined | null, upload = false) => {
    if (!f) return;
    if (!/^image\//.test(f.type)) { setError("Pick an image file"); return; }
    const nextPreview = URL.createObjectURL(f);
    setError("");
    setFile(f);
    setPreview(nextPreview);
    if (upload && nsfw) { setAttireUpload(true); setAttireState("outfit"); setAttireSrc(nextPreview); }
  };

  const secs = lengthOf(model, seconds); // the length this model will actually make
  const withSound = model.sound === "toggle" && sound;
  // Your prompt alone makes one video; each picked shot style makes one video (with your prompt added).
  // NSFW: your idea + the quick action's wording. SFW: your prompt as typed.
  // In a sequence / plan, only describe what can be seen at this point (no nipple or pubic details while she's dressed).
  const wearNow = stepWear ?? (seqStage != null ? stillWearing(seqStage) : null);
  const visNow = wearNow == null ? undefined : {
    chest: !wearNow.top || (!wornTop(body) && (seqStage ?? 1) >= 1),
    intimate: !wearNow.bottom || (!wornBottom(body) && (seqStage ?? 2) >= 2),
  };
  // In a sequence / plan the underwear is never listed in the description: each stage's own wording names it when it
  // shows. (Test 12-04: "Underneath she wears a bra and thong" made the clothed clip lift her shirt to show them.)
  // A new still made from a description starts DRESSED (the attire buttons take it from there). Without this the
  // body picks (nipples, pubic hair...) made the model draw her naked (Derek, 12-05).
  const dressedStill = nsfw && isImage && !file;
  const bodyText = nsfw ? describeBody(body, wearNow || dressedStill ? { top: false, bottom: false } : undefined, dressedStill ? { chest: false, intimate: false } : visNow) : "";
  const dressText = !dressedStill ? "" : [
    /\b(wearing|dressed in|outfit|shirt|t-shirt|dress|jeans|top|hoodie|sweater|skirt|shorts|leggings|jacket|bikini)\b/i.test(extra) ? "" : `She is fully dressed in her ${outfit.top || "t-shirt"}${outfit.top === "dress" ? "" : ` and ${outfit.bottoms || "jeans"}`}, normal everyday clothes covering her body.`,
  ].filter(Boolean).join(" ");
  // Framing goes FIRST in the prompt: the model weighs the opening words most (it ignored a framing line at the end).
  const FRAME: Record<string, string> = {
    // Head named first + "space above her head": "to her feet, shoes and floor visible" made the model crop the head (12-05).
    full: "Full-length photo of a woman standing, seen from a distance. Her whole head and face are in the picture with clear space above her head, and her feet are at the bottom of the picture: nothing cut off at the top or bottom. Camera at chest height, several meters away.",
    knees: "Photo of a woman standing, framed from above her head down to her knees: her whole head and face are in the picture with space above her head. Camera a few meters away.",
    waist: "Medium shot of a woman, framed from her head to her waist.",
  };
  const frameText = dressedStill ? FRAME[body.framing || "full"] || FRAME.full : "";
  const sceneText = nsfw ? describeScene(body, !!file, isImage ? { still: true, ownIdea: !!extra.trim() } : {}) : "";
  // Order: your idea, body & look, action wording, then the scene (last, so it wins over anything in the action).
  // In the undress sequence / a plan, the stages say what she's wearing, so "wearing ..." is dropped from the idea.
  const ideaText = nsfw && (seqStage != null || stepWear != null) ? stripClothes(extra) : extra.trim();
  // The scene / look sentences only ride along with real content (an idea, body picks or an action).
  const hasCore = !!(ideaText || bodyText || action.trim());
  const fullPrompt = nsfw ? (hasCore ? [frameText, ideaText, bodyText, dressText, action.trim(), sceneText].filter(Boolean).join(" ") : "") : extra.trim();
  const count = isImage ? (fullPrompt ? 1 : 0) : picked.length || (fullPrompt ? 1 : 0);
  const cost = useMemo(() => (isImage ? imgModel.price(imgCount) : count * model.price(resolution, secs, withSound)), [isImage, imgModel, imgCount, count, model, resolution, secs, withSound]);
  const needsPhoto = !isImage && !file && !model.t2vId;
  // Estimated cost shown on the Generate button. fal: list price. RunPod: GPU-seconds estimate x your rate, warm-cold.
  const est = nsfw ? runpodEstimate({ media, resolution, seconds: secs, count: isImage ? imgCount : count, smooth: useSmooth, steps: nsfwSteps }) : null;
  const money = (v: number) => (v < 0.1 ? `$${v.toFixed(3).replace(/0$/, "")}` : `$${v.toFixed(2)}`);
  const costLabel = demo ? "free (demo)" : nsfw ? (gpuRate && est ? `~${money(est.warm * gpuRate)}–${money(est.cold * gpuRate)}` : "") : `~$${cost.toFixed(2)}`;

  async function submitImage(base: Omit<Job, "id" | "state" | "createdAt">, imageData?: string) {
    const id = Math.random().toString(36).slice(2);
    setJobs((js) => [{ ...base, finishedAt: undefined, id, state: "queued", createdAt: Date.now() }, ...js]);
    const r = await fetch("/api/image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backend: base.backend, model: base.model, prompt: base.prompt, aspect: base.aspect, count: base.count, strength: base.strength, imageUrl: base.t2v ? "" : base.imageUrl, imageData, dress: dressedStill ? dressText : undefined, loras: dressedStill ? [] : base.loras, negative: dressedStill ? `nude, naked, topless, bare breasts, nipples, exposed body, underwear only, lingerie${(body.framing || "full") === "waist" ? "" : ", close-up, portrait, headshot, upper body only, cropped legs, cropped at the waist"}` : undefined }),
    });
    const q = await r.json();
    if (!r.ok) patch(id, { state: "failed", error: q.error + (q.detail ? `: ${JSON.stringify(q.detail).slice(0, 240)}` : "") });
    else patch(id, { requestId: q.requestId, statusUrl: q.statusUrl, responseUrl: q.responseUrl, demo: q.demo, seed: q.seed });
  }

  // Attire change on a finished image (or, for "New outfit" only, on the uploaded start image).
  async function changeAttire(state: AttireState, source?: string) {
    let outfitText = "";
    if (state === "outfit") { outfitText = window.prompt("What should she be wearing? (e.g. a white sundress)") || ""; if (!outfitText.trim()) return; }
    let imageData: string | undefined;
    if (!source) { if (!file) return; imageData = await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(file); }); }
    const id = Math.random().toString(36).slice(2);
    const label = ATTIRE.find((a) => a.id === state)?.label || state;
    setJobs((js) => [{ id, state: "queued", createdAt: Date.now(), presetName: `Attire · ${label}`, prompt: "", model: imgModel.id, resolution, aspect, seconds: 0, backend: "runpod", media: "image", count: 1, imageUrl: source || "", thumb: source || "" } as Job, ...js]);
    const r = await fetch("/api/attire", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, imageData, state, body: !source && attireUpload ? { build: upBuild } : body, outfit: outfitText, engine: imgModel.id === "runpod-wan-image" ? "wan" : "zimage" }) });
    const q = await r.json();
    if (!r.ok) patch(id, { state: "failed", error: q.error + (q.detail ? `: ${JSON.stringify(q.detail).slice(0, 240)}` : "") });
    else patch(id, { requestId: q.requestId, demo: q.demo, seed: q.seed, prompt: q.prompt || "", pick: q.pick, faceRef: q.faceRef, t2v: q.mode === "prompt" ? true : undefined });
  }
  // Prompt-only edits: keep her image from the batch, then paste her original face back on (Mac, Apple Vision).
  useEffect(() => {
    jobs.filter((j) => j.state === "done" && j.faceRef && !j.faced && j.images?.length).forEach(async (j) => {
      patch(j.id, { faced: true });
      const img = j.images![Math.min(j.images!.length, j.pick || 1) - 1];
      patch(j.id, { images: [img] });
      try {
        const r = await fetch("/api/anchor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: img, ref: j.faceRef }) });
        const d = await r.json();
        if (r.ok && d.applied && d.url) patch(j.id, { images: [d.url] });
      } catch {}
    });
  }, [jobs, patch]);

  // "Continue from last frame": the clip's final frame becomes the start image, so step-by-step actions chain smoothly.
  async function continueFrom(url: string, stage?: number, hold?: boolean, run?: string, pIdx?: number, last?: string) {
    try {
      let blob: Blob;
      if (last) blob = pIdx != null && run === seqRun ? await handoffFrame(last) : await (await fetch(last)).blob(); // lossless frame saved by the worker
      else {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.crossOrigin = "anonymous"; v.preload = "auto"; v.src = url;
      await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error("load")); });
      v.currentTime = Math.max(0, v.duration - 0.05);
      await new Promise<void>((res) => { v.onseeked = () => res(); });
      const c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d")!.drawImage(v, 0, 0);
      blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("frame"))), "image/png"));
      }
      onFile(new File([blob], "last-frame.png", { type: "image/png" }));
      setMedia("video");
      // Undress sequence: load the next stage, or after the last one, the "Then…" choice.
      // Plan clip: load the plan's next step (same run, so Combine joins them all).
      if (pIdx != null && run && run === seqRun && planSteps.length) {
        if (pIdx + 1 < planSteps.length) loadStep(pIdx + 1, planSteps, run);
        else { endPlan(); setActivePreset(""); setAction(""); setSeqStage(null); setSeqHold(false); }
        return;
      }
      // One-off undress stage: stage -> its 3 s pause (if on) -> next stage -> ... -> finale -> pause.
      if (stage != null) {
        if (!hold && outfit.pauses && stage !== 5) { applyStage(stage, true, run); return; }
        const nx = nextStage(stage, outfit, body);
        if (nx != null) applyStage(nx, false, run);
        else { setActivePreset(""); setAction(""); setSeqStage(null); setSeqHold(false); }
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError("Couldn't grab the last frame. Download the clip, take a screenshot of the end, and drop it in.");
    }
  }

  // "Animate this": use a finished image as the start image for a video.
  async function animate(url: string) {
    try {
      const blob = await (await fetch(url)).blob();
      onFile(new File([blob], "start.png", { type: blob.type || "image/png" }));
      setMedia("video");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError("Couldn't load that image. Download it and drop it in instead.");
    }
  }

  async function submit(base: Omit<Job, "id" | "state" | "createdAt">, seed?: number, imageData?: string) {
    const id = Math.random().toString(36).slice(2);
    setJobs((js) => [{ ...base, finishedAt: undefined, id, state: "queued", createdAt: Date.now() }, ...js]);
    const r = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backend: base.backend, imageData, imageUrl: base.imageUrl, prompt: base.prompt, model: base.model, resolution: base.resolution, aspect: base.aspect, seconds: base.seconds, sound: base.sound, seed, loras: base.loras, negative: nsfw ? bodyNegative(body) : undefined, smooth: base.smooth, steps: base.steps, refData: base.planIdx != null && runRef ? runRef : undefined, accelHigh: base.accelHigh, accelLow: base.accelLow }),
    });
    const q = await r.json();
    if (!r.ok) patch(id, { state: "failed", error: q.error + (q.detail ? `: ${JSON.stringify(q.detail).slice(0, 240)}` : "") });
    else patch(id, { requestId: q.requestId, statusUrl: q.statusUrl, responseUrl: q.responseUrl, demo: q.demo, seed: q.seed });
  }

  async function generate() {
    if (!count || needsPhoto) return;
    setBusy(true); setError("");
    try {
      let imageUrl = "", thumb = "", imageData: string | undefined;
      if (file && nsfw) {
        // RunPod: the photo goes inside the job request (no fal storage).
        imageData = await toDataUrl(await resize(file, 1280, 0.9, aspect));
        thumb = await toDataUrl(await resize(file, 360, 0.8, aspect));
        imageUrl = "inline";
      } else if (file) {
        const blob = await resize(file, 1600, 0.9, aspect);
        thumb = await toDataUrl(await resize(file, 360, 0.8, aspect));
        const fd = new FormData();
        fd.append("file", blob, "product.jpg");
        const up = await fetch("/api/upload", { method: "POST", body: fd });
        const u = await up.json();
        if (!up.ok) throw new Error(u.error || "Upload failed");
        imageUrl = u.demo ? "demo-photo" : u.url; // demo: don't keep the big data URL
      }
      if (isImage) {
        await submitImage({ media: "image", presetName: nsfw && activeName ? activeName : file ? "Edit" : "Your prompt", prompt: fullPrompt, model: imgModel.id, resolution, aspect, seconds: 0, thumb, imageUrl, t2v: !file, backend: backend as Job["backend"], count: imgCount, strength, ...loraExtra }, imageData);
        return;
      }
      const common = { model: model.id, resolution, aspect, seconds: secs, sound: withSound, thumb, imageUrl, t2v: !file, backend: backend as Job["backend"], ...(planIdx != null ? { run: seqRun, planIdx } : seqStage != null ? { stage: seqStage, hold: seqHold, run: seqRun } : {}), ...loraExtra, ...(useSmooth ? { smooth: true } : {}), ...(nsfw ? { steps: nsfwSteps } : {}), ...(fullModel ? { accelHigh: accel.high, accelLow: accel.low } : {}) };
      if (!picked.length) {
        await submit({ ...common, presetName: nsfw && activeName ? activeName : "Your prompt", prompt: fullPrompt }, undefined, imageData);
      }
      for (const pid of picked) {
        const preset = PRESETS.find((p) => p.id === pid)!;
        await submit({ ...common, presetName: preset.name, prompt: buildPrompt(preset, product, extra) });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  // Sequence runs: clips made with the undress sequence, oldest first, that can be joined into one video.
  const [combined, setCombined] = useState<Record<string, { url?: string; busy?: boolean; error?: string }>>({});
  async function combineRun(run: string, clips: Job[]) {
    setCombined((c) => ({ ...c, [run]: { busy: true } }));
    try {
      const r = await fetch("/api/combine", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clips: clips.map((j) => j.videoUrl) }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Combine failed");
      const url = URL.createObjectURL(await r.blob());
      setCombined((c) => ({ ...c, [run]: { url } }));
    } catch (e) {
      setCombined((c) => ({ ...c, [run]: { error: e instanceof Error ? e.message : String(e) } }));
    }
  }

  // Each mode shows only its own clips.
  const shown = jobs.filter((j) => (j.backend ?? "fal") === backend && (j.media ?? "video") === media);

  // Quick actions: one click sets the LoRAs, strengths, action wording (and length, if the preset has one).
  const seqList = stages(outfit, body);
  const planPreview = expandPlan(plan, presetList, outfit, body);
  function loadStep(i: number, steps: Step[], run: string) {
    const s = steps[i];
    const a = stepAction(s, presetList, outfit, body);
    saveLoras(Object.fromEntries(a.loras.filter((l) => loras.some((x) => x.id === l.id)).slice(0, 3).map((l) => [l.id, l.strength])));
    setAction(a.action);
    setSeconds(a.seconds);
    setMedia("video");
    setActivePreset(s.kind === "stage" ? `seq-${s.n}` : s.kind === "preset" ? s.id : "");
    setSeqStage(s.kind === "stage" ? s.n : null);
    setSeqHold(s.kind === "stage" && s.hold);
    setSeqRun(run);
    setStepWear(s.wear ?? null);
    setPlanIdx(i);
  }
  function startPlan() {
    const steps = expandPlan(plan, presetList, outfit, body);
    if (!steps.length) return;
    setRunRef("");
    if (file) resize(file, 1280, 0.92, "auto").then(toDataUrl).then(setRunRef).catch(() => {});
    setPlanSteps(steps);
    loadStep(0, steps, Math.random().toString(36).slice(2, 8));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const endPlan = () => { setPlanIdx(null); setStepWear(null); };
  // Hand-off frame for the next clip: the previous clip's last frame (body, pose, background) with the face from the
  // plan's original start image blended back on, so her face can't drift clip to clip. Falls back to the plain frame.
  const [anchorNote, setAnchorNote] = useState("");
  async function handoffFrame(last: string): Promise<Blob> {
    // Face reference: the last frame of this run's FIRST clip. It is still her (clip 1 keeps the face well) and she is
    // looking straight at the camera, the same angle as every later hand-off frame. The original image often has a
    // tilted head, which distorts when pasted onto a straight-on face (test 12-04). Fallback: the original image.
    const first = jobs.filter((x) => x.run === seqRun && x.planIdx === 0 && x.state === "done" && x.lastFrame).sort((a, b) => b.createdAt - a.createdAt)[0];
    const faceRef = first?.lastFrame || runRef;
    if (outfit.keepFace !== false && first?.lastFrame === last) { setAnchorNote("This frame is the face reference for the rest of the sequence."); return await (await fetch(last)).blob(); }
    if (outfit.keepFace !== false && faceRef) {
      try {
        const r = await fetch("/api/anchor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: last, ref: faceRef }) });
        const d = await r.json();
        if (r.ok && d.url) {
          setAnchorNote(d.applied ? "Start frame: her face from the end of clip 1 was blended back on." : `Start frame: face not re-applied (${String(d.note).replace(/^skipped: /, "")}).`);
          return await (await fetch(d.url)).blob();
        }
      } catch {}
    }
    setAnchorNote("");
    return await (await fetch(last)).blob();
  }
  // Redo one step of the running plan: start again from the previous step's last frame (newest finished version).
  async function redoStep(j: Job) {
    if (j.planIdx == null || !j.run || j.run !== seqRun || !planSteps[j.planIdx]) return;
    if (j.planIdx > 0) {
      const prev = jobs.filter((x) => x.run === j.run && x.planIdx === j.planIdx! - 1 && x.state === "done" && x.lastFrame).sort((a, b) => b.createdAt - a.createdAt)[0];
      if (!prev?.lastFrame) { setError("Can't redo: the previous step's last frame isn't saved."); return; }
      const blob = await handoffFrame(prev.lastFrame);
      onFile(new File([blob], "last-frame.png", { type: "image/png" }));
    } else if (!file) { setError("To redo the first step, load the original start image again first."); return; }
    loadStep(j.planIdx, planSteps, j.run);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const addToPlan = (it: PlanItem) => setPlan([...plan, it]);
  const activeName = planIdx != null && planSteps[planIdx] ? `${planIdx + 1}/${planSteps.length} · ${planSteps[planIdx].label}` : seqStage != null ? `Undress ${seqList[seqStage]?.label ?? ""}${seqHold ? " · pause" : ""}` : presetList.find((p) => p.id === activePreset)?.name ?? "";
  function applyStage(n: number, hold = false, run?: string) {
    endPlan(); // clicking a stage yourself is a one-off, outside the plan
    if (!hold && run == null && activePreset === `seq-${n}`) { setActivePreset(""); setAction(""); saveLoras({}); setSeqStage(null); setSeqHold(false); return; }
    // A new run starts when you click a stage yourself; "Continue" keeps the same run.
    setSeqRun(run ?? Math.random().toString(36).slice(2, 8));
    setSeqHold(hold);
    const a = hold ? holdAction(n, outfit, body) : stageAction(n, outfit, body);
    saveLoras(Object.fromEntries(a.loras.filter((l) => loras.some((x) => x.id === l.id)).map((l) => [l.id, l.strength])));
    setAction(a.action);
    setSeconds(a.seconds);
    setMedia("video");
    setActivePreset(`seq-${n}`);
    setSeqStage(n);
  }
  // Outfit or underwear changed while a stage is loaded: rewrite that stage's wording (LoRAs left as you set them).
  useEffect(() => {
    if (seqStage != null) setAction((seqHold ? holdAction : stageAction)(seqStage, outfit, body).action);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outfit, body]);
  function applyPreset(p: Preset) {
    endPlan();
    setSeqStage(null);
    setSeqHold(false);
    if (p.id === activePreset) { setActivePreset(""); setAction(""); saveLoras({}); return; }
    saveLoras(Object.fromEntries(p.loras.filter((l) => loras.some((x) => x.id === l.id)).slice(0, 3).map((l) => [l.id, l.strength])));
    setAction(p.action ?? "");
    if (p.prompt && !extra.trim()) setExtra(p.prompt);
    if (p.seconds) setSeconds(p.seconds);
    if (p.body) setBody(p.body);
    if (p.model && fullReady) { setNsfwModelId(p.model); setMedia("video"); }
    setAccel({ high: p.accelHigh ?? 0.5, low: p.accelLow ?? 1 });
    setActivePreset(p.id);
  }
  async function savePreset() {
    const name = window.prompt("Name this preset (saves the LoRAs, strengths, action text, length and Body & look):", activeName && presetList.find((p) => p.id === activePreset)?.custom ? activeName : "");
    if (!name?.trim()) return;
    const r = await fetch("/api/presets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, loras: loraPayload, action, seconds: secs, body }) });
    const d = await r.json();
    if (!r.ok) { setError(d.error || "Could not save the preset"); return; }
    setPresetList(d.presets);
    setActivePreset(d.presets.find((p: Preset) => p.custom && p.name.toLowerCase() === name.trim().toLowerCase())?.id ?? "");
  }
  async function deletePreset(p: Preset) {
    if (!confirm(`Delete your preset "${p.name}"?`)) return;
    const r = await fetch("/api/presets", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id }) });
    const d = await r.json();
    if (r.ok) { setPresetList(d.presets); if (activePreset === p.id) setActivePreset(""); }
  }
  const presetGroups = [...new Set(presetList.map((p) => p.group || "Presets"))];

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  // ---- Shared form pieces (used on the page and in the guided setup) ----
  const bodyGroup = (g: string) => (
                <div key={g} className="body__group">
                  <small>{g}</small>
                  {g === "Person" && (
                    <label className="body__f" style={{ display: "block", marginBottom: 8 }}>
                      <span>Her face, in your words (kept the same in every clip)</span>
                      <input type="text" maxLength={220} value={body.faceText || ""} placeholder="e.g. oval face, light green eyes, thick straight brows, straight nose, full lips"
                        onChange={(e) => setBody({ ...body, faceText: e.target.value })} />
                    </label>
                  )}
                  <div className="body__grid">
                    {BODY_FIELDS.filter((f) => f.group === g).map((f) => (
                      f.id === "bottomColor" && body.matching === "1" ? null : (
                        <label key={f.id} className="body__f">
                          <span>{f.label}</span>
                          <select value={body[f.id] || ""} onChange={(e) => {
                            setBody({ ...body, [f.id]: e.target.value });
                            // Amateur style also turns on the Amateur look LoRA (0.6) when there's a free slot.
                            if (f.id === "style" && (e.target.value === "amateur" || e.target.value === "phone") && !("amateur" in loraOn) && lorasPicked.length < 3 && loras.some((l) => l.id === "amateur"))
                              saveLoras({ ...loraOn, amateur: 0.6 });
                          }}>
                            <option value="">{f.id === "style" ? "Any" : f.group === "Scene" ? "Match start image" : "Any"}</option>
                            {f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                        </label>
                      )
                    ))}
                    {g === "Underwear" && (
                      <label className="check body__f" style={{ alignSelf: "end" }}>
                        <input type="checkbox" checked={body.matching === "1"} onChange={(e) => setBody({ ...body, matching: e.target.checked ? "1" : "" })} />
                        <span>Matching set</span>
                      </label>
                    )}
                  </div>
                </div>
  );
  const outfitFields = (
    <>
                <div className="body__grid">
                  <label className="body__f"><span>Top</span>
                    <select value={outfit.top} onChange={(e) => setOutfit({ ...outfit, top: e.target.value })}>{TOPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label className="body__f"><span>Bottoms</span>
                    <select value={outfit.bottoms} disabled={outfit.top === "dress"} onChange={(e) => setOutfit({ ...outfit, bottoms: e.target.value })}>{BOTTOMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label className="body__f"><span>Start</span>
                    <select value={outfit.pose} onChange={(e) => setOutfit({ ...outfit, pose: e.target.value })}>{POSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label className="body__f"><span>Panties come off</span>
                    <select value={outfit.pantiesView || "half"} onChange={(e) => setOutfit({ ...outfit, pantiesView: e.target.value })}>{PANTY_VIEWS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label className="body__f"><span>Finale</span>
                    <select value={outfit.finale} onChange={(e) => setOutfit({ ...outfit, finale: e.target.value })}>{FINALES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label className="check body__f" style={{ alignSelf: "end" }}>
                    <input type="checkbox" checked={outfit.pauses} onChange={(e) => setOutfit({ ...outfit, pauses: e.target.checked })} /><span>3 s pause after each stage</span></label>
                  <label className="check body__f" style={{ alignSelf: "end" }}>
                    <input type="checkbox" checked={outfit.keepFace !== false} onChange={(e) => setOutfit({ ...outfit, keepFace: e.target.checked })} /><span>Hold her face: re-apply her face from the end of clip 1 at the start of each new clip</span></label>
                  <label className="check body__f" style={{ alignSelf: "end" }}>
                    <input type="checkbox" checked={outfit.sunglasses} onChange={(e) => setOutfit({ ...outfit, sunglasses: e.target.checked })} /><span>Wearing sunglasses</span></label>
                </div>
                <small className="note" style={{ marginTop: 0 }}>
                  {wornTop(body) || wornBottom(body)
                    ? `Underwear (from Body & look): ${[wornTop(body), wornBottom(body)].filter(Boolean).join(" + ")}. Clothes come off to the underwear first.`
                    : "No underwear picked in Body & look: clothes come off to bare skin, and the bra / panties stages are skipped."}
                </small>
    </>
  );
  const dropZone = (
          <div
            className={`drop${over ? " is-over" : ""}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0], true); }}
          >
            {preview ? <img src={preview} alt="Start image" /> : <div>Drop {nsfw ? "a start image" : "a product photo"} here<br /><small>or click to choose · JPG / PNG / WebP</small></div>}
          </div>
  );
  const removePhoto = preview ? <button className="link" style={{ marginTop: 8 }} onClick={() => { setFile(null); setPreview(""); if (attireUpload) { setAttireSrc(""); setAttireUpload(false); } if (inputRef.current) inputRef.current.value = ""; }}>Remove photo</button> : null;

  // ---- Guided setup (pop-up): goal first, then scene / body / outfit / actions, then review ----
  const wizSteps = ["goal", "start", "scene", "body", "intimate", ...(goal !== "clip" ? ["outfit"] : []), ...(goal !== "undress" ? ["actions"] : []), "review"];
  const wizName = wiz != null ? wizSteps[Math.min(wiz, wizSteps.length - 1)] : "";
  const WIZ_TITLE: Record<string, string> = {
    goal: "What do you want to make?", start: "Start image and your idea", scene: "Where is it, and what style?", body: "Who is she?",
    intimate: goal === "clip" ? "Intimate details and underwear" : "Intimate details", outfit: "What is she wearing?", actions: goal === "clip" ? "Pick the action" : "What happens, in order?", review: "Review",
  };
  function pickGoal(g: "clip" | "undress" | "plan") {
    setGoal(g);
    if (g === "undress") setPlan([{ kind: "undress" }]);
    if (g === "plan" && plan.length === 0) setPlan([{ kind: "undress" }]);
    setWiz(1);
  }
  function finishWizard() {
    if (goal === "clip") {
      const p = presetList.find((x) => x.id === wizPick);
      if (p && activePreset !== p.id) applyPreset(p);
    } else startPlan();
    setWiz(null);
  }
  const wizClips = goal === "clip" ? 1 : planPreview.length;
  const wizSecs = goal === "clip" ? secs : planPreview.reduce((t, st) => t + stepAction(st, presetList, outfit, body).seconds, 0);
  const wizCost = gpuRate
    ? (goal === "clip" ? runpodEstimate({ media: "video", resolution, seconds: secs, count: 1, smooth: useSmooth, steps: nsfwSteps }).warm
      : planPreview.reduce((t, st) => t + runpodEstimate({ media: "video", resolution, seconds: stepAction(st, presetList, outfit, body).seconds, count: 1, smooth: useSmooth, steps: nsfwSteps }).warm, 0)) * gpuRate
    : 0;
  const wizard = wiz == null ? null : (
    <div className="wiz" role="dialog" aria-modal="true" aria-label="Guided setup" onKeyDown={(e) => { if (e.key === "Escape") setWiz(null); }}>
      <div className="wiz__box">
        <header className="wiz__head">
          <div>
            <small>Step {wiz + 1} of {wizSteps.length}</small>
            <h2>{WIZ_TITLE[wizName]}</h2>
          </div>
          <button type="button" className="link" onClick={() => setWiz(null)} aria-label="Close guided setup">Close ×</button>
        </header>
        <div className="wiz__body">
          {wizName === "goal" && (
            <div className="wiz__cards">
              <button type="button" className={`wiz__card${goal === "clip" ? " is-on" : ""}`} onClick={() => pickGoal("clip")}><b>One clip</b><small>A single action, about 5 seconds. Quickest and cheapest.</small></button>
              <button type="button" className={`wiz__card${goal === "undress" ? " is-on" : ""}`} onClick={() => pickGoal("undress")}><b>Undress sequence</b><small>Clothed to naked in stages, one clip per stage, joined into one video.</small></button>
              <button type="button" className={`wiz__card${goal === "plan" ? " is-on" : ""}`} onClick={() => pickGoal("plan")}><b>Full video</b><small>Undress, then the actions and positions you choose, in order.</small></button>
            </div>
          )}
          {wizName === "start" && (
            <>
              {dropZone}
              {removePhoto}
              <p className="note">{file ? "The video starts from this image, and her face is kept the same." : "Optional. No image = she is made from your description."}</p>
              <label className="field">
                <span>Your idea: who, where, what she's wearing</span>
                <textarea style={{ minHeight: 80 }} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. A woman in her late 20s with long brown hair in a sunny bedroom, wearing a white t-shirt and jeans." />
              </label>
            </>
          )}
          {wizName === "scene" && <>{bodyGroup("Scene")}<p className="note">Leave on “Match start image” to keep the image's place and light.</p></>}
          {wizName === "body" && <>{bodyGroup("Person")}{bodyGroup("Body")}<p className="note">Leave anything on “Any” to take it from the start image.</p></>}
          {wizName === "intimate" && <>{bodyGroup("Intimate")}{goal === "clip" && bodyGroup("Underwear")}</>}
          {wizName === "outfit" && (
            <>
              <div className="body__group"><small>Clothes</small>{outfitFields}</div>
              {bodyGroup("Underwear")}
            </>
          )}
          {wizName === "actions" && (
            <>
              {goal === "plan" && (
                <div className="plan" style={{ marginBottom: 12 }}>
                  <span className="quick__title">Your video, in order</span>
                  {plan.length === 0 ? <small className="note" style={{ marginTop: 0 }}>Nothing yet. Click actions below to add them.</small> : (
                    <div className="chips">
                      {plan.map((it, i) => (
                        <span key={i} className="chip is-plan">
                          <button type="button" disabled>{i + 1}. {itemLabel(it, presetList, outfit, body)}</button>
                          <button type="button" className="chip__x" onClick={() => setPlan(plan.filter((_, k) => k !== i))} aria-label="Remove from plan">×</button>
                        </span>
                      ))}
                    </div>
                  )}
                  {!plan.some((it) => it.kind === "undress") && <button type="button" className="link" style={{ alignSelf: "flex-start" }} onClick={() => setPlan([{ kind: "undress" }, ...plan])}>＋ Start with the full undress</button>}
                  {plan.length > 0 && <button type="button" className="link" style={{ alignSelf: "flex-start" }} onClick={() => setPlan([{ kind: "undress" }])}>Start over (undress only)</button>}
                  <small className="note" style={{ marginTop: 0 }}>Pauses and position changes (for example standing to lying down) are added for you.</small>
                </div>
              )}
              {presetGroups.filter((g) => g !== "Products").map((g) => (
                <div key={g} className="quick__group" style={{ marginBottom: 8 }}>
                  <small>{g}</small>
                  <div className="chips">
                    {presetList.filter((x) => (x.group || "Presets") === g).map((x) => (
                      <span key={x.id} className={`chip${goal === "clip" && wizPick === x.id ? " is-on" : ""}`}>
                        <button type="button" aria-pressed={goal === "clip" ? wizPick === x.id : undefined} onClick={() => (goal === "clip" ? setWizPick(wizPick === x.id ? "" : x.id) : addToPlan({ kind: "preset", id: x.id }))}>{goal === "plan" ? "＋ " : ""}{x.name}</button>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {goal === "clip" && <p className="note">Pick none to use only your idea.</p>}
            </>
          )}
          {wizName === "review" && (
            <>
              <p className="wiz__sum"><b>{goal === "clip" ? "One clip" : goal === "undress" ? "Undress sequence" : "Full video"}</b> · {wizClips} clip{wizClips === 1 ? "" : "s"} · about {wizSecs} s of video{wizCost ? ` · about $${wizCost.toFixed(2)} at ${resolution}` : ""}</p>
              {goal !== "clip" && <p className="note" style={{ marginTop: 0 }}>{planPreview.map((st) => st.label.replace(/^\d · /, "")).join(" · ")}</p>}
              {goal === "clip" && <p className="note" style={{ marginTop: 0 }}>Action: {presetList.find((x) => x.id === wizPick)?.name ?? "none (your idea only)"}</p>}
              {(bodyText || sceneText) && <p className="body__preview">{[bodyText, sceneText].filter(Boolean).join(" ")}</p>}
              <label className="field" style={{ maxWidth: 220 }}>
                <span>Quality</span>
                <select value={resolution} onChange={(e) => setResolution(e.target.value as Resolution)}>{model.resolutions.map((r) => <option key={r} value={r}>{r}</option>)}</select>
              </label>
              <p className="note">{goal === "clip" ? "“Load it” sets everything up. Then press Generate." : "“Load it” loads step 1. Press Generate, then “Continue” on each finished clip, and “Combine into one video” at the end."}</p>
            </>
          )}
        </div>
        <footer className="wiz__foot">
          <button type="button" className="link" disabled={wiz === 0} onClick={() => setWiz(Math.max(0, wiz - 1))}>Back</button>
          {wizName === "review"
            ? <button type="button" className="guide__go" onClick={finishWizard} disabled={goal !== "clip" && planPreview.length === 0}>Load it</button>
            : wizName !== "goal" && <button type="button" className="guide__go" onClick={() => setWiz(wiz + 1)}>Next</button>}
        </footer>
      </div>
    </div>
  );

  return (
    <main className={`wrap${nsfw ? " is-nsfw" : ""}`}>
      <header className="head">
        {nsfw ? <h1><b>AI</b> {isImage ? "Image" : "Video"} Lab</h1> : <h1><b>VOLT BRX</b> {isImage ? "Image" : "Video"} Studio</h1>}
        <span className="tag">{nsfw ? "Your RunPod · ComfyUI" : "Wan 2.2 + 2.6 · fal.ai"}</span>
        {demo && <span className="tag tag--demo">{nsfw ? "Demo mode: add RunPod keys for real videos" : "Demo mode: add FAL_KEY for real videos"}</span>}
        <button type="button" className={`nsfw-btn${nsfw ? " is-on" : ""}`} onClick={toggleNsfw} aria-pressed={nsfw}>NSFW {nsfw ? "on" : "off"}</button>
      </header>

      <div className="media-switch" role="tablist">
        <button type="button" role="tab" aria-selected={!isImage} className={!isImage ? "is-on" : ""} onClick={() => setMedia("video")}>Video</button>
        <button type="button" role="tab" aria-selected={isImage} className={isImage ? "is-on" : ""} onClick={() => setMedia("image")}>Image</button>
      </div>

      <div className="grid">
        <section className="panel">
          {attireSrc && (
            <div className="attire" style={{ border: "1px solid var(--accent)", borderRadius: 12, padding: 12, marginBottom: 16 }}>
              <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                <img src={attireSrc} alt="" style={{ width: 96, borderRadius: 8 }} />
                <div style={{ flex: 1 }}>
                  <h2 style={{ margin: 0 }}>Edit this woman</h2>
                  <p className="note" style={{ margin: "4px 0 8px" }}>{attireUpload ? "Your uploaded photo: only her clothes are repainted; her face, hair and the background stay as they are. Undress options only work on a woman made here from a description." : "Her face, hair and the background stay exactly as they are; only her clothes and body are repainted."}</p>
                  <div className="chips">
                    {ATTIRE.map((a) => {
                      // Uploads: undress options shown greyed out (the server refuses them for uploads anyway).
                      const off = attireUpload && a.id !== "outfit";
                      return <button key={a.id} type="button" disabled={off} title={off ? "Only for a woman made here from a description" : undefined} className={`preset${(attireUpload ? a.id === "outfit" : attireState === a.id) ? " is-on" : ""}`} style={{ padding: "6px 12px", ...(off ? { opacity: 0.35, cursor: "not-allowed" } : {}) }} onClick={() => setAttireState(a.id)}>{a.label}</button>;
                    })}
                  </div>
                </div>
                <button type="button" className="link" onClick={() => { setAttireSrc(""); setAttireUpload(false); }}>Close</button>
              </div>
              {attireUpload ? (
                // Uploads: every body control shown greyed out and locked.
                <>
                {/* Unlocked for uploads: body type (clothed, used by the New outfit edit) (Derek 12-05). */}
                <label className="body__f" style={{ display: "block", marginTop: 10, maxWidth: 240 }}>
                  <span>Body type</span>
                  <select value={upBuild} onChange={(e) => setUpBuild(e.target.value)}>
                    <option value="">Keep as in the photo</option>
                    {(BODY_FIELDS.find((f) => f.id === "build")?.options || []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
                <fieldset disabled title="Only for a woman made here from a description" style={{ marginTop: 10, border: 0, padding: 0, opacity: 0.35, pointerEvents: "none" }}>
                  {bodyGroup("Body")}
                  {bodyGroup("Intimate")}
                  {bodyGroup("Underwear")}
                </fieldset>
                </>
              ) : <div style={{ marginTop: 10 }}>
                {bodyGroup("Body")}
                {(attireState === "naked" || attireState === "bottom" || attireState === "underwear") && bodyGroup("Intimate")}
                {attireState !== "naked" && attireState !== "outfit" && bodyGroup("Underwear")}
              </div>}
              <button type="button" className="go" style={{ marginTop: 10 }} onClick={() => { if (attireUpload) changeAttire("outfit"); else changeAttire(attireState, attireSrc); window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }); }}>
                Generate: {ATTIRE.find((a) => a.id === (attireUpload ? "outfit" : attireState))?.label} · about $0.01
              </button>
            </div>
          )}

          <h2>1 · {isImage ? "Photo to edit" : nsfw ? "Start image" : "Product photo"} <small className="opt">optional</small></h2>
          {dropZone}
          <input ref={inputRef} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0], true)} />
          {removePhoto}
          {nsfw && isImage && file && (
            <p className="note" style={{ marginBottom: 6 }}>
              <button type="button" className="link" title="Repaints only her clothes with a different outfit; her face and the background stay as they are" onClick={() => changeAttire("outfit")}>New outfit on this photo (keeps her face)</button>
              {" "}· Shirt off, Underwear and Naked only work on a woman generated here from a description (leave this box empty).
            </p>
          )}
          <p className="note">{isImage ? (file ? "Your prompt says what to change in this photo." : "No photo = a new image from your prompt alone.") : nsfw ? (file ? "The video starts from this image." : "No image = made from your prompt alone.") : file ? "The video starts from this photo, so your real print shows." : "No photo = the model invents the shirt from your words (your real logo won't appear)."}</p>

          <h2 style={{ marginTop: 18 }}>2 · Your prompt</h2>
          <label className="field">
            <span>{nsfw ? "Your idea: who, where, what they're wearing" : isImage ? (file ? "What should change in the photo?" : "Describe the image: subject, setting, light, style") : "Describe the video: what moves, the camera, the light, the setting"}</span>
            <textarea style={{ minHeight: nsfw ? 80 : 110 }} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={nsfw ? "e.g. A 25-year-old woman with long dark hair, freckles, in a sunny bedroom. (For the undress sequence, set her clothes in Guided setup, not here.)" : isImage ? (file ? "e.g. Put this shirt on a model walking downtown at golden hour; keep the print exactly the same." : "e.g. Flat lay of a black oversized tee with a pink and teal lightning bolt graphic on light concrete, soft daylight.") : "e.g. Camera slowly orbits the shirt on a mannequin in a dark studio, neon pink and teal rim light, light smoke drifting. The logo and print stay sharp and unchanged."} />
          </label>

          {nsfw && (
            <div className="guide">
              <button type="button" className="guide__go" onClick={() => setWiz(0)}>Guided setup</button>
              {anchorNote && planIdx != null && <span className="note" style={{ margin: 0, color: "var(--accent-2)" }}>{anchorNote}</span>}
              <span className="note" style={{ margin: 0 }}>{planIdx != null && planSteps[planIdx] ? `Plan loaded: step ${planIdx + 1} of ${planSteps.length} (${planSteps[planIdx].label}). Press Generate, then “Continue” on the finished clip.` : activeName ? `Loaded: ${activeName}. Press Generate.` : "Answer a few questions and everything below is set for you."}</span>
            </div>
          )}
          {nsfw && fullPrompt && (action || bodyText || sceneText) && (
            <details className="sent">
              <summary>Prompt that will be sent</summary>
              <p className="body__preview">{fullPrompt}</p>
            </details>
          )}
          {nsfw && (
            <details className="adv">
            <summary>Manual controls <small className="opt">scene &amp; body, plan, undress stages, quick actions, action wording</small></summary>
            <details className="body" open={Object.values(body).some(Boolean) || undefined}>
              <summary>Scene, body &amp; look <small className="opt">optional · "Any" / "Match start image" = taken from the image or your idea</small></summary>
              {[...new Set(BODY_FIELDS.map((f) => f.group))].map((g) => bodyGroup(g))}
              {bodyText || sceneText ? (
                <>
                  <p className="body__preview">{[bodyText, sceneText].filter(Boolean).join(" ")}</p>
                  <button type="button" className="link" onClick={() => setBody({})}>Reset all to Any</button>
                </>
              ) : <p className="note" style={{ marginTop: 4 }}>Pick anything above; it's added to the prompt as one description.</p>}
            </details>
            {presetList.length > 0 && (
            <div className="quick">
              <div className="plan">
                <span className="quick__title">Plan <small className="opt">build a whole video: press ＋ on any action below, in the order you want</small></span>
                {plan.length === 0 ? (
                  <small className="note" style={{ marginTop: 0 }}>Empty. Example: ＋ Full undress, ＋ Walk toward &amp; reveal, ＋ Lie down, ＋ Missionary. Pauses and position changes are added for you.</small>
                ) : (
                  <>
                    <div className="chips">
                      {plan.map((it, i) => (
                        <span key={i} className="chip is-plan">
                          <button type="button" disabled>{i + 1}. {itemLabel(it, presetList, outfit, body)}</button>
                          <button type="button" className="chip__x" onClick={() => setPlan(plan.filter((_, k) => k !== i))} aria-label="Remove from plan">×</button>
                        </span>
                      ))}
                    </div>
                    <small className="note" style={{ marginTop: 0 }}>
                      {planPreview.length} clips · ~{planPreview.reduce((t, s) => t + stepAction(s, presetList, outfit, body).seconds, 0)} s: {planPreview.map((s) => s.label.replace(/^\d · /, "")).join(" · ")}
                    </small>
                    <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
                      <button type="button" className="plan__go" onClick={startPlan}>{planIdx != null ? "Restart plan" : "Start plan"}</button>
                      <button type="button" className="link" onClick={() => { setPlan([]); endPlan(); }}>Clear plan</button>
                      {planIdx != null && planSteps[planIdx] && <span className="plan__now">Step {planIdx + 1} of {planSteps.length}: {planSteps[planIdx].label}. Press Generate, then “Continue” on the finished clip.</span>}
                    </div>
                  </>
                )}
                <button type="button" className="link" style={{ alignSelf: "flex-start" }} onClick={() => addToPlan({ kind: "undress" })}>＋ Full undress (all stages below)</button>
              </div>
              <div className="seq">
                <span className="quick__title">Undress sequence <small className="opt">click a stage for a single clip, or ＋ to add it to the plan</small></span>
                {outfitFields}
                <div className="chips">
                  {seqList.map((s) => (
                    <span key={s.n} className={`chip${activePreset === `seq-${s.n}` ? " is-on" : ""}${s.enabled ? "" : " is-off"}`}>
                      <button type="button" disabled={!s.enabled} onClick={() => applyStage(s.n)} aria-pressed={activePreset === `seq-${s.n}`} aria-describedby={s.enabled ? undefined : `why-${s.n}`}>{s.label}</button>
                      {!s.enabled && <span id={`why-${s.n}`} className="sr-only">{s.why}</span>}
                      {s.enabled && <button type="button" className="chip__add" onClick={() => addToPlan({ kind: "stage", n: s.n })} aria-label={`Add ${s.label} to plan`}>＋</button>}
                    </span>
                  ))}
                </div>
              </div>
              <span className="quick__title">Quick actions <small className="opt">one click sets LoRAs + wording · click again to clear</small></span>
              {presetGroups.map((g) => (
                <div key={g} className="quick__group">
                  <small>{g}</small>
                  <div className="chips">
                    {presetList.filter((p) => (p.group || "Presets") === g).map((p) => (
                      <span key={p.id} className={`chip${activePreset === p.id ? " is-on" : ""}`}>
                        <button type="button" onClick={() => applyPreset(p)} aria-pressed={activePreset === p.id} data-note={p.note || undefined}>{p.name}</button>
                        <button type="button" className="chip__add" onClick={() => addToPlan({ kind: "preset", id: p.id })} aria-label={`Add ${p.name} to plan`}>＋</button>
                        {p.custom && <button type="button" className="chip__x" onClick={() => deletePreset(p)} aria-label={`Delete ${p.name}`}>×</button>}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {(action || activePreset) && (
                <label className="field" style={{ marginTop: 8 }}>
                  <span>Action wording (added after your idea; edit freely)</span>
                  <textarea style={{ minHeight: 90 }} value={action} onChange={(e) => setAction(e.target.value)} />
                  {presetList.find((p) => p.id === activePreset)?.note && <small className="note" style={{ marginTop: 0 }}>{presetList.find((p) => p.id === activePreset)!.note}</small>}
                </label>
              )}
            </div>
            )}
            </details>
          )}

          {!nsfw && !isImage && <>
          <h2 style={{ marginTop: 18 }}>3 · Shot styles <small className="opt">optional</small></h2>
          <p className="note" style={{ marginTop: -6, marginBottom: 10 }}>Pick none to use only your prompt. Each style picked makes its own video, with your prompt added.</p>
          <div className="presets">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" className={`preset${picked.includes(p.id) ? " is-on" : ""}`} onClick={() => toggle(p.id)} aria-pressed={picked.includes(p.id)}>
                <b>{p.name}</b><small>{p.hint}</small>
              </button>
            ))}
          </div>
          {picked.length > 0 && (
            <label className="field">
              <span>What is the product? (used by the shot styles)</span>
              <input className="input" value={product} onChange={(e) => setProduct(e.target.value)} />
            </label>
          )}
          </>}

          <h2 style={{ marginTop: 18 }}>{nsfw || isImage ? "3" : "4"} · Output</h2>
          {isImage ? (
            <>
              <label className="field">
                <span>Model</span>
                {nsfw ? (
                  <select value={imgModel.id} onChange={(e) => pickNsfwImg(e.target.value)}>{RUNPOD_IMAGE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
                ) : (
                  <select value={imgModelId} onChange={(e) => setImgModelId(e.target.value)}>
                    {IMAGE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                )}
                <small className="note" style={{ marginTop: 0 }}>{imgModel.note}</small>
              </label>
              <div className="row">
                <label className="field">
                  <span>Format</span>
                  <select value={aspect} onChange={(e) => setAspect(e.target.value as Aspect)}>
                    <option value="9:16">9:16 Story / Reel</option>
                    <option value="1:1">1:1 Square</option>
                    <option value="16:9">16:9 Wide</option>
                    <option value="auto">{file ? "Match photo" : "Square (auto)"}</option>
                  </select>
                </label>
                <label className="field">
                  <span>How many</span>
                  <select value={imgCount} onChange={(e) => setImgCount(Number(e.target.value))}>
                    {[1, 2, 3, 4].slice(0, imgModel.maxImages).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              </div>
              {file && imgModel.editStyle === "strength" && (
                <label className="field">
                  <span>How much to change: {Math.round(strength * 100)}%</span>
                  <input type="range" min={0.1} max={1} step={0.05} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
                </label>
              )}
            </>
          ) : (<>
          <label className="field">
            <span>Model</span>
            {nsfw ? (
              <select value={model.id} onChange={(e) => setNsfwModelId(e.target.value)}>
                {RUNPOD_MODELS.filter((m) => fullReady || m.id !== "runpod/wan22-full").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            ) : (
              <select value={modelId} onChange={(e) => setModelId(e.target.value)}>
                {MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            )}
            <small className="note" style={{ marginTop: 0 }}>{model.note}</small>
          </label>
          <div className="row">
            <label className="field">
              <span>Format</span>
              <select value={aspect} onChange={(e) => setAspect(e.target.value as Aspect)}>
                <option value="9:16">9:16 Reels / TikTok</option>
                <option value="1:1">1:1 Feed</option>
                <option value="16:9">16:9 Web / YouTube</option>
                <option value="auto">Match photo</option>
              </select>
            </label>
            <label className="field">
              <span>Quality</span>
              <select value={resolution} onChange={(e) => setResolution(e.target.value as Resolution)}>
                {model.resolutions.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          </div>
          {nsfw && (
            <label className="field">
              <span>Look</span>
              <select value={look} onChange={(e) => setLook(e.target.value as "fast" | "real")}>
                <option value="real">Realism: 8 steps, more skin detail, about 2x the time</option>
                <option value="fast">Fast: 4 steps, quicker and cheaper, smoother look</option>
              </select>
            </label>
          )}
          {model.length.kind === "slider" && (
            <label className="field">
              <span>Length: {secs} s</span>
              <input type="range" min={2} max={model.length.max} step={1} value={secs} onChange={(e) => setSeconds(Number(e.target.value))} />
            </label>
          )}
          {model.length.kind === "choice" && (
            <label className="field">
              <span>Length</span>
              <select value={secs} onChange={(e) => setSeconds(Number(e.target.value))}>
                {model.length.options.map((o) => <option key={o} value={o}>{o} seconds</option>)}
              </select>
            </label>
          )}
          {model.length.kind === "fixed" && <p className="note" style={{ marginTop: 0 }}>Length: about {model.length.seconds} s</p>}
          {model.sound === "toggle" && (
            <label className="field check">
              <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
              <span>Generate sound (music / ambience). Off = half price.</span>
            </label>
          )}
          </>)}

          {nsfw && (
            <div className="field">
              <span>LoRAs (custom) <small className="opt">up to 3 · fine-tune the strengths here</small></span>
              <div style={{ display: "flex", gap: 14 }}>
                {lorasPicked.length > 0 && <button type="button" className="link" onClick={savePreset}>Save as preset…</button>}
                {lorasPicked.length > 0 && <button type="button" className="link" onClick={() => { saveLoras({}); setActivePreset(""); }}>Clear LoRAs</button>}
              </div>
              {!lorasHere.length && <small className="note" style={{ marginTop: 0 }}>None set up yet. LoRA files go in /models/loras on your RunPod volume and are listed in loras.local.json.</small>}
              {lorasHere.map((l) => {
                const on = l.id in loraOn;
                const full = !on && lorasPicked.length >= 3;
                return (
                  <div key={l.id} className="lora">
                    <label className="check">
                      <input type="checkbox" checked={on} disabled={full} onChange={() => { const n = { ...loraOn }; if (on) delete n[l.id]; else n[l.id] = l.strength ?? 0.8; saveLoras(n); }} />
                      <span>{l.name}{fullModel && l.hasHigh ? <small className="note"> · High + Low</small> : null}{l.trigger ? <small className="note"> · adds “{l.trigger}”</small> : null}</span>
                    </label>
                    {on && (
                      <label className="lora__s">
                        <span>Strength {loraOn[l.id].toFixed(2)}</span>
                        <input type="range" min={0} max={1.5} step={0.05} value={loraOn[l.id]} onChange={(e) => saveLoras({ ...loraOn, [l.id]: Number(e.target.value) })} />
                      </label>
                    )}
                    {l.note && <small className="note" style={{ marginTop: 0 }}>{l.note}</small>}
                  </div>
                );
              })}
            </div>
          )}
          {nsfw && !isImage && smoothReady && (
            <label className="field check">
              <input type="checkbox" checked={smooth} onChange={(e) => { setSmooth(e.target.checked); localStorage.setItem(SMOOTH, e.target.checked ? "1" : "0"); }} />
              <span>Smooth motion (32 fps). Adds a few seconds per clip.</span>
            </label>
          )}

          <button className="go" disabled={!count || needsPhoto || busy} onClick={generate}>
            {busy ? "Starting…" : !count ? (isImage ? "Write a prompt" : "Write a prompt or pick a style") : isImage ? `Generate ${imgCount} image${imgCount === 1 ? "" : "s"}${costLabel ? ` · ${costLabel}` : ""}` : `Generate ${count} video${count === 1 ? "" : "s"}${costLabel ? ` · ${costLabel}` : ""}`}
          </button>
          {needsPhoto && <p className="err">{model.name} needs {nsfw ? "a start image" : "a product photo"}. Add one, or pick another model.</p>}
          <p className="cost">{nsfw ? `Estimate: about ${est?.warm}–${est?.cold} s of GPU time (the higher number if the GPU has to start up first). Each ${isImage ? "image" : "clip"} shows its real cost when done.` : `Estimated cost ≈ $${cost.toFixed(2)} on fal.ai`} {demo && "(demo mode: free, no real video)"}</p>
          {error && <p className="err">{error}</p>}
        </section>

        <section className="panel">
          <h2>{isImage ? "Images" : "Videos"}</h2>
          {!shown.length && <div className="empty">{isImage ? "Your images show up here. Each takes a few seconds" : "Your videos show up here. Each one takes about 1–5 minutes"}{nsfw ? " (the first after a pause takes longer while the GPU starts)" : ""}.</div>}
          {(() => {
            const runs = new Map<string, Job[]>();
            for (const j of shown) if (j.run && j.state === "done" && j.videoUrl && j.kind !== "image") runs.set(j.run, [...(runs.get(j.run) || []), j]);
            return [...runs.entries()].filter(([, js]) => js.length >= 2).map(([run, js]) => {
              // A redone step replaces its older version: keep the newest clip per plan step, in step order.
              const newest = new Map<string, Job>();
              for (const x of [...js].sort((a, b) => a.createdAt - b.createdAt)) newest.set(x.planIdx != null ? `p${x.planIdx}` : x.id, x);
              const ordered = [...newest.values()].sort((a, b) => (a.planIdx ?? 1e6) - (b.planIdx ?? 1e6) || a.createdAt - b.createdAt);
              const secsTotal = ordered.reduce((t, j) => t + (j.seconds || 0), 0);
              const c = combined[run] || {};
              return (
                <div key={run} className="runbar">
                  <span>Sequence · {ordered.length} clips · ~{secsTotal} s</span>
                  {c.url ? (
                    <a className="link" href={c.url} download={`sequence-${run}.mp4`}>Download combined video</a>
                  ) : (
                    <button type="button" className="link" disabled={c.busy} onClick={() => combineRun(run, ordered)}>{c.busy ? "Combining…" : "Combine into one video"}</button>
                  )}
                  {c.error && <span className="err" style={{ margin: 0 }}>{c.error}</span>}
                </div>
              );
            });
          })()}
          <div className="jobs">
            {shown.map((j) => (
              <article className="job" key={j.id}>
                <div className="job__media" data-aspect={j.aspect}>
                  {j.state === "done" && j.images?.length ? (
                    <div className={`job__imgs n${Math.min(4, j.images.length)}`}>{j.images.map((u, i) => <img key={i} src={u} alt="" />)}</div>
                  ) : j.state === "done" && j.videoUrl && j.kind === "image" ? (
                    <img src={j.videoUrl} alt="" />
                  ) : j.state === "done" && j.videoUrl ? (
                    <video src={j.videoUrl} controls loop muted playsInline preload="metadata" />
                  ) : (
                    j.thumb ? (
                      <img className={j.state === "done" && j.demo ? "demo" : ""} src={j.thumb} alt="" style={{ opacity: j.state === "done" ? 1 : 0.45 }} />
                    ) : (
                      <p className={`job__text${j.state === "done" && j.demo ? " demo" : ""}`}>{j.expired ? "Clip not kept after reload: download clips before closing the page.\n\n" : ""}{j.prompt}</p>
                    )
                  )}
                  {(j.state === "queued" || j.state === "running") && <span className="spin" />}
                  <span className="job__state" data-s={j.state}>{j.state === "done" && j.demo ? "demo" : j.state}{(j.state === "queued" || j.state === "running") ? ` · ${clock(now - j.createdAt)}` : ""}</span>
                </div>
                <div className="job__body">
                  <b>{j.presetName}</b>
                  <span className="job__meta">{j.media === "image" ? `${getImageModel(j.model)?.name} · ${j.aspect} · ${j.count ?? 1} image${(j.count ?? 1) === 1 ? "" : "s"}` : `${getModel(j.model)?.name} · ${j.resolution} · ${j.aspect} · ${j.seconds}s`}{j.sound ? " · sound" : ""}{j.smooth ? " · 32 fps" : ""}{j.steps ? ` · ${j.steps} steps` : ""}{j.loraNames?.length ? ` · ${j.loraNames.join(" + ")}` : ""}{j.t2v ? " · no photo" : ""}{j.media === "image" && !j.t2v ? " · edit" : ""}{j.seed != null ? ` · seed ${j.seed}` : ""}{j.cost != null ? ` · $${j.cost.toFixed(3)}` : ""}{j.gpuSeconds != null ? ` · ${Math.round(j.gpuSeconds)}s GPU` : ""}</span>
                  {j.finishedAt && <span className="job__took">{j.state === "failed" ? "Failed after" : "Took"} {clock(j.finishedAt - j.createdAt)}{j.gpuSeconds != null ? ` (GPU ${clock(j.gpuSeconds * 1000)}, the rest was queue / start-up)` : ""}</span>}
                  {j.error && <span className="err" style={{ marginTop: 0 }}>{j.error}</span>}
                  <div className="job__actions">
                    {j.videoUrl && (j.videoUrl.startsWith("data:") || j.videoUrl.startsWith("/api/file/")
                      ? <a className="link" href={j.videoUrl} download={`clip-${j.id}.${j.kind === "image" ? "webp" : "mp4"}`}>Download</a>
                      : <a className="link" href={j.videoUrl} target="_blank" rel="noreferrer">Open / download</a>)}
                    {j.images?.map((u, i) => (
                      <a key={i} className="link" href={u} {...(u.startsWith("data:") || u.startsWith("/api/file/") ? { download: `image-${j.id}-${i + 1}.png` } : { target: "_blank", rel: "noreferrer" })}>{j.images!.length > 1 ? `Image ${i + 1}` : "Open / download"}</a>
                    ))}
                    {j.images?.[0] && <button className="link" onClick={() => animate(j.images![0])}>Animate this</button>}
                    {nsfw && j.state === "done" && j.images?.[0]?.startsWith("/api/file/") && (j.t2v || j.presetName.startsWith("Attire")) && (
                      <button className="link" title="Use this image as the reference: pick clothes / naked and every body setting" onClick={() => { setAttireUpload(false); setAttireSrc(j.images![0]); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit this woman</button>
                    )}
                    {j.planIdx != null && j.run === seqRun && planSteps[j.planIdx] && (j.state === "done" || j.state === "failed") && <button className="link" onClick={() => redoStep(j)}>Redo this step</button>}
                    {j.videoUrl && j.kind !== "image" && j.state === "done" && <button className="link" onClick={() => continueFrom(j.videoUrl!, j.stage, j.hold, j.run, j.planIdx, j.lastFrame)}>{j.planIdx != null && j.run === seqRun && planSteps[j.planIdx + 1] ? `Continue: ${planSteps[j.planIdx + 1].label}` : j.stage != null ? (!j.hold && outfit.pauses ? "Continue: 3 s pause" : "Continue: next stage") : "Continue from last frame"}</button>}
                    <button className="link" onClick={() => navigator.clipboard.writeText(j.prompt)}>Copy prompt</button>
                    {(j.state === "done" || j.state === "failed") && (j.imageUrl || j.t2v || j.demo) && !(j.backend === "runpod" && !j.t2v) && j.media !== "image" && (
                      <button className="link" onClick={() => submit({ ...j, error: undefined, videoUrl: undefined, seed: undefined })}>Try again</button>
                    )}
                    <button className="link" onClick={() => setJobs((js) => js.filter((x) => x.id !== j.id))}>Remove</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <p className="note">{nsfw ? "Clips and images are saved on your Mac in voltbrx-video-studio/outputs, and stay listed here after a reload." : "Videos are stored by fal.ai and links can expire. Download the ones you keep."}</p>
        </section>
      </div>
      {wizard}
    </main>
  );
}
