// Server-only: is an image the browser sent really one of this app's own made-from-a-description images?
// Used so a clip started from such an image (or from no photo) can mark its last frame as app-made too.
// Fails closed: anything that can't be checked counts as an outside image.
import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { OUT_DIR } from "@/lib/store";

// App image URLs: <id>-<n>.png, <id>-<n>-face.png, <id>-last.png, <id>-anchored.png
const APP_FILE = /^\/api\/file\/([A-Za-z0-9-]{6,80}?)-(\d{1,2}|last|anchored)(-face)?\.png$/;

export async function hasOrigin(id: string): Promise<boolean> {
  return fs.stat(path.join(OUT_DIR, `${id}.origin`)).then(() => true, () => false);
}

// The app-made file behind an /api/file URL, or null if it isn't one.
export async function appMadeFile(url: unknown): Promise<string | null> {
  const m = APP_FILE.exec(typeof url === "string" ? url : "");
  if (!m || !(await hasOrigin(m[1]))) return null;
  const f = path.join(OUT_DIR, `${m[1]}-${m[2]}${m[3] || ""}.png`);
  return fs.stat(f).then(() => f, () => null);
}

// The browser resizes the start image (fit inside the chosen shape, white padding, JPEG) and may blend the face back on,
// so the bytes differ. Rebuild that layout from the saved file and compare small greyscale thumbnails.
export async function looksLike(dataUrl: string, file: string): Promise<boolean> {
  try {
    const sharp = (await import("sharp")).default;
    const sent = Buffer.from(dataUrl.replace(/^data:image\/[a-z]+;base64,/, ""), "base64");
    const sm = await sharp(sent).metadata();
    if (!sm.width || !sm.height) return false;
    const fitted = await sharp(file).resize(sm.width, sm.height, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer();
    const thumb = (b: Buffer) => sharp(b).flatten({ background: "#ffffff" }).resize(32, 32, { fit: "fill" }).greyscale().raw().toBuffer();
    const [a, c] = await Promise.all([thumb(sent), thumb(fitted)]);
    let d = 0;
    for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - c[i]);
    return d / a.length < 14; // mean difference per pixel, 0-255
  } catch (e) {
    console.error("[provenance]", e);
    return false;
  }
}

// Image sent with a source URL: true only if the URL is an app-made file and the image matches it.
export async function sentFromApp(dataUrl: string | undefined, from: unknown): Promise<boolean> {
  if (!dataUrl) return false;
  const f = await appMadeFile(from);
  return !!f && (await looksLike(dataUrl, f));
}
