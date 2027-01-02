// Supported English and Hindi nouns share one COCO index across both runtimes.
export const catalogue = [
  [39, "bottle", "बोतल", "water bottle|बॉटल"],
  [
    67,
    "phone",
    "फ़ोन",
    "mobile|mobile phone|cell phone|cellphone|iphone|smartphone|फोन|मोबाइल",
  ],
  [24, "backpack", "बैग", "bag|rucksack|back pack|बस्ता"],
  [56, "chair", "कुर्सी"],
  [41, "cup", "कप", "mug|मग"],
  [63, "laptop", "लैपटॉप", "notebook computer"],
  [65, "remote", "रिमोट", "remote control|tv remote"],
  [73, "book", "किताब", "बुक"],
  [26, "handbag", "हैंडबैग", "purse|hand bag|पर्स"],
  [64, "mouse", "माउस", "computer mouse"],
  [66, "keyboard", "कीबोर्ड"],
  [74, "clock", "घड़ी"],
  [76, "scissors", "कैंची"],
  [77, "teddy bear", "टेडी बियर", "teddy"],
  [78, "hair dryer", "हेयर ड्रायर", "hairdryer"],
  [79, "toothbrush", "टूथब्रश", "tooth brush"],
  [75, "vase", "फूलदान"],
  [25, "umbrella", "छाता"],
  [28, "suitcase", "सूटकेस", "luggage"],
  [32, "sports ball", "गेंद", "ball|football|basketball"],
  [42, "fork", "कांटा"],
  [43, "knife", "चाकू"],
  [44, "spoon", "चम्मच"],
  [45, "bowl", "कटोरा"],
  [46, "banana", "केला"],
  [47, "apple", "सेब"],
  [49, "orange", "संतरा"],
  [57, "sofa", "सोफ़ा", "couch|सोफा"],
  [59, "bed", "बिस्तर", "बेड"],
  [62, "tv", "टीवी", "television|monitor|t v"],
  [68, "microwave", "माइक्रोवेव"],
  [72, "fridge", "फ्रिज", "refrigerator"],
  [58, "plant", "पौधा", "potted plant|houseplant"],
  [60, "dining table", "मेज", "table|टेबल"],
  [15, "cat", "बिल्ली"],
  [16, "dog", "कुत्ता"],
  [1, "bicycle", "साइकिल", "bike"],
  [13, "bench", "बेंच"],
  [5, "bus", "बस"],
  [2, "car", "कार", "गाड़ी"],
  [69, "oven", "ओवन"],
  [70, "toaster", "टोस्टर"],
  [71, "sink", "सिंक"],
].map(([id, name, hi, aliases = ""]) => ({
  id,
  name,
  hi,
  words: [name, hi, ...aliases.split("|").filter(Boolean)],
}));
export const normalize = (input) =>
  String(input)
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
const entries = catalogue
  .flatMap((o) => o.words.map((w) => [normalize(w), o]))
  .sort((a, b) => b[0].length - a[0].length);
export function resolve(input) {
  const text = " " + normalize(input) + " ";
  return entries.find(([w]) => text.includes(" " + w + " "))?.[1];
}
export function overlap(a, b) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (w * h) / Math.max(0.00001, a.w * a.h + b.w * b.h - w * h);
}
export function decode(data, category, frame) {
  const count = 8400,
    offset = (category + 4) * count;
  const { left, top, width, height } = frame;
  const clip = (n) => Math.max(0, Math.min(1, n));
  const results = [];
  outer: for (let i = 0; i < count; i++) {
    const score = data[offset + i];
    if (!(score >= 0.32)) continue;
    for (let k = 4; k < 84; k++)
      if (data[k * count + i] > score) continue outer;
    const cx = data[i],
      cy = data[i + count],
      hw = data[i + 2 * count] / 2,
      hh = data[i + 3 * count] / 2;
    const x = clip((cx - hw - left) / width),
      y = clip((cy - hh - top) / height);
    const w = clip((cx + hw - left) / width) - x,
      h = clip((cy + hh - top) / height) - y;
    if (w * h >= 0.001) results.push({ x, y, w, h, score });
  }
  return results;
}
export class Tracker {
  reset() {
    this.box = null;
    this.hits = 0;
    this.misses = 0;
    this.confirmed = false;
    this.side = "center";
    this.vertical = "level";
  }
  constructor() {
    this.reset();
  }
  feed(candidates) {
    const previous = this.box;
    const boxes = candidates
      .filter((b) => b.score >= 0.32 && b.w * b.h >= 0.001)
      .sort((a, b) => b.score - a.score);
    const unique = [];
    for (const box of boxes)
      if (!unique.some((b) => overlap(b, box) > 0.46)) unique.push(box);
    // Follow the same object when another of its kind is briefly more confident.
    let best = unique[0];
    if (previous) {
      const matches = unique.filter((b) => overlap(b, previous) > 0.1);
      if (matches.length)
        best = matches.sort(
          (a, b) =>
            b.score + overlap(b, previous) - (a.score + overlap(a, previous)),
        )[0];
      else if (this.confirmed && ++this.misses < 3)
        return { state: "uncertain" };
      else {
        const lost = this.confirmed;
        this.reset();
        if (lost) return { state: "lost" };
      }
    }
    if (!best) return { state: "searching" };
    this.misses = 0;
    const box = { ...best };
    if (this.box)
      for (const k of ["x", "y", "w", "h"])
        box[k] = 0.35 * this.box[k] + 0.65 * best[k];
    this.box = box;
    if (++this.hits < 3) return { state: "checking" };
    const first = !this.confirmed;
    this.confirmed = true;
    const x = box.x + box.w / 2,
      y = box.y + box.h / 2;
    const side =
      x < (this.side === "left" ? 0.39 : 0.32)
        ? "left"
        : x > (this.side === "right" ? 0.61 : 0.68)
          ? "right"
          : "center";
    this.side = side;
    this.vertical =
      y < (this.vertical === "up" ? 0.36 : 0.27)
        ? "up"
        : y > (this.vertical === "down" ? 0.64 : 0.73)
          ? "down"
          : "level";
    return {
      state: "found",
      box,
      first,
      direction:
        side !== "center"
          ? side
          : this.vertical === "level"
            ? "center"
            : this.vertical,
    };
  }
}
