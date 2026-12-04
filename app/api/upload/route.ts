import { fal } from "@fal-ai/client";
import { demoMode, falKey } from "@/lib/fal";

export const runtime = "nodejs";

// Takes the (browser-resized) product photo and stores it on fal so the model can read it.
export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof Blob)) return Response.json({ error: "No image" }, { status: 400 });
  if (file.size > 4_000_000) return Response.json({ error: "Image too large (max 4 MB after resize)" }, { status: 413 });
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return Response.json({ error: "Use a JPG, PNG or WebP image" }, { status: 415 });

  if (demoMode()) {
    const b64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    return Response.json({ url: `data:${file.type};base64,${b64}`, demo: true });
  }
  fal.config({ credentials: falKey()! });
  const url = await fal.storage.upload(file);
  return Response.json({ url });
}
