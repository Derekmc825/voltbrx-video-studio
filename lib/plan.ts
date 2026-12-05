// Plan builder: an ordered list of actions (undress stages + quick actions) that "Continue" walks through, one clip
// per step. Expanding the plan adds the 3 s pauses after undress stages and a short transition clip whenever the
// body position changes between two steps (standing -> lying, lying -> hands and knees, ...).
import type { Body } from "@/lib/body";
import type { Preset } from "@/lib/loras";
import { CAM, REAL, stageAction, holdAction, turnBackAction, stages, stateAfter, stillWearing, type Outfit } from "@/lib/sequence";

export type PlanItem = { kind: "undress" } | { kind: "stage"; n: number } | { kind: "preset"; id: string };
export type Step =
  | { kind: "stage"; n: number; hold: boolean; turn?: boolean; label: string; wear: { top: boolean; bottom: boolean } }
  | { kind: "preset"; id: string; label: string; wear?: { top: boolean; bottom: boolean } }
  | { kind: "transition"; from: string; to: string; state: string; label: string; wear?: { top: boolean; bottom: boolean } };

export const POSE_NAMES: Record<string, string> = {
  standing: "standing", sitting: "sitting", lying: "lying down", kneeling: "kneeling", allfours: "hands and knees", straddling: "straddling",
};
const POSE: Record<string, string> = {
  standing: "standing", sitting: "sitting on the edge of the bed", lying: "lying on her back on the bed", kneeling: "kneeling",
  allfours: "on her hands and knees on the bed", straddling: "straddling him on the bed",
};
const MOVES: Record<string, string> = {
  "standing>lying": "She slowly sits down on the bed and lies back, settling onto her back.",
  "standing>sitting": "She slowly sits down on the edge of the bed.",
  "standing>kneeling": "She slowly kneels down in front of the camera.",
  "standing>allfours": "She climbs onto the bed and gets down on her hands and knees.",
  "sitting>lying": "She leans back and lies down on her back.",
  "sitting>standing": "She stands up from the bed.",
  "lying>allfours": "She rolls over and pushes herself up onto her hands and knees.",
  "lying>sitting": "She sits up on the bed.",
  "lying>standing": "She sits up, swings her legs off the bed and stands up.",
  "lying>kneeling": "She sits up and moves onto her knees.",
  "allfours>lying": "She lowers herself down and rolls over onto her back.",
  "allfours>kneeling": "She sits back onto her knees.",
  "allfours>standing": "She gets up off her hands and knees and stands up.",
  "kneeling>standing": "She rises from her knees and stands up.",
  "kneeling>lying": "She lies back on the bed.",
  "kneeling>allfours": "She leans forward onto her hands.",
};

export function transitionAction(from: string, to: string, state: string) {
  const move = to === "straddling" ? "She climbs on top of him on the bed and straddles him."
    : MOVES[`${from}>${to}`] || `She moves slowly from ${POSE[from] || from} to ${POSE[to] || to} in one natural, continuous movement.`;
  const naked = /naked|topless/.test(state);
  return {
    action: `${move} ${state ? `She is ${state}. ` : ""}Nothing else happens: smooth, unhurried, natural movement. ${CAM} ${REAL}`,
    loras: naked ? [{ id: "general", strength: 0.4 }] : [],
    seconds: 4,
  };
}

export function itemLabel(it: PlanItem, presets: Preset[], o: Outfit, b: Body): string {
  if (it.kind === "undress") return "Full undress";
  if (it.kind === "stage") return `Undress ${stages(o, b)[it.n]?.label ?? it.n}`;
  return presets.find((p) => p.id === it.id)?.name ?? it.id;
}

export function expandPlan(items: PlanItem[], presets: Preset[], o: Outfit, b: Body): Step[] {
  const steps: Step[] = [];
  let pose: string | null = null; // where the last step ended
  let lastStage = -1; // highest undress stage done so far
  const startPose = () => (o.pose === "seated" ? "sitting" : "standing");
  const wearNow = () => (lastStage >= 0 ? stillWearing(Math.min(5, lastStage + 1)) : undefined);
  const stateNow = () => (lastStage >= 0 ? stateAfter(lastStage, o, b) : "");
  const bridge = (to: string) => {
    if (pose && to !== "any" && pose !== "any" && pose !== to)
      steps.push({ kind: "transition", from: pose, to, state: stateNow(), label: `→ ${POSE_NAMES[to] || to}`, wear: wearNow() });
  };
  const addStage = (n: number) => {
    const sl = stages(o, b)[n];
    if (!sl?.enabled) return;
    bridge(n === 0 ? startPose() : o.pose === "seated" ? "sitting" : "standing");
    steps.push({ kind: "stage", n, hold: false, label: sl.label, wear: stillWearing(n) });
    // Panties come off over two clips (turn + start, then the rest from behind), whether or not pauses are on.
    if (n === 4) {
      steps.push({ kind: "stage", n, hold: true, label: "Panties off · part 2", wear: stillWearing(n) });
      if (o.pantiesView === "back") steps.push({ kind: "stage", n, hold: true, turn: true, label: "Turn back to camera", wear: { top: false, bottom: false } });
    }
    else if (o.pauses && n !== 5) steps.push({ kind: "stage", n, hold: true, label: `${sl.label.replace(/^\d · /, "")} · pause`, wear: stillWearing(n) });
    pose = o.pose === "seated" ? "sitting" : "standing";
    lastStage = Math.max(lastStage, n);
  };
  for (const it of items) {
    if (it.kind === "undress") stages(o, b).forEach((s) => addStage(s.n));
    else if (it.kind === "stage") addStage(it.n);
    else {
      const p = presets.find((x) => x.id === it.id);
      if (!p) continue;
      const start = p.pose || "any";
      bridge(start);
      steps.push({ kind: "preset", id: p.id, label: p.name, wear: wearNow() });
      const end = p.endPose || start;
      if (end !== "any") pose = end;
    }
  }
  return steps;
}

// The action, LoRAs and length for one expanded step.
export function stepAction(s: Step, presets: Preset[], o: Outfit, b: Body) {
  if (s.kind === "stage") return s.turn ? turnBackAction(o, b) : s.hold ? holdAction(s.n, o, b) : stageAction(s.n, o, b);
  if (s.kind === "transition") return transitionAction(s.from, s.to, s.state);
  const p = presets.find((x) => x.id === s.id);
  return { action: p?.action || p?.prompt || "", loras: p?.loras || [], seconds: p?.seconds || 5 };
}
