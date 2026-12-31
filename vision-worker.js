/* MANTIS local YOLOv8n COCO worker. */
// Bundle ONNX Runtime with the app. Remote CDN imports fail intermittently in
// Android WebView (TLS/network policy), leaving the UI stuck on “Finding”.
import * as ort from "./ort.min.mjs";

// Resolve the WebAssembly runtime beside the worker.
ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;

// COCO YOLOv8n is exported with a 640x640 input shape.
const SIZE = 640;
const MODEL_URL = new URL("./yolov8n-coco.onnx", import.meta.url).href;
const LABELS = {
  25: "umbrella",
  28: "suitcase",
  32: "sports ball",
  42: "fork",
  43: "knife",
  44: "spoon",
  45: "bowl",
  46: "banana",
  47: "apple",
  57: "sofa",
  59: "bed",
  62: "tv",
  66: "keyboard",
  68: "microwave",
  72: "fridge",
  24: "backpack",
  26: "handbag",
  39: "bottle",
  41: "cup",
  56: "chair",
  63: "laptop",
  64: "mouse",
  67: "phone",
  73: "book",
  74: "clock",
  65: "remote",
  75: "vase",
  76: "scissors",
  77: "teddy bear",
  78: "hair dryer",
  79: "toothbrush",
};
const ALIASES = {
  phone: ["phone", "corded phone", "mobile phone"],
  glasses: ["glasses", "sunglasses"],
  backpack: ["backpack", "bag", "schoolbag", "bookbag", "handbag"],
};
ort.env.wasm.numThreads = 1;
const canvas = new OffscreenCanvas(SIZE, SIZE);
const ctx = canvas.getContext("2d", { willReadFrequently: true });
const input = new Float32Array(3 * SIZE * SIZE);
let session = null;
let activeDevice = "wasm";

function canonical(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[_-]/g, " ")
    .trim();
}
function wanted(label, targets) {
  const l = canonical(label);
  return (Array.isArray(targets) ? targets : [targets]).some((target) => {
    const t = canonical(target);
    return l === t || (ALIASES[t] || []).some((alias) => l === alias);
  });
}
function iou(a, b) {
  const x1 = Math.max(a.x, b.x),
    y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width),
    y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return (
    inter / Math.max(1e-6, a.width * a.height + b.width * b.height - inter)
  );
}

async function initModel(preferredDevice = "wasm") {
  if (session) {
    self.postMessage({ type: "init-complete", device: activeDevice });
    return;
  }
  try {
    self.postMessage({
      type: "init-progress",
      status: "downloading",
      progress: 0,
      device: "wasm",
    });
    session = await ort.InferenceSession.create(MODEL_URL, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    activeDevice = "wasm";
    self.postMessage({
      type: "init-progress",
      status: "loading",
      progress: 95,
      device: activeDevice,
    });
    self.postMessage({ type: "init-complete", device: activeDevice });
  } catch (error) {
    console.error("[MANTIS YOLO] inference failed", error);
    session = null;
    self.postMessage({
      type: "init-error",
      error: error.message || "Failed to load YOLO model",
      device: activeDevice,
    });
  }
}

async function detect(imageData, targets, requestId) {
  if (!session) {
    self.postMessage({
      type: "result",
      detections: [],
      inferenceTime: 0,
      id: requestId,
      error: "Model not ready",
    });
    return;
  }
  const started = performance.now();
  try {
    const frame = await createImageBitmap(imageData);
    ctx.drawImage(frame, 0, 0, SIZE, SIZE);
    frame.close();
    const pixels = ctx.getImageData(0, 0, SIZE, SIZE).data;

    for (let i = 0; i < SIZE * SIZE; i++) {
      input[i] = pixels[i * 4] / 255;
      input[SIZE * SIZE + i] = pixels[i * 4 + 1] / 255;
      input[2 * SIZE * SIZE + i] = pixels[i * 4 + 2] / 255;
    }
    const tensor = new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]);
    const output = (await session.run({ [session.inputNames[0]]: tensor }))[
      session.outputNames[0]
    ];
    const data = output.data;
    // Ultralytics exports are commonly [1, channels, candidates], but some
    // converters transpose this to [1, candidates, channels]. Detect the
    // orientation rather than silently reading coordinates as class scores.
    const dimA = Number(output.dims[1]);
    const dimB = Number(output.dims[2]);
    const channelMajor = dimA < dimB;
    const channels = channelMajor ? dimA : dimB;
    const count = channelMajor ? dimB : dimA;
    const classes = channels - 4;
    const at = (channel, candidate) =>
      channelMajor
        ? Number(data[channel * count + candidate])
        : Number(data[candidate * channels + channel]);
    const candidates = [];
    for (let i = 0; i < count; i++) {
      let bestClass = -1,
        bestScore = 0;
      for (let c = 0; c < classes; c++) {
        const rawScore = at(4 + c, i);
        // Some OIV7 exports expose logits while others expose probabilities.
        // Normalize both forms so negative logits do not get discarded.
        const score =
          rawScore >= 0 && rawScore <= 1
            ? rawScore
            : 1 / (1 + Math.exp(-rawScore));
        if (score > bestScore) {
          bestScore = score;
          bestClass = c;
        }
      }
      const label = LABELS[bestClass];
      // Do not discard weak-but-real candidates here. The main thread still
      // requires a confidence threshold plus temporal/spatial stability.
      if (!label || bestScore < 0.1 || !wanted(label, targets)) continue;
      const cx = at(0, i),
        cy = at(1, i);
      const w = at(2, i),
        h = at(3, i);
      candidates.push({
        label,
        confidence: bestScore,
        x: Math.max(0, (cx - w / 2) / SIZE),
        y: Math.max(0, (cy - h / 2) / SIZE),
        width: w / SIZE,
        height: h / SIZE,
      });
    }
    tensor.dispose?.();
    output.dispose?.();
    // Tiny high-confidence fragments (straps, seams, wall patches) are common
    // on backpacks. Prefer a coherent larger region while retaining confidence.
    const usable = candidates.filter((d) => d.width * d.height >= 0.004);
    usable.sort((a, b) => {
      const rank = (d) =>
        d.confidence * (0.5 + Math.min(1, Math.sqrt(d.width * d.height) * 1.5));
      return rank(b) - rank(a);
    });
    const detections = usable
      .filter(
        (candidate, index) =>
          !usable
            .slice(0, index)
            .some((previous) => iou(candidate, previous) > 0.5),
      )
      .slice(0, 5);
    self.postMessage({
      type: "result",
      detections,
      inferenceTime: Math.round(performance.now() - started),
      device: activeDevice,
      id: requestId,
    });
  } catch (error) {
    self.postMessage({
      type: "result",
      detections: [],
      inferenceTime: Math.round(performance.now() - started),
      device: activeDevice,
      id: requestId,
      error: error.message || "YOLO inference failed",
    });
  }
}

self.onmessage = async ({ data: msg }) => {
  if (msg.type === "init") await initModel(msg.device || "wasm");
  else if (msg.type === "detect")
    await detect(msg.imageData, msg.targets, msg.id);
  else if (msg.type === "dispose") {
    if (session) await session.release();
    session = null;
  }
};
