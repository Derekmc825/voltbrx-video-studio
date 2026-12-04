import { demoMode } from "@/lib/fal";
import Studio from "./Studio";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Studio demo={demoMode()} />;
}
