// Keep reference photos separate from the small preference and history records.
export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem("mantis-" + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export function store(key, value) {
  try {
    localStorage.setItem("mantis-" + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
let db;
function open() {
  return (db ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("mantis-memory", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("notes", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
async function transaction(method, value) {
  const handle = await open();
  return new Promise((resolve, reject) => {
    const t = handle.transaction(
      "notes",
      method === "getAll" ? "readonly" : "readwrite",
    );
    const s = t.objectStore("notes");
    const request = method === "getAll" ? s.getAll() : s[method](value);
    t.oncomplete = () => resolve(request.result);
    t.onabort = () => reject(t.error);
  });
}
export async function loadNotes() {
  const legacy = read("notes", []);
  if (Array.isArray(legacy) && legacy.length) {
    for (const [i, n] of legacy.entries()) {
      await transaction("put", { ...n, id: "legacy-" + i, updated: 0 });
    }
    store("notes", []);
  }
  return (await transaction("getAll")).sort((a, b) => b.updated - a.updated);
}
export const saveNote = (n) =>
  transaction("put", {
    ...n,
    id: n.id || crypto.randomUUID(),
    updated: Date.now(),
  });
export const removeNote = (id) => transaction("delete", id);
