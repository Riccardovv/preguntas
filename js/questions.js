// ============================================================================
// questions.js — Acceso a preguntas: banco local en español (data/*.json)
// y, opcionalmente, Open Trivia DB (en inglés) como fuente externa.
// ============================================================================

const FILES = {
  geografia: "data/geografia.json",
  historia: "data/historia.json",
  ciencia: "data/ciencia.json",
  arte: "data/arte.json",
  deportes: "data/deportes.json",
  entretenimiento: "data/entretenimiento.json",
};

let BANK = null; // [{ id, q, options[4], answer, category }]

/** Carga (una sola vez) todo el banco local. */
export async function loadBank() {
  if (BANK) return BANK;
  const parts = await Promise.all(
    Object.entries(FILES).map(async ([category, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error("No se pudo cargar " + url);
      const arr = await res.json();
      return arr.map((q) => ({ ...q, category }));
    })
  );
  BANK = parts.flat();
  return BANK;
}

export function getById(id) {
  return (BANK || []).find((q) => q.id === id) || null;
}

/** Elige una pregunta local de la categoría evitando las ya usadas. */
export function pickLocal(categoryId, used = {}, rng = Math.random) {
  const all = (BANK || []).filter((q) => q.category === categoryId);
  let avail = all.filter((q) => !used[q.id]);
  if (avail.length === 0) avail = all; // se agotaron: se reutilizan
  if (avail.length === 0) return null;
  return avail[Math.floor(rng() * avail.length)];
}

// --- Open Trivia DB (contenido en inglés) -----------------------------------

const OTDB_MAP = {
  geografia: [22],                       // Geography
  historia: [23],                        // History
  ciencia: [17, 27],                     // Science & Nature, Animals
  arte: [10, 25],                        // Books, Art
  deportes: [21],                        // Sports
  entretenimiento: [11, 12, 14, 15, 32], // Film, Music, TV, Videogames, Cartoons
};

function decodeHtml(s) {
  const t = document.createElement("textarea");
  t.innerHTML = s;
  return t.value;
}

async function fetchExternal(categoryId, rng) {
  const cats = OTDB_MAP[categoryId] || [9];
  const cat = cats[Math.floor(rng() * cats.length)];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(
      `https://opentdb.com/api.php?amount=1&type=multiple&category=${cat}`,
      { signal: ctrl.signal }
    );
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    const item = data.results && data.results[0];
    if (!item) throw new Error("sin resultados");
    const correct = decodeHtml(item.correct_answer);
    const options = [...item.incorrect_answers.map(decodeHtml), correct];
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    return { q: decodeHtml(item.question), options, answer: options.indexOf(correct), external: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Devuelve { questionId } (banco local) o { externalQuestion } (OpenTDB).
 * Si la API externa falla, cae al banco local automáticamente.
 */
export async function pickQuestion({ categoryId, used = {}, external = false, rng = Math.random }) {
  if (external) {
    try {
      const externalQuestion = await fetchExternal(categoryId, rng);
      return { questionId: null, externalQuestion };
    } catch {
      // sin red o API caída → banco local
    }
  }
  const q = pickLocal(categoryId, used, rng);
  return q
    ? { questionId: q.id, externalQuestion: null }
    : { questionId: null, externalQuestion: null };
}

/** Devuelve el índice de la respuesta correcta de la pregunta activa del turno. */
export function resolveCorrectIndex(turn) {
  if (turn.externalQuestion) return turn.externalQuestion.answer;
  const q = turn.questionId && getById(turn.questionId);
  return q ? q.answer : -1;
}

/** Devuelve { q, options, answer } de la pregunta activa del turno. */
export function resolveQuestion(turn) {
  if (turn.externalQuestion) return turn.externalQuestion;
  return (turn.questionId && getById(turn.questionId)) || null;
}
