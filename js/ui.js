// ============================================================================
// ui.js — Componentes de renderizado (generan HTML). Sin estado propio.
// ============================================================================

import { CATEGORIES, CATEGORY_BY_ID, playerList, countWedges } from "./game-logic.js?v=3";

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/** Ficha circular con los 6 quesitos (sectores coloreados según se ganan). */
export function wedgeTokenSVG(wedges, size = 36) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 1;
  const parts = CATEGORIES.map((c, i) => {
    const a0 = ((i * 60 - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * 60 - 90) * Math.PI) / 180;
    const x0 = cx + r * Math.cos(a0);
    const y0 = cy + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const fill = wedges && wedges[c.id] ? c.color : "#2b3a55";
    return `<path d="M${cx},${cy} L${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 0 1 ${x1.toFixed(2)},${y1.toFixed(2)} Z" fill="${fill}" stroke="#0f172a" stroke-width="1.5"/>`;
  }).join("");
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-label="Quesitos">${parts}<circle cx="${cx}" cy="${cy}" r="${(r * 0.26).toFixed(2)}" fill="#0f172a" stroke="#475569" stroke-width="1"/></svg>`;
}

/** Marcador superior con todos los jugadores. */
export function renderScoreboard(game, myId) {
  const turnId = game.turn && game.turn.playerId;
  return playerList(game)
    .map((p) => {
      const isTurn = p.id === turnId && game.meta.status === "playing";
      const streak = isTurn && game.turn.streak > 1 ? `<span class="streak">🔥${game.turn.streak}</span>` : "";
      const dot = `<span class="dot ${p.online ? "on" : "off"}" title="${p.online ? "conectado" : "desconectado"}"></span>`;
      const me = p.id === myId ? " (tú)" : "";
      return `<div class="chip ${isTurn ? "active" : ""} ${p.online ? "" : "offline"}">
        ${wedgeTokenSVG(p.wedges, 34)}
        <div class="chip-info">
          <span class="chip-name">${escapeHtml(p.name)}${me}</span>
          <span class="chip-sub">${countWedges(p)}/6 ${streak} ${dot}</span>
        </div>
      </div>`;
    })
    .join("");
}

/** Lista de jugadores en el lobby. */
export function renderLobbyPlayers(game, myId) {
  return playerList(game)
    .map((p) => `<li class="${p.online ? "" : "offline"}">
      <span class="dot ${p.online ? "on" : "off"}"></span>
      ${escapeHtml(p.name)}${p.id === myId ? " (tú)" : ""}
    </li>`)
    .join("");
}

export function categoryChip(catId, extra = "") {
  const c = CATEGORY_BY_ID[catId];
  if (!c) return "";
  return `<span class="cat-chip ${extra}" style="--cat:${c.color}">${c.icon} ${c.name}</span>`;
}

/** Tarjeta de pregunta. `opts.disabled` bloquea los botones; `opts.feedback` = lastResult para colorear. */
export function renderQuestion({ turn, question, disabled = false, feedback = null }) {
  const isWedge = turn.isWedge;
  const buttons = question.options
    .map((opt, i) => {
      let cls = "opt";
      if (feedback) {
        if (i === feedback.correctIndex) cls += " correct";
        else if (i === feedback.pickedIndex) cls += " wrong";
        else cls += " dim";
      }
      return `<button class="${cls}" data-action="answer" data-index="${i}" ${disabled || feedback ? "disabled" : ""}>${escapeHtml(opt)}</button>`;
    })
    .join("");
  return `
    <div class="qcard">
      <div class="qhead">
        ${categoryChip(turn.category)}
        ${isWedge ? '<span class="wedge-tag">🧀 ¡POR QUESITO!</span>' : ""}
        ${question.external ? `<span class="ext-tag">${question.translated ? "🌐 Externa traducida" : "EN · externa"}</span>` : ""}
      </div>
      <p class="qtext">${escapeHtml(question.q)}</p>
      ${feedback ? "" : '<div class="timer"><div class="timer-fill" id="timer-fill"></div></div>'}
      <div class="opts">${buttons}</div>
    </div>`;
}

/** Selector de categoría de quesito (solo las que faltan). */
export function renderWedgePicker(missing) {
  const btns = missing
    .map((id) => {
      const c = CATEGORY_BY_ID[id];
      return `<button class="opt wedge-opt" style="--cat:${c.color}" data-action="pick-wedge" data-cat="${id}">${c.icon} ${c.name}</button>`;
    })
    .join("");
  return `
    <div class="qcard">
      <div class="qhead"><span class="wedge-tag">🧀 OPORTUNIDAD DE QUESITO</span></div>
      <p class="qtext">Elige categoría: si aciertas, ganas su quesito</p>
      <div class="opts">${btns}</div>
    </div>`;
}

/** Mensaje de feedback tras responder. */
export function feedbackMessage(game, myId) {
  const r = game.turn.lastResult;
  if (!r) return "";
  const mine = game.turn.playerId === myId;
  const cat = CATEGORY_BY_ID[r.category];
  if (r.correct && r.isWedge) {
    return `<div class="feedback good">🧀 ¡Quesito de ${cat ? cat.name : ""} ganado!</div>`;
  }
  if (r.correct) {
    return `<div class="feedback good">${mine ? "¡Correcto! 🎉 Sigues tirando" : "¡Correcto! 🎉"}</div>`;
  }
  if (r.pickedIndex === -1) {
    return `<div class="feedback bad">⏰ Tiempo agotado</div>`;
  }
  return `<div class="feedback bad">${mine ? "¡Fallaste!" : "Falló"} 😢</div>`;
}
