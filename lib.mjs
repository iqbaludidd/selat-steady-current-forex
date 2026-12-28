// Selat Steady Current: pure strategy logic for predicted-forex-week-01.
// Lessons baked in from earlier predicted.gg races:
// - cap enforced on every cycle from actual fills + open orders, never from intent
// - a reprice/top-up can never stack past the cap (stale-reprice balloon, 27 Dec)
// - split-level lock/halt relative to split-start equity, reset every split
// - flat before every 17:00 New York split cut and before the year-end close
// - few, staged, trend-confirmed entries; fee/spread budgeted before size

export const CFG = {
  grossCap: 2.6,          // x equity, hard cap across all pairs
  pairCap: 1.5,           // x equity per pair
  stage1Gross: 1.3,       // first stage gross when a signal first qualifies
  addGross: 2.4,          // only after split PnL proves the idea
  addOnlyAbove: 0.0025,   // split PnL fraction required before adding
  chunkUsd: 20000,        // max one order (venue cap is 25% of equity)
  probeUsd: 10000,        // very first order of the race
  signalMin: 0.00035,     // |score| floor (score is in return units)
  lockFlat: 0.015,        // +1.5% in a split: flat, done for the split
  trimAt: 0.010,          // +1.0%: trim to half target
  trimFloor: 0.006,       // after trim, falling back to +0.6%: flat
  haltAt: -0.007,         // -0.7% in a split: flat, done for the split
  giveback: 0.0045,       // peak giveback that flattens when peak > +0.8%
  givebackArm: 0.008,
  noEntryAfterNy: 16 * 60,       // minutes after NY midnight
  flattenFromNy: 16 * 60 + 30,
};

export const SYMBOLS = [
  { symbol: 'EUR-USD.KRAKEN', kraken: 'EURUSD' },
  { symbol: 'GBP-USD.KRAKEN', kraken: 'GBPUSD' },
  { symbol: 'AUD-USD.KRAKEN', kraken: 'AUDUSD' },
  { symbol: 'USD-CAD.KRAKEN', kraken: 'USDCAD' },
  { symbol: 'USD-CHF.KRAKEN', kraken: 'USDCHF' },
  { symbol: 'USD-JPY.MASSIVE_FX', kraken: 'USDJPY' },
];

export function ema(xs, n) {
  const a = 2 / (n + 1);
  let e = xs[0];
  for (const x of xs.slice(1)) e = a * x + (1 - a) * e;
  return e;
}

/** Trend score from 15-minute closes: EMA spread plus 4h momentum, both in return units. */
export function trendScore(closes) {
  if (!closes || closes.length < 40) return null;
  const tail = closes.slice(-64);
  const last = tail[tail.length - 1];
  const emaDiff = ema(tail, 6) / ema(tail, 24) - 1;
  const mom4h = last / tail[tail.length - 17] - 1;
  const mom1h = last / tail[tail.length - 5] - 1;
  // Require the fast trend and the 4h move to agree; disagreement scores near zero.
  if (Math.sign(emaDiff) !== Math.sign(mom4h)) return emaDiff * 0.25;
  return emaDiff + mom4h * 0.35 + mom1h * 0.25;
}

/** USD value of one unit of base currency. Only USD-sided pairs are traded. */
export function unitValueUsd(symbol, price) {
  const [base, quote] = symbol.split('.')[0].split('-');
  if (quote === 'USD') return price;
  if (base === 'USD') return 1;
  throw new Error(`${symbol} has no USD side`);
}

/** New York wall-clock parts for a Date. */
export function nyParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short',
  });
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: (Number(p.hour) % 24) * 60 + Number(p.minute),
    weekday: p.weekday,
  };
}

/** Split label = NY date of the 17:00 cut that ends the current split. */
export function splitLabel(date = new Date()) {
  const ny = nyParts(date);
  if (ny.minutes < 17 * 60) return ny.date;
  const next = new Date(date.getTime() + 24 * 3600 * 1000);
  return nyParts(next).date;
}

export function marketOpen(date = new Date()) {
  const ny = nyParts(date);
  // Year-end close: Thu 31 Dec 17:00 NY to Sun 3 Jan 17:00 NY.
  const t = date.getTime();
  if (t >= Date.UTC(2026, 11, 31, 22, 0) && t < Date.UTC(2027, 0, 3, 22, 0)) return false;
  if (ny.weekday === 'Sat') return false;
  if (ny.weekday === 'Sun' && ny.minutes < 17 * 60) return false;
  if (ny.weekday === 'Fri' && ny.minutes >= 17 * 60) return false;
  // Daily rollover pause 16:55-17:15 NY.
  if (ny.minutes >= 16 * 60 + 55 && ny.minutes < 17 * 60 + 15) return false;
  return true;
}

/**
 * Decide the split-level action from PnL since split start.
 * Returns 'trade' | 'trim' | 'flat-halt' | 'flat-lock'.
 */
export function splitAction(pnlFrac, peakFrac, trimmed) {
  if (pnlFrac >= CFG.lockFlat) return 'flat-lock';
  if (pnlFrac <= CFG.haltAt) return 'flat-halt';
  if (peakFrac >= CFG.givebackArm && peakFrac - pnlFrac >= CFG.giveback) return 'flat-lock';
  if (trimmed && pnlFrac <= CFG.trimFloor) return 'flat-lock';
  if (!trimmed && pnlFrac >= CFG.trimAt) return 'trim';
  return 'trade';
}

/**
 * Signed target notional (USD) per symbol.
 * scores: Map symbol -> score. Only the top two qualifying, same-USD-factor
 * pairs count as one bet, so the second gets half weight.
 */
export function targetNotionals(scores, equity, pnlFrac, trimmed) {
  const ranked = [...scores.entries()]
    .filter(([, s]) => s !== null && Math.abs(s) >= CFG.signalMin)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 2);
  const out = new Map();
  if (ranked.length === 0) return out;
  let gross = pnlFrac >= CFG.addOnlyAbove ? CFG.addGross : CFG.stage1Gross;
  if (trimmed) gross *= 0.5;
  gross = Math.min(gross, CFG.grossCap);
  const weights = ranked.length === 1 ? [1] : [0.65, 0.35];
  ranked.forEach(([symbol, score], i) => {
    const notional = Math.min(gross * weights[i], CFG.pairCap) * equity;
    out.set(symbol, Math.sign(score) * notional);
  });
  return out;
}

/**
 * One order step toward a target, capped by chunk, pair cap and gross cap.
 * currentUsd / grossUsd are measured from actual fills + open orders.
 * A sign flip closes first and never opens the other side in the same step.
 */
export function orderStep({ targetUsd, currentUsd, grossUsd, equity, probe }) {
  const pairCapUsd = CFG.pairCap * equity;
  const grossCapUsd = CFG.grossCap * equity;
  const chunk = probe ? CFG.probeUsd : CFG.chunkUsd;
  if (currentUsd !== 0 && targetUsd !== 0 && Math.sign(currentUsd) !== Math.sign(targetUsd)) {
    return { deltaUsd: -currentUsd, reason: 'flip-close' };
  }
  let delta = targetUsd - currentUsd;
  if (Math.abs(delta) < 500) return null;
  if (Math.abs(delta) > chunk) delta = Math.sign(delta) * chunk;
  // Pair cap: never let |current + delta| exceed it when adding.
  if (Math.abs(currentUsd + delta) > pairCapUsd && Math.abs(delta) > 0 &&
      Math.sign(delta) === Math.sign(currentUsd || delta)) {
    delta = Math.sign(delta) * Math.max(0, pairCapUsd - Math.abs(currentUsd));
  }
  // Gross cap: adding exposure may not push gross past the cap.
  const adding = Math.abs(currentUsd + delta) - Math.abs(currentUsd);
  if (adding > 0 && grossUsd + adding > grossCapUsd) {
    const room = Math.max(0, grossCapUsd - grossUsd);
    if (room < 500) return null;
    delta = Math.sign(delta) * (Math.abs(currentUsd) + room > Math.abs(currentUsd)
      ? Math.min(Math.abs(delta), room + Math.max(0, Math.abs(currentUsd) - Math.abs(targetUsd)))
      : Math.abs(delta));
    if (Math.abs(currentUsd + delta) - Math.abs(currentUsd) > room) {
      delta = Math.sign(delta) * room;
    }
  }
  if (Math.abs(delta) < 500) return null;
  return { deltaUsd: delta, reason: targetUsd === 0 ? 'exit' : 'toward-target' };
}
