import "@fontsource/big-shoulders-display/latin-700";
import "@fontsource/big-shoulders-display/latin-800";
import "@fontsource/big-shoulders-display/latin-900";
import "@fontsource/barlow-condensed/latin-500";
import "@fontsource/barlow-condensed/latin-600";
import "@fontsource/barlow-condensed/latin-700";
import "@fontsource/source-serif-4/latin-400";
import "@fontsource/source-serif-4/latin-600";
import "./styles.css";
import { Game } from "./game/game.js";

function showBootError(err) {
  console.error(err);
  const loader = document.getElementById("loader");
  if (!loader) return;
  loader.classList.remove("is-gone");
  loader.classList.add("is-error");
  const note = loader.querySelector(".loader-note");
  if (note) {
    note.textContent = "The burners will not light. This game needs WebGL 2 and a current browser.";
    note.title = String(err && err.message ? err.message : err);
  }
  document.body.dataset.mode = "error";
}

function boot() {
  if (!window.WebGL2RenderingContext) {
    showBootError(new Error("WebGL 2 is not available in this browser"));
    return;
  }
  let game;
  try {
    game = new Game();
  } catch (err) {
    showBootError(err);
    return;
  }
  window.__rootborne = game;
  document.body.dataset.mode = "title";

  let autostart = false;
  try {
    autostart = sessionStorage.getItem("rootborne-autostart") === "1";
    if (autostart) sessionStorage.removeItem("rootborne-autostart");
  } catch (_) {
    autostart = false;
  }
  if (autostart) {
    window.setTimeout(() => {
      try {
        game.beginVoyage();
      } catch (err) {
        showBootError(err);
      }
    }, 280);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
