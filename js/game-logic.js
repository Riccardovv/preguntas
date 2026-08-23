// ============================================================================
// game-logic.js — Máquina de estados PURA del juego "Quesitos".
// Sin Firebase, sin DOM, sin efectos secundarios: recibe el estado de la
// partida (JSON plano) y devuelve un estado nuevo. Así se puede testear en
// Node y reutilizar dentro de las transacciones de Realtime Database.
//
// Estado de la partida (games/{code} en Firebase):
// {
//   meta:    { code, mode, maxPlayers, externalQuestions, status, createdAt, winner }
//   players: { [pid]: { name, online, order, wedges: { [catId]: true } } }
//   used:    { [questionId]: true }          // preguntas ya usadas (banco local)
//   turn:    { seq, playerId, phase, streak, category, isCrown, isWedge,
//              questionId, externalQuestion, spinSeed, spinEndsAt, expiresAt,
//              lastResult }
// }
//
// Fases del turno: "spin" → ("question" | "wedgePick") → "feedback" → ...
// ============================================================================

export const CATEGORIES = [
  { id: "geografia",       name: "Geografía",            color: "#2f80ed", icon: "🌍" },
  { id: "historia",        name: "Historia",             color: "#f2c94c", icon: "🏛️" },
  { id: "ciencia",         name: "Ciencia y Naturaleza", color: "#27ae60", icon: "🔬" },
  { id: "arte",            name: "Arte y Literatura",    color: "#9b51e0", icon: "🎨" },
  { id: "deportes",        name: "Deportes y Ocio",      color: "#f2994a", icon: "⚽" },
  { id: "entretenimiento", name: "Entretenimiento",      color: "#eb5ac2", icon: "🎬" },
];

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
export const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

// Duraciones (ms)
export const SPIN_MS = 3500;        // animación de la ruleta
export const QUESTION_MS = 20000;   // tiempo para responder
export const PICK_MS = 15000;       // tiempo para elegir categoría de quesito
export const FEEDBACK_MS = 2600;    // pausa mostrando acierto/fallo
export const SPIN_IDLE_MS = 20000;  // turno en "spin" sin girar → se considera inactivo

export const WEDGES_TO_WIN = 6;
export const STREAK_FOR_WEDGE = 3;  // aciertos seguidos que dan oportunidad de quesito

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sin 0/O, 1/I/L

// ----------------------------------------------------------------------------
// Utilidades
// ----------------------------------------------------------------------------

const clone = (game) => JSON.parse(JSON.stringify(game));

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export function generateCode(len = 6, rng = Math.random) {
  let out = "";
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[Math.floor(rng() * CODE_ALPHABET.length)];
  return out;
}

export function generatePlayerId(rng = Math.random) {
  return "p" + Date.now().toString(36) + Math.floor(rng() * 1e9).toString(36);
}

/** Lista de jugadores ordenada por orden de llegada. */
export function playerList(game) {
  return Object.entries(game.players || {})
    .map(([id, p]) => ({ id, ...p }))
    .sort((a, b) => a.order - b.order);
}

export function countWedges(player) {
  return Object.keys(player.wedges || {}).length;
}

/** Categorías de quesito que aún le faltan al jugador. */
export function missingCategories(game, playerId) {
  const owned = (game.players[playerId] && game.players[playerId].wedges) || {};
  return CATEGORY_IDS.filter((c) => !owned[c]);
}

// ----------------------------------------------------------------------------
// Creación, unión y arranque
// ----------------------------------------------------------------------------

export function newGame({ code, mode, externalQuestions, creatorId, creatorName, now }) {
  const maxPlayers = mode === "duo" ? 2 : 5;
  return {
    meta: {
      code,
      mode: mode === "duo" ? "duo" : "grupo",
      maxPlayers,
      externalQuestions: !!externalQuestions,
      status: "lobby", // lobby | playing | finished
      createdAt: now,
      winner: null,
      creatorId,
    },
    players: {
      [creatorId]: { name: creatorName, online: true, order: 0, wedges: {} },
    },
    used: {},
    turn: null,
  };
}

/** Une un jugador a la partida (o lo reconecta si ya estaba). Lanza Error con mensaje para el usuario. */
export function joinGame(game, { playerId, name }) {
  assert(game, "La partida no existe");
  if (game.players && game.players[playerId]) {
    const g = clone(game);
    g.players[playerId].name = name || g.players[playerId].name;
    g.players[playerId].online = true;
    return g;
  }
  assert(game.meta.status === "lobby", "La partida ya ha empezado");
  const count = Object.keys(game.players || {}).length;
  assert(count < game.meta.maxPlayers, "La partida está llena");
  const g = clone(game);
  g.players[playerId] = { name, online: true, order: count, wedges: {} };
  return g;
}

/** Pasa de lobby a juego. Solo el creador puede empezarla. */
export function startGame(game, { playerId, now, rng = Math.random }) {
  assert(game.meta.status === "lobby", "La partida ya está en curso");
  // Si la partida se creó antes de la versión con creador, permitimos a cualquiera empezar
  assert(
    !game.meta.creatorId || game.meta.creatorId === playerId,
    "Solo el creador puede empezar la partida"
  );
  const players = playerList(game);
  assert(players.length >= 2, "Se necesitan al menos 2 jugadores");
  const g = clone(game);
  g.meta.status = "playing";
  const first = players[Math.floor(rng() * players.length)];
  g.turn = newTurn(first.id, now, 1);
  return g;
}

function newTurn(playerId, now, seq) {
  return {
    seq,
    playerId,
    phase: "spin",
    streak: 0,
    category: null,
    isCrown: false,
    isWedge: false,
    questionId: null,
    externalQuestion: null,
    spinSeed: 0,
    spinEndsAt: 0,
    expiresAt: now + SPIN_IDLE_MS,
    lastResult: null,
  };
}

// ----------------------------------------------------------------------------
// Giro de ruleta
// ----------------------------------------------------------------------------

/** Decide al azar la casilla de la ruleta: una categoría o la Corona. */
export function spinCategory(rng = Math.random) {
  const n = Math.floor(rng() * (CATEGORY_IDS.length + 1));
  return n === CATEGORY_IDS.length
    ? { isCrown: true, categoryId: null }
    : { isCrown: false, categoryId: CATEGORY_IDS[n] };
}

/**
 * Aplica el giro. El cliente que gira ha elegido ya categoría y pregunta
 * (questionId del banco local o externalQuestion completa) y los pasa aquí.
 * Todo queda escrito de forma atómica: aunque ese jugador cierre el navegador,
 * la partida continúa.
 */
export function applySpin(game, { playerId, now, categoryId, isCrown, questionId = null, externalQuestion = null, spinSeed }) {
  const g = clone(game);
  const t = g.turn;
  assert(g.meta.status === "playing" && t, "La partida no está en curso");
  assert(t.playerId === playerId, "No es tu turno");
  assert(t.phase === "spin", "Ya has girado");

  const spinEndsAt = now + SPIN_MS;
  t.category = categoryId;
  t.isCrown = !!isCrown;
  t.spinSeed = spinSeed;
  t.spinEndsAt = spinEndsAt;
  t.lastResult = null;

  if (t.isCrown) {
    // Corona: el jugador elige qué quesito jugar
    t.phase = "wedgePick";
    t.isWedge = true;
    t.questionId = null;
    t.externalQuestion = null;
    t.expiresAt = spinEndsAt + PICK_MS;
  } else {
    assert(questionId || externalQuestion, "Falta la pregunta");
    t.phase = "question";
    t.isWedge = false;
    t.questionId = questionId;
    t.externalQuestion = externalQuestion;
    t.expiresAt = spinEndsAt + QUESTION_MS;
    if (questionId) (g.used = g.used || {})[questionId] = true;
  }
  return g;
}

// ----------------------------------------------------------------------------
// Responder
// ----------------------------------------------------------------------------

/**
 * Registra la respuesta del jugador en turno. `correctIndex` lo resuelve la
 * capa de datos (banco local o pregunta externa). Devuelve estado en fase
 * "feedback"; el avance posterior lo hace applyTimeout al expirar.
 */
export function applyAnswer(game, { playerId, now, pickedIndex, correctIndex }) {
  const g = clone(game);
  const t = g.turn;
  assert(g.meta.status === "playing" && t, "La partida no está en curso");
  assert(t.playerId === playerId, "No es tu turno");
  assert(t.phase === "question", "No hay pregunta activa");
  assert(now <= t.expiresAt, "Tiempo agotado");

  const correct = pickedIndex === correctIndex;
  if (correct && t.isWedge) {
    const p = g.players[playerId];
    p.wedges = p.wedges || {};
    p.wedges[t.category] = true;
  }
  if (correct && !t.isWedge) t.streak += 1;

  t.lastResult = {
    correct,
    pickedIndex,
    correctIndex,
    isWedge: t.isWedge,
    category: t.category,
    at: now,
  };
  t.phase = "feedback";
  t.expiresAt = now + FEEDBACK_MS;

  if (correct && t.isWedge && countWedges(g.players[playerId]) >= WEDGES_TO_WIN) {
    g.meta.status = "finished";
    g.meta.winner = playerId;
  }
  return g;
}

// ----------------------------------------------------------------------------
// Elección de categoría de quesito (tras Corona o racha de 3)
// ----------------------------------------------------------------------------

export function pickWedge(game, { playerId, now, categoryId, questionId = null, externalQuestion = null }) {
  const g = clone(game);
  const t = g.turn;
  assert(g.meta.status === "playing" && t, "La partida no está en curso");
  assert(t.playerId === playerId, "No es tu turno");
  assert(t.phase === "wedgePick", "No puedes elegir quesito ahora");
  assert(CATEGORY_IDS.includes(categoryId), "Categoría no válida");
  assert(missingCategories(g, playerId).includes(categoryId), "Ya tienes ese quesito");
  assert(questionId || externalQuestion, "Falta la pregunta");

  t.category = categoryId;
  t.isWedge = true;
  t.isCrown = false;
  t.questionId = questionId;
  t.externalQuestion = externalQuestion;
  if (questionId) (g.used = g.used || {})[questionId] = true;
  t.phase = "question";
  t.spinEndsAt = now; // sin ruleta esta vez
  t.expiresAt = now + QUESTION_MS;
  t.lastResult = null;
  return g;
}

// ----------------------------------------------------------------------------
// Watchdog: resuelve fases expiradas (lo puede ejecutar cualquier cliente;
// la transacción de Firebase garantiza que solo uno tenga éxito)
// ----------------------------------------------------------------------------

/**
 * @param now          timestamp actual (servidor)
 * @param correctIndex índice correcto de la pregunta activa (para mostrarlo en el feedback de timeout)
 * @param categoryId   categoría auto-elegida si expira un wedgePick (opcional)
 * @param questionId / externalQuestion  pregunta para ese wedgePick auto-elegido
 */
export function applyTimeout(game, { now, correctIndex = -1, categoryId = null, questionId = null, externalQuestion = null }) {
  const g = clone(game);
  const t = g.turn;
  assert(g.meta.status === "playing" && t, "Nada que resolver");
  assert(now > t.expiresAt, "Aún no ha expirado");

  if (t.phase === "spin") {
    const player = g.players[t.playerId];
    if (player && player.online) {
      // Sigue conectado: le damos más tiempo (estará despistado)
      t.expiresAt = now + SPIN_IDLE_MS;
    } else {
      // Desconectado: pasa el turno al siguiente
      g.turn = newTurn(nextPlayerId(g, t.playerId), now, t.seq + 1);
    }
    return g;
  }

  if (t.phase === "wedgePick") {
    // Auto-elegir la primera categoría que le falte
    const missing = missingCategories(g, t.playerId);
    const cat = categoryId && missing.includes(categoryId) ? categoryId : missing[0];
    assert(cat, "No le falta ningún quesito");
    t.category = cat;
    t.isWedge = true;
    t.isCrown = false;
    t.questionId = questionId;
    t.externalQuestion = externalQuestion;
    if (questionId) (g.used = g.used || {})[questionId] = true;
    t.phase = "question";
    t.spinEndsAt = now;
    t.expiresAt = now + QUESTION_MS;
    t.lastResult = null;
    return g;
  }

  if (t.phase === "question") {
    // Tiempo agotado = respuesta incorrecta
    t.lastResult = {
      correct: false,
      pickedIndex: -1,
      correctIndex,
      isWedge: t.isWedge,
      category: t.category,
      at: now,
    };
    t.phase = "feedback";
    t.expiresAt = now + FEEDBACK_MS;
    return g;
  }

  // fase "feedback": avanzar según el resultado
  advanceAfterFeedback(g, now);
  return g;
}

function nextPlayerId(game, currentId) {
  const players = playerList(game);
  const i = players.findIndex((p) => p.id === currentId);
  return players[(i + 1) % players.length].id;
}

function advanceAfterFeedback(g, now) {
  const t = g.turn;
  const r = t.lastResult || { correct: false, isWedge: false };
  const keepTurn = !!r.correct;
  const playerId = keepTurn ? t.playerId : nextPlayerId(g, t.playerId);

  const nt = newTurn(playerId, now, t.seq + 1);
  if (keepTurn) {
    // La racha solo sobrevive a respuestas normales; tras jugar un quesito se reinicia
    nt.streak = r.isWedge ? 0 : t.streak;
    // Oportunidad de quesito cada STREAK_FOR_WEDGE aciertos seguidos
    if (
      !r.isWedge &&
      nt.streak > 0 &&
      nt.streak % STREAK_FOR_WEDGE === 0 &&
      missingCategories(g, playerId).length > 0
    ) {
      nt.phase = "wedgePick";
      nt.isWedge = true;
      nt.expiresAt = now + PICK_MS;
    }
  }
  g.turn = nt;
}

// ----------------------------------------------------------------------------
// Revancha
// ----------------------------------------------------------------------------

export function rematch(game, { now, rng = Math.random }) {
  assert(game.meta.status === "finished", "La partida no ha terminado");
  const g = clone(game);
  for (const id of Object.keys(g.players)) g.players[id].wedges = {};
  g.used = {};
  g.meta.status = "playing";
  g.meta.winner = null;
  const players = playerList(g);
  const first = players[Math.floor(rng() * players.length)];
  const seq = (game.turn && game.turn.seq) || 0;
  g.turn = newTurn(first.id, now, seq + 1);
  return g;
}

/** El creador puede terminar la partida en cualquier momento. */
export function endGame(game, { playerId }) {
  assert(game.meta.status === "playing", "La partida no está en curso");
  assert(game.meta.creatorId === playerId, "Solo el creador puede terminar la partida");
  const g = clone(game);
  g.meta.status = "finished";
  g.meta.winner = null;
  return g;
}

/** Salir del lobby (solo antes de empezar). Si la sala queda vacía devuelve null → borrar. */
export function leaveLobby(game, { playerId }) {
  const g = clone(game);
  assert(g.meta.status === "lobby", "La partida ya ha empezado");
  assert(g.players[playerId], "No estás en la partida");
  delete g.players[playerId];
  if (Object.keys(g.players).length === 0) return null;
  // Reordenar
  playerList(g).forEach((p, i) => {
    g.players[p.id].order = i;
  });
  return g;
}
