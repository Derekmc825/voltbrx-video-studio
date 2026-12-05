// NSFW undress sequence: one 5 s clip per stage, chained with "Continue from last frame".
// Each stage's wording is built from the outfit and the Body & look underwear picks, and always states the end
// result ("... is gone and does not come back"), which stops Wan from putting clothes back on.
import { wornBottom, wornTop, type Body } from "@/lib/body";

export type Outfit = { top: string; bottoms: string; pose: string; sunglasses: boolean; finale: string; then: string; pauses: boolean; keepFace?: boolean };
export const DEFAULT_OUTFIT: Outfit = { top: "t-shirt", bottoms: "jeans", pose: "standing", sunglasses: false, finale: "pose", then: "", pauses: true, keepFace: false };

export const TOPS: [string, string][] = [["t-shirt", "T-shirt"], ["tank top", "Tank top"], ["crop top", "Crop top"], ["button-up shirt", "Button-up shirt"], ["sweatshirt", "Sweatshirt / hoodie"], ["zip-up jacket", "Zip jacket"], ["dress", "Dress (one piece)"]];
export const BOTTOMS: [string, string][] = [["jeans", "Jeans / pants"], ["shorts", "Shorts"], ["leggings", "Leggings"], ["skirt", "Skirt"], ["sweatpants", "Sweatpants"]];
export const POSES: [string, string][] = [["standing", "Standing"], ["sit-stand", "Sitting, then stands up"], ["seated", "Sitting, stays seated"]];
export const FINALES: [string, string][] = [["pose", "Casual posing (natural modeling)"], ["turn", "Slow turn all the way around"], ["bendfront", "Bend forward toward camera"], ["bendover", "Turn around and bend over"]];

export type Stage = { n: number; label: string; enabled: boolean; why?: string };

// Every clip: one continuous shot, camera locked at full-body distance (test 12-04: the camera crept in until her
// lower body left the frame, and the background drifted).
export const CAM = "One continuous shot with natural, unhurried movement. The camera stays at the same distance with her whole body in frame from head to knees: no zooming in, no close-up, no cuts. The background stays exactly the same.";
export const REAL = "Real amateur look: unretouched skin on her face and body with visible pores, a few small blemishes, faint redness and uneven tone; no makeup-smooth finish.";
// Every clip must END on a clear view of her face: the next clip starts from that last frame, and a frame with closed
// eyes or a turned head gives the model nothing to keep her face from (tests 12-04: the face changed at each hand-off).
export const END = "In the last second she is standing still, squarely facing the camera with her head level (not tilted), eyes open and looking straight into the lens with a relaxed, neutral expression, her whole face clearly visible and her hair down as at the start.";
export const END_BACK = "In the last second she is standing still with her back to the camera, her head turned to look back over her shoulder, eyes open, her face clearly visible.";
// Used once her chest is bare: natural shape, not implants.
export const NATURAL_BREASTS = "Her breasts are natural, soft and slightly uneven, with real weight and a gentle slope; they hang and move with gravity, not round and firm like implants.";
const L = (...p: [string, number][]) => p.map(([id, strength]) => ({ id, strength }));

export function stages(o: Outfit, b: Body): Stage[] {
  const dress = o.top === "dress";
  const bra = !!wornTop(b);
  const panties = !!wornBottom(b);
  return [
    { n: 0, label: "0 · Clothed", enabled: true },
    { n: 1, label: dress ? "1 · Dress off" : "1 · Top off", enabled: true },
    { n: 2, label: "2 · Bottoms off", enabled: !dress, why: "A dress comes off in one go at stage 1" },
    { n: 3, label: "3 · Bra off", enabled: bra, why: "Pick a bra / top in Body & look to add this stage" },
    { n: 4, label: "4 · Panties off", enabled: panties, why: "Pick underwear in Body & look to add this stage" },
    { n: 5, label: "5 · Finale", enabled: true },
  ];
}

export function nextStage(n: number, o: Outfit, b: Body): number | null {
  const s = stages(o, b);
  for (let i = n + 1; i < s.length; i++) if (s[i].enabled) return i;
  return null;
}

// Which underwear is still on at a stage (so the Body & look sentence doesn't describe removed items).
export function stillWearing(n: number): { top: boolean; bottom: boolean } {
  return { top: n < 3, bottom: n < 4 };
}

// What she has on after stage n (for the 3 s pause clips).
export function stateAfter(n: number, o: Outfit, b: Body): string {
  const noArt = (x: string) => x.replace(/^(a|an) /, "");
  const top = o.top || "top", bottoms = o.bottoms || "pants";
  const bra = noArt(wornTop(b)), panties = noArt(wornBottom(b));
  const dress = top === "dress";
  if (n === 0) return dress ? `fully clothed in her ${top}` : `fully clothed in her ${top} and ${bottoms}`;
  if (n === 1) {
    if (dress) return [bra, panties].filter(Boolean).length ? `in her ${[bra, panties].filter(Boolean).join(" and ")}` : "fully naked";
    return bra ? `in her ${bra} and ${bottoms}` : `topless, still wearing her ${bottoms}`;
  }
  if (n === 2) {
    const up = bra ? `her ${bra}` : "nothing on top";
    return panties ? `in ${up} and her ${panties}` : bra ? `in her ${bra}, bare from the waist down` : "fully naked";
  }
  if (n === 3) return panties ? `topless, wearing only her ${panties}` : "fully naked";
  return "fully naked";
}

const noArtP = (x: string) => x.replace(/^(a|an) /, "");
// 3 s pause after a stage: same state, subtle movement only, nothing taken off or put on.
// After the panties stage she has her back to the camera, so that pause is the turn back around.
export function holdAction(n: number, o: Outfit, b: Body): { action: string; loras: { id: string; strength: number }[]; seconds: number } {
  const st = stateAfter(n, o, b);
  const bare = /topless|naked/.test(st) ? ` ${NATURAL_BREASTS}` : "";
  if (n === 4) {
    const what = noArtP(wornBottom(b)) || "panties";
    const are = /(panties|shorts|briefs|bottoms)$/.test(what) ? ["them", "are", "do"] : ["it", "is", "does"];
    return {
      action: `Seen from behind, with her back to the camera, she slides her ${what} the rest of the way down over her butt and down her thighs, bending forward slightly, and steps out of ${are[0]} one foot at a time, then stands up straight. By the middle of the video the ${what} ${are[1]} completely off. From then on she is fully naked; the ${what} ${are[1]} gone and ${are[2]} not come back. ${END_BACK} ${CAM} ${REAL}`,
      loras: L(["general", 0.5], ["anatomy", 0.5], ["boobphys", 0.4]),
      seconds: 5,
    };
  }
  return {
    action: `She stays exactly as she is now, ${st}, standing and shifting her weight from one leg to the other, breathing, a small glance at the camera, one hand touching her hair. She does not take anything off and does not put anything back on; nothing about her clothing changes. ${END} ${CAM} ${REAL}${bare}`,
    loras: stageAction(n, o, b).loras,
    seconds: 3,
  };
}

export function stageAction(n: number, o: Outfit, b: Body): { action: string; loras: { id: string; strength: number }[]; seconds: number } {
  const top = o.top || "top";
  const bottoms = o.bottoms || "pants";
  const noArt = (x: string) => x.replace(/^(a|an) /, "");
  const bra = noArt(wornTop(b));
  const panties = noArt(wornBottom(b));
  const dress = top === "dress";
  // "it" for a thong / bikini bottom, "them" for panties / boyshorts / briefs
  const plural = (x: string) => /(panties|shorts|briefs|bottoms)$/.test(x);
  // Subtle body movement while clothes come off (in a bra: the breasts shift slightly inside it).
  const jiggle = bra ? "her breasts shifting subtly in her bra as she moves" : "her breasts moving subtly and naturally as she moves";

  if (n === 0) {
    const pose = o.pose === "sit-stand" ? "She is sitting, then calmly stands up. " : o.pose === "seated" ? "She stays seated the whole time. " : "She stands relaxed. ";
    const shades = o.sunglasses ? "She takes off her sunglasses and sets them aside. " : "";
    const clothes = dress ? `her ${top}` : `her ${top} and ${bottoms}`;
    return {
      action: `${pose}${shades}She moves subtly and naturally, shifting her weight, touching her hair and turning slightly, while ${clothes} move with her: realistic fabric folds, creases and stretch. She stays fully dressed for the whole video: her clothes stay in place, she does not lift, open or remove anything, and no underwear shows. ${END} ${CAM} ${REAL}`,
      loras: [], seconds: 5,
    };
  }

  if (n === 1) {
    // Pull-overs: slow and continuous (test 12-04: the shirt "jumped" off).
    const over = (g: string) => `She crosses her arms, grips the hem of her ${g} and pulls it up over her head and completely off in one smooth, continuous motion, her hair falling back down, then lowers her arms and drops it. By the middle of the video the ${g} is completely off`;
    const how: Record<string, string> = {
      "t-shirt": over("t-shirt"), "tank top": over("tank top"), "crop top": over("crop top"), "sweatshirt": over("sweatshirt"),
      "button-up shirt": "She slowly unbuttons her shirt from top to bottom, one button at a time, opens it and slides it back off her shoulders and down her arms, letting it fall",
      "zip-up jacket": "She slowly pulls the zipper of her jacket down from top to bottom, opens it and slides it back off her shoulders and down her arms, letting it fall",
      dress: "She slides the straps of her dress off her shoulders one at a time and slowly eases it down her body with a small wiggle of her hips, past her hips to the floor, then steps out of it",
    };
    const what = dress ? "the dress" : `the ${top}`;
    let reveal: string;
    let loras;
    if (dress) {
      const under = [bra, panties].filter(Boolean).join(" and ");
      reveal = under
        ? `, revealing her ${under}. From then on she stays in her underwear for the rest of the video; ${what} is gone and does not come back.`
        : `, revealing her naked body. ${NATURAL_BREASTS} From then on she stays naked for the rest of the video; ${what} is gone and does not come back.`;
      loras = under ? L(["boobphys", 0.5]) : L(["boobphys", 0.6], ["general", 0.4], ["anatomy", 0.4]);
    } else if (bra) {
      reveal = `, revealing her ${bra}, ${jiggle}. From then on she stays in her ${bra} for the rest of the video; ${what} is gone and does not come back. Her ${bottoms} stay on, fastened, the whole time.`;
      loras = L(["boobphys", 0.5]);
    } else {
      reveal = `, revealing her bare breasts, which settle with a soft natural bounce. ${NATURAL_BREASTS} From then on she stays topless for the rest of the video; ${what} is gone and does not come back. Her ${bottoms} stay on, fastened, the whole time.`;
      loras = L(["boobphys", 0.6], ["general", 0.3]);
    }
    return { action: `${how[top] || how["t-shirt"]}${reveal} ${END} ${CAM} ${REAL}`, loras, seconds: 5 };
  }

  if (n === 2) {
    // Slow reveal with a wiggle / small hop; no turn here (the turn belongs to the panties stage).
    const how: Record<string, string> = {
      jeans: "She unbuttons and unzips her jeans, hooks her thumbs into the waistband and slowly works them down, wiggling her hips from side to side to get them over her hips, with a small hop to get them past her thighs, then slides them down her legs and steps out of them one foot at a time",
      shorts: "She unbuttons her shorts, hooks her thumbs into the waistband and slowly shimmies them down, wiggling her hips from side to side, then lets them drop and steps out of them",
      leggings: "She hooks her thumbs into the waistband of her leggings and slowly peels them down, wiggling her hips from side to side to get the tight fabric over her hips and thighs, then steps out of them one foot at a time",
      skirt: "She unzips her skirt at the side and slowly eases it down over her hips with a small wiggle, lets it drop to the floor and steps out of it",
      sweatpants: "She hooks her thumbs into the waistband of her sweatpants and slowly pushes them down over her hips with a small wiggle, lets them drop and steps out of them",
    };
    const after = panties
      ? `She is now in her ${panties}; the ${bottoms} are gone and do not come back.`
      : `Her bottom half is now bare; the ${bottoms} are gone and do not come back.`;
    return {
      action: `${how[bottoms] || how.jeans}, ${jiggle}. She stays facing the camera. ${after}${bra ? ` Her ${bra} stays on the whole time.` : ""} ${END} ${CAM} ${REAL}`,
      loras: panties ? L(["boobphys", 0.5], ["general", 0.3]) : L(["general", 0.5], ["anatomy", 0.4], ["boobphys", 0.5]),
      seconds: 5,
    };
  }

  if (n === 3) {
    const braKind = b.bra || "";
    // Back-clasp bras: arms go behind her back (test 12-04: the model opened it at the front).
    const how = braKind === "bikini top" ? "She reaches both hands behind her neck and unties the strings of her bikini top, then reaches behind her back to untie the lower strings, and lets it fall away"
      : braKind === "sports bra" ? "She crosses her arms, takes hold of the band of her sports bra and slowly pulls it up and off over her head"
      : "She reaches both arms behind her back, elbows out, and unhooks the clasp between her shoulder blades (the bra fastens at the back, not the front). The band loosens; she rolls her shoulders forward, slides the straps down her arms one at a time and lets the cups fall away from her chest";
    return {
      action: `${how}, revealing her bare breasts, which drop slightly and settle with a soft, subtle natural bounce. ${NATURAL_BREASTS} She glances down, then back at the camera. From then on she stays topless for the rest of the video; the bra is gone and does not come back.${panties ? ` Her ${panties} ${plural(panties) ? "stay" : "stays"} on the whole time.` : ""} ${END} ${CAM} ${REAL}`,
      loras: L(["boobphys", 0.7], ["general", 0.4]), seconds: 5,
    };
  }

  if (n === 4) {
    const what = panties || "panties";
    const [it, are] = plural(what) ? ["them", "are"] : ["it", "is"];
    // Wiggle, then turn away: pulled down from behind. The pause that follows is the turn back to the camera.
    return {
      action: `She hooks her thumbs into the sides of her ${what}, gives her hips a small wiggle, then slowly turns around so her back is to the camera and begins to ease ${it} down over the top of her butt, seen from behind. The ${what} ${are} still partly on at the end of this video. ${END_BACK} ${CAM} ${REAL}`,
      loras: L(["general", 0.5], ["anatomy", 0.5], ["boobphys", 0.4]), seconds: 5,
    };
  }

  const fin: Record<string, string> = {
    pose: "Fully naked and facing the camera, she models casually and naturally: she shifts her weight from one hip to the other, runs a hand through her hair, rests a hand on her hip, turns her shoulders a little to each side and gives a relaxed, easy smile.",
    turn: "Fully naked, she moves subtly and naturally, then slowly turns all the way around, showing her body from every side, and faces the camera again.",
    bendfront: "Fully naked, she leans toward the camera and bends forward at the waist, her breasts hanging and swaying naturally, then slowly stands back up.",
    bendover: "Fully naked, she turns around and slowly bends over, seen from behind, then looks back at the camera over her shoulder.",
  };
  return {
    action: `${panties ? "She starts with her back to the camera and slowly turns around to face it. Then: " : ""}${fin[o.finale] || fin.pose} She stays naked for the whole video. ${NATURAL_BREASTS} ${END} ${CAM} ${REAL}`,
    loras: o.finale === "bendover" ? L(["general", 0.6], ["anatomy", 0.5], ["boobphys", 0.5]) : L(["general", 0.5], ["boobphys", 0.6]),
    seconds: 5,
  };
}
