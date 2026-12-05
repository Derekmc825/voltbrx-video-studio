// Shot presets for clothing marketing clips. Each one is a prompt the model animates the product photo with.
// {product} is replaced by the product description typed in the app (e.g. "black oversized VOLT BRX logo tee").

export type Preset = { id: string; name: string; hint: string; prompt: string };

export const PRESETS: Preset[] = [
  {
    id: "turntable",
    name: "Turntable",
    hint: "Slow 360° spin, clean studio",
    prompt:
      "Product video of a {product}. The garment slowly rotates on an invisible turntable in a clean studio, soft even lighting, seamless background, smooth steady motion, the print and logo stay sharp and unchanged.",
  },
  {
    id: "push-in",
    name: "Slow push-in",
    hint: "Camera glides toward the print",
    prompt:
      "Cinematic product shot of a {product}. The camera slowly pushes in toward the chest print, shallow depth of field, gentle light sweep across the fabric, the design and text stay crisp and unchanged.",
  },
  {
    id: "fabric",
    name: "Fabric close-up",
    hint: "Macro texture, soft breeze",
    prompt:
      "Macro close-up of the fabric of a {product}. A light breeze makes the cotton ripple softly, visible knit texture, warm side lighting, slow motion, premium feel.",
  },
  {
    id: "hanger",
    name: "Hanger sway",
    hint: "On a hanger, gentle sway",
    prompt:
      "A {product} hanging on a wooden hanger against a textured wall. The shirt sways gently as if touched by a breeze, natural window light, calm and minimal, the print stays sharp.",
  },
  {
    id: "model-turn",
    name: "Model turn",
    hint: "Person wearing it turns to camera",
    prompt:
      "A person wearing a {product} stands in a bright urban street, turns from the side to face the camera and smiles, relaxed natural movement, handheld camera feel, golden hour light, the shirt print stays clear.",
  },
  {
    id: "flat-lay",
    name: "Flat lay drift",
    hint: "Top-down, slow drift + light",
    prompt:
      "Top-down flat lay of a {product} on a clean surface. The camera drifts slowly across the shirt while soft shadows move over it, styled and minimal, the print stays sharp and unchanged.",
  },
];

export const NEGATIVE_PROMPT =
  "blurry, low quality, distorted logo, warped text, changed print, extra limbs, deformed hands, watermark, flicker, jitter";

// RunPod (NSFW) jobs: also steer away from clothes melting/vanishing and unnatural motion.
export const NSFW_NEGATIVE =
  "torn fabric, ripped underwear, underwear changing shape, bouncing breasts, jiggling breasts, zoom in, close-up, camera push in, jump cut, scene change, changing background, fake breasts, breast implants, round silicone breasts, perfectly spherical breasts, flawless skin, heavy makeup, " +
  "smooth skin, plastic skin, waxy face, airbrushed, retouched, beauty filter, doll-like, porcelain skin, overly processed, CGI, 3D render, cartoon, anime, oversaturated, glossy, perfect symmetrical face, blurry, low quality, watermark, text, flicker, jitter, extra limbs, deformed hands" +
  ", clothes melting, clothing disappearing, clothes morphing into skin, fabric dissolving, objects teleporting, sudden jumps, unnatural movement, stiff robotic motion, extra fingers, fused fingers, extra arms, face changing, different person, identity drift, morphing face, distorted face, different eyes";

export function buildPrompt(preset: Preset, product: string, extra: string): string {
  const p = preset.prompt.replaceAll("{product}", product.trim() || "t-shirt");
  return extra.trim() ? `${p} ${extra.trim()}` : p;
}
