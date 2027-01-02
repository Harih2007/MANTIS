import { decode } from "./object-search.js";
let runtime, session, backend;
const plane = 640 * 640,
  input = new Float32Array(plane * 3);
const local = (name) => new URL(name, import.meta.url).href;
async function prepare(gpu) {
  const ort = await import(gpu ? "./ort.webgpu.min.mjs" : "./ort.wasm.min.mjs");
  ort.env.wasm.wasmPaths = local("./");
  ort.env.wasm.numThreads =
    gpu || !self.crossOriginIsolated
      ? 1
      : Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  const settings = {
    executionProviders: gpu ? ["webgpu"] : ["wasm"],
    graphOptimizationLevel: "all",
  };
  const model = await ort.InferenceSession.create(
    local("yolov8n-coco.onnx"),
    settings,
  );
  runtime = ort;
  session = model;
  backend = gpu ? "WebGPU" : "CPU";
}
async function init(mode) {
  if (mode === "gpu" && navigator.gpu) {
    try {
      if (await navigator.gpu.requestAdapter()) await prepare(true);
    } catch {
      /* CPU path below */
    }
  }
  if (!session) await prepare(false);
  postMessage({ type: "ready", backend });
}
let canvas, ctx;
async function detect({ image, frame, category }) {
  let tensor, output;
  const start = performance.now();
  try {
    let pixels;
    if (image.data) pixels = image.data;
    else {
      canvas ??= new OffscreenCanvas(640, 640);
      ctx ??= canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#727272";
      ctx.fillRect(0, 0, 640, 640);
      ctx.drawImage(image, frame.left, frame.top, frame.width, frame.height);
      pixels = ctx.getImageData(0, 0, 640, 640).data;
    }
    for (let i = 0, j = 0; i < plane; i++, j += 4) {
      input[i] = pixels[j] / 255;
      input[i + plane] = pixels[j + 1] / 255;
      input[i + 2 * plane] = pixels[j + 2] / 255;
    }
    tensor = new runtime.Tensor("float32", input, [1, 3, 640, 640]);
    output = (await session.run({ [session.inputNames[0]]: tensor }))[
      session.outputNames[0]
    ];
    if (output.dims.join(",") !== "1,84,8400")
      throw Error("Model shape changed");
    const boxes = decode(output.data, category, frame);
    postMessage({
      type: "boxes",
      boxes,
      ms: Math.round(performance.now() - start),
    });
  } finally {
    image.close?.();
    output?.dispose();
    tensor?.dispose();
  }
}
self.onmessage = async ({ data }) => {
  try {
    if (data.type === "init") await init(data.mode);
    else await detect(data);
  } catch (error) {
    console.error("Mantis vision", error);
    postMessage({ type: "error", backend, error: error.message });
  }
};
