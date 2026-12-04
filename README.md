# VOLT BRX Video Studio

Turn a product photo into short marketing clips with **Wan 2.2** (image-to-video), run on **fal.ai**.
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
