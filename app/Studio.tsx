"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MODELS, getModel, lengthOf, type Aspect, type Resolution } from "@/lib/models";
import { PRESETS, buildPrompt } from "@/lib/presets";

type JobState = "uploading" | "queued" | "running" | "done" | "failed";
type Job = {
  id: string;
  presetName: string;
  prompt: string;
  model: string;
  resolution: Resolution;
  aspect: Aspect;
  seconds: number;
  sound?: boolean;
  t2v?: boolean; // made from the prompt only, no photo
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
};

const STORE = "vbx-video-jobs-v1";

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

export default function Studio({ demo }: { demo: boolean }) {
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

  const model = getModel(modelId)!;
  useEffect(() => { if (!model.resolutions.includes(resolution)) setResolution(model.resolutions[model.resolutions.length - 1]); }, [model, resolution]);

  // Keep the job list between visits (this browser only).
  useEffect(() => {
    try { setJobs(JSON.parse(localStorage.getItem(STORE) || "[]")); } catch {}
    loaded.current = true;
  }, []);
  useEffect(() => { if (loaded.current) localStorage.setItem(STORE, JSON.stringify(jobs.slice(0, 60))); }, [jobs]);

  const patch = useCallback((id: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j))), []);

  // Poll unfinished jobs every 5 s.
  useEffect(() => {
    const t = setInterval(() => {
      jobs.filter((j) => (j.state === "queued" || j.state === "running") && j.requestId).forEach(async (j) => {
        try {
          const r = await fetch("/api/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: j.requestId, statusUrl: j.statusUrl, responseUrl: j.responseUrl }) });
          const s = await r.json();
          if (s.state === "done") patch(j.id, { state: "done", videoUrl: s.videoUrl, seed: s.seed, demo: s.demo });
          else if (s.state === "failed") patch(j.id, { state: "failed", error: typeof s.error === "string" ? s.error : JSON.stringify(s.error ?? "Failed").slice(0, 300) });
          else if (s.state !== j.state) patch(j.id, { state: s.state });
        } catch {}
      });
    }, 5000);
    return () => clearInterval(t);
  }, [jobs, patch]);

  const onFile = async (f: File | undefined | null) => {
    if (!f) return;
    if (!/^image\//.test(f.type)) { setError("Pick an image file"); return; }
    setError("");
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const secs = lengthOf(model, seconds); // the length this model will actually make
  const withSound = model.sound === "toggle" && sound;
  // Your prompt alone makes one video; each picked shot style makes one video (with your prompt added).
  const count = picked.length || (extra.trim() ? 1 : 0);
  const cost = useMemo(() => count * model.price(resolution, secs, withSound), [count, model, resolution, secs, withSound]);
  const needsPhoto = !file && !model.t2vId;

  async function submit(base: Omit<Job, "id" | "state" | "createdAt">, seed?: number) {
    const id = Math.random().toString(36).slice(2);
    setJobs((js) => [{ ...base, id, state: "queued", createdAt: Date.now() }, ...js]);
    const r = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageUrl: base.imageUrl, prompt: base.prompt, model: base.model, resolution: base.resolution, aspect: base.aspect, seconds: base.seconds, sound: base.sound, seed }),
    });
    const q = await r.json();
    if (!r.ok) patch(id, { state: "failed", error: q.error + (q.detail ? `: ${JSON.stringify(q.detail).slice(0, 240)}` : "") });
    else patch(id, { requestId: q.requestId, statusUrl: q.statusUrl, responseUrl: q.responseUrl, demo: q.demo });
  }

  async function generate() {
    if (!count || needsPhoto) return;
    setBusy(true); setError("");
    try {
      let imageUrl = "", thumb = "";
      if (file) {
        const blob = await resize(file, 1600, 0.9, aspect);
        thumb = await toDataUrl(await resize(file, 360, 0.8, aspect));
        const fd = new FormData();
        fd.append("file", blob, "product.jpg");
        const up = await fetch("/api/upload", { method: "POST", body: fd });
        const u = await up.json();
        if (!up.ok) throw new Error(u.error || "Upload failed");
        imageUrl = u.demo ? "demo-photo" : u.url; // demo: don't keep the big data URL
      }
      const common = { model: modelId, resolution, aspect, seconds: secs, sound: withSound, thumb, imageUrl, t2v: !file };
      if (!picked.length) {
        await submit({ ...common, presetName: "Your prompt", prompt: extra.trim() });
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

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <main className="wrap">
      <header className="head">
        <h1><b>VOLT BRX</b> Video Studio</h1>
        <span className="tag">Wan 2.2 + 2.6 · fal.ai</span>
        {demo && <span className="tag tag--demo">Demo mode: add FAL_KEY for real videos</span>}
      </header>

      <div className="grid">
        <section className="panel">
          <h2>1 · Your prompt</h2>
          <label className="field">
            <span>Describe the video: what moves, the camera, the light, the setting</span>
            <textarea style={{ minHeight: 110 }} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. Camera slowly orbits the shirt on a mannequin in a dark studio, neon pink and teal rim light, light smoke drifting. The logo and print stay sharp and unchanged." />
          </label>

          <h2 style={{ marginTop: 18 }}>2 · Product photo <small className="opt">optional</small></h2>
          <div
            className={`drop${over ? " is-over" : ""}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]); }}
          >
            {preview ? <img src={preview} alt="Product" /> : <div>Drop a product photo here<br /><small>or click to choose · JPG / PNG / WebP</small></div>}
          </div>
          <input ref={inputRef} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          {preview && <button className="link" style={{ marginTop: 8 }} onClick={() => { setFile(null); setPreview(""); if (inputRef.current) inputRef.current.value = ""; }}>Remove photo</button>}
          <p className="note">{file ? "The video starts from this photo, so your real print shows." : "No photo = the model invents the shirt from your words (your real logo won't appear)."}</p>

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

          <h2 style={{ marginTop: 18 }}>4 · Output</h2>
          <label className="field">
            <span>Model</span>
            <select value={modelId} onChange={(e) => setModelId(e.target.value)}>
              {MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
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

          <button className="go" disabled={!count || needsPhoto || busy} onClick={generate}>
            {busy ? "Starting…" : !count ? "Write a prompt or pick a style" : `Generate ${count} video${count === 1 ? "" : "s"}`}
          </button>
          {needsPhoto && <p className="err">{model.name} needs a product photo. Add one, or pick another model.</p>}
          <p className="cost">Estimated cost ≈ ${cost.toFixed(2)} on fal.ai {demo && "(demo mode: free, no real video)"}</p>
          {error && <p className="err">{error}</p>}
        </section>

        <section className="panel">
          <h2>Videos</h2>
          {!jobs.length && <div className="empty">Your videos show up here. Each one takes about 1–5 minutes.</div>}
          <div className="jobs">
            {jobs.map((j) => (
              <article className="job" key={j.id}>
                <div className="job__media" data-aspect={j.aspect}>
                  {j.state === "done" && j.videoUrl ? (
                    <video src={j.videoUrl} controls loop muted playsInline autoPlay />
                  ) : (
                    j.thumb ? (
                      <img className={j.state === "done" && j.demo ? "demo" : ""} src={j.thumb} alt="" style={{ opacity: j.state === "done" ? 1 : 0.45 }} />
                    ) : (
                      <p className={`job__text${j.state === "done" && j.demo ? " demo" : ""}`}>{j.prompt}</p>
                    )
                  )}
                  {(j.state === "queued" || j.state === "running") && <span className="spin" />}
                  <span className="job__state" data-s={j.state}>{j.state === "done" && j.demo ? "demo" : j.state}</span>
                </div>
                <div className="job__body">
                  <b>{j.presetName}</b>
                  <span className="job__meta">{getModel(j.model)?.name} · {j.resolution} · {j.aspect}{` · ${j.seconds}s`}{j.sound ? " · sound" : ""}{j.t2v ? " · no photo" : ""}{j.seed != null ? ` · seed ${j.seed}` : ""}</span>
                  {j.error && <span className="err" style={{ marginTop: 0 }}>{j.error}</span>}
                  <div className="job__actions">
                    {j.videoUrl && <a className="link" href={j.videoUrl} target="_blank" rel="noreferrer">Open / download</a>}
                    <button className="link" onClick={() => navigator.clipboard.writeText(j.prompt)}>Copy prompt</button>
                    {(j.state === "done" || j.state === "failed") && (j.imageUrl || j.t2v || j.demo) && (
                      <button className="link" onClick={() => submit({ ...j, error: undefined, videoUrl: undefined, seed: undefined })}>Try again</button>
                    )}
                    <button className="link" onClick={() => setJobs((js) => js.filter((x) => x.id !== j.id))}>Remove</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <p className="note">Videos are stored by fal.ai and links can expire. Download the ones you keep.</p>
        </section>
      </div>
    </main>
  );
}
