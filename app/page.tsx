import { demoMode } from "@/lib/fal";
import { runpodReady } from "@/lib/runpod";
import Studio from "./Studio";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Studio demo={demoMode()} nsfwReady={runpodReady()} />;
}
