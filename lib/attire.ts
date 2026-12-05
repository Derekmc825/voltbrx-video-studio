// Attire change (still images): the states, which part of her is repainted, and the prompt for each.
import { describeBody, describeScene, underwearDetail, wornBottom, wornTop, type Body } from "@/lib/body";
import { REAL } from "@/lib/sequence";

export type AttireState = "outfit" | "top" | "bottom" | "underwear" | "naked";
// "outfit" (a different clothed outfit) is the only state open to uploaded images. The undress states only run on
// images this app generated from a description, so the tool cannot be pointed at a photo of a real person.
export const ATTIRE: { id: AttireState; label: string; region: "full" | "top" | "bottom"; undress: boolean }[] = [
  { id: "top", label: "Shirt off", region: "top", undress: true },
  { id: "bottom", label: "Pants off", region: "bottom", undress: true },
  { id: "underwear", label: "Underwear", region: "full", undress: true },
  { id: "naked", label: "Naked", region: "full", undress: true },
  { id: "outfit", label: "New outfit", region: "full", undress: false },
];
const noArt = (x: string) => x.replace(/^(a|an) /, "");

export function attirePrompt(state: AttireState, b: Body, outfitText = ""): { prompt: string; loras: { id: string; strength: number }[] } {
  const bra = noArt(wornTop(b)), panties = noArt(wornBottom(b));
  const chest = state === "naked" || ((state === "top" || state === "underwear") && !bra);
  const intimate = state === "naked" || ((state === "bottom" || state === "underwear") && !panties);
  const who = describeBody(b, { top: false, bottom: false }, { chest, intimate });
  let wear = "";
  let loras: { id: string; strength: number }[] = [];
  if (state === "outfit") wear = `She is fully dressed, wearing ${outfitText.trim().replace(/\.$/, "") || "a casual outfit"}. Realistic fabric with natural folds and seams.`;
  if (state === "top") wear = bra ? `She has taken her top off: on her upper body she wears only her ${bra}, her stomach and shoulders bare. ${underwearDetail(b, { top: true, bottom: false })}` : "She has taken her top off: she is topless, her bare breasts visible.";
  if (state === "bottom") wear = panties ? `She has taken her pants off: on her lower body she wears only her ${panties}, her legs bare. ${underwearDetail(b, { top: false, bottom: true })}` : "She has taken her pants off: she is bare from the waist down.";
  if (state === "underwear") wear = `She wears only ${bra ? `her ${bra}` : "nothing on top, her breasts bare,"} and ${panties ? `her ${panties}` : "plain cotton panties"}; no other clothing. ${underwearDetail(b, { top: !!bra, bottom: !!panties })}`;
  if (state === "naked") { wear = "She is completely naked: no clothing and no underwear at all."; loras = [{ id: "general", strength: 0.4 }, { id: "anatomy", strength: 0.4 }]; }
  if ((state === "top" || state === "underwear") && chest) loras = [{ id: "general", strength: 0.3 }];
  if (state === "bottom" && intimate) loras = [{ id: "general", strength: 0.4 }, { id: "anatomy", strength: 0.4 }];
  // New outfit (also used on uploads): describe only the clothes. The saved body picks (freckles, tan lines, room) and
  // the "uneven skin" line don't match an uploaded photo and blotched her skin + changed her body (12-05).
  // Body type is the one body pick used here (uploads can change it, clothed only).
  const build = (b.build || "").trim().toLowerCase();
  if (state === "outfit") return { prompt: [wear, build ? `She has a ${build} build, and her figure in the new clothes clearly shows that ${build} body shape.` : "", "A still photo of the same woman in the same pose, the same place and the same lighting. Her arms, legs and skin look exactly like the rest of her: smooth natural skin, the same tone as her face, no spots or marks. The new clothes have clean, even fabric in their own color, with no leftover pattern, print or wash from her old clothes. Sharp, in focus from head to feet."].filter(Boolean).join(" "), loras: [] };
  const prompt = [who, wear, "A still photo of the same woman in the same pose, the same place and the same lighting; skin tone matches her face and arms.", REAL, describeScene(b, true)].filter(Boolean).join(" ");
  return { prompt, loras };
}

// Prompt-only edit: the sentence that replaces the original clothing sentence. Only adds what the new state shows
// (bare chest, underwear cut, pubic hair...), so the rest of the prompt and the seed stay the same and she stays her.
export function regenWear(state: AttireState, b: Body, outfitText = ""): string {
  const bra = noArt(wornTop(b)), panties = noArt(wornBottom(b));
  const chest = state === "naked" || ((state === "top" || state === "underwear") && !bra);
  const intimate = state === "naked" || ((state === "bottom" || state === "underwear") && !panties);
  const split = (t: string) => t.split(/(?<=\.)\s+/).filter(Boolean);
  const base = new Set(split(describeBody(b, { top: false, bottom: false }, { chest: false, intimate: false })));
  const extra = split(describeBody(b, { top: false, bottom: false }, { chest, intimate })).filter((x) => !base.has(x)).join(" ");
  let wear = "";
  if (state === "outfit") wear = `She is fully dressed, wearing ${outfitText.trim().replace(/\.$/, "") || "a casual outfit"}.`;
  if (state === "top") wear = bra ? `She has no top on: on her upper body she wears only her ${bra}, still wearing her pants. ${underwearDetail(b, { top: true, bottom: false })}` : "She is topless, her bare breasts visible, still wearing her pants.";
  if (state === "bottom") wear = panties ? `She has no pants on: below the waist she wears only her ${panties}, still wearing her top. ${underwearDetail(b, { top: false, bottom: true })}` : "She is bare from the waist down, still wearing her top.";
  if (state === "underwear") wear = `She wears only ${bra ? `her ${bra}` : "nothing on top, her breasts bare,"} and ${panties ? `her ${panties}` : "plain cotton panties"}, nothing else, barefoot. ${underwearDetail(b, { top: !!bra, bottom: !!panties })}`;
  if (state === "naked") wear = "She is completely naked, no clothing at all, barefoot.";
  return [wear, extra].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}
