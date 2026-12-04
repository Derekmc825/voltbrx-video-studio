import { demoMode } from "@/lib/fal";
import { runpodReady, smoothReady } from "@/lib/runpod";
// Full Wan 2.2 (High + Low) mode is off unless WAN_FULL=1 and its model files are on the volume.
const fullReady = () => process.env.WAN_FULL === "1";
import { listPresets, publicLoras } from "@/lib/loras";
import Studio from "./Studio";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Studio demo={demoMode()} nsfwReady={runpodReady()} loras={runpodReady() ? publicLoras() : []} presets={runpodReady() ? listPresets() : []} smoothReady={smoothReady()} fullReady={fullReady()} gpuRate={Number(process.env.RUNPOD_USD_PER_SEC || 0)} />;
}
