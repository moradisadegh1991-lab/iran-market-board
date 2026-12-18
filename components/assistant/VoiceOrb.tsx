'use client';
import { useEffect, useRef } from 'react';

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'success' | 'error';

interface Palette {
  core: [string, string, string];
  glow: string;
  ring: string;
  speed: number;
  wobble: number;
}

const PALETTES: Record<OrbState, Palette> = {
  idle: {
    core: ['#e0f2fe', '#38bdf8', '#1d4ed8'],
    glow: 'rgba(56, 189, 248, 0.34)',
    ring: 'rgba(125, 211, 252, 0.25)',
    speed: 0.7,
    wobble: 0.025,
  },
  listening: {
    core: ['#ecfeff', '#22d3ee', '#0284c7'],
    glow: 'rgba(34, 211, 238, 0.55)',
    ring: 'rgba(34, 211, 238, 0.42)',
    speed: 1.75,
    wobble: 0.085,
  },
  thinking: {
    core: ['#eef2ff', '#818cf8', '#0ea5e9'],
    glow: 'rgba(99, 102, 241, 0.48)',
    ring: 'rgba(129, 140, 248, 0.38)',
    speed: 2.35,
    wobble: 0.055,
  },
  speaking: {
    core: ['#f0fdfa', '#2dd4bf', '#2563eb'],
    glow: 'rgba(45, 212, 191, 0.52)',
    ring: 'rgba(45, 212, 191, 0.36)',
    speed: 1.9,
    wobble: 0.075,
  },
  success: {
    core: ['#ecfdf5', '#34d399', '#059669'],
    glow: 'rgba(16, 185, 129, 0.55)',
    ring: 'rgba(52, 211, 153, 0.45)',
    speed: 1.1,
    wobble: 0.035,
  },
  error: {
    core: ['#fff1f2', '#fb7185', '#e11d48'],
    glow: 'rgba(244, 63, 94, 0.42)',
    ring: 'rgba(251, 113, 133, 0.34)',
    speed: 1.3,
    wobble: 0.04,
  },
};

const STATE_HINT: Record<OrbState, string> = {
  idle: 'برای گفتگو یا ثبت تراکنش لمس کنید',
  listening: 'گوش می‌دهم… بفرمایید',
  thinking: 'در حال پردازش و تحلیل…',
  speaking: 'در حال پاسخگویی… (برای توقف لمس کنید)',
  success: 'با موفقیت انجام شد ✓',
  error: 'دوباره تلاش کنید',
};

export default function VoiceOrb({
  state,
  level = 0,
  onTap,
  disabled = false,
  label,
  compact = false,
}: {
  state: OrbState;
  level?: number;
  onTap: () => void;
  disabled?: boolean;
  label?: string;
  compact?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbState>(state);
  const levelRef = useRef<number>(level);
  stateRef.current = state;
  levelRef.current = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const size = compact ? 104 : 132;
    let raf = 0;
    let smoothLevel = 0;
    let t = 0;
    let last = performance.now();

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(size * dpr) || canvas.height !== Math.round(size * dpr)) {
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
      }

      const st = stateRef.current;
      const pal = PALETTES[st];
      const rawTarget = st === 'speaking' ? Math.max(0.32, Math.abs(Math.sin(t * 7.2)) * 0.55 + 0.2) : levelRef.current;
      smoothLevel += (rawTarget - smoothLevel) * Math.min(1, dt * 14);
      t += dt * pal.speed * (1 + smoothLevel * 0.9);

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const baseR = size * 0.34;
      const ampR = baseR * (1 + (st === 'listening' || st === 'speaking' ? smoothLevel * 0.14 : Math.sin(t * 1.4) * 0.025));

      // Outer halo aura
      const auraR = ampR * (1.42 + smoothLevel * 0.24);
      const aura = ctx.createRadialGradient(cx, cy, ampR * 0.35, cx, cy, auraR);
      aura.addColorStop(0, pal.glow);
      aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
      ctx.fill();

      // Dynamic sonar rings when listening / speaking / thinking
      if ((st === 'listening' || st === 'speaking' || st === 'thinking' || st === 'success') && !reducedMotion) {
        for (let k = 0; k < 2; k++) {
          const phase = (t * 0.38 + k * 0.5) % 1;
          const rr = ampR * (1.04 + phase * (0.36 + smoothLevel * 0.22));
          ctx.strokeStyle = pal.ring;
          ctx.globalAlpha = (1 - phase) * (st === 'listening' ? 0.85 : 0.6);
          ctx.lineWidth = st === 'listening' ? 1.8 : 1.3;
          ctx.beginPath();
          ctx.arc(cx, cy, rr, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Organic fluid morphed silhouette path
      const steps = 72;
      const wobble = reducedMotion ? 0 : pal.wobble * (1 + smoothLevel * 2.1);
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const n1 = Math.sin(a * 3 + t * 2.1) * 0.45;
        const n2 = Math.cos(a * 5 - t * 1.7) * 0.35;
        const n3 = Math.sin(a * 2 + t * 3.1) * 0.2;
        const r = ampR * (1 + wobble * (n1 + n2 + n3));
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();

      // Clip inside organic orb and paint layered fluid clouds
      ctx.save();
      ctx.clip();

      const shiftX = Math.cos(t * 1.1) * ampR * 0.28;
      const shiftY = Math.sin(t * 0.9) * ampR * 0.28;
      const bg = ctx.createRadialGradient(cx - shiftX * 0.6, cy - shiftY * 0.6, ampR * 0.08, cx + shiftX * 0.35, cy + shiftY * 0.35, ampR * 1.18);
      bg.addColorStop(0, pal.core[0]);
      bg.addColorStop(0.45, pal.core[1]);
      bg.addColorStop(1, pal.core[2]);
      ctx.fillStyle = bg;
      ctx.fillRect(cx - ampR * 1.3, cy - ampR * 1.3, ampR * 2.6, ampR * 2.6);

      // Orbiting internal plasma blobs (signature OpenAI liquid-sphere depth)
      if (!reducedMotion) {
        const blobs = [
          { ang: t * 1.35, dist: 0.34, rad: 0.72, color: pal.core[0], alpha: 0.42 },
          { ang: -t * 1.05 + 2.1, dist: 0.42, rad: 0.66, color: pal.core[1], alpha: 0.52 },
          { ang: t * 0.85 + 4.2, dist: 0.3, rad: 0.58, color: '#ffffff', alpha: 0.24 + smoothLevel * 0.2 },
        ];
        ctx.globalCompositeOperation = 'screen';
        for (const b of blobs) {
          const bx = cx + Math.cos(b.ang) * ampR * b.dist;
          const by = cy + Math.sin(b.ang * 1.15) * ampR * b.dist;
          const br = ampR * b.rad;
          const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
          g.addColorStop(0, b.color);
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.globalAlpha = b.alpha;
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
      }

      // Specular glass highlight at top-left
      const spec = ctx.createRadialGradient(cx - ampR * 0.36, cy - ampR * 0.38, ampR * 0.02, cx - ampR * 0.3, cy - ampR * 0.32, ampR * 0.6);
      spec.addColorStop(0, 'rgba(255,255,255,0.68)');
      spec.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = spec;
      ctx.beginPath();
      ctx.arc(cx - ampR * 0.3, cy - ampR * 0.32, ampR * 0.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Subtle crisp rim light
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.restore();

      if (!reducedMotion) raf = requestAnimationFrame(drawFrame);
    };

    drawFrame(performance.now());
    if (!reducedMotion) raf = requestAnimationFrame(drawFrame);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [compact]);

  const hint = label || STATE_HINT[state];
  return (
    <div className={`voice-orb-stage ${state}`}>
      <button
        type="button"
        className={`voice-orb-btn ${state}`}
        onClick={onTap}
        disabled={disabled}
        aria-label={hint}
        title={hint}
      >
        <canvas ref={canvasRef} className="voice-orb-canvas" style={{ width: compact ? 104 : 132, height: compact ? 104 : 132 }} aria-hidden="true" />
      </button>
      <span className="voice-orb-caption" aria-live="polite">
        {hint}
      </span>
    </div>
  );
}
