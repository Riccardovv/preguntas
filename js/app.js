// ============================================================================
// app.js — Orquestación: identidad, pantallas, routing por hash y acciones.
// ============================================================================

import { isFirebaseConfigured } from "./firebase-config.js?v=3";
import { loadBank, resolveQuestion } from "./questions.js?v=3";
import * as L from "./game-logic.js?v=3";
import * as UI from "./ui.js?v=3";
import { createWheel } from "./wheel.js?v=3";
import * as notify from "./notifications.js?v=3";

const $ = (sel) => document.querySelector(sel);

// --- Identidad sencilla (localStorage) --------------------------------------

const store = {
  get name() { return localStorage.getItem("quesitos:nombre") || ""; },
  set name(v) { localStorage.setItem("quesitos:nombre", v); },
  get pid() {
    let p = localStorage.getItem("quesitos:pid");
    if (!p) {
      p = L.generatePlayerId();
      localStorage.setItem("quesitos:pid", p);
    }
    return p;
  },
};

// --- Estado local de UI ------------------------------------------------------

let G = null;            // módulo game.js (se importa solo si Firebase está configurado)
let session = null;
let sessionCode = null;
let pendingCode = null;  // código del enlace si aún no tenemos nombre
let myMode = "grupo";
let lastGame = null;
let animatingSeed = 0;   // spinSeed de la animación en curso
let answeredSeq = 0;     // seq del turno en el que ya respondí
let lastMyTurnSeq = 0;       // para vibrar cuando me toca
let lastNotifiedSeq = 0;     // para no repetir la notificación del mismo turno
const wheel = createWheel($("#wheel"));

// --- Utilidades de UI --------------------------------------------------------

function show(screenId) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("visible"));
  $("#" + screenId).classList.add("visible");
  window.scrollTo(0, 0);
}

let toastTimer = 0;
function toast(msg, ms = 2800) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
}

function gameUrl(code) {
  return `${location.origin}${location.pathname}#/${code}`;
}

// --- Routing por hash (#/ABC123) ----------------------------------------------

function route() {
  const m = location.hash.match(/^#\/([A-Za-z0-9]{6})$/);
  if (m) void enterGame(m[1].toUpperCase());
  else {
    leaveSession();
    $("#join-notice").classList.add("hidden");
    show("screen-home");
  }
}

async function enterGame(code) {
  const name = store.name.trim();
  if (!name) {
    pendingCode = code;
    const notice = $("#join-notice");
    notice.textContent = `Te han invitado a la partida ${code}. Escribe tu nombre y pulsa Entrar.`;
    notice.classList.remove("hidden");
    $("#input-code").value = code;
    show("screen-home");
    $("#input-name").focus();
    return;
  }
  if (session && sessionCode === code) return;
  leaveSession();
  try {
    await G.joinGame({ code, name, playerId: store.pid });
  } catch (e) {
    toast(e.message || "No se pudo unir a la partida");
    location.hash = "";
    return;
  }
  sessionCode = code;
  answeredSeq = 0;
  animatingSeed = 0;
  session = G.openSession({
    code,
    playerId: store.pid,
    onUpdate: render,
    onError: (msg) => {
      toast(msg);
      location.hash = "";
    },
  });
  show("screen-lobby");
}

function leaveSession() {
  if (session) session.close();
  session = null;
  sessionCode = null;
  lastGame = null;
  animatingSeed = 0;
  answeredSeq = 0;
  wheel.stop();
}

// --- Render general ------------------------------------------------------------

function render(game) {
  lastGame = game;
  if (game.meta.status === "lobby") renderLobby(game);
  else if (game.meta.status === "playing") renderGame(game);
  else renderFinished(game);
}

// --- Lobby ----------------------------------------------------------------------

function renderLobby(game) {
  show("screen-lobby");
  $("#lobby-code").textContent = game.meta.code;
  const n = L.playerList(game).length;
  $("#lobby-count").textContent = `${n}/${game.meta.maxPlayers}`;
  $("#lobby-players").innerHTML = UI.renderLobbyPlayers(game, store.pid);
  $("#lobby-mode").textContent =
    (game.meta.mode === "duo" ? "Modo 1 vs 1" : "Modo grupo (hasta 5)") +
    (game.meta.externalQuestions ? " · con preguntas externas (EN)" : "");
  // Retrocompatibilidad: partidas creadas antes de la versión con creador
  const imCreator = !game.meta.creatorId || game.meta.creatorId === store.pid;
  $("#btn-start").disabled = n < 2 || !imCreator;
  if (!imCreator) {
    $("#btn-start").textContent = "🚀 Solo el creador puede empezar";
  } else {
    $("#btn-start").textContent = n < 2 ? "🚀 Esperando jugadores…" : "🚀 Empezar partida";
  }
}

// --- Partida --------------------------------------------------------------------

function renderGame(game) {
  show("screen-game");
  const t = game.turn;
  const myId = store.pid;
  const isMe = t && t.playerId === myId;

  $("#scoreboard").innerHTML = UI.renderScoreboard(game, myId);

  const name = (pid) => (game.players[pid] ? game.players[pid].name : "¿?");
  const banner = $("#turn-banner");
  if (t) {
    banner.textContent = isMe ? "🎯 ¡Tu turno!" : `Turno de ${name(t.playerId)}`;
    banner.classList.toggle("me", isMe);
    // vibrar al empezar mi turno
    if (isMe && t.phase === "spin" && t.seq !== lastMyTurnSeq) {
      lastMyTurnSeq = t.seq;
      if (navigator.vibrate) navigator.vibrate(150);
    }
  }

  renderStage(game);

  // Botón de terminar partida: solo el creador
  const actions = $("#game-actions");
  if (game.meta.creatorId === myId && game.meta.status === "playing") {
    actions.innerHTML = `<button class="btn ghost" data-action="end-game">🏁 Terminar partida</button>`;
    actions.classList.remove("hidden");
  } else {
    actions.classList.add("hidden");
    actions.innerHTML = "";
  }

  // Notificación de turno (sin repetir)
  if (isMe && t && t.phase === "spin" && t.seq !== lastNotifiedSeq) {
    lastNotifiedSeq = t.seq;
    notify.notify("🧀 Quesitos", "¡Es tu turno! Gira la ruleta");
  }

  const slot = $("#feedback-slot");
  slot.innerHTML = t && t.phase === "feedback" ? UI.feedbackMessage(game, myId) : "";
}

function renderStage(game) {
  const t = game.turn;
  const wheelWrap = $("#wheel-wrap");
  const panel = $("#panel");
  if (!t) return;

  const now = G.serverNow();
  const spinning =
    t.spinSeed && t.spinEndsAt > now && (t.phase === "question" || t.phase === "wedgePick");

  if (spinning) {
    panel.classList.add("hidden");
    wheelWrap.classList.remove("hidden");
    if (animatingSeed !== t.spinSeed) {
      const seed = t.spinSeed;
      animatingSeed = seed;
      wheel
        .spinTo({
          spinSeed: t.spinSeed,
          categoryId: t.category,
          isCrown: t.isCrown,
          spinEndsAt: t.spinEndsAt,
          now,
        })
        .then(() => {
          if (animatingSeed === seed && lastGame) renderStage(lastGame);
        });
    }
    return;
  }

  // sin ruleta: panel visible
  wheel.stop();
  animatingSeed = 0;
  wheelWrap.classList.add("hidden");
  panel.classList.remove("hidden");
  renderPanel(game);
}

function renderPanel(game) {
  const t = game.turn;
  const panel = $("#panel");
  const myId = store.pid;
  const isMe = t.playerId === myId;
  const name = game.players[t.playerId] ? game.players[t.playerId].name : "¿?";

  if (t.phase === "spin") {
    panel.innerHTML = isMe
      ? `<button class="btn primary big-btn" data-action="spin">🎡 ¡Girar ruleta!</button>
         ${t.streak > 1 ? `<p class="muted center">Racha de ${t.streak} 🔥</p>` : ""}`
      : `<div class="qcard center"><p class="muted">Esperando a que <strong>${UI.escapeHtml(name)}</strong> gire la ruleta…</p></div>`;
    return;
  }

  if (t.phase === "wedgePick") {
    panel.innerHTML = isMe
      ? UI.renderWedgePicker(L.missingCategories(game, myId))
      : `<div class="qcard center"><p>🧀 <strong>${UI.escapeHtml(name)}</strong> está eligiendo quesito…</p></div>`;
    return;
  }

  if (t.phase === "question") {
    const q = resolveQuestion(t);
    if (!q) {
      panel.innerHTML = `<div class="qcard center"><p class="muted">Cargando pregunta…</p></div>`;
      return;
    }
    const disabled = isMe && answeredSeq === t.seq;
    panel.innerHTML = UI.renderQuestion({ turn: t, question: q, disabled });
    updateTimer(game);
    return;
  }

  if (t.phase === "feedback") {
    const q = resolveQuestion(t);
    if (q) panel.innerHTML = UI.renderQuestion({ turn: t, question: q, feedback: t.lastResult });
    else panel.innerHTML = "";
  }
}

function updateTimer(game) {
  const fill = $("#timer-fill");
  if (!fill || !game.turn) return;
  const t = game.turn;
  const total = t.expiresAt - t.spinEndsAt;
  const left = Math.max(0, t.expiresAt - G.serverNow());
  const frac = total > 0 ? Math.min(1, left / total) : 0;
  fill.style.width = (frac * 100).toFixed(1) + "%";
  fill.classList.toggle("low", frac < 0.35);
}

// Ticker: barra de tiempo + transición ruleta→pregunta
setInterval(() => {
  if (!session || !lastGame || lastGame.meta.status !== "playing" || !lastGame.turn) return;
  const t = lastGame.turn;
  if (
    animatingSeed &&
    t.spinEndsAt <= G.serverNow() &&
    (t.phase === "question" || t.phase === "wedgePick")
  ) {
    renderStage(lastGame);
  }
  if (t.phase === "question") updateTimer(lastGame);
}, 200);

// --- Fin de partida ---------------------------------------------------------------

function renderFinished(game) {
  show("screen-finished");
  const winner = game.meta.winner ? game.players[game.meta.winner] : null;
  const title = $("#winner-title");
  const card = $("#winner-card");
  if (!winner) {
    title.textContent = "🏁 Partida terminada";
    card.innerHTML = "<p>El creador ha finalizado la partida.</p>";
  } else {
    const me = game.meta.winner === store.pid;
    title.textContent = me ? "¡Has ganado! 🎉" : `¡${winner.name} gana la partida!`;
    card.innerHTML = `${UI.wedgeTokenSVG(winner.wedges, 90)}
       <p><strong>${UI.escapeHtml(winner.name)}</strong> ha completado los 6 quesitos 🧀</p>`;
  }
}

// --- Acciones ---------------------------------------------------------------------

async function onAction(action, el) {
  switch (action) {
    case "create": {
      const name = store.name.trim();
      if (!name) return toast("Escribe tu nombre primero 🙂");
      el.disabled = true;
      el.innerHTML = 'Creando… <span class="spin">⏳</span>';
      try {
        const code = await G.createGame({
          name, mode: myMode, external: $("#check-external").checked, playerId: store.pid,
        });
        location.hash = "#/" + code;
      } catch (e) {
        toast(e.message || "No se pudo crear la partida");
      } finally {
        el.disabled = false;
        el.textContent = "🎲 Crear partida";
      }
      break;
    }

    case "join": {
      const name = store.name.trim();
      if (!name) return toast("Escribe tu nombre primero 🙂");
      const code = ($("#input-code").value.trim() || pendingCode || "").toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code)) return toast("El código tiene 6 caracteres");
      // Si el hash ya es ese (p.ej. veníamos de un enlace), no hay evento hashchange
      if (location.hash === "#/" + code) void enterGame(code);
      else location.hash = "#/" + code;
      break;
    }

    case "share": {
      const url = gameUrl(sessionCode);
      const data = { title: "Quesitos", text: "¡Únete a mi partida de Quesitos! 🧀", url };
      if (navigator.share) {
        try { await navigator.share(data); } catch { /* cancelado */ }
      } else {
        await copyText(url);
      }
      break;
    }

    case "copy":
      await copyText(gameUrl(sessionCode));
      break;

    case "start": {
      if (!session) return;
      el.disabled = true;
      try {
        await session.start();
      } finally {
        el.disabled = false;
      }
      break;
    }

    case "end-game":
      if (session) await session.endGame();
      break;

    case "toggle-notify": {
      const perm = notify.getPermission();
      if (perm === "granted") {
        // No hay API para revocar fácilmente; guiamos al usuario a los ajustes del navegador
        toast("Para desactivarlas, cambia los permisos del navegador para este sitio.");
      } else if (perm === "denied") {
        toast("Has bloqueado las notificaciones. Actívalas en los ajustes del navegador.");
      } else {
        const ok = await notify.requestPermission();
        toast(ok ? "🔔 Avisos activados" : "No se activaron los avisos");
      }
      updateNotifyButton();
      break;
    }

    case "leave-lobby": {
      const s = session;
      location.hash = ""; // route() cierra la sesión y los listeners primero
      if (s) await s.leaveLobby();
      break;
    }

    case "spin":
      el.disabled = true;
      if (session) await session.spin();
      break;

    case "answer": {
      if (!session || !lastGame || !lastGame.turn) return;
      const t = lastGame.turn;
      if (t.playerId !== store.pid || t.phase !== "question" || answeredSeq === t.seq) return;
      answeredSeq = t.seq;
      document.querySelectorAll("#panel .opt").forEach((b) => (b.disabled = true));
      await session.answer(Number(el.dataset.index));
      break;
    }

    case "pick-wedge":
      document.querySelectorAll("#panel .opt").forEach((b) => (b.disabled = true));
      if (session) await session.pickWedge(el.dataset.cat);
      break;

    case "rematch":
      if (session) await session.rematch();
      break;

    case "exit-home":
      location.hash = "";
      break;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("🔗 Enlace copiado. ¡Pásalo por WhatsApp!");
  } catch {
    toast("Copia este enlace: " + text, 5000);
  }
}

// --- Arranque ----------------------------------------------------------------------

function updateNotifyButton() {
  const btn = $("#btn-notify");
  if (!btn) return;
  if (!notify.isSupported()) {
    btn.textContent = "🔕 Notificaciones no soportadas";
    btn.disabled = true;
    return;
  }
  const perm = notify.getPermission();
  if (perm === "granted") btn.textContent = "🔔 Avisos activados";
  else if (perm === "denied") btn.textContent = "🔕 Avisos bloqueados";
  else btn.textContent = "🔕 Activar avisos de turno";
}

function initHome() {
  const nameInput = $("#input-name");
  nameInput.value = store.name;
  nameInput.addEventListener("input", () => {
    store.name = nameInput.value;
  });
  updateNotifyButton();

  $("#mode-seg").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    myMode = btn.dataset.mode;
    document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });

  $("#input-code").addEventListener("input", (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  });

  $("#app").addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (el && !el.disabled) void onAction(el.dataset.action, el);
  });
}

async function boot() {
  if (!isFirebaseConfigured()) {
    show("screen-config");
    return;
  }
  try {
    await loadBank();
  } catch (e) {
    toast("No se pudo cargar el banco de preguntas");
  }
  G = await import("./game.js?v=3");
  notify.init(); // no bloquea el arranque: el SW se registra en segundo plano
  initHome();
  window.addEventListener("hashchange", route);
  route();
  console.log("Quesitos v2 cargado");
}

void boot();
