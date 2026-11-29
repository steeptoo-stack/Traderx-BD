import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import type { Candle, CandleTimeframe, TradePosition } from '../types';
import { CHART_TIMEFRAME_OPTIONS, TIMEFRAME_SECONDS_MAP } from '../timeframes';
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
  closedPositions?: TradePosition[];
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

function formatEntryAmount(amount: number): string {
  if (!Number.isFinite(amount)) return '৳0';
  return Number.isInteger(amount)
    ? `৳${amount.toLocaleString('en-BD')}`
    : `৳${amount.toFixed(2)}`;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  symbol,
  timeframe = '1m',
  onSelectTimeframe,
  candles = [],
  hasSufficientHistory = true,
  loading = false,
  serverTimeOffsetSec = 0,
  openPositions = [],
  closedPositions = [],
}) => {
  const safeCandles = Array.isArray(candles) ? candles : [];
  const safeOpenPositions = Array.isArray(openPositions) ? openPositions : [];
  const safeClosedPositions = Array.isArray(closedPositions) ? closedPositions : [];
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; startPan: number }>({
    active: false,
    startX: 0,
    startPan: 0,
  });

  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 24 : 40
  );
  const [panOffset, setPanOffset] = useState<number>(0);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [nowSec, setNowSec] = useState<number>(
    Math.floor(Date.now() / 1000) + serverTimeOffsetSec
  );

  const intervalSec = TIMEFRAME_SECONDS_MAP[timeframe] || 60;
  const selectedTfOption =
    CHART_TIMEFRAME_OPTIONS.find((o) => o.value === timeframe) || CHART_TIMEFRAME_OPTIONS[3];

  // Keep latest candles centered/anchored whenever asset or timeframe changes
  useEffect(() => {
    setPanOffset(0);
    setHoverIndex(null);
  }, [symbol, timeframe]);

  // Close timeframe dropdown on outside tap/click
  useEffect(() => {
    if (!tfMenuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setTfMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [tfMenuOpen]);

  // Live synced 1-second timer for candle close countdown & marker lifecycle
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

  // Collect all open trades for this asset + trades that just closed within the last 5s (for visual status update)
  const symbolMarkers = useMemo(() => {
    const openForAsset = safeOpenPositions.filter((p) => p.asset_symbol === symbol);
    const openIds = new Set(openForAsset.map((p) => p.id));
    const recentlyClosed = safeClosedPositions.filter(
      (p) =>
        p.asset_symbol === symbol &&
        !openIds.has(p.id) &&
        p.settled_at !== null &&
        nowSec - p.settled_at <= 5
    );
    return [...openForAsset, ...recentlyClosed].sort(
      (a, b) => a.opened_at - b.opened_at || a.id - b.id
    );
  }, [safeOpenPositions, safeClosedPositions, symbol, nowSec]);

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

  // Compute balanced horizontal candle placement so latest candle stays clearly visible inside chart area
  const getPlotGeometry = useCallback(
    (width: number) => {
      const padRight = width < 460 ? 60 : 74;
      const padLeft = 8;
      const plotW = Math.max(100, width - padLeft - padRight);
      const rightBufferSlots = clampedPan === 0 ? Math.max(4, Math.round(visibleCount * 0.22)) : 0;

      if (slice.length === 0) {
        return { padLeft, padRight, plotW, step: plotW / visibleCount, xStartOffset: 0 };
      }

      const targetSlots = Math.max(slice.length + rightBufferSlots, Math.min(visibleCount, 18));
      const step = plotW / targetSlots;

      const occupiedWidth = (slice.length + rightBufferSlots) * step;
      const xStartOffset =
        occupiedWidth < plotW * 0.9 ? Math.max(0, (plotW - occupiedWidth) * 0.5) : 0;

      return { padLeft, padRight, plotW, step, xStartOffset };
    },
    [clampedPan, slice.length, visibleCount]
  );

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

    const { padLeft, padRight, plotW, step, xStartOffset } = getPlotGeometry(width);
    const padTop = 14;
    const padBottom = 22;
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
    for (const pos of symbolMarkers) {
      if (pos.entry_price < minP) minP = pos.entry_price;
      if (pos.entry_price > maxP) maxP = pos.entry_price;
    }

    const span = maxP - minP || maxP * 0.002 || 1;
    minP -= span * 0.14;
    maxP += span * 0.14;
    const range = maxP - minP;

    const yForPrice = (p: number) => padTop + ((maxP - p) / range) * plotH;
    const priceForY = (y: number) => maxP - ((y - padTop) / plotH) * range;

    // Crisp horizontal grid lines + right price axis labels
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
    ctx.lineWidth = 1;
    ctx.font = width < 460 ? '500 10px "JetBrains Mono", monospace' : '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'left';

    const gridSteps = 5;
    for (let i = 0; i <= gridSteps; i++) {
      const y = padTop + (i / gridSteps) * plotH;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      const pVal = priceForY(y);
      ctx.fillText(formatPrice(pVal), padLeft + plotW + 6, y + 3.5);
    }

    const candleW = Math.max(5, Math.min(20, step * 0.68));

    // Vertical time ticks along bottom
    const tickCount = width < 480 ? 3 : 5;
    const timeStep = Math.max(1, Math.floor(slice.length / tickCount));
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'center';
    for (let i = 0; i < slice.length; i += timeStep) {
      const x = padLeft + xStartOffset + i * step + step / 2;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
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
      ctx.fillText(label, x, height - 5);
    }

    // Draw candles (emerald green up, crimson red down)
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
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(2.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(cx - candleW / 2, bodyTop, candleW, bodyH);
    }

    // -----------------------------------------------------------------------
    // INDIVIDUAL TRADE ENTRY LINES & NON-OVERLAPPING AMOUNT BADGES
    // -----------------------------------------------------------------------
    if (symbolMarkers.length > 0) {
      const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
      const firstSliceTs = slice[0].timestamp;
      const lastSliceTs = slice[slice.length - 1].timestamp;

      // Map candle timestamps for quick exact X anchor resolution
      const sliceIndexByTs = new Map<number, number>();
      for (let i = 0; i < slice.length; i++) {
        sliceIndexByTs.set(slice[i].timestamp, i);
      }

      for (const pos of symbolMarkers) {
        const yEntry = yForPrice(pos.entry_price);
        const isBuy = pos.direction === 'UP';
        const isOpen = pos.status === 'OPEN';

        const baseColor = isBuy ? '#10b981' : '#f43f5e';
        const badgeBg = !isOpen
          ? pos.status === 'WON'
            ? '#065f46'
            : pos.status === 'REFUNDED'
            ? '#78350f'
            : '#4c0519'
          : isBuy
          ? '#064e3b'
          : '#881337';
        const borderColor = !isOpen
          ? pos.status === 'WON'
            ? '#34d399'
            : pos.status === 'REFUNDED'
            ? '#fbbf24'
            : '#fb7185'
          : baseColor;

        // Resolve candle anchor X from trade opened_at
        const entryBucket = Math.floor(pos.opened_at / intervalSec) * intervalSec;
        let lineStartX = padLeft;
        let anchorDotX: number | null = null;

        if (entryBucket >= firstSliceTs) {
          const exactIdx = sliceIndexByTs.get(entryBucket);
          if (exactIdx !== undefined) {
            anchorDotX = padLeft + xStartOffset + exactIdx * step + step / 2;
            lineStartX = anchorDotX;
          } else if (entryBucket >= lastSliceTs) {
            anchorDotX = padLeft + xStartOffset + (slice.length - 1) * step + step / 2;
            lineStartX = anchorDotX;
          }
        }

        // Draw individual horizontal entry-price line for this trade
        ctx.save();
        ctx.globalAlpha = isOpen ? 0.92 : 0.65;
        ctx.setLineDash(isOpen ? [5, 3] : [2, 3]);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = isOpen ? 1.35 : 1.1;
        ctx.beginPath();
        ctx.moveTo(lineStartX, yEntry);
        ctx.lineTo(padLeft + plotW, yEntry);
        ctx.stroke();
        ctx.restore();

        // Draw entry anchor dot at exact candle & entry price
        if (anchorDotX !== null) {
          ctx.save();
          ctx.globalAlpha = isOpen ? 1 : 0.7;
          ctx.fillStyle = borderColor;
          ctx.beginPath();
          ctx.arc(anchorDotX, yEntry, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0D1320';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        }

        // Build compact badge label showing exact trade amount + direction/settlement state
        const amtLabel = formatEntryAmount(pos.amount);
        const badgeText = isOpen
          ? `${isBuy ? '▲' : '▼'} ${amtLabel}`
          : pos.status === 'WON'
          ? `✓ ${amtLabel}`
          : pos.status === 'REFUNDED'
          ? `↺ ${amtLabel}`
          : `✕ ${amtLabel}`;

        ctx.font = '700 9.5px "JetBrains Mono", monospace';
        const textWidth = ctx.measureText(badgeText).width;
        const badgeW = Math.ceil(textWidth) + 10;
        const badgeH = 15;
        const minX = padLeft + 4;
        const maxX = Math.max(minX, padLeft + plotW - badgeW - 4);
        const idealY = Math.min(padTop + plotH - badgeH - 2, Math.max(padTop + 2, yEntry - badgeH / 2));

        // 2D collision-free placement along entry line (horizontal stagger first, then tight vertical lane offset)
        const dyCandidates = [0, -17, 17, -34, 34, -51, 51, -68, 68];
        let chosenX = maxX;
        let chosenY = idealY;
        let foundSpot = false;

        for (const dy of dyCandidates) {
          const candidateY = Math.min(
            padTop + plotH - badgeH - 2,
            Math.max(padTop + 2, idealY + dy)
          );
          for (let cx = maxX; cx >= minX; cx -= 4) {
            const overlaps = placedBoxes.some(
              (b) =>
                cx < b.x + b.w + 3 &&
                cx + badgeW + 3 > b.x &&
                candidateY < b.y + b.h + 2 &&
                candidateY + badgeH + 2 > b.y
            );
            if (!overlaps) {
              chosenX = cx;
              chosenY = candidateY;
              foundSpot = true;
              break;
            }
          }
          if (foundSpot) break;
        }

        placedBoxes.push({ x: chosenX, y: chosenY, w: badgeW, h: badgeH });

        // Draw subtle vertical stem if badge stepped above/below its entry line
        const badgeCenterY = chosenY + badgeH / 2;
        if (Math.abs(badgeCenterY - yEntry) > badgeH / 2 + 1) {
          ctx.save();
          ctx.strokeStyle = borderColor;
          ctx.globalAlpha = 0.65;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(chosenX + badgeW / 2, yEntry);
          ctx.lineTo(
            chosenX + badgeW / 2,
            badgeCenterY < yEntry ? chosenY + badgeH : chosenY
          );
          ctx.stroke();
          ctx.restore();
        }

        // Draw rounded compact entry badge
        ctx.save();
        ctx.globalAlpha = isOpen ? 0.96 : 0.8;
        ctx.fillStyle = badgeBg;
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(chosenX, chosenY, badgeW, badgeH, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, chosenX + badgeW / 2, chosenY + badgeH / 2 + 0.5);
        ctx.restore();
      }
      ctx.textBaseline = 'alphabetic';
    }

    // Horizontal current-price line + active candle dot + right axis price tag
    if (latestCandle) {
      const yNow = yForPrice(latestCandle.close);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(padLeft, yNow);
      ctx.lineTo(padLeft + plotW, yNow);
      ctx.stroke();
      ctx.restore();

      if (clampedPan === 0 && slice.length > 0) {
        const lastCx = padLeft + xStartOffset + (slice.length - 1) * step + step / 2;
        ctx.fillStyle = '#3b82f6';
        ctx.beginPath();
        ctx.arc(lastCx, yNow, 3.4, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = '#2563eb';
      ctx.fillRect(padLeft + plotW + 2, yNow - 10, padRight - 4, 20);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(formatPrice(latestCandle.close), padLeft + plotW + 5, yNow + 3.5);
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
    symbolMarkers,
    symbol,
    mousePos,
    visibleCount,
    containerSize,
    intervalSec,
    clampedPan,
    getPlotGeometry,
  ]);

  const updatePointer = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      setMousePos({ x, y });

      const { padLeft, step, xStartOffset } = getPlotGeometry(rect.width);
      const relX = x - padLeft - xStartOffset;
      const usedW = slice.length * step;
      if (relX >= 0 && relX <= usedW && slice.length > 0) {
        const idx = Math.min(slice.length - 1, Math.max(0, Math.floor(relX / step)));
        setHoverIndex(idx);
      } else {
        setHoverIndex(null);
      }
    },
    [getPlotGeometry, slice.length]
  );

  const handleZoomStep = (delta: number) => {
    setVisibleCount((prev) => Math.min(100, Math.max(12, prev + delta)));
  };

  return (
    <div className="flex flex-col h-full bg-[#0D1320] border border-slate-800/80 rounded-2xl">
      {/* Large Centered Responsive Candlestick Canvas */}
      <div
        ref={containerRef}
        className="relative w-full h-[48vh] min-h-[315px] max-h-[470px] sm:h-auto sm:min-h-[430px] sm:max-h-none lg:flex-1 lg:min-h-[560px] overflow-hidden rounded-t-2xl"
      >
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
          <div className="absolute top-2 left-2.5 z-10 max-w-[80%] px-2 py-0.5 rounded-md bg-[#111827]/90 border border-slate-700/80 text-[10px] text-amber-200 pointer-events-none">
            Aggregating {timeframe} interval ({safeCandles.length} candle).
          </div>
        )}

        {hoverIndex !== null && activeCandle && (
          <div className="absolute top-2 left-2.5 z-10 px-2 py-1 rounded-md bg-[#0A0E17]/85 border border-slate-800 text-[10px] font-mono tabular-nums text-slate-300 flex items-center gap-2 pointer-events-none">
            <span>O {formatPrice(activeCandle.open)}</span>
            <span>H {formatPrice(activeCandle.high)}</span>
            <span>L {formatPrice(activeCandle.low)}</span>
            <span className={activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-rose-400'}>
              C {formatPrice(activeCandle.close)}
            </span>
          </div>
        )}

        {clampedPan > 0 && (
          <button
            type="button"
            onClick={() => setPanOffset(0)}
            title="Jump to latest live candle"
            className="absolute top-2 right-2 z-10 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-md bg-blue-600/85 text-white hover:bg-blue-500 shadow cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Live</span>
          </button>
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
              const pxPerCandle = Math.max(4, (rect.width - 80) / visibleCount);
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
              handleZoomStep(e.deltaY > 0 ? 4 : -4);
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
                const pxPerCandle = Math.max(4, (rect.width - 70) / visibleCount);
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

      {/* Compact Market Indicator & Timeframe Dropdown Strip */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-slate-800/80 bg-[#111827]/95 rounded-b-2xl">
        {/* Simplified Market Indicator: 1 colored dot + symbol + essential live price */}
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              priceUp ? 'bg-emerald-400' : 'bg-rose-400'
            }`}
          />
          <span className="font-display font-semibold text-xs text-slate-300 truncate">
            {symbol}
          </span>
          {livePrice > 0 && (
            <span
              className={`font-mono text-xs sm:text-sm font-bold tabular-nums whitespace-nowrap ${
                priceUp ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatPrice(livePrice)}
            </span>
          )}
          <span className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
            {countdownText}
          </span>
        </div>

        {/* Compact Single Timeframe Dropdown Selector */}
        <div ref={dropdownRef} className="relative shrink-0">
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={tfMenuOpen}
            aria-label={`Candle timeframe ${selectedTfOption.fullLabel}`}
            onClick={() => setTfMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 min-h-[30px] px-2.5 py-1 rounded-lg bg-[#0A0E17] border border-slate-700/80 hover:border-blue-500/70 text-xs font-mono font-semibold text-slate-100 transition-colors cursor-pointer"
          >
            <span>{selectedTfOption.label}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                tfMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {tfMenuOpen && (
            <div
              role="listbox"
              aria-label="Candle timeframe options"
              className="absolute bottom-full right-0 mb-1.5 w-36 bg-[#0D1320] border border-slate-700/90 rounded-xl shadow-2xl py-1 z-40"
            >
              {CHART_TIMEFRAME_OPTIONS.map((opt) => {
                const isActive = opt.value === timeframe;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onClick={() => {
                      onSelectTimeframe(opt.value);
                      setTfMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-600/20 text-blue-300 font-semibold'
                        : 'text-slate-300 hover:bg-slate-800/70'
                    }`}
                  >
                    <span>{opt.fullLabel}</span>
                    <span className="font-mono text-[11px] opacity-75">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
