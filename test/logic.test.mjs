// Tests de la máquina de estados pura (sin Firebase). Ejecutar: npm test
import test from "node:test";
import assert from "node:assert/strict";
import {
  newGame, joinGame, startGame, endGame, spinCategory, applySpin, applyAnswer,
  pickWedge, applyTimeout, rematch, leaveLobby, playerList, missingCategories,
  countWedges, generateCode, CATEGORY_IDS,
  SPIN_MS, QUESTION_MS, PICK_MS, FEEDBACK_MS, SPIN_IDLE_MS, WEDGES_TO_WIN,
} from "../js/game-logic.js";

const T0 = 1_000_000;
// rng determinista: siempre 0.0 salvo que se indique
const rng0 = () => 0;

function makeGame({ mode = "grupo", players = ["Ana", "Berto"], external = false, creatorId = "p0" } = {}) {
  let g = newGame({
    code: "TEST42", mode, externalQuestions: external,
    creatorId, creatorName: players[0], now: T0,
  });
  players.slice(1).forEach((name, i) => {
    g = joinGame(g, { playerId: "p" + (i + 1), name });
  });
  return g;
}

/** Gira (categoría fija), responde bien o mal, y consume el feedback. */
function playQuestion(g, { cat = "geografia", correct = true, now }) {
  const pid = g.turn.playerId;
  g = applySpin(g, {
    playerId: pid, now, categoryId: cat, isCrown: false,
    questionId: cat + "-test-" + g.turn.seq, spinSeed: 123,
  });
  assert.equal(g.turn.phase, "question");
  g = applyAnswer(g, {
    playerId: pid, now: now + 1000,
    pickedIndex: correct ? 2 : 0, correctIndex: 2,
  });
  assert.equal(g.turn.phase, "feedback");
  g = applyTimeout(g, { now: now + 1000 + FEEDBACK_MS + 1 });
  return g;
}

// ---------------------------------------------------------------------------

test("generar código: 6 caracteres del alfabeto sin ambiguos", () => {
  const code = generateCode();
  assert.equal(code.length, 6);
  assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
});

test("crear partida: creador dentro, modo grupo = 5 plazas, duo = 2", () => {
  const g = makeGame();
  assert.equal(g.meta.status, "lobby");
  assert.equal(g.meta.maxPlayers, 5);
  assert.equal(playerList(g).length, 2);
  const d = newGame({ code: "X", mode: "duo", externalQuestions: false, creatorId: "a", creatorName: "A", now: T0 });
  assert.equal(d.meta.maxPlayers, 2);
});

test("unirse: errores si está llena o ya empezó; reconexión permitida", () => {
  let g = makeGame({ players: ["A", "B"] });
  g = joinGame(g, { playerId: "p2", name: "C" });
  g = joinGame(g, { playerId: "p3", name: "D" });
  g = joinGame(g, { playerId: "p4", name: "E" });
  assert.throws(() => joinGame(g, { playerId: "p5", name: "F" }), /llena/);
  g = startGame(g, { playerId: "p0", now: T0, rng: rng0 });
  assert.throws(() => joinGame(g, { playerId: "p5", name: "F" }), /empezado/);
  // reconectar un jugador existente sí funciona
  const re = joinGame(g, { playerId: "p0", name: "A" });
  assert.equal(playerList(re).length, 5);
});

test("empezar requiere ≥2 jugadores y solo el creador puede empezar", () => {
  const g = makeGame({ players: ["A", "B"] });
  assert.throws(() => startGame(g, { playerId: "p1", now: T0, rng: rng0 }), /creador/);
  const solo = newGame({ code: "S", mode: "grupo", externalQuestions: false, creatorId: "p0", creatorName: "Solo", now: T0 });
  assert.throws(() => startGame(solo, { playerId: "p0", now: T0 }), /al menos 2/);
});

test("giro: solo el jugador en turno y una vez; escribe pregunta y deadlines", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const pid = g.turn.playerId;
  const other = playerList(g).find((p) => p.id !== pid).id;
  assert.throws(() => applySpin(g, { playerId: other, now: T0, categoryId: "arte", isCrown: false, questionId: "x", spinSeed: 1 }), /turno/);
  g = applySpin(g, { playerId: pid, now: T0, categoryId: "arte", isCrown: false, questionId: "art01", spinSeed: 1 });
  assert.equal(g.turn.phase, "question");
  assert.equal(g.turn.spinEndsAt, T0 + SPIN_MS);
  assert.equal(g.turn.expiresAt, T0 + SPIN_MS + QUESTION_MS);
  assert.equal(g.used["art01"], true);
  assert.throws(() => applySpin(g, { playerId: pid, now: T0, categoryId: "arte", isCrown: false, questionId: "y", spinSeed: 2 }), /girado/);
});

test("acierto mantiene turno y suma racha; fallo pasa turno y la resetea", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const first = g.turn.playerId;
  g = playQuestion(g, { correct: true, now: T0 });
  assert.equal(g.turn.playerId, first);
  assert.equal(g.turn.streak, 1);
  g = playQuestion(g, { correct: false, now: T0 + 10000 });
  assert.notEqual(g.turn.playerId, first);
  assert.equal(g.turn.streak, 0);
});

test("3 aciertos seguidos → oportunidad de quesito (wedgePick)", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const pid = g.turn.playerId;
  g = playQuestion(g, { correct: true, now: T0 });
  g = playQuestion(g, { correct: true, now: T0 + 10000 });
  g = playQuestion(g, { correct: true, now: T0 + 20000 });
  assert.equal(g.turn.playerId, pid);
  assert.equal(g.turn.phase, "wedgePick");
  assert.equal(g.turn.isWedge, true);
});

test("quesito ganado se añade y se sigue jugando; quesito fallado pasa turno", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const pid = g.turn.playerId;
  const other = playerList(g).find((p) => p.id !== pid).id;
  // Corona directa → wedgePick
  g = applySpin(g, { playerId: pid, now: T0, categoryId: null, isCrown: true, spinSeed: 9 });
  assert.equal(g.turn.phase, "wedgePick");
  // Elegir quesito y acertar
  g = pickWedge(g, { playerId: pid, now: T0 + SPIN_MS + 1000, categoryId: "historia", questionId: "his01" });
  assert.equal(g.turn.phase, "question");
  assert.equal(g.turn.isWedge, true);
  g = applyAnswer(g, { playerId: pid, now: T0 + SPIN_MS + 2000, pickedIndex: 1, correctIndex: 1 });
  assert.deepEqual(g.players[pid].wedges, { historia: true });
  g = applyTimeout(g, { now: T0 + SPIN_MS + 2000 + FEEDBACK_MS + 1 });
  assert.equal(g.turn.playerId, pid, "sigue el mismo jugador");
  assert.equal(g.turn.streak, 0);
  // Ahora pierde un quesito
  g = applySpin(g, { playerId: pid, now: T0 + 20000, categoryId: null, isCrown: true, spinSeed: 10 });
  g = pickWedge(g, { playerId: pid, now: T0 + 20000 + SPIN_MS, categoryId: "ciencia", questionId: "cie01" });
  g = applyAnswer(g, { playerId: pid, now: T0 + 21000 + SPIN_MS, pickedIndex: 0, correctIndex: 3 });
  g = applyTimeout(g, { now: T0 + 21000 + SPIN_MS + FEEDBACK_MS + 1 });
  assert.equal(g.turn.playerId, other, "pasa el turno");
  assert.equal(countWedges(g.players[pid]), 1, "conserva el quesito ganado");
});

test("no se puede elegir un quesito que ya se tiene", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const pid = g.turn.playerId;
  g.players[pid].wedges = { arte: true };
  g = applySpin(g, { playerId: pid, now: T0, categoryId: null, isCrown: true, spinSeed: 5 });
  assert.throws(
    () => pickWedge(g, { playerId: pid, now: T0 + SPIN_MS, categoryId: "arte", questionId: "art02" }),
    /Ya tienes/
  );
});

test("timeout en pregunta = fallo; timeout en spin conectado rearma, desconectado pasa", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const first = g.turn.playerId;
  // spin con jugador conectado → rearma
  let g2 = applyTimeout(g, { now: T0 + SPIN_IDLE_MS + 1 });
  assert.equal(g2.turn.playerId, first);
  assert.ok(g2.turn.expiresAt > T0 + SPIN_IDLE_MS);
  // spin con jugador desconectado → pasa turno
  g.players[first].online = false;
  g2 = applyTimeout(g, { now: T0 + SPIN_IDLE_MS + 1 });
  assert.notEqual(g2.turn.playerId, first);
  // timeout en pregunta → feedback de fallo con la respuesta correcta visible
  g = applySpin(g, { playerId: first, now: T0, categoryId: "deportes", isCrown: false, questionId: "dep01", spinSeed: 3 });
  g = applyTimeout(g, { now: T0 + SPIN_MS + QUESTION_MS + 1, correctIndex: 2 });
  assert.equal(g.turn.phase, "feedback");
  assert.equal(g.turn.lastResult.correct, false);
  assert.equal(g.turn.lastResult.pickedIndex, -1);
  assert.equal(g.turn.lastResult.correctIndex, 2);
});

test("timeout en wedgePick auto-elige categoría que falte", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const pid = g.turn.playerId;
  g.players[pid].wedges = { geografia: true, historia: true };
  g = applySpin(g, { playerId: pid, now: T0, categoryId: null, isCrown: true, spinSeed: 7 });
  g = applyTimeout(g, {
    now: T0 + SPIN_MS + PICK_MS + 1,
    categoryId: "ciencia", questionId: "cie05",
  });
  assert.equal(g.turn.phase, "question");
  assert.equal(g.turn.category, "ciencia");
  assert.equal(g.turn.isWedge, true);
});

test("partida completa: 6 quesitos → victoria, y revancha resetea", () => {
  let g = startGame(makeGame(), { playerId: "p0", now: T0, rng: rng0 });
  const pid = g.turn.playerId;
  let now = T0;
  for (const cat of CATEGORY_IDS) {
    now += 10000;
    g = applySpin(g, { playerId: pid, now, categoryId: null, isCrown: true, spinSeed: now });
    g = pickWedge(g, { playerId: pid, now: now + SPIN_MS, categoryId: cat, questionId: cat + "-q" });
    g = applyAnswer(g, { playerId: pid, now: now + SPIN_MS + 500, pickedIndex: 0, correctIndex: 0 });
    if (cat !== CATEGORY_IDS[WEDGES_TO_WIN - 1]) {
      g = applyTimeout(g, { now: now + SPIN_MS + 500 + FEEDBACK_MS + 1 });
    }
  }
  assert.equal(countWedges(g.players[pid]), 6);
  assert.equal(g.meta.status, "finished");
  assert.equal(g.meta.winner, pid);

  const g2 = rematch(g, { now: now + 99999, rng: rng0 });
  assert.equal(g2.meta.status, "playing");
  assert.equal(g2.meta.winner, null);
  assert.equal(countWedges(g2.players[pid]), 0);
  assert.deepEqual(g2.used, {});
  assert.equal(g2.turn.phase, "spin");
});

test("1 vs 1: el turno alterna entre los dos", () => {
  let g = makeGame({ mode: "duo", players: ["Uno", "Dos"] });
  g = startGame(g, { playerId: "p0", now: T0, rng: rng0 });
  const [a, b] = playerList(g).map((p) => p.id);
  const first = g.turn.playerId;
  const second = first === a ? b : a;
  g = playQuestion(g, { correct: false, now: T0 });
  assert.equal(g.turn.playerId, second);
  g = playQuestion(g, { correct: false, now: T0 + 10000 });
  assert.equal(g.turn.playerId, first);
});

test("solo el creador puede terminar la partida", () => {
  let g = makeGame({ players: ["A", "B", "C"] });
  g = startGame(g, { playerId: "p0", now: T0, rng: rng0 });
  assert.throws(() => endGame(g, { playerId: "p1" }), /creador/);
  g = endGame(g, { playerId: "p0" });
  assert.equal(g.meta.status, "finished");
  assert.equal(g.meta.winner, null);
});

test("salir del lobby: reordena y devuelve null si queda vacía", () => {
  let g = makeGame({ players: ["A", "B", "C"] });
  g = leaveLobby(g, { playerId: "p1" });
  assert.equal(playerList(g).length, 2);
  assert.deepEqual(playerList(g).map((p) => p.order), [0, 1]);
  g = leaveLobby(g, { playerId: "p0" });
  g = leaveLobby(g, { playerId: "p2" });
  assert.equal(g, null);
});

test("spinCategory reparte entre 6 categorías + corona", () => {
  const seen = new Set();
  for (let i = 0; i < 7; i++) {
    const r = spinCategory(() => (i + 0.5) / 7);
    seen.add(r.isCrown ? "corona" : r.categoryId);
  }
  assert.equal(seen.size, 7);
  assert.ok(seen.has("corona"));
});

test("missingCategories excluye las ya ganadas", () => {
  const g = makeGame();
  g.players.p0.wedges = { arte: true, ciencia: true };
  const missing = missingCategories(g, "p0");
  assert.equal(missing.length, 4);
  assert.ok(!missing.includes("arte") && !missing.includes("ciencia"));
});
