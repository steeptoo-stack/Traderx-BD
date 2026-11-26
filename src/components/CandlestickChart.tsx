import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { Candle, CandleTimeframe, TradePosition } from '../types';
import { CANDLE_TIMEFRAME_OPTIONS, TIMEFRAME_SECONDS_MAP } from '../timeframes';
import { formatPrice } from '../api';

interface CandlestickChartProps {
  symbol: string;
  assetName?: string;
  payoutRate?: number;
  timeframe: CandleTimeframe;
  onSelectTimeframe: (tf: CandleTimeframe) => void;
  candles: Candle[];
  hasSufficientHistory: boolean;
  loading?: boolean;
  serverTimeOffsetSec: number;
  openPositions: TradePosition[];
}

function formatCandleCountdown(remainingSec: number, intervalSec: number): string {
  const safe = Math.max(0, Math.floor(remainingSec));
  if (intervalSec >= 3600) {
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  symbol,
  assetName,
  payoutRate,
  timeframe = '5s',
  onSelectTimeframe,
  candles = [],
  hasSufficientHistory = true,
  loading = false,
  serverTimeOffsetSec = 0,
  openPositions = [],
}) => {
  const safeCandles = Array.isArray(candles) ? candles : [];
  const safeOpenPositions = Array.isArray(openPositions) ? openPositions : [];
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; startPan: number }>({
    active: false,
    startX: 0,
    startPan: 0,
  });

  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(55);
  const [panOffset, setPanOffset] = useState<number>(0);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [nowSec, setNowSec] = useState<number>(
    Math.floor(Date.now() / 1000) + serverTimeOffsetSec
  );

  const intervalSec = TIMEFRAME_SECONDS_MAP[timeframe] || 5;

  // Live synced 1-second timer for candle close countdown
  useEffect(() => {
    setNowSec(Math.floor(Date.now() / 1000) + serverTimeOffsetSec);
    const id = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000) + serverTimeOffsetSec);
    }, 1000);
    return () => clearInterval(id);
  }, [serverTimeOffsetSec]);

  const candleNextClose = (Math.floor(nowSec / intervalSec) + 1) * intervalSec;
  const candleRemainingSec = Math.max(0, candleNextClose - nowSec);
  const countdownText = formatCandleCountdown(candleRemainingSec, intervalSec);

  // Preserve zoom and clamp pan offset cleanly whenever candle count changes across timeframes
  const maxPan = Math.max(0, safeCandles.length - Math.min(visibleCount, Math.max(1, safeCandles.length)));
  const clampedPan = Math.min(panOffset, maxPan);

  useEffect(() => {
    if (panOffset !== clampedPan) {
      setPanOffset(clampedPan);
    }
  }, [clampedPan, panOffset]);

  const slice = useMemo(() => {
    if (safeCandles.length === 0) return [];
    const endIdx = Math.max(0, safeCandles.length - clampedPan);
    const startIdx = Math.max(0, endIdx - visibleCount);
    return safeCandles.slice(startIdx, endIdx);
  }, [safeCandles, clampedPan, visibleCount]);

  const latestCandle = safeCandles.length > 0 ? safeCandles[safeCandles.length - 1] : null;
  const prevCandle = safeCandles.length > 1 ? safeCandles[safeCandles.length - 2] : latestCandle;
  const activeCandle =
    hoverIndex !== null && slice[hoverIndex] ? slice[hoverIndex] : latestCandle;

  const livePrice = latestCandle?.close ?? 0;
  const priceUp = latestCandle && prevCandle ? latestCandle.close >= prevCandle.open : true;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateSize = () => {
      setContainerSize({
        w: container.clientWidth,
        h: container.clientHeight,
      });
    };
    updateSize();

    const observer = new ResizeObserver(() => {
      updateSize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padRight = width < 460 ? 68 : 82;
    const padTop = 18;
    const padBottom = 28;
    const padLeft = 10;
    const plotW = Math.max(100, width - padLeft - padRight);
    const plotH = Math.max(100, height - padTop - padBottom);

    if (slice.length === 0) {
      return;
    }

    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of slice) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    for (const pos of safeOpenPositions) {
      if (pos.asset_symbol === symbol) {
        if (pos.entry_price < minP) minP = pos.entry_price;
        if (pos.entry_price > maxP) maxP = pos.entry_price;
      }
    }

    const span = maxP - minP || maxP * 0.002 || 1;
    minP -= span * 0.14;
    maxP += span * 0.14;
    const range = maxP - minP;

    const yForPrice = (p: number) => padTop + ((maxP - p) / range) * plotH;
    const priceForY = (y: number) => maxP - ((y - padTop) / plotH) * range;

    // Horizontal grid lines + right price axis
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.font = width < 460 ? '10px "JetBrains Mono", monospace' : '11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';

    const gridSteps = 5;
    for (let i = 0; i <= gridSteps; i++) {
      const y = padTop + (i / gridSteps) * plotH;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      const pVal = priceForY(y);
      ctx.fillText(formatPrice(pVal), padLeft + plotW + 6, y + 4);
    }

    // Preserve natural candle width when only a few higher-timeframe candles exist
    const slotCount = Math.max(slice.length, Math.min(visibleCount, 24));
    const step = plotW / slotCount;
    const xStartOffset = slotCount > slice.length ? (slotCount - slice.length) * step * 0.5 : 0;
    const candleW = Math.max(3, Math.min(18, step * 0.68));

    // Vertical time ticks
    const tickCount = width < 480 ? 4 : 6;
    const timeStep = Math.max(1, Math.floor(slice.length / tickCount));
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    for (let i = 0; i < slice.length; i += timeStep) {
      const x = padLeft + xStartOffset + i * step + step / 2;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      const d = new Date(slice[i].timestamp * 1000);
      const label =
        intervalSec >= 86400
          ? d.toLocaleDateString([], { month: 'short', day: 'numeric' })
          : intervalSec >= 3600
          ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
          : d.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            });
      ctx.fillText(label, x, height - 8);
    }

    // Draw candles
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      const cx = padLeft + xStartOffset + i * step + step / 2;
      const isBull = c.close >= c.open;
      const color = isBull ? '#10b981' : '#f43f5e';

      const yHigh = yForPrice(c.high);
      const yLow = yForPrice(c.low);
      const yOpen = yForPrice(c.open);
      const yClose = yForPrice(c.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(2, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(cx - candleW / 2, bodyTop, candleW, bodyH);
    }

    // Open trade entry lines
    for (const pos of safeOpenPositions) {
      if (pos.asset_symbol !== symbol) continue;
      const yEntry = yForPrice(pos.entry_price);
      const lineCol = pos.direction === 'UP' ? '#10b981' : '#f43f5e';
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(padLeft, yEntry);
      ctx.lineTo(padLeft + plotW, yEntry);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = lineCol;
      ctx.fillRect(padLeft + plotW + 2, yEntry - 9, padRight - 4, 18);
      ctx.fillStyle = '#070b12';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(
        `${pos.direction === 'UP' ? 'BUY' : 'SELL'} ${formatPrice(pos.entry_price)}`,
        padLeft + plotW + 5,
        yEntry + 3
      );
    }

    // Live market price line + Candle countdown badge on price axis
    if (latestCandle) {
      const yNow = yForPrice(latestCandle.close);
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(padLeft, yNow);
      ctx.lineTo(padLeft + plotW, yNow);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#2563eb';
      ctx.fillRect(padLeft + plotW + 2, yNow - 11, padRight - 4, 22);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(formatPrice(latestCandle.close), padLeft + plotW + 6, yNow + 4);

      // Show live candle countdown directly beneath price tag
      const timerY = Math.min(padTop + plotH - 6, yNow + 24);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(padLeft + plotW + 2, timerY - 9, padRight - 4, 16);
      ctx.fillStyle = '#93c5fd';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText(countdownText, padLeft + plotW + 6, timerY + 3);
    }

    // Crosshair
    if (mousePos && mousePos.x >= padLeft && mousePos.x <= padLeft + plotW) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(mousePos.x, padTop);
      ctx.lineTo(mousePos.x, padTop + plotH);
      ctx.moveTo(padLeft, mousePos.y);
      ctx.lineTo(padLeft + plotW, mousePos.y);
      ctx.stroke();
      ctx.restore();
    }
  }, [
    safeCandles,
    slice,
    latestCandle,
    safeOpenPositions,
    symbol,
    mousePos,
    visibleCount,
    containerSize,
    intervalSec,
    countdownText,
  ]);

  const updatePointer = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      setMousePos({ x, y });

      const padRight = rect.width < 460 ? 68 : 82;
      const plotW = Math.max(100, rect.width - 10 - padRight);
      const slotCount = Math.max(slice.length, Math.min(visibleCount, 24));
      const step = plotW / slotCount;
      const xStartOffset = slotCount > slice.length ? (slotCount - slice.length) * step * 0.5 : 0;
      const relX = x - 10 - xStartOffset;
      const usedW = slice.length * step;
      if (relX >= 0 && relX <= usedW && slice.length > 0) {
        const idx = Math.min(slice.length - 1, Math.max(0, Math.floor(relX / step)));
        setHoverIndex(idx);
      } else {
        setHoverIndex(null);
      }
    },
    [slice.length, visibleCount]
  );

  const handleZoomStep = (delta: number) => {
    setVisibleCount((prev) => Math.min(160, Math.max(20, prev + delta)));
  };

  return (
    <div className="flex flex-col h-full bg-[#0D1320] border border-slate-800/80 rounded-2xl overflow-hidden">
      {/* Row 1: Chart Header (Symbol | Selected Timeframe | Live Quote | Candle Countdown | OHLC | Zoom) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-4 py-2.5 border-b border-slate-800/80 bg-[#111827]/85">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-sm sm:text-base text-slate-100">
              {symbol}
            </span>
            <span className="text-slate-600" aria-hidden="true">|</span>
            <span className="font-mono font-bold text-xs sm:text-sm text-blue-400">
              {timeframe}
            </span>
            {assetName && (
              <span className="hidden xl:inline text-xs text-slate-400">· {assetName}</span>
            )}
            {typeof payoutRate === 'number' && (
              <span className="text-xs font-mono font-semibold text-emerald-400">
                +{Math.round(payoutRate * 100)}%
              </span>
            )}
          </div>
          {livePrice > 0 && (
            <span
              className={`font-mono text-sm sm:text-base font-bold tabular-nums ${
                priceUp ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatPrice(livePrice)}
            </span>
          )}
          <span
            title="Time remaining in current candle"
            className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-blue-300"
          >
            <Clock className="w-3 h-3" />
            <span>Candle {countdownText}</span>
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {activeCandle && (
            <div className="hidden lg:flex items-center gap-2.5 text-xs font-mono tabular-nums text-slate-400">
              <span>O {formatPrice(activeCandle.open)}</span>
              <span>H {formatPrice(activeCandle.high)}</span>
              <span>L {formatPrice(activeCandle.low)}</span>
              <span className={activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-rose-400'}>
                C {formatPrice(activeCandle.close)}
              </span>
            </div>
          )}

          <div className="flex items-center gap-1">
            {clampedPan > 0 && (
              <button
                type="button"
                onClick={() => setPanOffset(0)}
                title="Jump to latest live candle"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded-md bg-blue-600/20 text-blue-300 hover:bg-blue-600/30"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Live</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => handleZoomStep(-15)}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => handleZoomStep(15)}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            {[35, 55, 90].map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setVisibleCount(cnt)}
                className={`px-2 py-1 text-[11px] font-mono rounded-md transition-colors ${
                  visibleCount === cnt
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {cnt}c
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2: Always-Visible Horizontally Scrollable Candle Timeframe Selector */}
      <div
        role="toolbar"
        aria-label="Candle timeframe selector"
        className="flex items-center gap-1.5 px-3 sm:px-4 py-2 border-b border-slate-800/80 bg-[#0A0E17]/90 overflow-x-auto"
      >
        <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap pr-1 shrink-0">
          Candle:
        </span>
        {CANDLE_TIMEFRAME_OPTIONS.map((opt) => {
          const isActive = timeframe === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={isActive}
              title={opt.fullLabel}
              onClick={() => onSelectTimeframe(opt.value)}
              className={`min-h-[36px] min-w-[42px] px-2.5 py-1.5 rounded-lg border text-xs font-mono font-semibold whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-[#111827] border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Mobile Compact OHLC Line (so open/high/low/close updates are readable on small screens too) */}
      {activeCandle && (
        <div className="flex lg:hidden items-center justify-between px-3.5 py-1.5 border-b border-slate-800/60 bg-[#0D1320] text-[11px] font-mono tabular-nums text-slate-400">
          <span>O {formatPrice(activeCandle.open)}</span>
          <span>H {formatPrice(activeCandle.high)}</span>
          <span>L {formatPrice(activeCandle.low)}</span>
          <span className={activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-rose-400'}>
            C {formatPrice(activeCandle.close)}
          </span>
        </div>
      )}

      {/* Responsive Canvas Viewport */}
      <div ref={containerRef} className="relative flex-1 min-h-[340px] sm:min-h-[420px] lg:min-h-[480px] w-full">
        {loading && safeCandles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400 pointer-events-none">
            Loading {symbol} ({timeframe}) candles...
          </div>
        )}

        {!loading && safeCandles.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
            <div className="text-sm font-display font-semibold text-slate-200">
              Historical Candle Data Unavailable
            </div>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              No recorded {timeframe} candle history exists yet for {symbol}. Live candles will render here as market ticks arrive.
            </p>
          </div>
        )}

        {!loading && safeCandles.length > 0 && !hasSufficientHistory && (
          <div className="absolute top-2.5 left-3 z-10 max-w-[82%] px-3 py-1.5 rounded-lg bg-[#111827]/90 border border-slate-700/80 text-[11px] text-amber-200 pointer-events-none">
            Prior historical candles for {timeframe} are unavailable — showing live aggregated interval ({safeCandles.length} candle recorded).
          </div>
        )}

        <canvas
          ref={canvasRef}
          onMouseDown={(e) => {
            dragStateRef.current = {
              active: true,
              startX: e.clientX,
              startPan: clampedPan,
            };
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (dragStateRef.current.active && safeCandles.length > visibleCount) {
              const dx = e.clientX - dragStateRef.current.startX;
              const pxPerCandle = Math.max(4, (rect.width - 92) / visibleCount);
              const shift = Math.round(dx / pxPerCandle);
              const nextPan = Math.min(maxPan, Math.max(0, dragStateRef.current.startPan + shift));
              setPanOffset(nextPan);
            }
            updatePointer(e.clientX, e.clientY, rect);
          }}
          onMouseUp={() => {
            dragStateRef.current.active = false;
          }}
          onMouseLeave={() => {
            dragStateRef.current.active = false;
            setMousePos(null);
            setHoverIndex(null);
          }}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > 2) {
              handleZoomStep(e.deltaY > 0 ? 5 : -5);
            }
          }}
          onTouchStart={(e) => {
            const touch = e.touches[0];
            if (touch) {
              dragStateRef.current = {
                active: true,
                startX: touch.clientX,
                startPan: clampedPan,
              };
              updatePointer(touch.clientX, touch.clientY, e.currentTarget.getBoundingClientRect());
            }
          }}
          onTouchMove={(e) => {
            const touch = e.touches[0];
            if (touch) {
              const rect = e.currentTarget.getBoundingClientRect();
              if (dragStateRef.current.active && safeCandles.length > visibleCount) {
                const dx = touch.clientX - dragStateRef.current.startX;
                const pxPerCandle = Math.max(4, (rect.width - 78) / visibleCount);
                const shift = Math.round(dx / pxPerCandle);
                const nextPan = Math.min(maxPan, Math.max(0, dragStateRef.current.startPan + shift));
                setPanOffset(nextPan);
              }
              updatePointer(touch.clientX, touch.clientY, rect);
            }
          }}
          onTouchEnd={() => {
            dragStateRef.current.active = false;
            setMousePos(null);
            setHoverIndex(null);
          }}
          className="block w-full h-full cursor-crosshair touch-pan-y"
        />
      </div>
    </div>
  );
};
