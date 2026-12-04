// NSFW undress sequence: one 5 s clip per stage, chained with "Continue from last frame".
// Each stage's wording is built from the outfit and the Body & look underwear picks, and always states the end
// result ("... is gone and does not come back"), which stops Wan from putting clothes back on.
import { wornBottom, wornTop, type Body } from "@/lib/body";

export type Outfit = { top: string; bottoms: string; pose: string; sunglasses: boolean; finale: string; then: string; pauses: boolean };
export const DEFAULT_OUTFIT: Outfit = { top: "t-shirt", bottoms: "jeans", pose: "standing", sunglasses: false, finale: "turn", then: "", pauses: true };

export const TOPS: [string, string][] = [["t-shirt", "T-shirt"], ["tank top", "Tank top"], ["crop top", "Crop top"], ["button-up shirt", "Button-up shirt"], ["sweatshirt", "Sweatshirt / hoodie"], ["zip-up jacket", "Zip jacket"], ["dress", "Dress (one piece)"]];
export const BOTTOMS: [string, string][] = [["jeans", "Jeans / pants"], ["shorts", "Shorts"], ["leggings", "Leggings"], ["skirt", "Skirt"], ["sweatpants", "Sweatpants"]];
export const POSES: [string, string][] = [["standing", "Standing"], ["sit-stand", "Sitting, then stands up"], ["seated", "Sitting, stays seated"]];
export const FINALES: [string, string][] = [["turn", "Slow turn all the way around"], ["bendfront", "Bend forward toward camera"], ["bendover", "Turn around and bend over"]];

export type Stage = { n: number; label: string; enabled: boolean; why?: string };

export const CAM = "Natural, continuous, unhurried movement.";
export const REAL = "Natural unretouched skin: visible pores, fine lines, small blemishes and uneven skin tone.";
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

// 3 s pause after a stage: same state, subtle movement only, nothing taken off or put on.
export function holdAction(n: number, o: Outfit, b: Body): { action: string; loras: { id: string; strength: number }[]; seconds: number } {
  const st = stateAfter(n, o, b);
  return {
    action: `She stays exactly as she is now, ${st}, with only subtle natural movements: breathing, shifting her weight, a small glance at the camera, touching her hair. She does not take anything off and does not put anything back on; nothing about her clothing changes. ${CAM} ${REAL}`,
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

  if (n === 0) {
    const pose = o.pose === "sit-stand" ? "She is sitting, then calmly stands up. " : o.pose === "seated" ? "She stays seated the whole time. " : "She stands relaxed. ";
    const shades = o.sunglasses ? "She takes off her sunglasses and sets them aside. " : "";
    const clothes = dress ? `her ${top}` : `her ${top} and ${bottoms}`;
    return {
      action: `${pose}${shades}She moves subtly and naturally, shifting her weight, touching her hair and turning slightly, while ${clothes} move with her: realistic fabric folds, creases and stretch. She stays fully dressed for the whole video: her clothes stay in place, she does not lift, open or remove anything, and no underwear shows. ${CAM} ${REAL}`,
      loras: [], seconds: 5,
    };
  }

  if (n === 1) {
    const how: Record<string, string> = {
      "t-shirt": "She grabs the hem of her t-shirt with both hands and pulls it up and off over her head in one smooth motion, the fabric stretching and bunching, then tosses it aside",
      "tank top": "She grabs the hem of her tank top and pulls it up and off over her head in one smooth motion, then tosses it aside",
      "crop top": "She pulls her crop top up and off over her head in one smooth motion, then tosses it aside",
      "button-up shirt": "She unbuttons her shirt from top to bottom, opens it and slides it off her shoulders and arms, letting it fall",
      "sweatshirt": "She crosses her arms, grabs the hem of her sweatshirt and pulls the thick fabric up over her head, her hair falling back down, then drops it",
      "zip-up jacket": "She unzips her jacket from top to bottom, opens it and slides it off her shoulders and arms, letting it fall",
      dress: "She slides the straps of her dress off her shoulders and lets it slip down her body past her hips to the floor, then steps out of it",
    };
    const what = dress ? "the dress" : `the ${top}`;
    let reveal: string;
    let loras;
    if (dress) {
      const under = [bra, panties].filter(Boolean).join(" and ");
      reveal = under
        ? `, revealing her ${under}. From then on she stays in her underwear for the rest of the video; ${what} is gone and does not come back.`
        : `, revealing her naked body. From then on she stays naked for the rest of the video; ${what} is gone and does not come back.`;
      loras = under ? L(["boobphys", 0.5]) : L(["boobphys", 0.6], ["general", 0.4], ["anatomy", 0.4]);
    } else if (bra) {
      reveal = `, revealing her ${bra}. From then on she stays in her ${bra} for the rest of the video; ${what} is gone and does not come back.`;
      loras = L(["boobphys", 0.5]);
    } else {
      reveal = `, revealing her bare breasts, which move naturally. From then on she stays topless for the rest of the video; ${what} is gone and does not come back.`;
      loras = L(["boobphys", 0.6], ["general", 0.3]);
    }
    return { action: `${how[top] || how["t-shirt"]}${reveal} ${CAM} ${REAL}`, loras, seconds: 5 };
  }

  if (n === 2) {
    const how: Record<string, string> = {
      jeans: "She unbuttons her jeans and pushes them down over her hips, wiggling and doing a small hop to get them past her thighs, then steps out of them",
      shorts: "She unbuttons her shorts and shimmies them down over her hips with a little wiggle, letting them drop, then steps out of them",
      leggings: "She hooks her thumbs into the waistband of her leggings and peels them down her hips and thighs with a little shake, then steps out of them",
      skirt: "She unzips her skirt and lets it drop to the floor, then steps out of it",
      sweatpants: "She pushes her sweatpants down over her hips and lets them drop, then steps out of them",
    };
    const after = panties
      ? `She is now in her ${panties}; the ${bottoms} are gone and do not come back.`
      : `Her bottom half is now bare; the ${bottoms} are gone and do not come back.`;
    return {
      action: `${how[bottoms] || how.jeans}. Then she turns around to show her back side, bending forward slightly, and turns back to face the camera. ${after} ${CAM} ${REAL}`,
      loras: panties ? L(["boobphys", 0.5], ["general", 0.3]) : L(["general", 0.5], ["anatomy", 0.4], ["boobphys", 0.5]),
      seconds: 5,
    };
  }

  if (n === 3) {
    const braKind = b.bra || "";
    const how = braKind === "bikini top" ? "She unties the strings of her bikini top behind her neck and back and lets it fall away"
      : braKind === "sports bra" ? "She pulls her sports bra up and off over her head"
      : "She reaches behind her back, unhooks her bra, slides the straps off her shoulders and drops it";
    return {
      action: `${how}, revealing her bare breasts, which settle and move naturally. She glances down, then back at the camera, with small natural movements. From then on she stays topless for the rest of the video; the bra is gone and does not come back. ${CAM} ${REAL}`,
      loras: L(["boobphys", 0.7], ["general", 0.4]), seconds: 5,
    };
  }

  if (n === 4) {
    const what = panties || "panties";
    const [it, are] = plural(what) ? ["them", "are"] : ["it", "is"];
    return {
      action: `Standing, she hooks her thumbs into the sides of her ${what} and slowly slides ${it} down her thighs and legs, bending forward, steps out of ${it} and stands back up, revealing her pubic area. From then on she is fully naked for the rest of the video; the ${what} ${are} gone and ${are === "is" ? "does" : "do"} not come back. ${CAM} ${REAL}`,
      loras: L(["general", 0.5], ["anatomy", 0.6], ["boobphys", 0.4]), seconds: 5,
    };
  }

  const fin: Record<string, string> = {
    turn: "Fully naked, she moves subtly and naturally, then slowly turns all the way around, showing her body from every side, and faces the camera again.",
    bendfront: "Fully naked, she leans toward the camera and bends forward at the waist, her breasts hanging and swaying naturally, then slowly stands back up.",
    bendover: "Fully naked, she turns around and slowly bends over, seen from behind, then looks back at the camera over her shoulder.",
  };
  return {
    action: `${fin[o.finale] || fin.turn} She stays naked for the whole video. ${CAM} ${REAL}`,
    loras: o.finale === "bendover" ? L(["general", 0.6], ["anatomy", 0.5], ["boobphys", 0.5]) : L(["general", 0.5], ["boobphys", 0.7]),
    seconds: 5,
  };
}
