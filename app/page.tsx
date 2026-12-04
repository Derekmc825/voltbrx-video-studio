import { demoMode } from "@/lib/fal";
import { runpodReady, smoothReady } from "@/lib/runpod";
import { listPresets, publicLoras } from "@/lib/loras";
import Studio from "./Studio";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Studio demo={demoMode()} nsfwReady={runpodReady()} loras={runpodReady() ? publicLoras() : []} presets={runpodReady() ? listPresets() : []} smoothReady={smoothReady()} />;
}
