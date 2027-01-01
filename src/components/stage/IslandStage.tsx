'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  getArchetypeAccentColor,
  getInitials,
  type SceneStageProps,
  type StageMood,
} from './SceneStage';

const MIN_SCALE = 1;
const MAX_SCALE = 2.2;
const ZOOM_STEP = 0.2;

interface PanOffset {
  x: number;
  y: number;
}

interface EmberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  kind: 'ember' | 'smoke' | 'shimmer';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampPan(
  next: PanOffset,
  scale: number,
  width: number,
  height: number,
): PanOffset {
  if (scale <= 1 || width <= 0 || height <= 0) {
    return { x: 0, y: 0 };
  }
  const maxX = ((scale - 1) * width) / 2;
  const maxY = ((scale - 1) * height) / 2;
  return {
    x: clamp(next.x, -maxX, maxX),
    y: clamp(next.y, -maxY, maxY),
  };
}

function createInitialParticles(mood: StageMood): EmberParticle[] {
  const particles: EmberParticle[] = [];
  if (mood === 'tension') {
    // Rising firepit embers
    for (let i = 0; i < 20; i += 1) {
      particles.push({
        x: 0.48 + ((i * 37) % 100) * 0.0005 - 0.025,
        y: 0.56 - ((i * 23) % 100) * 0.003,
        vx: (((i % 5) - 2) * 0.00018),
        vy: -0.0009 - (i % 4) * 0.00025,
        size: 1.5 + (i % 3) * 0.8,
        alpha: 0.45 + (i % 4) * 0.12,
        life: (i * 11) % 100,
        maxLife: 100 + (i % 5) * 20,
        kind: 'ember',
      });
    }
    // Torch smoke plumes (perimeter torches)
    const torchPositions = [0.27, 0.42, 0.58, 0.73];
    for (let i = 0; i < 12; i += 1) {
      const originX = torchPositions[i % torchPositions.length]!;
      particles.push({
        x: originX,
        y: 0.36 - (i % 3) * 0.04,
        vx: 0.00015 + (i % 3) * 0.00008,
        vy: -0.00045 - (i % 3) * 0.0001,
        size: 9 + (i % 4) * 4,
        alpha: 0.08 + (i % 3) * 0.025,
        life: (i * 19) % 120,
        maxLife: 120 + (i % 4) * 25,
        kind: 'smoke',
      });
    }
  } else {
    // Gentle sunlit water shimmer flecks
    for (let i = 0; i < 18; i += 1) {
      const isTopBand = i % 2 === 0;
      particles.push({
        x: 0.06 + ((i * 53) % 88) / 100,
        y: isTopBand
          ? 0.08 + ((i * 17) % 18) / 100
          : 0.78 + ((i * 13) % 18) / 100,
        vx: 0.00012,
        vy: 0,
        size: 10 + (i % 4) * 6,
        alpha: 0.14 + (i % 3) * 0.05,
        life: (i * 17) % 140,
        maxLife: 140,
        kind: 'shimmer',
      });
    }
    // Faint campfire smoke wisps near (65%, 53%)
    for (let i = 0; i < 8; i += 1) {
      particles.push({
        x: 0.65 + (((i % 3) - 1) * 0.008),
        y: 0.52 - (i % 4) * 0.03,
        vx: 0.00014,
        vy: -0.00038 - (i % 3) * 0.00008,
        size: 7 + (i % 3) * 4,
        alpha: 0.08,
        life: (i * 21) % 130,
        maxLife: 130,
        kind: 'smoke',
      });
    }
  }
  return particles;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onChange);
      return () => mediaQuery.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  return reduced;
}

/**
 * Mode A 2.5D illustrated isometric island diorama.
 * Uses layered art cross-fades, subtle Canvas 2D atmospheric FX, HTML/SVG pawns,
 * and clamped pointer pan + zoom without heavy WebGL/Three.js overhead.
 */
export function IslandStage({
  mood,
  backdropDayUrl,
  backdropNightUrl,
  zones,
  pawns,
  activeSpeakerId,
  immuneAgentId,
  selectedZoneId,
  selectedAgentId,
  onSelectZone,
  onSelectAgent,
  children,
}: SceneStageProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<PanOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const prefersReducedMotion = usePrefersReducedMotion();

  const visibleZones = useMemo(
    () => zones.filter((zone) => zone.mood === 'any' || zone.mood === mood),
    [zones, mood],
  );

  const activeBackdropUrl =
    mood === 'tension' ? backdropNightUrl : backdropDayUrl;

  const applyScale = useCallback((nextScaleRaw: number) => {
    const nextScale = Number(clamp(nextScaleRaw, MIN_SCALE, MAX_SCALE).toFixed(2));
    setScale(nextScale);
    setPan((prev) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      return clampPan(prev, nextScale, rect?.width ?? 0, rect?.height ?? 0);
    });
  }, []);

  const handleZoomIn = useCallback(() => {
    applyScale(scale + ZOOM_STEP);
  }, [applyScale, scale]);

  const handleZoomOut = useCallback(() => {
    applyScale(scale - ZOOM_STEP);
  }, [applyScale, scale]);

  const handleResetView = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      if (Math.abs(event.deltaY) < 1) return;
      const delta = event.deltaY < 0 ? ZOOM_STEP * 0.65 : -ZOOM_STEP * 0.65;
      applyScale(scale + delta);
    },
    [applyScale, scale],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, a, input, [role="tablist"], [data-stage-ui="true"]')) {
        return;
      }
      if (scale <= 1) {
        return;
      }
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: pan.x,
        originY: pan.y,
      };
      setIsDragging(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    [pan.x, pan.y, scale],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const rect = viewportRef.current?.getBoundingClientRect();
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      setPan(
        clampPan(
          { x: drag.originX + dx, y: drag.originY + dy },
          scale,
          rect?.width ?? 0,
          rect?.height ?? 0,
        ),
      );
    },
    [scale],
  );

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore if capture was already released.
    }
  }, []);

  // Re-clamp pan on window resize so the island stays framed
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      const rect = viewportRef.current?.getBoundingClientRect();
      setPan((prev) =>
        clampPan(prev, scale, rect?.width ?? 0, rect?.height ?? 0),
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [scale]);

  // Subtle Canvas 2D atmospheric FX (disabled/static when prefers-reduced-motion: reduce)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    let rafId: number | null = null;
    let tick = 0;
    const particles = createInitialParticles(mood);

    const syncCanvasSize = () => {
      const parent = canvas.parentElement;
      const width = Math.max(1, Math.round(parent?.clientWidth ?? 960));
      const height = Math.max(1, Math.round(parent?.clientHeight ?? 540));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      return { width, height };
    };

    const drawStaticGlow = (width: number, height: number, flicker = 0) => {
      if (!ctx) return;
      if (mood === 'tension') {
        const cx = width * 0.5;
        const cy = height * 0.54;
        const radius = Math.min(width, height) * (0.24 + flicker * 0.015);
        const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
        grad.addColorStop(0, `rgba(242, 180, 91, ${0.22 + flicker * 0.04})`);
        grad.addColorStop(0.45, `rgba(201, 95, 43, ${0.11 + flicker * 0.02})`);
        grad.addColorStop(1, 'rgba(201, 95, 43, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      } else {
        const cx = width * 0.65;
        const cy = height * 0.54;
        const radius = Math.min(width, height) * 0.14;
        const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius);
        grad.addColorStop(0, 'rgba(242, 180, 91, 0.14)');
        grad.addColorStop(1, 'rgba(229, 154, 56, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }
    };

    const renderFrame = (animate: boolean) => {
      if (!ctx) return;
      const { width, height } = syncCanvasSize();
      ctx.clearRect(0, 0, width, height);

      const flicker = animate ? Math.sin(tick * 0.06) * 0.5 + 0.5 : 0.35;
      drawStaticGlow(width, height, flicker);

      if (!animate) {
        return;
      }

      tick += 1;
      for (const p of particles) {
        p.life += 1;
        if (p.kind === 'shimmer') {
          const wave = Math.sin((tick + p.life) * 0.03) * 0.5 + 0.5;
          const px = ((p.x + tick * 0.00004) % 0.94) * width;
          const py = p.y * height;
          ctx.fillStyle = `rgba(255, 244, 214, ${(p.alpha * wave).toFixed(3)})`;
          ctx.fillRect(px, py, p.size, 1.5);
          continue;
        }

        p.x += p.vx + Math.sin((tick + p.life) * 0.04) * 0.00008;
        p.y += p.vy;

        if (p.life >= p.maxLife || p.y < 0.08) {
          p.life = 0;
          if (p.kind === 'ember') {
            p.x = 0.47 + (Math.sin(tick * 1.7 + p.size) * 0.5 + 0.5) * 0.06;
            p.y = 0.56;
          } else {
            p.y = mood === 'tension' ? 0.38 : 0.52;
            p.x = mood === 'tension' ? p.x - p.vx * p.maxLife : 0.65;
          }
        }

        const progress = p.life / p.maxLife;
        const fade = Math.sin(progress * Math.PI);
        const px = p.x * width;
        const py = p.y * height;

        if (p.kind === 'ember') {
          ctx.beginPath();
          ctx.arc(px, py, p.size, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(242, 180, 91, ${(p.alpha * fade).toFixed(3)})`;
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, p.size * (0.8 + progress * 0.7), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(220, 224, 232, ${(p.alpha * fade).toFixed(3)})`;
          ctx.fill();
        }
      }
    };

    if (prefersReducedMotion) {
      renderFrame(false);
      return;
    }

    const loop = () => {
      renderFrame(true);
      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [mood, prefersReducedMotion]);

  const zoomPercent = Math.round(scale * 100);

  return (
    <div
      ref={viewportRef}
      data-testid="island-stage"
      data-mood={mood}
      data-active-backdrop={activeBackdropUrl}
      data-reduced-motion={prefersReducedMotion ? 'true' : 'false'}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className={[
        'relative h-full w-full min-h-[24rem] overflow-hidden select-none bg-[var(--surface-bg-deep)]',
        scale > 1
          ? isDragging
            ? 'cursor-grabbing touch-none'
            : 'cursor-grab touch-none'
          : 'touch-pan-y',
      ].join(' ')}
    >
      {/* Pan & Zoom Transform Plane */}
      <div
        data-testid="island-stage-viewport"
        className="absolute inset-0 origin-center transition-transform duration-150 ease-out"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
          transitionDuration: isDragging || prefersReducedMotion ? '0ms' : '150ms',
        }}
      >
        {/* Layered Day Backdrop */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={backdropDayUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          data-testid="stage-backdrop-day"
          data-active={mood === 'day' ? 'true' : 'false'}
          className={[
            'pointer-events-none absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-700',
            mood === 'day' ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
        />

        {/* Layered Tension / Night Backdrop */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={backdropNightUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          data-testid="stage-backdrop-night"
          data-active={mood === 'tension' ? 'true' : 'false'}
          className={[
            'pointer-events-none absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-700',
            mood === 'tension' ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
        />

        {/* Subtle Atmospheric Vignette for HUD legibility */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              mood === 'tension'
                ? 'radial-gradient(circle at 50% 52%, rgba(12,16,22,0.06) 28%, rgba(8,11,16,0.58) 100%)'
                : 'radial-gradient(circle at 50% 50%, rgba(12,16,22,0.02) 35%, rgba(10,14,19,0.42) 100%)',
          }}
        />

        {/* Subtle Canvas 2D Atmospheric FX Layer */}
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          data-testid="island-stage-fx-canvas"
          className="pointer-events-none absolute inset-0 h-full w-full"
        />

        {/* Named Island Zone Markers */}
        <div
          aria-label="Island zones"
          className="pointer-events-none absolute inset-0"
        >
          {visibleZones.map((zone) => {
            const isSelected = selectedZoneId === zone.id;
            return (
              <button
                key={zone.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectZone?.(zone.id)}
                style={{
                  left: `${clamp(zone.x, 4, 96)}%`,
                  top: `${clamp(zone.y, 10, 90)}%`,
                }}
                className={[
                  'pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border px-2.5 py-1 text-[11px] font-medium tracking-wide transition-colors',
                  'min-h-[26px] backdrop-blur-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                  isSelected
                    ? 'border-[var(--accent-amber-bright)] bg-[rgba(34,26,16,0.88)] text-[var(--accent-amber-bright)] shadow-lg'
                    : 'border-[var(--border-subtle)] bg-[rgba(14,19,25,0.72)] text-[var(--text-primary)]/90 hover:border-[var(--accent-amber)]/65 hover:text-[var(--accent-amber-bright)]',
                ].join(' ')}
              >
                <span
                  aria-hidden="true"
                  className={[
                    'mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle',
                    isSelected
                      ? 'bg-[var(--accent-amber-bright)]'
                      : 'bg-[var(--accent-amber)]/80',
                  ].join(' ')}
                />
                {zone.label}
              </button>
            );
          })}
        </div>

        {/* Character Pawns Layer */}
        <div
          aria-label="Castaway pawns"
          className="pointer-events-none absolute inset-0"
        >
          {pawns.map((pawn, index) => {
            const isImmune = Boolean(
              pawn.isImmune || (immuneAgentId && pawn.id === immuneAgentId),
            );
            const isSpeaking = Boolean(
              pawn.isSpeaking ||
                (activeSpeakerId && pawn.id === activeSpeakerId),
            );
            const isSelected = selectedAgentId === pawn.id;
            const isEliminated = pawn.status !== 'active';
            const ringColor =
              pawn.accentColor ?? getArchetypeAccentColor(pawn.archetype, index);
            const initials = getInitials(pawn.name);
            const firstName = pawn.name.split(/\s+/)[0] ?? pawn.name;

            const statusDescriptor = isEliminated
              ? pawn.status === 'jury'
                ? 'Jury'
                : 'Eliminated'
              : isImmune
                ? 'Immune'
                : 'Active';

            const ariaLabel = `${pawn.name} — ${pawn.archetype}, ${statusDescriptor}${isSpeaking ? ', Speaking' : ''}`;

            return (
              <div
                key={pawn.id}
                style={{
                  left: `${clamp(pawn.x, 5, 95)}%`,
                  top: `${clamp(pawn.y, 12, 88)}%`,
                }}
                className={[
                  'pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-500',
                  isSpeaking ? 'z-20' : isSelected ? 'z-15' : 'z-10',
                ].join(' ')}
              >
                <div
                  className={isEliminated ? '' : 'stage-pawn-bob'}
                  style={
                    isEliminated
                      ? undefined
                      : { animationDelay: `${(index % 6) * 0.45}s` }
                  }
                >
                  {/* Active speaker speech indicator */}
                  {isSpeaking ? (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-9 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--accent-amber-bright)]/70 bg-[rgba(18,24,30,0.92)] px-2.5 py-0.5 text-[10px] font-medium text-[var(--accent-amber-bright)] shadow-lg"
                    >
                      <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent-amber-bright)]" />
                      <span className="max-w-[10rem] truncate">
                        {pawn.speechPreview ?? 'Speaking…'}
                      </span>
                    </div>
                  ) : null}

                  <button
                    type="button"
                    data-testid={`stage-pawn-${pawn.id}`}
                    data-status={pawn.status}
                    data-immune={isImmune ? 'true' : 'false'}
                    data-speaking={isSpeaking ? 'true' : 'false'}
                    aria-label={ariaLabel}
                    aria-pressed={isSelected}
                    onClick={() => onSelectAgent?.(pawn.id)}
                    className={[
                      'group relative flex flex-col items-center rounded-xl p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]',
                      isEliminated ? 'opacity-45 grayscale' : 'opacity-100',
                    ].join(' ')}
                  >
                    {/* Animated speaker pulse halo */}
                    {isSpeaking && !isEliminated ? (
                      <span
                        aria-hidden="true"
                        className="stage-speaker-ring pointer-events-none absolute top-0.5 h-11 w-11 rounded-full border-2 border-[var(--accent-amber-bright)]"
                      />
                    ) : null}

                    {/* Pawn circular token */}
                    <span
                      className={[
                        'relative flex h-10 w-10 items-center justify-center rounded-full border-2 bg-[rgba(16,22,28,0.92)] text-xs font-semibold tracking-tight text-[var(--text-primary)] shadow-[0_8px_18px_rgba(0,0,0,0.65)] transition-transform group-hover:scale-105',
                        isSelected
                          ? 'ring-2 ring-[var(--accent-amber-bright)] ring-offset-2 ring-offset-[#10161c]'
                          : '',
                      ].join(' ')}
                      style={{ borderColor: ringColor }}
                    >
                      {initials}

                      {/* Immunity Necklace Badge */}
                      {isImmune && !isEliminated ? (
                        <span
                          aria-hidden="true"
                          title="Individual Immunity"
                          className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-[#fff2d6]/80 bg-[var(--accent-amber)] text-[10px] font-bold text-[#14110b] shadow"
                        >
                          ★
                        </span>
                      ) : null}
                    </span>

                    {/* Nameplate */}
                    <span className="mt-1 rounded-full border border-[var(--border-subtle)] bg-[rgba(14,19,25,0.86)] px-2 py-0.5 text-[10px] font-medium leading-none text-[var(--text-primary)] shadow">
                      {firstName}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pan & Zoom Controls Overlay */}
      <div
        data-stage-ui="true"
        role="group"
        aria-label="Stage zoom controls"
        className="glass-panel absolute bottom-20 left-3 z-30 flex items-center gap-1 rounded-full px-1.5 py-1 sm:bottom-24 sm:left-4"
      >
        <button
          type="button"
          onClick={handleZoomOut}
          disabled={scale <= MIN_SCALE}
          aria-label="Zoom out"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
        >
          −
        </button>
        <span
          aria-live="polite"
          className="min-w-[3rem] text-center font-mono text-[11px] tabular-nums text-[var(--text-secondary)]"
        >
          {zoomPercent}%
        </span>
        <button
          type="button"
          onClick={handleZoomIn}
          disabled={scale >= MAX_SCALE}
          aria-label="Zoom in"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
        >
          +
        </button>
        <button
          type="button"
          onClick={handleResetView}
          disabled={scale === 1 && pan.x === 0 && pan.y === 0}
          aria-label="Reset zoom and pan"
          className="ml-0.5 rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-amber)]/70 hover:text-[var(--accent-amber-bright)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-amber-bright)]"
        >
          Reset
        </button>
      </div>

      {/* Optional HUD Overlays passed as children */}
      {children}
    </div>
  );
}
