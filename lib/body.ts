// NSFW "Body & look" picker: each field is a dropdown; picks become one description sentence in the prompt.
// "" = not set (the start image / your idea decides). Adults only: the youngest age option is 18–22.

export type BodyField = { id: string; label: string; group: string; options: [value: string, label: string][] };

const o = (...labels: string[]): [string, string][] => labels.map((l) => [l.toLowerCase(), l]);

export const BODY_FIELDS: BodyField[] = [
  { id: "location", label: "Location", group: "Scene", options: [
    ["outdoors in nature", "Outdoors (nature)"], ["on a sunny beach", "Beach"], ["by a backyard pool", "Pool"], ["in a forest clearing", "Forest / hiking trail"],
    ["on a city rooftop", "Rooftop / city"], ["in a photo studio with a plain backdrop", "Studio"], ["in a cozy bedroom", "Bedroom"], ["in a living room at home", "Living room / home"],
    ["in a bathroom", "Bathroom"], ["in a glass shower", "Shower"], ["in a kitchen", "Kitchen"], ["in a hotel room", "Hotel room"],
    ["in the back seat of a car", "Car"], ["in an office", "Office"], ["in a gym", "Gym"], ["in a sauna", "Sauna"]] },
  { id: "style", label: "Quality / style", group: "Scene", options: [
    ["amateur", "Amateur (realistic)"], ["professional", "Professional"], ["lowlight", "Low light"], ["phone", "Phone video"], ["film", "Film / vintage"]] },
  { id: "light", label: "Lighting", group: "Scene", options: [
    ["natural daylight", "Daylight"], ["warm golden hour sunlight", "Golden hour"], ["soft window light", "Soft window light"], ["dim warm lamp light", "Dim / lamp"],
    ["night, moody low light", "Night"], ["neon lights", "Neon"], ["bright professional studio lighting", "Studio lights"], ["candlelight", "Candlelight"], ["harsh phone camera flash", "Phone flash"]] },
  { id: "age", label: "Age", group: "Person", options: [["18-22", "18–22"], ["mid 20s", "Mid 20s"], ["30s", "30s"], ["40s", "40s"], ["50s", "50s"], ["60s", "60s+"]] },
  { id: "ethnicity", label: "Ethnicity", group: "Person", options: o("White", "Black", "Latina", "East Asian", "South Asian", "Southeast Asian", "Middle Eastern", "Mixed") },
  { id: "hairLen", label: "Hair length", group: "Person", options: o("Short", "Shoulder-length", "Long") },
  { id: "hairStyle", label: "Hair type", group: "Person", options: o("Straight", "Wavy", "Curly") },
  { id: "hairColor", label: "Hair color", group: "Person", options: o("Blonde", "Light brown", "Brown", "Black", "Red", "Grey") },
  { id: "faceMarks", label: "Face details", group: "Person", options: [["freckles across her nose and cheeks", "Freckles"], ["a few small moles", "Moles"], ["a few small blemishes", "Blemishes"]] },
  { id: "complexion", label: "Complexion", group: "Person", options: o("Pale", "Fair", "Natural", "Tan", "Olive", "Dark") },
  { id: "build", label: "Body type", group: "Body", options: o("Slim", "Athletic", "Fit", "Natural", "Curvy", "Thick", "Plus-size") },
  { id: "breasts", label: "Breast size", group: "Body", options: o("Very small", "Small", "Medium", "Large", "Very large") },
  { id: "shape", label: "Breast shape", group: "Body", options: o("Perky", "Natural", "Slightly sagging", "Sagging") },
  { id: "areola", label: "Areola size", group: "Body", options: o("Small", "Medium", "Large") },
  { id: "nipple", label: "Nipple color", group: "Body", options: o("Pink", "Rosy", "Light brown", "Dark brown") },
  { id: "tan", label: "Tan lines", group: "Body", options: [["none", "No tan lines"], ["bikini", "Bikini tan lines"]] },
  { id: "butt", label: "Butt", group: "Body", options: o("Small", "Medium", "Round", "Big") },
  { id: "pubic", label: "Pubic hair", group: "Intimate", options: o("Shaved", "Stubble", "Trimmed", "Natural bush") },
  { id: "pubicColor", label: "Pubic hair color", group: "Intimate", options: [["match", "Matches her hair"], ["dark", "Dark"], ["brown", "Brown"], ["blonde", "Blonde"], ["red", "Red"]] },
  { id: "vulva", label: "Vulva type", group: "Intimate", options: [["visible", "Inner labia visible"], ["tucked", "Inner labia tucked (recessed)"], ["puffy", "Puffy mound"]] },
  { id: "outer", label: "Outer lips", group: "Intimate", options: o("Small", "Full") },
  { id: "labia", label: "Labia size", group: "Intimate", options: o("Small", "Medium", "Large") },
  { id: "vcolor", label: "Color", group: "Intimate", options: o("Pink", "Muted rosy", "Brown") },
  { id: "bra", label: "Bra / top", group: "Underwear", options: [["no bra", "No bra"], ["bikini top", "Bikini top"], ["push-up bra", "Push-up bra"], ["sports bra", "Sports bra"], ["demi bra", "Demi bra"], ["bralette", "Bralette"]] },
  { id: "bottom", label: "Underwear", group: "Underwear", options: [["no panties", "None"], ["thong", "Thong"], ["g-string", "G-string"], ["cheeky panties", "Cheeky"], ["boyshorts", "Boyshorts"], ["bikini bottoms", "Bikini bottoms"], ["slim thong-style bikini bottoms", "Thong-style bikini"], ["briefs", "Briefs"]] },
  { id: "material", label: "Material", group: "Underwear", options: o("Cotton", "Lace", "Satin", "Sheer mesh", "Ribbed") },
  { id: "braColor", label: "Bra color", group: "Underwear", options: o("Black", "White", "Red", "Pink", "Nude", "Blue") },
  { id: "bottomColor", label: "Underwear color", group: "Underwear", options: o("Black", "White", "Red", "Pink", "Nude", "Blue") },
];

export type Body = Record<string, string> & { matching?: string };

const AGE: Record<string, string> = {
  "18-22": "a young adult woman, around 20 years old",
  "mid 20s": "a woman in her mid 20s",
  "30s": "a woman in her 30s",
  "40s": "a woman in her 40s, with subtle fine lines around her eyes",
  "50s": "a mature woman in her 50s, with natural wrinkles and slightly loose skin",
  "60s": "a mature woman in her 60s, with wrinkles, age spots and natural sag",
};

// Builds the description sentence from the picks ("" when nothing is picked).
// Scene sentence. With a start image and no location/lighting picked, tell the model to keep the image's setting,
// so wording like "photoshoot" doesn't pull it into a studio.
export const DEFAULT_LOOK = "Looks like real, unedited footage from an ordinary camera: natural colors, no retouching, no beauty filter.";

// Drops "wearing ..." from the idea once the undress sequence / plan is running (the stages describe the clothes).
export const stripClothes = (t: string) =>
  t.replace(/[,;]?\s*\b(?:and\s+)?(?:she\s+is\s+|she's\s+|who\s+is\s+)?(?:wearing|dressed in|clothed in)\b[^.,;]*/gi, "").replace(/\s+([.,;])/g, "$1").replace(/\s{2,}/g, " ").replace(/^[\s.,;]+/, "").trim();

const STYLE: Record<string, string> = {
  amateur: "Candid amateur video, handheld with slight natural shake, unposed and unpolished, no retouching.",
  professional: "Shot by a professional photographer on a full-frame camera: sharp focus, natural colors, true-to-life skin, no retouching.",
  lowlight: "Low light: dim and moody, soft shadows, natural film grain, realistic low-light camera noise.",
  phone: "Shot on a phone: handheld vertical cellphone video, casual and spontaneous, phone camera quality.",
  film: "Vintage film look: 35mm film grain, warm faded tones, soft contrast.",
};

// With a start image: keep her face and identity identical to the first frame.
export const FACE_LOCK = "She is the same person as in the first frame in every frame: identical face, features, hair length and hairstyle; her identity never changes.";

export function describeScene(b: Body, hasImage: boolean): string {
  const loc = (b.location || "").trim();
  const light = (b.light || "").trim();
  // No style picked: still ask for an unedited, real-camera look (the fast model drifts toward smooth and polished).
  const style = STYLE[(b.style || "").trim()] || DEFAULT_LOOK;
  const setting = loc || light
    ? `Setting: ${[loc ? `she is ${loc}` : "", light ? `lit by ${light}` : ""].filter(Boolean).join(", ")}.`
    : hasImage ? "Keep the same location, background and lighting as the first frame." : "";
  return [setting, style, hasImage ? FACE_LOCK : ""].filter(Boolean).join(" ");
}

const art = (s: string) => (!s || s.startsWith("no ") || /(shorts|bottoms|briefs|panties)$/.test(s) ? s : `a ${s}`);
// The bra / underwear she's wearing as a phrase ("a black lace demi bra"), or "" if not picked or set to none.
export function wornTop(b: Body): string {
  const bra = (b.bra || "").trim();
  if (!bra || bra === "no bra") return "";
  return art([b.braColor, b.material, bra].filter(Boolean).join(" "));
}
export function wornBottom(b: Body): string {
  const bottom = (b.bottom || "").trim();
  if (!bottom || bottom === "no panties") return "";
  const color = b.matching === "1" ? b.braColor || b.bottomColor : b.bottomColor;
  return art([color, b.material, bottom].filter(Boolean).join(" "));
}

// keep: which underwear is still on (the undress sequence drops removed items from the description).
// vis: which parts can be seen in this clip; hidden parts are left out so a clothed clip isn't told about nipples etc.
export function describeBody(b: Body, keep: { top: boolean; bottom: boolean } = { top: true, bottom: true }, vis: { chest: boolean; intimate: boolean } = { chest: true, intimate: true }): string {
  const g = (k: string) => (b[k] || "").trim();
  const parts: string[] = [];
  const who = [g("ethnicity") === "mixed" ? "mixed-race" : g("ethnicity") === "white" ? "white" : g("ethnicity") ? g("ethnicity").replace(/\b\w/g, (c) => c.toUpperCase()) : ""]
    .filter(Boolean).join(" ");
  const age = AGE[g("age")];
  const person = age ? (who ? age.replace(/woman/, `${who} woman`) : age) : who ? `a ${who} woman` : "";
  const skin = g("complexion") ? `${g("complexion")} skin` : "";
  const build = g("build") ? `a ${g("build")} build` : "";
  const firstBits = [skin, build].filter(Boolean);
  if (person || firstBits.length) parts.push(`She is ${person || "a woman"}${firstBits.length ? ` with ${firstBits.join(" and ")}` : ""}.`);

  // Fixed features, repeated in every clip so they don't drift (test 12-04: long hair became a bob by clip 3).
  const hair = [g("hairLen"), g("hairStyle"), g("hairColor")].filter(Boolean).join(" ");
  const marks = g("faceMarks");
  if (hair || marks) parts.push(`She has ${[hair ? `${hair} hair` : "", marks].filter(Boolean).join(" and ")}.`);
  const breast = [g("breasts"), g("shape")].filter(Boolean).join(", ");
  const nip = !vis.chest ? "" : [g("areola") ? `${g("areola")} areolas` : "", g("nipple") ? `${g("nipple")} nipples` : ""].filter(Boolean).join(" and ");
  if (breast || nip) parts.push(`She has ${breast ? `${breast} breasts` : "breasts"}${nip ? ` with ${nip}` : ""}.`);
  if (g("tan") === "bikini") parts.push("She has clear bikini tan lines: noticeably paler skin where a bikini top and bottom covered her, contrasting with the tan on the rest of her body.");
  if (g("tan") === "none") parts.push("Even skin tone, no tan lines.");
  if (g("butt")) parts.push(`She has a ${g("butt")} butt.`);

  if (vis.intimate && g("pubic")) {
    const col = g("pubicColor") === "match" || !g("pubicColor") ? "matching the hair on her head" : g("pubicColor");
    parts.push(g("pubic") === "shaved" ? "Her pubic area is fully shaved and smooth." : `She has ${g("pubic")} pubic hair, ${col}.`);
  }
  const vulva = !vis.intimate ? [] : [
    g("vulva") === "visible" ? "visible inner labia" : g("vulva") === "tucked" ? "inner labia tucked inside her outer lips" : g("vulva") === "puffy" ? "a puffy mound" : "",
    g("outer") ? `${g("outer")} outer lips` : "",
    g("labia") ? `${g("labia")} labia` : "",
    g("vcolor") ? `${g("vcolor")} in color` : "",
  ].filter(Boolean);
  if (vulva.length) parts.push(`Her vulva has ${vulva.join(", ")}.`);

  const mat = g("material");
  const braColor = g("braColor");
  const bottomColor = b.matching === "1" ? braColor || g("bottomColor") : g("bottomColor");
  const top = !keep.top ? "" : g("bra") === "no bra" ? "no bra" : g("bra") ? [braColor, mat, g("bra")].filter(Boolean).join(" ") : "";
  const bottom = !keep.bottom ? "" : g("bottom") === "no panties" ? "no panties" : g("bottom") ? [bottomColor, mat, g("bottom")].filter(Boolean).join(" ") : "";
  if (top || bottom) {
    const set = b.matching === "1" && top && bottom && top !== "no bra" && bottom !== "no panties" ? " as a matching set" : "";
    parts.push(`Underneath she wears ${[art(top), art(bottom)].filter(Boolean).join(" and ")}${set}.`);
  }
  return parts.join(" ");
}
