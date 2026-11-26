import React, { useEffect, useRef, useState } from 'react';
import type { Candle, TradePosition } from '../types';
import { formatPrice } from '../api';

interface CandlestickChartProps {
  symbol: string;
  candles: Candle[];
  openPositions: TradePosition[];
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  symbol,
  candles,
  openPositions,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const [visibleCount, setVisibleCount] = useState(65);

  const slice = candles.slice(-visibleCount);
  const activeCandle =
    hoverIndex !== null && slice[hoverIndex]
      ? slice[hoverIndex]
      : slice.length > 0
      ? slice[slice.length - 1]
      : null;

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

    // Chart margins
    const padRight = 76;
    const padTop = 18;
    const padBottom = 28;
    const padLeft = 12;
    const plotW = Math.max(100, width - padLeft - padRight);
    const plotH = Math.max(100, height - padTop - padBottom);

    if (slice.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '13px "DM Sans", sans-serif';
      ctx.fillText('Loading market candles...', 24, height / 2);
      return;
    }

    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of slice) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    for (const pos of openPositions) {
      if (pos.asset_symbol === symbol) {
        if (pos.entry_price < minP) minP = pos.entry_price;
        if (pos.entry_price > maxP) maxP = pos.entry_price;
      }
    }

    const span = maxP - minP || maxP * 0.002 || 1;
    minP -= span * 0.12;
    maxP += span * 0.12;
    const range = maxP - minP;

    const yForPrice = (p: number) => padTop + ((maxP - p) / range) * plotH;
    const priceForY = (y: number) => maxP - ((y - padTop) / plotH) * range;

    // Horizontal grid lines + right price axis
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    ctx.lineWidth = 1;
    ctx.font = '11px "JetBrains Mono", monospace';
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
      ctx.fillText(formatPrice(pVal), padLeft + plotW + 8, y + 4);
    }

    // Candle geometry
    const step = plotW / slice.length;
    const candleW = Math.max(3, Math.min(14, step * 0.65));

    // Vertical time ticks
    const timeStep = Math.max(1, Math.floor(slice.length / 6));
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    for (let i = 0; i < slice.length; i += timeStep) {
      const x = padLeft + i * step + step / 2;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      const d = new Date(slice[i].timestamp * 1000);
      const label = d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      ctx.fillText(label, x, height - 8);
    }

    // Draw candles
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      const cx = padLeft + i * step + step / 2;
      const isBull = c.close >= c.open;
      const color = isBull ? '#10b981' : '#ef4444';

      const yHigh = yForPrice(c.high);
      const yLow = yForPrice(c.low);
      const yOpen = yForPrice(c.open);
      const yClose = yForPrice(c.close);

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      // Body
      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(cx - candleW / 2, bodyTop, candleW, bodyH);
    }

    // Open trade entry markers
    for (const pos of openPositions) {
      if (pos.asset_symbol !== symbol) continue;
      const yEntry = yForPrice(pos.entry_price);
      const lineCol = pos.direction === 'UP' ? '#10b981' : '#ef4444';
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(padLeft, yEntry);
      ctx.lineTo(padLeft + plotW, yEntry);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = lineCol;
      ctx.fillRect(padLeft + plotW + 2, yEntry - 9, padRight - 4, 18);
      ctx.fillStyle = '#090d16';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`${pos.direction} ${formatPrice(pos.entry_price)}`, padLeft + plotW + 6, yEntry + 3);
    }

    // Current market price line
    const last = slice[slice.length - 1];
    const yNow = yForPrice(last.close);
    ctx.save();
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, yNow);
    ctx.lineTo(padLeft + plotW, yNow);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#2563eb';
    ctx.fillRect(padLeft + plotW + 2, yNow - 10, padRight - 4, 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(formatPrice(last.close), padLeft + plotW + 7, yNow + 4);

    // Hover crosshair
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
  }, [candles, slice, openPositions, symbol, mousePos, visibleCount]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setMousePos({ x, y });

    const plotW = Math.max(100, rect.width - 12 - 76);
    const relX = x - 12;
    if (relX >= 0 && relX <= plotW && slice.length > 0) {
      const idx = Math.min(slice.length - 1, Math.max(0, Math.floor((relX / plotW) * slice.length)));
      setHoverIndex(idx);
    } else {
      setHoverIndex(null);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#0D1320] border border-slate-800/80 rounded-lg overflow-hidden">
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-800/80 bg-[#111827]/70">
        <div className="flex items-center gap-4 text-xs">
          <span className="font-display font-semibold text-slate-100">{symbol}</span>
          {activeCandle && (
            <div className="flex items-center gap-3 font-mono tabular-nums text-slate-400">
              <span>O {formatPrice(activeCandle.open)}</span>
              <span>H {formatPrice(activeCandle.high)}</span>
              <span>L {formatPrice(activeCandle.low)}</span>
              <span
                className={
                  activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-rose-400'
                }
              >
                C {formatPrice(activeCandle.close)}
              </span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-slate-500 mr-1">Zoom</span>
          {[40, 65, 100].map((cnt) => (
            <button
              key={cnt}
              type="button"
              onClick={() => setVisibleCount(cnt)}
              className={`px-2.5 py-1 text-xs font-mono rounded transition-colors ${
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

      {/* Canvas Viewport */}
      <div ref={containerRef} className="relative flex-1 min-h-[340px] w-full">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            setMousePos(null);
            setHoverIndex(null);
          }}
          className="block w-full h-full cursor-crosshair"
        />
      </div>
    </div>
  );
};
