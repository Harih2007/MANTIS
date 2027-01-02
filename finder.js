import { Tracker } from "./object-search.js";
const video = document.querySelector("video"),
  viewport = document.querySelector("#viewport"),
  box = document.querySelector("#box");
const bridge = window.MantisNative;
export function send(action, data = {}) {
  bridge?.postMessage(JSON.stringify({ action, ...data }));
}
const tracker = new Tracker();
let serial = 0,
  worker,
  stream,
  alarm,
  timer,
  active = false,
  runningNative = false;
let ready = false,
  backend = "",
  lastFrame = 0,
  usingBitmap = true,
  current,
  callback,
  lastBox;
let canvas, context;
const visible = () => active && !document.hidden;
function emit(state, extra = {}) {
  if (active) callback({ state, backend, ...extra });
}
function position() {
  if (!lastBox || !active) return;
  const width = viewport.clientWidth,
    height = viewport.clientHeight;
  const factor = runningNative
    ? 1
    : Math.min(width / video.videoWidth, height / video.videoHeight);
  const w = runningNative ? width : video.videoWidth * factor,
    h = runningNative ? height : video.videoHeight * factor;
  if (!w || !h) return;
  const { x, y, w: bw, h: bh } = lastBox;
  box.style.transform =
    "translate3d(" +
    ((width - w) / 2 + x * w) +
    "px," +
    ((height - h) / 2 + y * h) +
    "px,0)";
  box.style.width = bw * w + "px";
  box.style.height = bh * h + "px";
}
function nativeBounds() {
  const r = viewport.getBoundingClientRect();
  return {
    x: r.left / innerWidth,
    y: r.top / innerHeight,
    width: r.width / innerWidth,
    height: r.height / innerHeight,
  };
}
new ResizeObserver(() => {
  if (runningNative) send("bounds", nativeBounds());
  position();
}).observe(viewport);
video.addEventListener("resize", () => {
  tracker.reset();
  box.hidden = true;
  lastBox = null;
});
function processFrame(boxes, ms) {
  const result = tracker.feed(boxes);
  lastBox = result.box;
  box.hidden = !lastBox;
  if (lastBox) position();
  emit(result.state, { ...result, ms });
}
export function stop() {
  serial++;
  active = false;
  clearTimeout(timer);
  clearTimeout(alarm);
  worker?.terminate();
  worker = null;
  ready = false;
  if (runningNative) send("endCamera");
  runningNative = false;
  document.documentElement.classList.remove("native");
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  box.hidden = true;
  lastBox = null;
  tracker.reset();
  lastFrame = 0;
}
function fail(message) {
  if (!active) return;
  const fn = callback;
  stop();
  fn({ state: "error", message });
}
function schedule(id, delay = 0) {
  if (id !== serial || !visible()) return;
  timer = setTimeout(() => capture(id), delay);
}
async function capture(id) {
  if (!ready || id !== serial || !visible()) return;
  if (
    video.readyState < 2 ||
    !video.videoWidth ||
    lastFrame === video.currentTime
  )
    return schedule(id, 35);
  lastFrame = video.currentTime;
  const s = 640 / Math.max(video.videoWidth, video.videoHeight);
  const width = Math.round(video.videoWidth * s),
    height = Math.round(video.videoHeight * s);
  const left = Math.floor((640 - width) / 2),
    top = Math.floor((640 - height) / 2);
  const frame = { width, height, left, top };
  let image;
  try {
    if (usingBitmap && window.createImageBitmap && window.OffscreenCanvas) {
      image = await createImageBitmap(video);
      if (id !== serial) {
        image.close();
        return;
      }
    } else {
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.width = canvas.height = 640;
        context = canvas.getContext("2d", { willReadFrequently: true });
      }
      context.fillStyle = "#727272";
      context.fillRect(0, 0, 640, 640);
      context.drawImage(video, left, top, width, height);
      image = context.getImageData(0, 0, 640, 640);
    }
    worker.postMessage({ type: "frame", category: current.id, image, frame }, [
      image.data ? image.data.buffer : image,
    ]);
    alarm = setTimeout(() => {
      if (id === serial)
        fail("Vision stopped responding. Try again in CPU mode.");
    }, 18000);
  } catch {
    image?.close?.();
    if (id !== serial) return;
    if (usingBitmap) {
      usingBitmap = false;
      schedule(id);
    } else
      fail("Could not read the camera. Close other camera apps and retry.");
  }
}
function startWorker(id, mode) {
  clearTimeout(alarm);
  clearTimeout(timer);
  worker?.terminate();
  ready = false;
  const w = (worker = new Worker(
    new URL("./vision-worker.js", import.meta.url),
    { type: "module" },
  ));
  function retry() {
    if (w !== worker || id !== serial) return;
    if (mode === "gpu") return startWorker(id, "cpu");
    if (ready && usingBitmap) {
      usingBitmap = false;
      return startWorker(id, "cpu");
    }
    fail(
      "Vision couldn’t start. Check the model download or update your browser.",
    );
  }
  alarm = setTimeout(retry, 60000);
  w.onerror = retry;
  w.onmessage = ({ data }) => {
    if (w !== worker || id !== serial) return;
    clearTimeout(alarm);
    if (data.type === "error") return retry();
    if (data.type === "ready") {
      ready = true;
      backend = data.backend;
      emit("searching");
      schedule(id);
      return;
    }
    processFrame(data.boxes, data.ms);
    // Backpressure. Never queue a second frame behind a slow inference.
    schedule(id, Math.max(0, 80 - data.ms));
  };
  w.postMessage({ type: "init", mode });
}
async function web(id, mode) {
  try {
    if (!navigator.mediaDevices?.getUserMedia)
      return fail("Use a supported browser on HTTPS or localhost.");
    emit("permission");
    const feed = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
      audio: false,
    });
    if (id !== serial) {
      feed.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = feed;
    feed.getVideoTracks()[0].onended = () => {
      if (id === serial) fail("Camera disconnected. Try again.");
    };
    video.srcObject = feed;
    await video.play();
    if (id !== serial) return;
    emit("loading");
    startWorker(id, mode);
  } catch (e) {
    if (id !== serial) return;
    fail(
      {
        NotAllowedError:
          "Camera permission denied. Allow camera access in settings and retry.",
        NotFoundError: "No camera detected.",
        NotReadableError: "Camera busy. Close other camera apps and retry.",
      }[e.name] ||
        "Could not start the camera. Try another browser or update WebView.",
    );
  }
}
window.mantisCamera = (id, event) => {
  if (id !== serial || !runningNative || !active) return;
  clearTimeout(alarm);
  if (event.error === "denied")
    return fail(
      "Camera permission denied. Allow Mantis camera access in Android settings.",
    );
  if (event.error) {
    send("endCamera");
    runningNative = false;
    document.documentElement.classList.remove("native");
    tracker.reset();
    backend = "";
    box.hidden = true;
    lastBox = null;
    web(id, "cpu");
    return;
  }
  if (event.boxes) processFrame(event.boxes, event.ms);
  else emit("loading");
  alarm = setTimeout(
    () => window.mantisCamera(id, { error: "timeout" }),
    20000,
  );
};
export function start(item, mode, fn) {
  stop();
  active = true;
  callback = fn;
  current = item;
  backend = "";
  const id = serial;
  runningNative = !!bridge && mode === "auto";
  if (runningNative) {
    backend = "CameraX";
    document.documentElement.classList.add("native");
    emit("permission");
    requestAnimationFrame(() => {
      if (id === serial) {
        send("camera", { id, category: item.id, ...nativeBounds() });
        alarm = setTimeout(
          () => window.mantisCamera(id, { error: "timeout" }),
          45000,
        );
      }
    });
  } else web(id, !bridge && mode === "gpu" && navigator.onLine ? "gpu" : "cpu");
}
let photoId = 0;
export function snapshot() {
  if (!active) return Promise.resolve("");
  const id = ++photoId;
  if (runningNative)
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(""), 1800);
      window.mantisPhoto = (key, src) => {
        if (id === key) {
          clearTimeout(t);
          resolve(src);
        }
      };
      send("photo", { id });
    });
  if (!video.videoWidth) return Promise.resolve("");
  const thumb = document.createElement("canvas");
  const scale = Math.min(
    1,
    480 / Math.max(video.videoWidth, video.videoHeight),
  );
  thumb.width = video.videoWidth * scale;
  thumb.height = video.videoHeight * scale;
  thumb.getContext("2d").drawImage(video, 0, 0, thumb.width, thumb.height);
  return Promise.resolve(thumb.toDataURL("image/jpeg", 0.8));
}
