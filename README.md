# VOLT BRX Video Studio

Turn a product photo into short marketing clips with **Wan 2.2** and **Wan 2.6** (image-to-video), run on **fal.ai**.

| Model | Max quality | Length | Sound | fal price (Dec 2026) |
|---|---|---|---|---|
| Wan 2.2 Turbo | 720p | ~5 s | no | $0.05–0.10 per clip |
| Wan 2.2 A14B | 720p | 2–10 s | no | $0.04–0.08 per second |
| Wan 2.6 Flash | 1080p | 5 / 10 / 15 s | optional (off = half price) | $0.05 (720p) / $0.075 (1080p) per second with sound |
| Wan 2.6 | 1080p | 5 / 10 / 15 s | — | $0.10 (720p) / $0.15 (1080p) per second |

The photo is padded (never cropped) to the chosen format before upload, so 9:16 / 1:1 / 16:9 works on every model.
Upload a shirt photo, pick shots (turntable, push-in, fabric close-up, hanger, model turn, flat lay),
choose 9:16 / 1:1 / 16:9, and generate. Clips take about 1–5 minutes each.

## Why fal.ai and not "our own server"
Wan 2.2 needs a big GPU (roughly 24 GB+ VRAM for 5B, more for A14B). Vercel and normal droplets have
no GPU, so this app sends the job to fal.ai and pays per clip (about $0.05–$0.10 for a Turbo clip;
see `lib/models.ts`). The app itself is small and runs anywhere Node runs.

## Run locally
```bash
npm install
cp .env.example .env.local   # add FAL_KEY (leave empty for demo mode)
npm run dev                  # http://localhost:3210
```
Without `FAL_KEY` the app runs in **demo mode**: the whole flow works, but no real video is made and nothing is billed.

## Deploy on Vercel
1. Import this repo in Vercel (framework: Next.js).
2. Environment variables: `FAL_KEY` (fal.ai → Keys) and `APP_PASSWORD` (site password, any username).
3. Deploy. Without `APP_PASSWORD` the deployed site refuses every request, so nobody can spend your credits.

## How it works
- `app/api/upload` stores the (browser-resized) photo on fal storage.
- `app/api/generate` submits a job to fal's queue and returns immediately.
- `app/api/status` is polled every 5 s until the clip is ready.
- The job list is kept in your browser (localStorage). fal video links can expire: download clips you keep.
- Shot prompts live in `lib/presets.ts`; models and prices in `lib/models.ts`.

## NSFW mode (your own ComfyUI on RunPod Serverless)
The **NSFW** button (top right) switches the app to your own ComfyUI running on RunPod Serverless: no outside
content filter, pay per second of GPU time. Fal mode and its clips stay separate. Hard limits still apply:
never minors or anyone who looks underage, and no real, identifiable people without consent.

**Not yet tested against a real endpoint** — the workflow (`lib/runpod.ts`) is written for a single-file Wan 2.2
"all-in-one" checkpoint and may need adjusting to the model you choose.

### Setup (you do steps 1–4; the app needs nothing else)
1. **RunPod account** with credit ($10–20 is plenty to start).
2. **Network volume** (Storage → New network volume), ~80 GB, in a region with 24 GB+ GPUs.
3. **Load the model onto the volume:** start a cheap GPU *pod* with the volume attached (it mounts at
   `/workspace`), open its terminal/Jupyter, and download your Wan 2.2 all-in-one checkpoint into
   `/workspace/models/checkpoints/`. (On the serverless worker the same folder is `/runpod-volume/models/checkpoints/`.)
   Then stop and delete the pod — the volume keeps the files.
4. **Serverless endpoint:** Serverless → New endpoint → Docker image `runpod/worker-comfyui:<latest>-base`
   (see the worker's GitHub releases for the current version), attach the network volume, GPU with 24 GB+
   (48 GB for 720p / longer clips), **Max workers 1**, **Active workers 0** (so it costs nothing when idle).
5. **App:** add to `.env.local` — `RUNPOD_API_KEY` (RunPod → Settings → API keys, scope: this endpoint),
   `RUNPOD_ENDPOINT_ID`, `WAN_AIO_CKPT` (the exact file name), `RUNPOD_USD_PER_SEC` — then restart the app.

### How it works / limits
- The app sends a ComfyUI API workflow to `/run` and polls `/status/{id}`.
- Clips come back as **H.264 MP4** (ComfyUI `CreateVideo` + `SaveVideo`), which plays in QuickTime and uploads anywhere. `COMFY_OUTPUT=webp` switches back to animated WebP (Mac only previews it, choppy).
  They arrive inside the page and are **not kept after reload** — download the ones you keep.
- The first clip after a pause waits for the GPU to start and load the model (cold start), so it's slower and costs a bit more.
- A start image is optional; without one the clip is made from the prompt alone.

## Images (Video / Image switch)
- **SFW (fal.ai):** Seedream 4, Nano Banana, FLUX dev. Prompt only = text to image; with a photo = edit
  (Seedream / Nano Banana follow instructions; FLUX restyles with a "how much to change" slider). 1–4 images, ~$0.03–0.04 each.
- **NSFW (RunPod):** your Wan 2.2 text-to-video checkpoint makes single frames (PNG). With a photo it re-samples it
  with the strength slider. Cost = GPU seconds (first image after a pause includes model loading, ~70 s).
- **Animate this** on any image loads it as the start image in Video mode.
- Known issue: a worker's ComfyUI crashed once mid-job; jobs then fail fast until RunPod retires the worker (~3 min idle).

## NSFW extras: LoRAs and smooth motion

**LoRAs** (style / subject add-ons for Wan 2.2):
1. Put the `.safetensors` files in `/models/loras` on the RunPod network volume.
   With the Rapid AIO checkpoint, use a LoRA's *low-noise* (or single) Wan 2.2 file.
2. Copy `loras.example.json` to `loras.local.json` (gitignored) and list each file with a name, optional trigger words and default strength.
3. They appear under **LoRAs** in NSFW mode (up to 3 at once, strength 0–1.5). Trigger words are added to the prompt.

**Smooth motion** (RIFE, 16 → 32 fps): needs the custom worker image in `worker/Dockerfile` on the endpoint.
Once the endpoint runs it, set `COMFY_RIFE=1` in `.env.local` and a "Smooth motion" checkbox appears.

## NSFW: full Wan 2.2 (High + Low)

Off by default (set `WAN_FULL=1` once the files below are on the volume). Model picker in NSFW video: **Wan 2.2 AIO** (fast, one model) or **Wan 2.2 full (High + Low)** (image-to-video only).
Full mode runs the High noise model for steps 0–4 and the Low noise model for 4–8 (euler/beta, cfg 1), with the
lightx2v speed LoRAs (Wan 2.2 High on stage 1, Wan 2.1 480p on stage 2) and each LoRA's High file on stage 1 / Low file on stage 2
(`fileHigh` / `file` in loras.local.json). Files on the volume: `diffusion_models/wan2.2_i2v_{high,low}_noise_14B_fp8_scaled`,
`text_encoders/umt5_xxl_fp8_e4m3fn_scaled`, `vae/wan_2.1_vae`. Presets can set `model`, `accelHigh`, `accelLow`.

## NSFW quick actions and saved presets

- **Quick actions** (under your idea): one click turns on that preset's LoRAs and strengths, fills the action wording
  (added after your idea, editable) and sets the length if the preset has one. Click again to clear.
- Built-in presets live in `loras.local.json` (`presets`: `group`, `loras`, `action`, `seconds`, `note`).
- **Save as preset…** (in the LoRA list) stores the current LoRAs, strengths, action wording and length under a name in
  `presets.local.json` (gitignored). They show under "My presets", with × to delete.
