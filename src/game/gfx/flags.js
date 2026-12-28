import "./panel.css";

const STORE_KEY = "rootborne-gfx-v1";

export const FLAG_DEFS = [
  { id: "sunAlign", phase: "A", label: "Sun alignment", hint: "Match the sun light to the sun disc in the sky" },
  { id: "pmremEnv", phase: "A", label: "Sky environment", hint: "Image-based light from the sky dome (PMREM)" },
  { id: "cloudDeck", phase: "A", label: "Cloud deck", hint: "Scrolling cloud layer below the islands" },
  { id: "aerialFog", phase: "A", label: "Blue aerial fog", hint: "Cool blue distance haze" },
  { id: "triplanarRock", phase: "B", label: "Triplanar rock", hint: "Blend rock texture on all three axes, no UV stretch" },
  { id: "pbrSlots", phase: "B", label: "PBR texture slots", hint: "Load optional /pbr maps; keep old maps when files are missing" },
  { id: "parallaxWindows", phase: "B", label: "Parallax windows", hint: "Room depth behind lit and dark window panes" },
  { id: "swayTrees", phase: "B", label: "Swaying trees", hint: "Wind sway and see-through leaf canopies" },
  { id: "webgpuPipeline", phase: "C", label: "WebGPU pipeline (experimental)", hint: "TSL post: half-res GTAO, HDR bloom, soft DOF, split-tone ACES. Phase B shader patches pause while on" },
  { id: "cableClamp", phase: "C", label: "Cable thickness clamp", hint: "Keep thin rigging cables at least about 1 px wide at a distance" },
];

function loadValues() {
  const out = {};
  for (const f of FLAG_DEFS) out[f.id] = false;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      for (const f of FLAG_DEFS) if (data && data[f.id] === true) out[f.id] = true;
    }
  } catch (_) {}
  return out;
}

function saveValues(values) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(values));
  } catch (_) {}
}

export function createFlags({ caps, onApply }) {
  const values = loadValues();
  const warned = new Set();
  const rows = new Map();
  const tokens = new Map();

  const panel = document.createElement("div");
  panel.className = "gfx-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Graphics debug flags");

  const head = document.createElement("div");
  head.className = "gfx-head";
  const title = document.createElement("strong");
  title.textContent = "Graphics flags";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "gfx-close";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close graphics flags");
  close.addEventListener("click", () => setOpen(false));
  head.append(title, close);
  panel.append(head);

  const capLine = document.createElement("p");
  capLine.className = "gfx-caps" + (caps.webgl2 ? "" : " is-bad");
  capLine.textContent = caps.webgl2 ? "WebGL 2: yes" : "WebGL 2: no — flags locked";
  panel.append(capLine);

  let lastPhase = null;
  for (const f of FLAG_DEFS) {
    if (f.phase !== lastPhase) {
      lastPhase = f.phase;
      const group = document.createElement("p");
      group.className = "gfx-group";
      group.textContent = `Phase ${f.phase}`;
      panel.append(group);
    }
    const row = document.createElement("label");
    row.className = "gfx-row";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = values[f.id];
    box.disabled = !caps.webgl2;
    box.addEventListener("change", () => {
      const want = box.checked;
      if (!apply(f.id, want)) {
        box.checked = values[f.id];
      }
    });
    const text = document.createElement("span");
    text.className = "gfx-text";
    const name = document.createElement("strong");
    name.textContent = f.label;
    const hint = document.createElement("small");
    hint.textContent = f.hint;
    text.append(name, hint);
    row.append(box, text);
    row.title = f.id;
    panel.append(row);
    rows.set(f.id, { row, box });
  }

  const foot = document.createElement("p");
  foot.className = "gfx-foot";
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "gfx-reset";
  reset.textContent = "Reset all";
  reset.addEventListener("click", () => {
    for (const f of FLAG_DEFS) if (values[f.id]) apply(f.id, false);
  });
  const keyHint = document.createElement("span");
  keyHint.textContent = "Press ` to toggle";
  foot.append(reset, keyHint);
  panel.append(foot);

  document.body.append(panel);

  function warnOnce(id, message, err) {
    const tag = `${id}:${message}`;
    if (warned.has(tag)) return;
    warned.add(tag);
    console.warn(`[gfx] flag "${id}" stays off — ${message}`, err || "");
  }

  function syncRow(id) {
    const r = rows.get(id);
    if (!r) return;
    r.box.checked = values[id];
    r.row.classList.toggle("is-on", values[id]);
  }

  function apply(id, on) {
    if (on && !caps.webgl2) {
      warnOnce(id, "WebGL 2 is not available");
      values[id] = false;
      syncRow(id);
      return false;
    }
    const token = (tokens.get(id) || 0) + 1;
    tokens.set(id, token);
    let res;
    try {
      res = onApply(id, on);
    } catch (err) {
      warnOnce(id, "setup failed", err);
      values[id] = false;
      saveValues(values);
      syncRow(id);
      return false;
    }
    if (res === false) {
      values[id] = false;
      syncRow(id);
      return false;
    }
    values[id] = on;
    saveValues(values);
    syncRow(id);
    // Flags with async setup return a promise; revert the flag if it fails
    // and no newer toggle has happened since.
    if (res && typeof res.then === "function") {
      const fail = () => {
        if (tokens.get(id) !== token) return;
        values[id] = false;
        saveValues(values);
        syncRow(id);
        warnOnce(id, "setup failed");
      };
      res.then((ok) => {
        if (ok === false) fail();
      }, fail);
    }
    return true;
  }

  function setOpen(open) {
    panel.hidden = !open;
  }

  function toggle() {
    setOpen(panel.hidden);
  }

  const onKey = (e) => {
    if (e.code !== "Backquote" || e.repeat) return;
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    toggle();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("keydown", onKey, true);

  // apply any saved flags once at startup
  for (const f of FLAG_DEFS) {
    if (!values[f.id]) continue;
    if (!apply(f.id, true)) apply(f.id, false);
  }

  return {
    values,
    caps,
    apply,
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle,
    get isOpen() {
      return !panel.hidden;
    },
    dispose() {
      window.removeEventListener("keydown", onKey, true);
      panel.remove();
    },
  };
}
