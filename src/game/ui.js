const $ = (id) => document.getElementById(id);

const RES_KEYS = ["scrap", "supplies", "fuel", "crew"];

const ROMAN = { 1: "I", 2: "II", 3: "III" };

const PRICE = (cost) => {
  const parts = [];
  if (cost.scrap) parts.push(`${cost.scrap} scrap`);
  if (cost.supplies) parts.push(`${cost.supplies} supplies`);
  if (cost.fuel) parts.push(`${cost.fuel} fuel`);
  return parts.join(" · ");
};

function fmt(n) {
  return Math.round(n).toLocaleString("en-US");
}

export class UI {
  constructor() {
    this.handlers = {};
    this.touch = false;
    this.lastRes = {};
    this.modalCloseable = true;
    this.modalOpen = false;
    this.toastTimer = null;
    this.bannerTimer = null;
    this._cache = new Map();
    this.floatLayer = $("float-layer");
    this.hudRoot = document.querySelector(".hud");
    this.callouts = [];
    this.logList = $("log-list");
    this.modalRoot = $("modal-root");
    this.modalCard = $("modal-card");
    this.modalBody = $("modal-body");
    this.modalClose = $("modal-close");
    this.toastEl = $("toast");
    this.bannerEl = $("encounter-banner");
    this.cacheEls();
    this.wire();
  }

  cacheEls() {
    const ids = [
      "brand-sub", "rival-plate", "rival-numeral", "rival-name", "rival-state", "rival-hull-bar", "rival-hull-num",
      "rival-garrison-bar", "rival-garrison-num", "rival-dist", "objective-line", "district-count",
      "res-scrap", "res-supplies", "res-fuel", "res-crew", "hull-bar", "hull-num", "ground-bar", "ground-num",
      "stability-text", "lift-val", "weight-val", "alt-val", "altitude-note", "alt-marker", "alt-marker-val",
      "log-panel", "boarding-panel", "boarding-target", "boarding-support", "board-party-num", "board-party-bar",
      "board-militia-num", "board-militia-bar", "boarding-note", "context-hint",
      "act-cannons", "act-cannons-label", "act-cannons-sub", "act-balloon", "act-balloon-sub",
      "act-zeppelin", "act-zeppelin-sub", "act-grapple", "act-grapple-label", "act-grapple-sub",
      "act-board", "act-board-label", "act-board-sub", "act-repair", "act-ground", "act-crew",
      "btn-start", "btn-how-title", "btn-help", "btn-sound", "btn-pause", "btn-continue",
      "coach", "coach-step", "coach-text", "coach-skip",
      "boarding-tag", "board-party-label", "board-militia-label", "wind-arrow", "wind-label",
    ];
    this.el = {};
    for (const id of ids) this.el[id] = $(id);
    this.actionEls = {
      cannons: this.el["act-cannons"],
      balloon: this.el["act-balloon"],
      zeppelin: this.el["act-zeppelin"],
      grapple: this.el["act-grapple"],
      board: this.el["act-board"],
    };
  }

  bind(handlers) {
    this.handlers = handlers;
  }

  wire() {
    this.el["btn-start"].addEventListener("click", () => this.handlers.start?.());
    this.el["btn-continue"].addEventListener("click", () => this.handlers.continue?.());
    this.el["btn-pause"].addEventListener("click", () => this.handlers.pause?.());
    this.el["coach-skip"].addEventListener("click", () => this.handlers.coachSkip?.());
    this.el["btn-how-title"].addEventListener("click", () => this.openHelp());
    this.el["btn-help"].addEventListener("click", () => this.openHelp());
    document.querySelectorAll(".work-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.id.replace("act-", "");
        this.handlers.workshop?.(key);
      });
    });
    for (const [key, btn] of Object.entries(this.actionEls)) {
      btn.addEventListener("click", () => this.handlers.action?.(key));
      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    }
    document.querySelectorAll("#board-zones [data-zone]").forEach((btn) => {
      btn.addEventListener("click", () => this.handlers.zone?.(Number(btn.dataset.zone)));
      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    });
    $("btn-sound").addEventListener("click", () => this.handlers.sound?.());
    this.modalClose.addEventListener("click", () => this.closeModal());
    this.modalRoot.querySelector(".modal-backdrop").addEventListener("click", () => {
      if (this.modalCloseable) this.closeModal();
    });
    this.modalBody.addEventListener("click", (e) => {
      const actionEl = e.target.closest("[data-action]");
      if (actionEl) {
        const action = actionEl.dataset.action;
        if (action === "close") this.closeModal();
        else this.handlers.modalAction?.(action, actionEl);
      }
    });
    document.querySelectorAll(".touch-controls [data-hold]").forEach((btn) => {
      const code = btn.dataset.hold;
      const down = (e) => {
        e.preventDefault();
        btn.classList.add("is-held");
        this.handlers.hold?.(code, true);
      };
      const up = (e) => {
        e.preventDefault();
        btn.classList.remove("is-held");
        this.handlers.hold?.(code, false);
      };
      btn.addEventListener("pointerdown", down);
      btn.addEventListener("pointerup", up);
      btn.addEventListener("pointercancel", up);
      btn.addEventListener("pointerleave", up);
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.modalOpen && this.modalCloseable) this.closeModal();
    });
  }

  setMode(mode) {
    document.body.dataset.mode = mode;
  }

  setContinue(text) {
    const btn = this.el["btn-continue"];
    if (!btn) return;
    if (text) {
      btn.hidden = false;
      if (btn.textContent !== text) btn.textContent = text;
    } else {
      btn.hidden = true;
    }
  }

  setStartLabel(text) {
    const el = document.getElementById("btn-start-label");
    if (el && el.textContent !== text) el.textContent = text;
  }

  hideLoader() {
    const loader = $("loader");
    if (loader) loader.classList.add("is-gone");
    window.setTimeout(() => loader?.remove(), 900);
  }

  setText(id, value) {
    const el = this.el[id];
    if (!el) return;
    if (this._cache.get(id) === value) return;
    this._cache.set(id, value);
    el.textContent = value;
  }

  pulseResource(key) {
    const cell = document.querySelector(`.res-cell[data-res="${key}"]`);
    if (!cell) return;
    cell.classList.remove("is-bumped");
    void cell.offsetWidth;
    cell.classList.add("is-bumped");
  }

  update(view) {
    // free flight over the finished skyline hides the rival plate (it has no live target)
    if (this.hudRoot) {
      const sky = view.skyline ? "1" : "0";
      if (this.hudRoot.dataset.skyline !== sky) this.hudRoot.dataset.skyline = sky;
    }
    this.touch = !!view.touch;
    // resources
    for (const k of RES_KEYS) {
      const v = fmt(view.resources[k]);
      if (this.lastRes[k] !== undefined && this.lastRes[k] !== view.resources[k]) this.pulseResource(k);
      this.lastRes[k] = view.resources[k];
      this.setText(`res-${k}`, v);
    }
    this.setText("brand-sub", `Harrow Lane · ${view.districts} ${view.districts === 1 ? "district" : "districts"}`);
    this.setText("district-count", `${view.districts} ${view.districts === 1 ? "district" : "districts"}`);

    // player status
    const hullPct = Math.max(0, Math.min(1, view.hull / view.maxHull));
    const groundPct = Math.max(0, Math.min(1, view.foundation / 100));
    this.el["hull-bar"].style.width = `${hullPct * 100}%`;
    this.el["ground-bar"].style.width = `${groundPct * 100}%`;
    this.setText("hull-num", `${Math.ceil(view.hull)} / ${view.maxHull}`);
    this.setText("ground-num", `${Math.round(view.foundation)}%`);
    this.el["ground-bar"].parentElement.classList.toggle("is-low", view.foundation < 40);
    this.el["ground-bar"].parentElement.classList.toggle("is-critical", view.foundation < 20);
    this.el["hull-bar"].parentElement.classList.toggle("is-low", hullPct < 0.32);
    this.setText("lift-val", `${Math.round(view.lift)} t`);
    this.setText("weight-val", `${Math.round(view.weight)} t`);
    this.setText("alt-val", `${view.altitude.toFixed(1)} m`);
    const stabilityHtml = `<i class="dot"></i>${view.stability}`;
    if (this._cache.get("stability-text") !== stabilityHtml) {
      this._cache.set("stability-text", stabilityHtml);
      this.el["stability-text"].innerHTML = stabilityHtml;
      this.el["stability-text"].dataset.level = view.stabilityLevel;
    }
    this.setText("altitude-note", view.altitudeNote);
    this.el["altitude-note"].dataset.tone = view.inFlak ? "danger" : view.foundation < 40 ? "warn" : "ok";

    // altitude gauge mapping 10..36
    const altClamp = Math.max(10, Math.min(36, view.altitude));
    const markerPct = ((36 - altClamp) / 26) * 100;
    this.el["alt-marker"].style.top = `${markerPct}%`;
    this.setText("alt-marker-val", view.altitude.toFixed(1));
    this.el["alt-marker"].classList.toggle("is-danger", view.inFlak);
    this.el["alt-marker"].classList.toggle("is-boost", view.boosting);

    // rival plate
    if (view.rival) {
      const r = view.rival;
      this.setText("rival-numeral", `Encounter ${ROMAN[r.index + 1] || r.index + 1}`);
      this.setText("rival-name", r.name);
      this.setText("rival-state", r.stateLabel);
      const chip = this.el["rival-state"];
      if (this._cache.get("chipTone") !== r.stateTone) {
        this._cache.set("chipTone", r.stateTone);
        chip.dataset.tone = r.stateTone;
      }
      this.el["rival-hull-bar"].style.width = `${Math.max(0, Math.min(1, r.hull / r.maxHull)) * 100}%`;
      this.el["rival-garrison-bar"].style.width = `${Math.max(0, Math.min(1, r.militia / r.militiaMax)) * 100}%`;
      this.setText("rival-hull-num", fmt(r.hull));
      this.setText("rival-garrison-num", fmt(r.militia));
      this.setText("rival-dist", `${Math.round(r.distance)}`);
      this.setText("objective-line", r.objective);
      this.el["rival-plate"].classList.toggle("is-crippled", r.crippled);
    }

    // wind readout on the altitude gauge
    if (view.wind) {
      this.setText("wind-label", view.wind.label);
      const deg = view.wind.deg.toFixed(0);
      if (this._cache.get("windDeg") !== deg) {
        this._cache.set("windDeg", deg);
        this.el["wind-arrow"].style.transform = `rotate(${deg}deg)`;
      }
    }

    // actions
    for (const [key, a] of Object.entries(view.actions)) {
      const btn = this.actionEls[key];
      if (!btn) continue;
      const labelEl = btn.querySelector(".action-copy strong");
      const subEl = btn.querySelector(".action-copy small");
      const cdEl = btn.querySelector(".action-cd");
      if (labelEl.textContent !== a.label) labelEl.textContent = a.label;
      if (subEl.textContent !== a.sub) subEl.textContent = a.sub;
      btn.classList.toggle("is-ready", !!a.ready);
      btn.classList.toggle("is-off", !a.ready);
      btn.classList.toggle("is-cooling", a.cd > 0.02);
      btn.setAttribute("aria-disabled", a.ready ? "false" : "true");
      btn.style.setProperty("--cd", `${Math.max(0, Math.min(1, a.cd)) * 100}%`);
      if (cdEl) cdEl.style.width = `${Math.max(0, Math.min(1, a.cd)) * 100}%`;
    }
    for (const [key, w] of Object.entries(view.workshop)) {
      const btn = this.el[`act-${key}`];
      if (!btn) continue;
      btn.classList.toggle("is-ready", !!w.ready);
      btn.classList.toggle("is-off", !w.ready);
      btn.setAttribute("aria-disabled", w.ready ? "false" : "true");
      btn.title = w.title || "";
    }

    // boarding panel (shared by boarding clashes and deck defense)
    const b = view.boarding;
    const d = view.defend;
    const boardPanel = this.el["boarding-panel"];
    boardPanel.classList.toggle("is-visible", !!(b || d));
    if (b || d) {
      boardPanel.dataset.kind = d ? "defend" : "board";
      this.setText("boarding-tag", d ? "Deck defense" : "Boarding action");
      this.setText("board-party-label", d ? "Home guard" : "Your party");
      this.setText("board-militia-label", d ? "Raiders" : "Militia");
      if (d) {
        boardPanel.classList.remove("is-deploy");
        this.setText("boarding-target", d.target);
        this.setText("boarding-support", d.supportText);
        this.setText("board-party-num", fmt(d.guard));
        this.setText("board-militia-num", fmt(d.raiders));
        this.el["board-party-bar"].style.width = `${Math.max(0, Math.min(1, d.guard / d.guardMax)) * 100}%`;
        this.el["board-militia-bar"].style.width = `${Math.max(0, Math.min(1, d.raiders / d.raidersMax)) * 100}%`;
        const dNote = d.note || "";
        if (this._cache.get("boardNote") !== dNote) {
          this._cache.set("boardNote", dNote);
          this.el["boarding-note"].innerHTML = dNote;
        }
      } else {
        boardPanel.classList.toggle("is-deploy", !!b.deploy);
        if (this._cache.get("boardZone") !== b.zone) {
          this._cache.set("boardZone", b.zone);
          boardPanel.dataset.zone = b.zone >= 0 ? String(b.zone) : "";
        }
        this.setText("boarding-target", b.target);
        this.setText("boarding-support", b.deploy ? `${b.figures} boarders ready` : b.supportText);
        this.setText("board-party-num", fmt(b.party));
        this.setText("board-militia-num", fmt(b.militia));
        this.el["board-party-bar"].style.width = `${Math.max(0, Math.min(1, b.party / b.partyMax)) * 100}%`;
        this.el["board-militia-bar"].style.width = `${Math.max(0, Math.min(1, b.militia / b.militiaMax)) * 100}%`;
        const note = b.note || "";
        if (this._cache.get("boardNote") !== note) {
          this._cache.set("boardNote", note);
          this.el["boarding-note"].innerHTML = note;
        }
      }
    }

    // contextual hint
    const hint = view.hint || "";
    if (this._cache.get("hint") !== hint) {
      this._cache.set("hint", hint);
      this.el["context-hint"].innerHTML = hint;
      this.el["context-hint"].classList.toggle("is-visible", !!hint);
    }

    // first-run coach plate
    const coach = view.coach;
    const coachEl = this.el["coach"];
    if (coach && coach.text) {
      if (coachEl.hidden) coachEl.hidden = false;
      this.setText("coach-step", `${coach.step} / ${coach.total}`);
      const ct = this.el["coach-text"];
      if (this._cache.get("coachText") !== coach.text) {
        this._cache.set("coachText", coach.text);
        ct.innerHTML = coach.text;
      }
    } else if (!coachEl.hidden) {
      coachEl.hidden = true;
    }

    this.updateCallouts();
  }

  showBanner({ numeral, name, flavor, hostile }) {
    $("banner-numeral").textContent = `Encounter ${numeral}`;
    $("banner-name").textContent = name;
    $("banner-flavor").textContent = flavor;
    $("banner-hostile").textContent = hostile || "Hostile block inbound";
    this.bannerEl.classList.remove("is-showing");
    void this.bannerEl.offsetWidth;
    this.bannerEl.classList.add("is-showing");
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.bannerEl.classList.remove("is-showing"), 3900);
  }

  hideBanner() {
    this.bannerEl.classList.remove("is-showing");
  }

  toast(text, tone = "info") {
    this.toastEl.textContent = text;
    this.toastEl.dataset.tone = tone;
    this.toastEl.classList.remove("is-showing");
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add("is-showing");
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove("is-showing"), 2400);
  }

  log(text, tone = "info") {
    if (!this.logList) return;
    const li = document.createElement("li");
    li.className = `log-entry log-${tone}`;
    const dot = document.createElement("i");
    dot.className = "log-dot";
    const span = document.createElement("span");
    span.textContent = text;
    li.append(dot, span);
    this.logList.prepend(li);
    while (this.logList.children.length > 5) this.logList.lastElementChild.remove();
  }

  spawnFloat(x, y, text, cls = "float-dmg", { dx = 0, dy = -34 } = {}) {
    const el = document.createElement("span");
    el.className = `float-text ${cls}`;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty("--dx", `${dx}px`);
    el.style.setProperty("--dy", `${dy}px`);
    this.floatLayer.appendChild(el);
    window.setTimeout(() => el.remove(), 1200);
  }

  // Grapeshot count plate shown at the moment the volley lands on deck.
  // The frame loop moves it (not CSS animation), so it still shows on slow or software renderers.
  spawnVolley(x, y, kills, label = "militia") {
    // one count plate at a time: a new volley replaces the last one
    for (const c of this.callouts) c.el.remove();
    this.callouts.length = 0;
    const el = document.createElement("span");
    el.className = "float-callout";
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const tag = document.createElement("span");
    tag.className = "callout-tag";
    tag.textContent = "Grapeshot";
    const num = document.createElement("span");
    num.className = "callout-num";
    num.textContent = `−${kills} ${label}`;
    el.append(tag, num);
    this.floatLayer.appendChild(el);
    this.callouts.push({ el, t0: 0 });
  }

  updateCallouts() {
    if (!this.callouts.length) return;
    const now = performance.now();
    const LIFE = 1750;
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      if (!c.t0) c.t0 = now;
      const k = (now - c.t0) / LIFE;
      if (k >= 1) {
        c.el.remove();
        this.callouts.splice(i, 1);
        continue;
      }
      // pop in, hold while drifting up, then fade
      let scale;
      let dy;
      let op = 1;
      if (k < 0.1) {
        const u = k / 0.1;
        scale = 1.12 - 0.4 * (1 - u) * (1 - u);
        dy = -6 * u;
      } else if (k < 0.18) {
        const u = (k - 0.1) / 0.08;
        scale = 1.12 - 0.12 * u;
        dy = -6 + 6 * u;
      } else if (k < 0.72) {
        const u = (k - 0.18) / 0.54;
        scale = 1;
        dy = -12 * u;
      } else {
        const u = (k - 0.72) / 0.28;
        scale = 1 - 0.05 * u;
        dy = -12 - 16 * u;
        op = 1 - u;
      }
      c.el.style.opacity = op.toFixed(3);
      c.el.style.transform = `translate(-50%, calc(-50% + ${dy.toFixed(1)}px)) scale(${scale.toFixed(3)})`;
    }
  }

  /* ---------- modals ---------- */

  showModal(html, { closable = true, className = "", onMount = null } = {}) {
    this.modalCloseable = closable;
    this.modalOpen = true;
    this.modalRoot.hidden = false;
    this.modalCard.className = `modal-card ${className}`;
    this.modalBody.innerHTML = html;
    this.modalClose.style.display = closable ? "" : "none";
    requestAnimationFrame(() => this.modalRoot.classList.add("is-open"));
    if (onMount) onMount(this.modalBody, this);
    const focusEl = this.modalBody.querySelector("[data-autofocus]") || this.modalClose;
    window.setTimeout(() => focusEl?.focus?.({ preventScroll: true }), 40);
    this.handlers.modalOpen?.();
  }

  closeModal(notify = true) {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.modalRoot.classList.remove("is-open");
    window.setTimeout(() => {
      if (!this.modalOpen) this.modalRoot.hidden = true;
    }, 220);
    if (notify) this.handlers.modalClose?.();
  }

  openHelp() {
    const T = !!this.touch;
    const html = `
      <div class="modal-head">
        <span class="modal-eyebrow">Flight manual · Harrow Lane Expedition Co.</span>
        <h2 id="modal-title">How to run a neighborhood</h2>
        <p class="modal-lede">You have a street, a zeppelin, and a grudge. Bring rival blocks alongside, take them apart, and bolt their ground onto yours.</p>
      </div>
      <div class="manual-grid">
        <article class="manual-step">
          <span class="step-no">1</span>
          <h3>Close in</h3>
          <p>${
            T
              ? "Fly with the pad and change height with <strong>Climb</strong> and <strong>Drop</strong>. Drag the sky to look around."
              : "Fly with <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or the arrow keys. Hold <kbd>Space</kbd> to climb on the burner, <kbd>Shift</kbd> to drop. Drag to look around, scroll to zoom."
          }</p>
          <p>Guns reach <strong>48 m</strong>. Grappling hooks reach <strong>34 m</strong>.</p>
          <p>Wind pushes both blocks. A <strong>cloud bank</strong> hides the rival from your guns, and hides you from theirs. Move into clear air to fire again.</p>
        </article>
        <article class="manual-step">
          <span class="step-no">2</span>
          <h3>Take the block</h3>
          <p>${
            T
              ? "Tap <strong>Broadside</strong> or the rival block to fire. Send fire balloons and war zeppelins to wear down its hull and garrison."
              : "Press <kbd>F</kbd> or click the rival block for a broadside. Send fire balloons <kbd>1</kbd> and war zeppelins <kbd>2</kbd> to wear down its hull and garrison."
          }</p>
          <p>${
            T
              ? "At 34 m tap <strong>Grapple</strong>. Once alongside, tap <strong>Board</strong> to send your crew across. Pick where they land — tap a glowing zone on their deck or a zone button."
              : "At 34 m press <kbd>R</kbd> to grapple. Once alongside, press <kbd>B</kbd> to send your crew across. Pick where they land — click a glowing zone on their deck or press <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd>."
          }</p>
          <p><strong>Zeppelin lines</strong> makes militia hit softer and silences their guns. <strong>High street</strong> makes your boarders hit harder. <strong>Gun deck</strong> makes grapeshot kill more. More crew means more boarders in the fight. ${
            T ? "During the clash, tap <strong>Grapeshot</strong> to rake their line." : "During the clash, <kbd>F</kbd> rakes their line with grapeshot."
          }</p>
          <p>Each rival has a signature move. <strong>Bramble</strong> walks a kettle barrage across your deck — keep moving. <strong>Cinder</strong> drops fire pots that burn ground — dodge them. <strong>Gilded</strong> marines cut your hooks — ${
            T ? "grapeshot them" : "fire at them"
          } or board fast.</p>
          <p>Rivals also swing boarding parties onto <strong>your</strong> deck. Your home guard holds the line; ${
            T ? "tap <strong>Grapeshot</strong>" : "press <kbd>F</kbd>"
          } to rake the raiders. If the raiders win, they loot scrap and fire the lawn.</p>
        </article>
        <article class="manual-step">
          <span class="step-no">3</span>
          <h3>Grow the block</h3>
          <p>Win and the conquered island is towed home as a new district. More ground means more weight — so you drift lower into <strong>ground flak</strong>.</p>
          <p>Flak chips your supporting ground. Lost ground makes you lighter, so you rise naturally. At 0% ground the island breaks apart. Rebuild ground in the workshop, or climb clear.</p>
          <p>After each win, pick one free <strong>fitting</strong> for the next block. Fittings last for the rest of the voyage.</p>
        </article>
      </div>
      <div class="manual-strip">
        ${
          T
            ? `<div><span>Workshop</span><strong>Patch hull · Rebuild ground · Recruit crew buttons above the action dock</strong></div>
        <div><span>Sound & menu</span><strong>Pause button: sound, camera, reduced motion, pause and this manual</strong></div>`
            : `<div><span>Workshop</span><strong><kbd>C</kbd> patch hull · <kbd>V</kbd> rebuild ground · <kbd>X</kbd> recruit crew</strong></div>
        <div><span>Sound & menu</span><strong><kbd>M</kbd> mute · <kbd>P</kbd> or <kbd>Esc</kbd> pause · <kbd>Esc</kbd> close this manual</strong></div>`
        }
      </div>
      <div class="modal-actions">
        <button class="btn btn-primary" type="button" data-action="close" data-autofocus>Back to the sky</button>
      </div>
    `;
    this.showModal(html, { closable: true, className: "modal-help" });
  }

  openPause({ options, camLabel, inSkyline, hard, touch }, handlers) {
    const html = `
      <div class="modal-head">
        <span class="modal-eyebrow">Voyage paused${hard ? " · hard voyage" : ""}</span>
        <h2 id="modal-title">Hold the line</h2>
        <p class="modal-lede">The fight waits while this is open. Change a setting, read the manual, or get back to the deck.</p>
      </div>
      <div class="pause-options">
        <button class="pause-row" type="button" data-opt="mute"><span>Sound</span><strong data-val="mute">${options.mute ? "Muted" : "On"}</strong></button>
        <button class="pause-row" type="button" data-opt="cam"><span>Camera speed</span><strong data-val="cam">${camLabel}</strong></button>
        <button class="pause-row" type="button" data-opt="motion"><span>Reduced motion</span><strong data-val="motion">${options.reducedMotion ? "On" : "Off"}</strong></button>
      </div>
      <div class="pause-controls">
        ${
          touch
            ? `<span><kbd>Pad</kbd> fly</span>
        <span><kbd>Climb</kbd> / <kbd>Drop</kbd> altitude</span>
        <span><kbd>Grapeshot</kbd> or <kbd>Broadside</kbd></span>
        <span><kbd>Grapple</kbd> · <kbd>Board</kbd></span>
        <span>Workshop buttons patch, rebuild and recruit</span>`
            : `<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> fly</span>
        <span><kbd>Space</kbd> / <kbd>Shift</kbd> climb or drop</span>
        <span><kbd>F</kbd> broadside or grapeshot</span>
        <span><kbd>R</kbd> grapple</span>
        <span><kbd>B</kbd> board</span>
        <span><kbd>1</kbd> / <kbd>2</kbd> escorts</span>
        <span><kbd>C</kbd><kbd>V</kbd><kbd>X</kbd> workshop</span>
        <span><kbd>M</kbd> mute</span>`
        }
      </div>
      <div class="modal-actions">
        ${inSkyline
          ? `<button class="btn btn-ghost" type="button" data-pause="new">New voyage</button><button class="btn btn-ghost" type="button" data-pause="hard">Harder voyage</button>`
          : `<button class="btn btn-ghost" type="button" data-pause="restart">Restart voyage</button><button class="btn btn-ghost" type="button" data-action="help">How to play</button>`}
        <button class="btn btn-primary" type="button" data-action="close" data-autofocus>Resume</button>
      </div>
    `;
    this.showModal(html, {
      closable: true,
      className: "modal-pause",
      onMount: (body) => {
        body.querySelectorAll("[data-opt]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const next = handlers.toggle?.(btn.dataset.opt);
            if (!next) return;
            body.querySelector('[data-val="mute"]').textContent = next.mute ? "Muted" : "On";
            body.querySelector('[data-val="cam"]').textContent = next.camLabel;
            body.querySelector('[data-val="motion"]').textContent = next.reducedMotion ? "On" : "Off";
          });
        });
        body.querySelectorAll("[data-pause]").forEach((btn) => {
          btn.addEventListener("click", () => {
            if (btn.dataset.pause === "restart") handlers.restart?.();
            else handlers.newVoyage?.(btn.dataset.pause === "hard");
          });
        });
      },
    });
  }

  showVictory({ rival, isFinal, spoils, survivors, districts, maxHull, lift, weight, note, fittingOffer, summary }, handlers = {}) {
    const offer = Array.isArray(fittingOffer) ? fittingOffer : [];
    const html = `
      <div class="modal-head">
        <span class="modal-eyebrow">${isFinal ? "The skyline is yours" : `District ${districts} annexed`}</span>
        <h2 id="modal-title">${isFinal ? "The neighborhood rules the clouds" : `${rival.name} comes home in tow`}</h2>
        <p class="modal-lede">${isFinal ? "Three blocks hang together under one zeppelin. The broken suburbs below are quieter now." : rival.flavor}</p>
      </div>
      <div class="spoil-grid">
        <div class="spoil-card spoil-scrap"><span>Scrap salvaged</span><strong>+${spoils.scrap}</strong></div>
        <div class="spoil-card spoil-supplies"><span>Supplies seized</span><strong>+${spoils.supplies}</strong></div>
        <div class="spoil-card spoil-fuel"><span>Fuel siphoned</span><strong>+${spoils.fuel}</strong></div>
        <div class="spoil-card spoil-crew"><span>Boarders returned</span><strong>+${survivors}</strong></div>
      </div>
      <ul class="bonus-list">
        <li><span>New district</span><strong>District ${districts} annexed · ${districts - 1} of 3 rivals taken</strong></li>
        <li><span>Hull ceiling</span><strong>+30 · patched to ${maxHull}</strong></li>
        <li><span>Lift &amp; weight</span><strong>${Math.round(lift)} t lift · ${Math.round(weight)} t weight</strong></li>
      </ul>
      ${summary ? `<div class="summary-grid" aria-label="Voyage summary">
        <div><span>Time aloft</span><strong>${summary.time}</strong></div>
        <div><span>Militia dropped</span><strong>${summary.militia}</strong></div>
        <div><span>Grapeshot kills</span><strong>${summary.grapeshot}</strong></div>
        <div><span>Crew lost</span><strong>${summary.crewLost}</strong></div>
        <div><span>Raiders beaten</span><strong>${summary.raiders}</strong></div>
        <div><span>Hull at the end</span><strong>${summary.hull}</strong></div>
      </div>` : ""}
      ${offer.length ? `<div class="fitting-pick">
        <p class="fitting-title"><strong>Choose a fitting</strong><span>One free pick for the next block. It lasts for the rest of this voyage.</span></p>
        <div class="fitting-grid">
          ${offer.map((f) => `<button class="fitting-card" type="button" data-fitting="${f.id}"><strong>${f.name}</strong><span>${f.desc}</span><em>Pick this</em></button>`).join("")}
        </div>
      </div>` : ""}
      <p class="modal-warning"><strong>Heads up:</strong> ${note}</p>
      <div class="modal-actions">
        ${isFinal
          ? `<button class="btn btn-ghost" type="button" data-action="hard">Harder voyage</button><button class="btn btn-primary" type="button" data-action="next" data-autofocus>Sail your skyline</button>`
          : `<button class="btn btn-primary" type="button" data-action="next" data-autofocus ${offer.length ? "disabled" : ""}>Sail on</button>`}
      </div>
    `;
    this.showModal(html, {
      closable: false,
      className: `modal-victory ${isFinal ? "modal-final" : ""}`,
      onMount: (body) => {
        const nextBtn = body.querySelector('[data-action="next"]');
        const cards = [...body.querySelectorAll(".fitting-card")];
        let picked = false;
        cards.forEach((card) => {
          card.addEventListener("click", () => {
            if (picked) return;
            const ok = handlers.onPick?.(card.dataset.fitting);
            if (ok === false) return;
            picked = true;
            card.classList.add("is-picked");
            const em = card.querySelector("em");
            if (em) em.textContent = "Fitted";
            cards.forEach((c) => { if (c !== card) c.classList.add("is-locked"); });
            if (nextBtn) {
              nextBtn.disabled = false;
              nextBtn.textContent = "Sail on";
              nextBtn.focus?.({ preventScroll: true });
            }
          });
        });
        nextBtn?.addEventListener("click", () => {
          if (nextBtn.disabled) return;
          this.closeModal(false);
          handlers.onNext?.();
        });
        body.querySelector('[data-action="hard"]')?.addEventListener("click", () => {
          this.closeModal(false);
          handlers.onHard?.();
        });
      },
    });
  }

  showDefeat({ reason, mode, rival, districts, timeText, hull, foundation }, onRetry) {
    const html = `
      <div class="modal-head">
        <span class="modal-eyebrow">Voyage ended</span>
        <h2 id="modal-title">${mode === "ground" ? "The last of the ground gave way" : "Harrow Lane is coming down"}</h2>
        <p class="modal-lede">${reason}</p>
      </div>
      <div class="defeat-grid">
        <div><span>Rival block</span><strong>${rival || "—"}</strong></div>
        <div><span>Districts held</span><strong>${districts} of 3</strong></div>
        <div><span>Time aloft</span><strong>${timeText}</strong></div>
        <div><span>Hull / Ground</span><strong>${Math.ceil(hull)} · ${Math.round(foundation)}%</strong></div>
      </div>
      <p class="modal-warning"><strong>Next time:</strong> Keep an eye on the flak line at 21 m. Lost ground lifts you clear, but it also brings the whole block closer to breaking. ${this.touch ? "Patch hull and rebuild ground early with the workshop buttons." : "Patch early with <kbd>C</kbd> and rebuild ground with <kbd>V</kbd>."}</p>
      <div class="modal-actions">
        <button class="btn btn-primary" type="button" data-action="retry" data-autofocus>Try again</button>
      </div>
    `;
    this.showModal(html, {
      closable: false,
      className: "modal-defeat",
      onMount: (body) => {
        body.querySelector('[data-action="retry"]').addEventListener("click", () => {
          this.closeModal(false);
          onRetry?.();
        });
      },
    });
  }
}
