// ============================================================================
// questions.js — Acceso a preguntas: banco local en español (data/*.json)
// y, opcionalmente, Open Trivia DB (en inglés) traducida al español.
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

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Traduce un texto del inglés al español con la API gratuita de MyMemory.
 * Si falla o se agota la cuota, devuelve el texto original.
 */
async function translateText(text) {
  if (!text) return text;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|es`;
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    if (data.quotaFinished) return text;
    if (data.responseStatus === 200 && data.responseData?.translatedText) {
      return decodeHtml(data.responseData.translatedText);
    }
  } catch {
    // fallthrough
  } finally {
    clearTimeout(timer);
  }
  return text;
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

    const rawQuestion = decodeHtml(item.question);
    const rawCorrect = decodeHtml(item.correct_answer);
    const rawIncorrect = item.incorrect_answers.map(decodeHtml);
    const pairs = [
      ...rawIncorrect.map((text) => ({ text, isCorrect: false })),
      { text: rawCorrect, isCorrect: true },
    ];

    // Traducimos pregunta y opciones (pequeña pausa entre llamadas para no saturar)
    const translatedQuestion = await translateText(rawQuestion);
    for (let i = 0; i < pairs.length; i++) {
      pairs[i].text = await translateText(pairs[i].text);
      if (i < pairs.length - 1) await delay(80);
    }

    // Barajamos manteniendo cuál es la correcta
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }

    const translated = translatedQuestion.trim().toLowerCase() !== rawQuestion.trim().toLowerCase();
    return {
      q: translatedQuestion,
      options: pairs.map((p) => p.text),
      answer: pairs.findIndex((p) => p.isCorrect),
      external: true,
      translated,
    };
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
