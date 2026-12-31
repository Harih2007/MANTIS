const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];
const supported =
  "backpack,handbag,bottle,phone,cup,chair,laptop,mouse,book,clock,remote,scissors,teddy bear,hair dryer,toothbrush,vase,umbrella,suitcase,sports ball,fork,knife,spoon,bowl,banana,apple,sofa,bed,tv,keyboard,microwave,fridge".split(
    ",",
  );
const aliases = {
  bag: "backpack",
  rucksack: "backpack",
  "water bottle": "bottle",
  "cell phone": "phone",
  "mobile phone": "phone",
  iphone: "phone",
  mobile: "phone",
  smartphone: "phone",
  television: "tv",
  "remote control": "remote",
  couch: "sofa",
  refrigerator: "fridge",
  ball: "sports ball",
  purse: "handbag",
};
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const video = $("video"),
  box = $("#box"),
  engine = new ObjectSearchEngine(),
  dialog = $("dialog");
let stream,
  recognizer,
  listening = false,
  target = "",
  detected = null,
  paused = false,
  generation = 0,
  watchdog;
function read(key, defaultValue) {
  try {
    return JSON.parse(localStorage.getItem("mantis-" + key)) ?? defaultValue;
  } catch {
    return defaultValue;
  }
}
let notes = read("notes", []),
  prefs = read("prefs", {
    voice: read("voice-enabled", true),
    rate: "1",
    detail: "full",
    haptic: true,
    contrast: false,
  });
function sync() {
  for (const key of Object.keys(prefs)) {
    const control = document.getElementById(key);
    if (!control) continue;
    if (control.type === "checkbox") control.checked = prefs[key];
    else control.value = prefs[key];
  }
  window.MantisVoiceEnabled = prefs.voice;
  window.MantisHaptics = prefs.haptic;
  window.MantisConcise = prefs.detail === "short";
  $("#sound").textContent = prefs.voice ? "Voice on" : "Voice off";
  $("#sound").setAttribute("aria-pressed", String(prefs.voice));
  document.body.classList.toggle("contrast", prefs.contrast);
  if (!prefs.voice) quiet();
  try {
    localStorage.setItem("mantis-prefs", JSON.stringify(prefs));
  } catch {}
}
function quiet() {
  window.speechSynthesis?.cancel();
  window.MantisTTS?.stop?.();
}
function speak(text) {
  if (!prefs.voice) return;
  if (window.MantisTTS) {
    window.MantisTTS.speak(text);
    return;
  }
  if (!window.speechSynthesis) return;
  quiet();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = Number(prefs.rate);
  u.lang = "en-IN";
  speechSynthesis.speak(u);
}
if (!window.MantisTTS) engine._speak = speak;
$("#sound").onclick = () => {
  prefs.voice = !prefs.voice;
  sync();
  speak("Voice on");
};
all(".setting input,.setting select").forEach(
  (el) =>
    (el.onchange = () => {
      prefs[el.id] = el.type === "checkbox" ? el.checked : el.value;
      sync();
    }),
);
$("#sample").onclick = () => {
  speak("Your bottle is on the left of the camera view.");
  const vibrated = prefs.haptic && navigator.vibrate?.([80, 80, 100]);
  $("#sampleStatus").textContent = [
    prefs.voice
      ? window.speechSynthesis || window.MantisTTS
        ? "Voice enabled"
        : "Speech unavailable"
      : "Voice off",
    prefs.haptic
      ? vibrated
        ? "Pulse requested"
        : "Vibration unavailable"
      : "Vibration off",
  ].join(" · ");
};
sync();
$("#iris").innerHTML = Array.from(
  { length: 96 },
  (_, i) =>
    `<path d="M0 -104L0 -${142 + 19 * Math.sin((i * Math.PI) / 12) + 6 * Math.cos((i * Math.PI) / 4)}" transform="rotate(${i * 3.75})" stroke="currentColor" stroke-width="3.3" stroke-linecap="round"/>`,
).join("");
const chips = (items) =>
  items
    .map((x) => `<button type="button" data-item="${x}">${x}</button>`)
    .join("");
$("#supported").innerHTML = supported
  .map((x) => `<option value="${x}"></option>`)
  .join("");
$("#chips").innerHTML = chips(supported.slice(0, 4));
$("#catalogue").onclick = () => {
  endVoice();
  $("#modal").innerHTML =
    '<h2>Choose an object</h2><div class="options">' +
    chips(supported) +
    "</div>";
  dialog.showModal();
};
$("#close").onclick = () => dialog.close();
document.addEventListener("click", (e) => {
  const item = e.target.closest("[data-item]");
  if (item) {
    dialog.close();
    start(item.dataset.item);
  }
});
function resolve(text) {
  const norm = text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/ +/g, " ")
    .trim();
  const found = [...supported, ...Object.keys(aliases)]
    .sort((a, b) => b.length - a.length)
    .find((n) => (" " + norm + " ").includes(" " + n + " "));
  return aliases[found] || found;
}
function note(index = -1, item = target) {
  const old = notes[index];
  $("#modal").innerHTML =
    `<h2>Location note</h2><form id="note"><label>Object<input required maxlength="60" name="thing" value="${esc(old?.thing || item)}"></label><label>Where did you put it?<input required maxlength="180" name="place" placeholder="Desk, top drawer" value="${esc(old?.place || "")}"></label><button>Save note</button><output></output></form>`;
  dialog.showModal();
  $("#note").onsubmit = (e) => {
    e.preventDefault();
    const row = Object.fromEntries(new FormData(e.target));
    if (!row.thing.trim() || !row.place.trim()) return;
    const next = notes.slice();
    row.date = new Date().toLocaleDateString();
    if (index < 0) next.unshift(row);
    else next[index] = row;
    if (saveNotes(next)) {
      dialog.close();
      if (!$("#scan").hidden) {
        location.hash = "space";
        route();
      }
    } else $("#note output").textContent = "Storage unavailable.";
  };
}
function saveNotes(next) {
  try {
    localStorage.setItem("mantis-notes", JSON.stringify(next));
    notes = next;
    drawNotes();
    return true;
  } catch {
    return false;
  }
}
function drawNotes() {
  $("#notes").innerHTML =
    notes
      .map(
        (n, i) =>
          `<article><small>${esc(n.date)}</small><h2>${esc(n.thing)}</h2><p>${esc(n.place)}</p>${resolve(n.thing) ? `<button data-item="${resolve(n.thing)}">Find ↗</button>` : ""}<button class="secondary" data-edit="${i}">Edit</button><button class="link" data-remove="${i}">Delete</button></article>`,
      )
      .join("") || "<p>No saved locations yet.</p>";
  all("[data-edit]").forEach((b) => (b.onclick = () => note(+b.dataset.edit)));
  all("[data-remove]").forEach(
    (b) =>
      (b.onclick = () => {
        if (confirm("Delete this location note?"))
          saveNotes(notes.filter((n, i) => i !== +b.dataset.remove));
      }),
  );
}
$("#add").onclick = () => note(-1, "");
$("#save").onclick = () => note();
function message(txt) {
  $("#message").textContent = txt;
  speak(txt);
}
function endVoice() {
  const r = recognizer;
  recognizer = null;
  if (listening) {
    listening = false;
    r?.abort();
    window.MantisVoice?.stop?.();
  }
  document.body.classList.remove("listening");
  $("#hint").textContent = "Tap to speak";
  $("#mic").setAttribute("aria-label", "Start voice input");
}
function hear(text, final) {
  if (!listening) return;
  $("#name").value = text;
  if (final) {
    endVoice();
    start(text);
  }
}
window.__mantisVoiceResult = hear;
$("#mic").onclick = () => {
  if (listening) {
    endVoice();
    return;
  }
  quiet();
  const Voice = window.SpeechRecognition || window.webkitSpeechRecognition;
  $("#message").textContent = "";
  listening = true;
  document.body.classList.add("listening");
  $("#hint").textContent = "Listening · tap to cancel";
  $("#mic").setAttribute("aria-label", "Stop listening");
  try {
    if (!Voice && window.MantisVoice) {
      window.MantisVoice.start();
      return;
    }
    const r = new Voice();
    recognizer = r;
    r.lang = "en-IN";
    r.interimResults = true;
    r.onresult = (e) => {
      if (recognizer === r)
        hear(e.results[0][0].transcript, e.results[0].isFinal);
    };
    r.onend = () => {
      if (recognizer === r) endVoice();
    };
    r.onerror = () => {
      if (recognizer === r) {
        endVoice();
        message("Voice input unavailable. Type an object instead.");
      }
    };
    r.start();
  } catch {
    endVoice();
    message("Voice input unavailable. Type an object instead.");
    $("#name").focus();
  }
};
$("#query").onsubmit = (e) => {
  e.preventDefault();
  start($("#name").value);
};
function cleanup() {
  clearTimeout(watchdog);
  generation++;
  endVoice();
  quiet();
  engine.stopSearch();
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  box.hidden = true;
  detected = null;
  paused = false;
  $("#save").hidden = true;
}
function route() {
  cleanup();
  dialog.close();
  const page = ["space", "settings"].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : "find";
  all("main>section").forEach((el) => (el.hidden = el.id !== page));
  all("nav a").forEach((a) => {
    if (a.hash === "#" + page) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.body.classList.remove("scanning");
  if (page === "space") drawNotes();
  scrollTo(0, 0);
}
function feedback(title, detail = "") {
  if ($("#direction").textContent !== title)
    $("#direction").textContent = title;
  $("#info").textContent = detail;
}
function failed(reason) {
  route();
  if (location.hash && location.hash !== "#find") location.hash = "find";
  message(reason);
  $("#name").focus();
}
async function start(raw) {
  const item = resolve(raw);
  endVoice();
  if (!item) {
    message("Choose a supported object, such as a chair or a phone.");
    return;
  }
  cleanup();
  const id = generation;
  target = item;
  $("#name").value = item;
  $("#message").textContent = "";
  $("#target").textContent = item;
  $("#pause").disabled = true;
  $("#pause").textContent = "Pause";
  document.body.classList.add("scanning");
  all("main>section").forEach((el) => (el.hidden = el.id !== "scan"));
  $("#stop").focus();
  feedback(
    "Camera permission",
    "Allow camera access to find your " + item + ".",
  );
  try {
    const feed = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
      audio: false,
    });
    if (id !== generation) {
      feed.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = feed;
    video.srcObject = feed;
    await video.play();
    if (id !== generation) return;
    $("#pause").disabled = false;
    await engine.startSearch(video, item);
    if (id === generation && !engine.workerReady)
      watchdog = setTimeout(() => {
        if (!engine.workerReady) {
          engine.dispose();
          failed("Vision did not load. Please retry.");
        }
      }, 30000);
  } catch {
    if (id === generation)
      failed(
        "Camera unavailable. Check camera permission and open Mantis on localhost or HTTPS.",
      );
  }
}
function place() {
  if (!detected || !video.videoWidth) return;
  const r = Math.min(
      video.clientWidth / video.videoWidth,
      video.clientHeight / video.videoHeight,
    ),
    w = r * video.videoWidth,
    h = r * video.videoHeight;
  Object.assign(box.style, {
    left: (video.clientWidth - w) / 2 + w * detected.x + "px",
    top: (video.clientHeight - h) / 2 + h * detected.y + "px",
    width: w * Math.min(detected.width, 1 - detected.x) + "px",
    height: h * Math.min(detected.height, 1 - detected.y) + "px",
  });
}
new ResizeObserver(place).observe(video);
engine.onModelLoading((event) => {
  if (!stream || paused) return;
  if (event.status === "error") {
    failed("Vision unavailable. Check the local model files and retry.");
    return;
  }
  if (event.status === "ready") {
    clearTimeout(watchdog);
    feedback("Searching", "Keep the camera steady.");
  } else feedback("Loading vision", "Preparing the object detector.");
});
engine.onStateChange((d) => {
  if (!stream || paused) return;
  if (d.state === "vision-error") {
    box.hidden = true;
    if (d.inferenceFailures >= 3)
      failed("Vision unavailable. Try another browser.");
    else feedback("Retrying vision");
    return;
  }
  if (["found", "guidance", "reached"].includes(d.state)) {
    detected = d.box;
    place();
    box.hidden = !detected;
    $("#save").hidden = false;
    if (d.state === "reached") {
      feedback("Fills the frame", "Distance is unknown.");
      video.pause();
      paused = true;
      $("#pause").textContent = "Rescan";
      return;
    }
    feedback(
      { left: "← Left", right: "Right →", center: "Centred" }[d.direction] ||
        "Detected",
      target + " · " + Math.round(d.confidence * 100) + "% model confidence",
    );
  } else {
    detected = null;
    box.hidden = true;
    feedback(
      d.state === "lost" ? "Out of view" : "Searching",
      "Pan the camera slowly.",
    );
  }
});
$("#pause").onclick = async () => {
  if (!paused) {
    paused = true;
    engine.stopSearch();
    quiet();
    video.pause();
    box.hidden = true;
    feedback("Paused");
    $("#pause").textContent = "Resume";
  } else {
    try {
      await video.play();
      if (!stream) return;
      paused = false;
      $("#pause").textContent = "Pause";
      await engine.startSearch(video, target);
    } catch {
      failed("Camera unavailable.");
    }
  }
};
$("#stop").onclick = route;
addEventListener("hashchange", route);
addEventListener("pagehide", cleanup);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    endVoice();
    if (!$("#scan").hidden) route();
  }
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !dialog.open) route();
});
route();
