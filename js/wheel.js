// ============================================================================
// wheel.js — Ruleta de categorías dibujada en canvas.
// El resultado es determinista: todos los clientes animan hacia el mismo
// segmento a partir de (categoryId/isCrown, spinSeed) y sincronizan el final
// con spinEndsAt (reloj del servidor).
// ============================================================================

import { CATEGORIES } from "./game-logic.js?v=3";

const SEGMENTS = [
  ...CATEGORIES.map((c) => ({ id: c.id, label: c.icon, color: c.color })),
  { id: "corona", label: "👑", color: "#1e293b" }, // Corona: casilla oscura con corona dorada
];

const TAU = Math.PI * 2;

export function createWheel(canvas) {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const cssSize = 280;
  canvas.width = cssSize * dpr;
  canvas.height = cssSize * dpr;
  canvas.style.width = cssSize + "px";
  canvas.style.height = cssSize + "px";

  const ctx = canvas.getContext("2d");
  const n = SEGMENTS.length;
  const seg = TAU / n;
  let rotation = 0;
  let rafId = 0;

  function draw() {
    const size = cssSize;
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 4;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    for (let i = 0; i < n; i++) {
      const a0 = rotation + i * seg;
      const a1 = a0 + seg;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, a0, a1);
      ctx.closePath();
      ctx.fillStyle = SEGMENTS[i].color;
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.35)";
      ctx.lineWidth = 2;
      ctx.stroke();

      const mid = a0 + seg / 2;
      ctx.save();
      ctx.translate(cx + Math.cos(mid) * r * 0.63, cy + Math.sin(mid) * r * 0.63);
      ctx.font = `${Math.round(r * 0.2)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(SEGMENTS[i].label, 0, 0);
      ctx.restore();
    }

    // aro exterior y centro
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(255,255,255,.85)";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.16, 0, TAU);
    ctx.fillStyle = "#0f172a";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,255,255,.85)";
    ctx.stroke();
  }

  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

  /**
   * Anima la ruleta hasta el segmento decidido.
   * @returns Promise que resuelve al terminar (o al cancelarse).
   */
  function spinTo({ spinSeed, categoryId, isCrown, spinEndsAt, now }) {
    cancelAnimationFrame(rafId);
    const idx = isCrown ? n - 1 : Math.max(0, SEGMENTS.findIndex((s) => s.id === categoryId));
    const jitter = (((spinSeed % 1000) / 1000) - 0.5) * seg * 0.55;
    // Queremos que el centro del segmento idx quede bajo el puntero (arriba, -90°)
    const targetMod = ((-Math.PI / 2 - (idx * seg + seg / 2) + jitter) % TAU + TAU) % TAU;

    const minTurns = 4;
    const startRot = rotation;
    let target = targetMod;
    while (target < startRot + minTurns * TAU) target += TAU;

    const duration = Math.max(700, spinEndsAt - now);
    const t0 = performance.now();

    return new Promise((resolve) => {
      const frame = (tNow) => {
        const t = Math.min(1, (tNow - t0) / duration);
        rotation = startRot + (target - startRot) * easeOutCubic(t);
        draw();
        if (t < 1) rafId = requestAnimationFrame(frame);
        else resolve();
      };
      rafId = requestAnimationFrame(frame);
    });
  }

  function stop() {
    cancelAnimationFrame(rafId);
  }

  draw();
  return { draw, spinTo, stop };
}
