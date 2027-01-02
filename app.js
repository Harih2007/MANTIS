import { resolve, catalogue, normalize } from "./object-search.js";
import { start, stop, send, snapshot } from "./finder.js";
import { loadNotes, saveNote, removeNote, store, read } from "./memory.js";
const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];
const dom = {
  focus:
    "M9 3H4v5M15 3h5v5M9 21H4v-5M15 21h5v-5M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0",
  folder: "M3 6q0-2 2-2h5l3 3h8v13H3ZM4 10h16",
  tune: "M3 7h5m5 0h8M8 7a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M3 17h10m5 0h3M13 17a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0",
  sound: "M4 9h4l5-5v16l-5-5H4ZM16 9q3 3 0 6m3-9q5 6 0 12",
  mute: "M4 9h4l5-5v16l-5-5H4ZM17 10l5 5m0-5-5 5",
  search: "M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0M15 15l6 6",
  arrow: "M3 12h18m-7-7 7 7-7 7",
  plus: "M4 12h16M12 4v16",
  close: "M5 5l14 14M19 5 5 19",
  lock: "M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 4v3",
  help: "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M9 9a3 3 0 1 1 4 3l-1 2m0 3v.1",
  bottle: "M10 3h4v5l2 3v9H8v-9l2-3ZM10 6h4M8 13h8",
  phone: "M6 3h12v18H6ZM10 18h4",
  backpack: "M5 21V10a7 7 0 0 1 14 0v11ZM8 21v-7h8v7M9 10h6",
  chair: "M5 3h14v10H5ZM4 13h16v4H4ZM6 17v4m12-4v4",
};
const icon = (n) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="' +
  dom[n] +
  '"/></svg>';
all("[data-icon]").forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
$("#iris").innerHTML = Array.from({ length: 104 }, (_, i) => {
  const theta = (i * 2 * Math.PI) / 104;
  return (
    '<g transform="rotate(' +
    (360 * i) / 104 +
    ')"><path style="--d:-' +
    i * 0.082 +
    's" d="M0 -112V-' +
    (140 + 13 * Math.cos(theta * 6) + 9 * Math.sin(theta * 3)) +
    '"/></g>'
  );
}).join("");
const prefs = {
  lang: "en-IN",
  rate: "1",
  brief: false,
  voice: true,
  haptic: true,
  contrast: false,
  large: false,
  still: false,
  remember: false,
  timing: false,
  mode: "auto",
  ...read("prefs", {}),
};
const hi = () => prefs.lang === "hi-IN";
const native = !!window.MantisNative,
  dialog = $("dialog");
if (!native) document.getElementById("apk").hidden = false;
if (native && prefs.mode === "gpu") prefs.mode = "auto";
if (native) $("#mode option[value=gpu]").remove();
const fields = [
  "lang",
  "rate",
  "brief",
  "voice",
  "haptic",
  "contrast",
  "large",
  "still",
  "remember",
  "timing",
  "mode",
];
const safe = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
let notes = [],
  seen = read("history", []),
  listening = false,
  voiceId = 0,
  recognizer,
  timer,
  search = null,
  paused = false,
  lastCue = "",
  lastFound = null,
  lastSpoken = 0,
  previous = "",
  voiceTimer,
  remembered = false,
  ready = false;
let lastSeenSaved = true;
const heading = (item) => (hi() ? item.hi : item.name);
function silence() {
  clearTimeout(voiceTimer);
  window.speechSynthesis?.cancel();
  send("stop");
}
function speak(text) {
  if (!prefs.voice || !text || listening) return;
  silence();
  if (native)
    send("speak", { text, rate: Number(prefs.rate), lang: prefs.lang });
  else if (window.speechSynthesis) {
    const line = new SpeechSynthesisUtterance(text);
    line.lang = prefs.lang;
    line.rate = Number(prefs.rate);
    const voices = speechSynthesis.getVoices();
    line.voice =
      voices.find((v) => v.lang === prefs.lang) ||
      voices.find((v) => v.lang.slice(0, 2) === prefs.lang.slice(0, 2)) ||
      null;
    line.onerror = (e) => {
      if (!["interrupted", "canceled"].includes(e.error))
        window.mantisSpeechUnavailable();
    };
    speechSynthesis.speak(line);
  } else window.mantisSpeechUnavailable();
}
window.mantisSpeechUnavailable = () => {
  const msg = "Speech unavailable. Check your installed voice and language.";
  $("#sampleStatus").textContent = msg;
  if (search) $("#info").textContent = msg;
  else $("#message").textContent = msg;
};
const pulses = {
  left: [70],
  right: [65, 70, 65],
  up: [45, 65, 45, 65, 45],
  down: [110, 65, 45],
  center: [190],
  lost: [190, 130, 190],
};
function buzz(dir) {
  if (!prefs.haptic) return;
  if (native) send("pulse", { dir });
  else navigator.vibrate?.(pulses[dir]);
}
function chip(o, withIcon = false) {
  return (
    '<button type="button" data-item="' +
    o.id +
    '">' +
    (withIcon ? '<i data-icon="' + o.name + '">' + icon(o.name) + "</i>" : "") +
    heading(o) +
    "</button>"
  );
}
function sync() {
  for (const id of fields) {
    const el = $("#" + id);
    if (el.type === "checkbox") el.checked = prefs[id];
    else el.value = prefs[id];
  }
  for (const name of ["large", "still", "contrast"])
    document[name === "large" ? "documentElement" : "body"].classList.toggle(
      name,
      !!prefs[name],
    );
  $("#sound").innerHTML =
    '<i data-icon="sound">' +
    icon(prefs.voice ? "sound" : "mute") +
    "</i> Voice " +
    (prefs.voice ? "on" : "off");
  $("#sound").setAttribute("aria-pressed", String(prefs.voice));
  $("#example").textContent = hi()
    ? "“मेरी बोतल ढूँढो” बोलें या वस्तु का नाम लिखें।"
    : "Say “Find my bottle” or type an object below.";
  $("#example").lang = prefs.lang;
  $("#quick").innerHTML = catalogue
    .slice(0, 4)
    .map((o) => chip(o, true))
    .join("");
  $("#supported").innerHTML = catalogue
    .map((o) => '<option value="' + heading(o) + '"></option>')
    .join("");
  $("#repeat").hidden = !prefs.voice;
  if (!prefs.voice) silence();
  store("prefs", prefs);
}
for (const id of fields)
  $("#" + id).onchange = (e) => {
    const el = e.target;
    prefs[id] = el.type === "checkbox" ? el.checked : el.value;
    sync();
  };
$("#sound").onclick = () => {
  prefs.voice = !prefs.voice;
  sync();
  if (prefs.voice) speak(hi() ? "आवाज़ चालू" : "Voice on");
};
$("#sample").onclick = () => {
  $("#sampleStatus").textContent =
    (prefs.voice ? "Speech requested" : "Voice off") +
    " · " +
    (prefs.haptic
      ? native || navigator.vibrate
        ? "Left pulse requested"
        : "Vibration unavailable"
      : "Vibration off");
  buzz("left");
  speak(
    hi() ? "बोतल बाईं तरफ़ है।" : "Bottle on the left. Pan the camera left.",
  );
};
function message(text) {
  $("#message").textContent = text;
  speak(text);
}
function endVoice() {
  clearTimeout(timer);
  const r = recognizer;
  recognizer = null;
  if (listening) {
    listening = false;
    r?.abort();
    send("cancel");
  }
  document.body.classList.remove("listening");
  $("#hint").textContent = "Tap to speak";
  $("#mic").setAttribute("aria-label", "Start voice input");
}
window.mantisResult = (id, text, error) => {
  if (!listening || id !== voiceId) return;
  endVoice();
  if (error || !text)
    return message(
      error || "I didn’t catch that. Try again or type an object.",
    );
  $("#name").value = text;
  submit(text);
};
$("#mic").onclick = () => {
  if (listening) return endVoice();
  silence();
  $("#message").textContent = "";
  const id = ++voiceId;
  listening = true;
  document.body.classList.add("listening");
  $("#hint").textContent = "Listening · tap to stop";
  $("#mic").setAttribute("aria-label", "Cancel voice input");
  const finish = (text = "", err = "") => window.mantisResult(id, text, err);
  timer = setTimeout(
    () => finish("", "No speech heard. Tap to retry or type."),
    18000,
  );
  if (native) return send("listen", { id, lang: prefs.lang });
  const Voice = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Voice) {
    finish(
      "",
      "Voice input isn’t available in this browser. Type an object instead.",
    );
    $("#name").focus();
    return;
  }
  try {
    const r = new Voice();
    recognizer = r;
    r.lang = prefs.lang;
    r.interimResults = true;
    r.maxAlternatives = 3;
    r.onresult = (e) => {
      const list = e.results[e.resultIndex];
      if (!listening || id !== voiceId) return;
      const text =
        Array.from(list).find((x) => resolve(x.transcript))?.transcript ||
        list[0].transcript;
      $("#name").value = text;
      if (list.isFinal) finish(text);
    };
    r.onerror = (e) =>
      finish(
        "",
        e.error === "not-allowed"
          ? "Microphone access denied. Type an object or allow access."
          : "Voice input unavailable. Try again or type.",
      );
    r.onend = () => finish();
    r.start();
  } catch {
    finish("", "Voice unavailable. Type an object instead.");
  }
};
function submit(text) {
  endVoice();
  const item = resolve(text);
  if (!item)
    return message(
      "Choose a supported object, such as a bottle, a phone or a chair.",
    );
  if (
    /\b(where (did|is|was)|last seen|last put|remember)\b/i.test(text) ||
    text.includes("कहाँ")
  ) {
    const note = notes.find((n) => resolve(n.thing)?.id === item.id);
    if (note) {
      message(heading(item) + " — " + note.place);
      return;
    }
  }
  begin(item);
}
$("#query").onsubmit = (e) => {
  e.preventDefault();
  submit($("#name").value);
};
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-item]");
  if (!el) return;
  dialog.close();
  begin(catalogue.find((o) => o.id === Number(el.dataset.item)));
});
function modal(title, body) {
  endVoice();
  silence();
  $("#modal").innerHTML = '<h2 id="dialogTitle">' + title + "</h2>" + body;
  dialog.showModal();
}
$("#close").onclick = () => dialog.close();
dialog.onclose = () => {
  $("#modal").replaceChildren();
};
$("#catalogue").onclick = () => {
  modal(
    "Supported objects",
    '<label>Filter objects<input id="filter" type="search" placeholder="Search the list"></label><div id="options" class="chips"></div>',
  );
  const input = $("#filter");
  (input.oninput = () => {
    $("#options").innerHTML =
      catalogue
        .filter((o) =>
          o.words.some((w) => normalize(w).includes(normalize(input.value))),
        )
        .map((o) => chip(o))
        .join("") || "No matches.";
  })();
  input.focus();
};
function guide() {
  modal(
    "How to use Mantis",
    '<ol><li>Stay in a safe spot. Say “Find my phone”, type an object, or choose a shortcut.</li><li>Allow the camera. Slowly pan until you hear a cue. Directions refer to the camera view. A single short pulse means left, two mean right, and a long pulse means centred.</li><li>Save a location note after a match. You decide whether to keep a reference photo. Ask “Where is my phone?” to hear a saved note.</li></ol><p>Detection can be wrong. Mantis cannot judge distance, see all obstacles or guide walking.</p><button id="got">Got it</button>',
  );
  $("#got").onclick = () => dialog.close();
}
$("#help").onclick = $("#guide").onclick = guide;
function showPage(id) {
  all("main>section").forEach((el) => (el.hidden = el.id !== id));
  all("nav a").forEach((a) => {
    if (a.hash === "#" + id) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.body.classList.toggle("scanning", id === "scan");
  scrollTo(0, 0);
}
function route() {
  endVoice();
  silence();
  stop();
  dialog.close();
  search = null;
  paused = false;
  $("#message").textContent = "";
  const id = ["space", "settings"].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : "find";
  showPage(id);
  if (id === "space") renderNotes();
  if (ready) $("#" + id + " h1").focus({ preventScroll: true });
  ready = true;
}
function feedback(title, detail) {
  if ($("#direction").textContent !== title)
    $("#direction").textContent = title;
  if ($("#info").textContent !== detail) $("#info").textContent = detail;
}
const en = {
  left: "Left",
  right: "Right",
  center: "Centred",
  up: "Up",
  down: "Down",
  lost: "Out of view",
};
const hindi = {
  left: "बाईं तरफ़",
  right: "दाईं तरफ़",
  center: "बीच में",
  up: "ऊपर",
  down: "नीचे",
  lost: "दिखाई नहीं दे रहा",
};
const arrows = {
  left: "← ",
  right: "→ ",
  center: "◎ ",
  up: "↑ ",
  down: "↓ ",
  lost: "",
};
function cue(dir, first) {
  const word = (hi() ? hindi : en)[dir];
  const item = heading(search);
  if (prefs.brief && !first) return word;
  if (dir === "lost")
    return hi()
      ? item + " अब दिखाई नहीं दे रहा।"
      : item + " is out of view. Pan slowly.";
  return hi()
    ? item + " " + word + " है।"
    : item +
        " " +
        {
          left: "on the left",
          right: "on the right",
          up: "higher in the frame",
          down: "lower in the frame",
          center: "centred",
        }[dir] +
        ".";
}
function changed(event) {
  if (!search || paused) return;
  const { state, direction, first, ms, backend } = event;
  if (state === "error") {
    route();
    message(event.message);
    return;
  }
  $("#pause").disabled = state === "permission";
  if (ms != null && prefs.timing) {
    $("#perf").hidden = false;
    $("#perf").textContent = backend + " · " + ms + " ms / frame";
  }
  if (state === "found") {
    const label = (hi() ? hindi : en)[direction];
    feedback(
      arrows[direction] + label,
      heading(search) +
        " · " +
        Math.round(event.box.score * 100) +
        "% model confidence",
    );
    lastFound = Date.now();
    $("#save").hidden = false;
    lastCue = cue(direction, first);
    if (first || previous !== direction) {
      clearTimeout(voiceTimer);
      const announce = () => {
        if (search && !paused && previous === direction) {
          speak(lastCue);
          buzz(direction);
          lastSpoken = Date.now();
        }
      };
      previous = direction;
      if (first || Date.now() - lastSpoken > 1150) announce();
      else voiceTimer = setTimeout(announce, 1150 - (Date.now() - lastSpoken));
    }
    if (prefs.remember && !remembered) {
      remembered = true;
      seen = [
        { name: search.name, at: lastFound },
        ...seen.filter((x) => x.name !== search.name),
      ].slice(0, 24);
      lastSeenSaved = store("history", seen);
    }
    return;
  }
  if (state === "uncertain") {
    clearTimeout(voiceTimer);
    previous = null;
    $("#save").hidden = true;
    return;
  }
  $("#save").hidden = true;
  const copy = {
    permission: ["Camera access", "Allow the camera to start finding objects."],
    loading: [
      "Preparing vision",
      native
        ? "Starting the on-device detector."
        : "The first model download can take a moment.",
    ],
    searching: ["Searching", "Pan the camera slowly."],
    checking: ["Checking", "Keep the camera steady."],
    lost: [(hi() ? hindi : en).lost, "Pan the camera slowly."],
  }[state];
  if (copy) feedback(...copy);
  if (state === "lost" || state === "checking") {
    previous = "";
    clearTimeout(voiceTimer);
    if (state === "lost") {
      buzz("lost");
      speak(cue("lost"));
    }
  }
  lastCue =
    state === "lost"
      ? cue("lost")
      : hi()
        ? "कैमरे को धीरे घुमाएँ।"
        : "Searching. Pan the camera slowly.";
}
function begin(item) {
  endVoice();
  silence();
  search = item;
  paused = false;
  previous = "";
  remembered = false;
  lastFound = null;
  $("#name").value = heading(item);
  $("#target").textContent = heading(item);
  $("#pause").textContent = "Pause";
  $("#perf").hidden = $("#save").hidden = true;
  showPage("scan");
  $("#stop").focus();
  start(item, prefs.mode, changed);
  lastCue = hi()
    ? heading(item) + " खोज रहे हैं।"
    : "Finding your " + item.name + ".";
  speak(lastCue);
}
$("#pause").onclick = () => {
  if (paused) return begin(search);
  paused = true;
  silence();
  stop();
  $("#pause").textContent = "Resume";
  $("#save").hidden = true;
  feedback("Paused", "Camera off");
  lastCue = hi() ? "कैमरा बंद है।" : "Paused. Camera off.";
  speak(lastCue);
};
$("#repeat").onclick = () => speak(lastCue);
$("#stop").onclick = route;
window.mantisBack = () => {
  if (dialog.open) dialog.close();
  else if (listening) endVoice();
  else if (search) route();
  else if ($("#find").hidden) location.replace("#find");
  else return false;
  return true;
};
window.mantisBackground = () => {
  endVoice();
  silence();
  if (search) route();
};
addEventListener("pagehide", window.mantisBackground);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) window.mantisBackground();
});
addEventListener("hashchange", route);
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !dialog.open) window.mantisBack();
});
function photo(src) {
  return /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(src || "")
    ? '<img id="thumb" alt="Saved reference photo" src="' + src + '">'
    : "";
}
function editNote(old = {}, image = "") {
  const src = image || old.image;
  modal(
    old.id ? "Edit note" : "Remember a place",
    '<form id="note"><label>Object<input required maxlength="60" name="thing" value="' +
      safe(old.thing) +
      '"></label><label>Where did you leave it?<input required maxlength="180" name="place" placeholder="Desk, top drawer" value="' +
      safe(old.place) +
      '"></label>' +
      (src
        ? photo(src) +
          '<label class="check"><input type="checkbox" name="include" ' +
          (old.image ? "checked" : "") +
          ">Keep this reference photo</label>"
        : "") +
      "<button>Save note</button><output></output></form>",
  );
  const form = $("#note");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(form),
      thing = data.get("thing").trim(),
      place = data.get("place").trim();
    if (!thing || !place) {
      form.querySelector("output").textContent =
        "Enter both the object and location.";
      return;
    }
    form.querySelector("button").disabled = true;
    try {
      await saveNote({
        id: old.id,
        thing,
        place,
        image: data.has("include") ? src : "",
      });
      notes = await loadNotes();
      dialog.close();
      if (location.hash !== "#space") location.hash = "space";
      else renderNotes();
    } catch {
      form.querySelector("output").textContent =
        "Couldn’t save. Check local storage or remove the photo.";
      form.querySelector("button").disabled = false;
    }
  };
}
function confirmRemoval(title, fn) {
  modal(
    title,
    '<div class="chips"><button id="keep" class="outline">Cancel</button><button id="remove">Delete</button></div><output></output>',
  );
  $("#keep").onclick = () => dialog.close();
  $("#remove").onclick = async () => {
    try {
      await fn();
      renderNotes();
      dialog.close();
    } catch {
      $("#modal output").textContent = "Could not update local storage.";
    }
  };
  $("#keep").focus();
}
function renderNotes() {
  $("#notes").innerHTML =
    notes
      .map((n, i) => {
        const item = resolve(n.thing);
        return (
          "<article>" +
          photo(n.image).replace('id="thumb"', "") +
          "<h3>" +
          safe(n.thing) +
          "</h3><p>" +
          safe(n.place) +
          "</p><small>" +
          safe(n.updated ? new Date(n.updated).toLocaleString() : n.date) +
          '</small><div class="chips">' +
          (item
            ? '<button data-item="' + item.id + '">Scan again</button>'
            : "") +
          '<button class="outline" data-edit="' +
          i +
          '">Edit</button><button class="link" data-delete="' +
          i +
          '">Delete</button></div></article>'
        );
      })
      .join("") ||
    '<div class="empty">Add a note like “Headphones · top drawer”. You can also save a reference photo after a camera match.</div>';
  all("[data-edit]").forEach(
    (b) => (b.onclick = () => editNote(notes[b.dataset.edit])),
  );
  all("[data-delete]").forEach(
    (b) =>
      (b.onclick = () =>
        confirmRemoval("Delete this note?", async () => {
          await removeNote(notes[b.dataset.delete].id);
          notes = await loadNotes();
        })),
  );
  $("#history").innerHTML =
    (lastSeenSaved
      ? ""
      : "<p>Storage unavailable. Recent sightings may disappear.</p>") +
    seen
      .map((n) => {
        const item = resolve(n.name);
        return (
          '<div class="row"><div><strong>' +
          safe(n.name) +
          "</strong><time>" +
          new Date(n.at).toLocaleString() +
          "</time></div>" +
          (item
            ? '<button class="outline" data-item="' +
              item.id +
              '">Find</button>'
            : "") +
          "</div>"
        );
      })
      .join("") +
    (seen.length
      ? ""
      : "<p>" +
        (prefs.remember
          ? "No confirmed sightings yet."
          : "History is off. Enable Save last seen in Settings.") +
        "</p>");
  $("#clear").hidden = !seen.length;
}
$("#clear").onclick = () =>
  confirmRemoval("Clear saved sightings?", () => {
    if (!store("history", [])) throw Error();
    seen = [];
    lastSeenSaved = true;
  });
$("#add").onclick = () => editNote();
$("#save").onclick = async () => {
  if (!search || !lastFound) return;
  const target = search;
  $("#save").disabled = true;
  const image = await snapshot().catch(() => "");
  $("#save").disabled = false;
  if (target !== search || paused) return;
  route();
  editNote({ thing: target.name }, image);
};
$("#name").oninput = (e) => {
  const item = resolve(e.target.value);
  const n = item && notes.find((n) => resolve(n.thing)?.id === item.id);
  $("#suggestion").textContent = n ? "Saved note · " + n.place : "";
};
if (!native && "serviceWorker" in navigator) {
  const button = $("#offline");
  button.hidden = false;
  navigator.serviceWorker
    .getRegistration()
    .then((r) => {
      if (r?.active) button.textContent = "Refresh offline copy";
    })
    .catch(() => {});
  button.onclick = async () => {
    button.disabled = true;
    const status = $("#download");
    status.textContent = "Saving the app and CPU model…";
    try {
      const reg = await navigator.serviceWorker.register("./sw.js");
      await reg.update();
      if (reg.installing)
        await new Promise((ok, no) => {
          const worker = reg.installing;
          worker.onstatechange = () => {
            if (worker.state === "redundant") no();
            else if (["installed", "activated"].includes(worker.state)) ok();
          };
        });
      await navigator.serviceWorker.ready;
      status.textContent = reg.waiting
        ? "Update saved. Close all Mantis tabs and reopen to apply it."
        : "Saved for offline detection. Speech recognition may still need a network.";
      button.textContent = "Refresh offline copy";
    } catch {
      status.textContent =
        "Offline copy unavailable. Check storage and your connection.";
    } finally {
      button.disabled = false;
    }
  };
}
sync();
route();
loadNotes()
  .then((items) => {
    notes = items;
    if (!$("#space").hidden) renderNotes();
  })
  .catch(() =>
    message("Notes unavailable. Allow local storage to save locations."),
  );
