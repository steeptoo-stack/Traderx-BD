export type CandleTimeframe =
  | '5s'
  | '10s'
  | '15s'
  | '30s'
  | '1m'
  | '2m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '1h'
  | '4h'
  | '1D';

export interface TimeframeOption {
  value: CandleTimeframe;
  label: string;
  fullLabel: string;
  seconds: number;
}

export const DEFAULT_CANDLE_TIMEFRAME: CandleTimeframe = '1m';

export const CHART_TIMEFRAME_OPTIONS: TimeframeOption[] = [
  { value: '5s', label: '5s', fullLabel: '5 seconds', seconds: 5 },
  { value: '15s', label: '15s', fullLabel: '15 seconds', seconds: 15 },
  { value: '30s', label: '30s', fullLabel: '30 seconds', seconds: 30 },
  { value: '1m', label: '1m', fullLabel: '1 minute', seconds: 60 },
  { value: '2m', label: '2m', fullLabel: '2 minutes', seconds: 120 },
  { value: '10m', label: '10m', fullLabel: '10 minutes', seconds: 600 },
];

export const CANDLE_TIMEFRAME_OPTIONS: TimeframeOption[] = [
  { value: '5s', label: '5s', fullLabel: '5 Seconds', seconds: 5 },
  { value: '10s', label: '10s', fullLabel: '10 Seconds', seconds: 10 },
  { value: '15s', label: '15s', fullLabel: '15 Seconds', seconds: 15 },
  { value: '30s', label: '30s', fullLabel: '30 Seconds', seconds: 30 },
  { value: '1m', label: '1m', fullLabel: '1 Minute', seconds: 60 },
  { value: '2m', label: '2m', fullLabel: '2 Minutes', seconds: 120 },
  { value: '3m', label: '3m', fullLabel: '3 Minutes', seconds: 180 },
  { value: '5m', label: '5m', fullLabel: '5 Minutes', seconds: 300 },
  { value: '10m', label: '10m', fullLabel: '10 Minutes', seconds: 600 },
  { value: '15m', label: '15m', fullLabel: '15 Minutes', seconds: 900 },
  { value: '30m', label: '30m', fullLabel: '30 Minutes', seconds: 1800 },
  { value: '1h', label: '1h', fullLabel: '1 Hour', seconds: 3600 },
  { value: '4h', label: '4h', fullLabel: '4 Hours', seconds: 14400 },
  { value: '1D', label: '1D', fullLabel: '1 Day', seconds: 86400 },
];

export const TIMEFRAME_SECONDS_MAP: Record<CandleTimeframe, number> = {
  '5s': 5,
  '10s': 10,
  '15s': 15,
  '30s': 30,
  '1m': 60,
  '2m': 120,
  '3m': 180,
  '5m': 300,
  '10m': 600,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400,
};

export function isValidTimeframe(val: unknown): val is CandleTimeframe {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS_MAP, val);
}

export interface OHLCVCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Deterministically aggregates chronological lower-timeframe OHLCV candles
 * into buckets aligned to `intervalSeconds`. Never fabricates missing intervals.
 */
export function aggregateCandlesByInterval(
  rawCandles: OHLCVCandle[],
  intervalSeconds: number,
  maxCandles = 200
): OHLCVCandle[] {
  if (rawCandles.length === 0 || intervalSeconds <= 0) return [];

  const buckets: OHLCVCandle[] = [];
  for (const c of rawCandles) {
    const bucketTs = Math.floor(c.timestamp / intervalSeconds) * intervalSeconds;
    const prev = buckets.length > 0 ? buckets[buckets.length - 1] : null;
    if (prev && prev.timestamp === bucketTs) {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    } else if (!prev || bucketTs > prev.timestamp) {
      buckets.push({
        timestamp: bucketTs,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    }
  }

  return buckets.length > maxCandles ? buckets.slice(-maxCandles) : buckets;
}
