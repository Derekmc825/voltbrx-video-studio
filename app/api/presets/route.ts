import { deleteUserPreset, listPresets, saveUserPreset } from "@/lib/loras";
import { runpodReady } from "@/lib/runpod";

export const runtime = "nodejs";

// Your saved presets (NSFW mode). Stored in presets.local.json next to the app; local only.
export async function GET() {
  return Response.json({ presets: runpodReady() ? listPresets() : [] });
}

export async function POST(req: Request) {
  try {
    const b = await req.json();
    return Response.json({ presets: saveUserPreset(b) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not save" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const { id } = (await req.json()) as { id?: string };
  if (!id || !id.startsWith("my-")) return Response.json({ error: "Only your own presets can be deleted" }, { status: 400 });
  return Response.json({ presets: deleteUserPreset(id) });
}
