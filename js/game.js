// ============================================================================
// game.js — Capa de sincronización con Firebase Realtime Database.
// Toda la lógica vive en game-logic.js (pura); aquí solo se orquesta:
// presencia, transacciones y el "watchdog" que resuelve fases expiradas.
// ============================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getDatabase, ref, get, set, onValue, onDisconnect, runTransaction,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js?v=3";
import * as L from "./game-logic.js?v=3";
import { pickQuestion, resolveCorrectIndex } from "./questions.js?v=3";

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// Reloj del servidor (corrige el desfase horario entre móviles)
let offset = 0;
onValue(ref(db, ".info/serverTimeOffset"), (s) => {
  offset = s.val() || 0;
});
export const serverNow = () => Date.now() + offset;

const gameRef = (code) => ref(db, "games/" + code);

// ----------------------------------------------------------------------------
// Crear y unirse
// ----------------------------------------------------------------------------

export async function createGame({ name, mode, external, playerId }) {
  for (let i = 0; i < 8; i++) {
    const code = L.generateCode();
    const gref = gameRef(code);
    const snap = await get(gref);
    if (snap.exists()) continue;
    const game = L.newGame({
      code, mode, externalQuestions: external,
      creatorId: playerId, creatorName: name, now: serverNow(),
    });
    await set(gref, game);
    return code;
  }
  throw new Error("No se pudo crear la partida. Inténtalo de nuevo.");
}

export async function joinGame({ code, name, playerId }) {
  const gref = gameRef(code);
  const res = await runTransaction(gref, (cur) => {
    if (cur == null) return; // abortar: no existe
    try {
      return L.joinGame(cur, { playerId, name });
    } catch {
      return; // abortar: llena / empezada
    }
  });
  if (res.committed) return;
  const snap = await get(gref);
  if (!snap.exists()) throw new Error("Esa partida no existe. Revisa el código o el enlace.");
  L.joinGame(snap.val(), { playerId, name }); // relanza el motivo real
}

// ----------------------------------------------------------------------------
// Sesión: suscripción + presencia + watchdog + acciones
// ----------------------------------------------------------------------------

export function openSession({ code, playerId, onUpdate, onError }) {
  const gref = gameRef(code);
  const onlineRef = ref(db, `games/${code}/players/${playerId}/online`);
  let watchdog = null;
  let lastGame = null;

  // Presencia: marca online y deja programado el offline si se cae la conexión
  const unsubConn = onValue(ref(db, ".info/connected"), (s) => {
    if (s.val() === true) {
      onDisconnect(onlineRef).set(false);
      set(onlineRef, true).catch(() => {});
    }
  });

  const unsubGame = onValue(
    gref,
    (snap) => {
      const g = snap.val();
      if (!g) {
        onError("La partida ha sido eliminada.");
        return;
      }
      lastGame = g;
      scheduleWatchdog(g);
      onUpdate(g);
    },
    (err) => onError("Error de conexión: " + err.message)
  );

  function scheduleWatchdog(g) {
    clearTimeout(watchdog);
    if (g.meta.status !== "playing" || !g.turn) return;
    const delay = Math.max(0, g.turn.expiresAt - serverNow()) + 150 + Math.random() * 400;
    watchdog = setTimeout(tick, delay);
  }

  // Resuelve fases expiradas. Lo intentan todos los clientes; la transacción
  // garantiza que solo el primero tenga efecto.
  async function tick() {
    const g = lastGame;
    if (!g || g.meta.status !== "playing" || !g.turn) return;
    if (serverNow() <= g.turn.expiresAt) {
      scheduleWatchdog(g);
      return;
    }
    const t = g.turn;
    let extra = {};
    try {
      if (t.phase === "question") {
        extra.correctIndex = resolveCorrectIndex(t);
      } else if (t.phase === "wedgePick") {
        const missing = L.missingCategories(g, t.playerId);
        if (missing.length > 0) {
          const categoryId = missing[Math.floor(Math.random() * missing.length)];
          const picked = await pickQuestion({
            categoryId, used: g.used, external: g.meta.externalQuestions,
          });
          extra = { categoryId, ...picked };
        }
      }
    } catch {
      // valores por defecto: la lógica se apaña
    }
    await runTransaction(gref, (cur) => {
      if (!cur || cur.meta.status !== "playing" || !cur.turn) return;
      if (serverNow() <= cur.turn.expiresAt) return; // ya resuelto por otro
      try {
        return L.applyTimeout(cur, { now: serverNow(), ...extra });
      } catch {
        return;
      }
    }).catch(() => {});
  }

  // Ejecuta fn dentro de una transacción; si la lógica la rechaza, se aborta
  const tx = (fn) =>
    runTransaction(gref, (cur) => {
      if (!cur) return;
      try {
        return fn(cur);
      } catch {
        return;
      }
    }).catch(() => {});

  return {
    get game() {
      return lastGame;
    },

    start: () => tx((cur) => L.startGame(cur, { playerId, now: serverNow() })),

    spin: async () => {
      const g = lastGame;
      if (!g || !g.turn) return;
      const { isCrown, categoryId } = L.spinCategory();
      const spinSeed = Math.floor(Math.random() * 1e9);
      let questionId = null;
      let externalQuestion = null;
      if (!isCrown) {
        const picked = await pickQuestion({
          categoryId, used: g.used, external: g.meta.externalQuestions,
        });
        questionId = picked.questionId;
        externalQuestion = picked.externalQuestion;
      }
      await tx((cur) =>
        L.applySpin(cur, {
          playerId, now: serverNow(), categoryId, isCrown,
          questionId, externalQuestion, spinSeed,
        })
      );
    },

    answer: async (pickedIndex) => {
      const g = lastGame;
      if (!g || !g.turn) return;
      const correctIndex = resolveCorrectIndex(g.turn);
      await tx((cur) =>
        L.applyAnswer(cur, { playerId, now: serverNow(), pickedIndex, correctIndex })
      );
    },

    pickWedge: async (categoryId) => {
      const g = lastGame;
      if (!g) return;
      const picked = await pickQuestion({
        categoryId, used: g.used, external: g.meta.externalQuestions,
      });
      await tx((cur) => L.pickWedge(cur, { playerId, now: serverNow(), categoryId, ...picked }));
    },

    rematch: () => tx((cur) => L.rematch(cur, { now: serverNow() })),

    endGame: () => tx((cur) => L.endGame(cur, { playerId, now: serverNow() })),

    // Salir del lobby; si la sala queda vacía, se borra (devolver null en la tx)
    leaveLobby: () =>
      tx((cur) => {
        const next = L.leaveLobby(cur, { playerId });
        return next === null ? null : next;
      }),

    close: () => {
      clearTimeout(watchdog);
      unsubConn();
      unsubGame();
      set(onlineRef, false).catch(() => {});
    },
  };
}
