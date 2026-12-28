// Selat Steady Current: live forex bot for predicted-forex-week-01.
// Runs on the entrant's machine against api.predicted.gg; prices from Kraken's
// public OHLC/ticker (predicted.gg serves no quotes). Every race order is
// tagged mf1.<commit8>.<n>. State is persisted atomically so a restart
// reconciles against actual positions and open orders before ordering.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { CFG, SYMBOLS, trendScore, unitValueUsd, nyParts, splitLabel, marketOpen, splitAction, targetNotionals, orderStep } from './lib.mjs';

const BASE = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_FILE = process.env.STATE_FILE || new URL('./state.json', import.meta.url).pathname;
const POLL_SEC = Math.max(30, Number(process.env.POLL_SEC) || 60);
const DRY = process.env.DRY_RUN === '1';
if (!KEY) throw new Error('CT_API_KEY required');
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

function loadState() {
  if (existsSync(STATE_FILE)) {
    try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { /* fall through */ }
  }
  return { seq: Math.floor(Date.now() / 1000), split: null, splitStartEquity: null, peak: 0, trimmed: false, haltedSplit: null, ordersPlaced: 0, lastHeartbeat: null };
}
const state = loadState();
function saveState() {
  state.lastHeartbeat = new Date().toISOString();
  const tmp = `${STATE_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, STATE_FILE);
}

async function api(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init, signal: AbortSignal.timeout(30000),
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${KEY}`, ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

async function krakenCloses(pair) {
  const res = await fetch(`https://api.kraken.com/0/public/OHLC?assetVersion=1&pair=${pair}&interval=15`,
    { signal: AbortSignal.timeout(20000), headers: { accept: 'application/json' } });
  const doc = await res.json();
  if (!doc.result) throw new Error(`Kraken OHLC ${pair}: ${(doc.error || []).join(',')}`);
  const key = Object.keys(doc.result).find((k) => k !== 'last');
  return doc.result[key].map((c) => Number(c[4]));
}

function log(...args) { console.log(`[${new Date().toISOString()}]`, ...args); }

async function placeOrder(symbol, deltaUsd, price, reason) {
  const unit = unitValueUsd(symbol, price);
  const qty = Math.abs(deltaUsd) / unit;
  const qtyText = qty >= 100 ? qty.toFixed(2) : qty.toFixed(4);
  state.seq += 1;
  const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
  const body = {
    client_order_id: clientOrderId, symbol, asset_class: 'fx',
    side: deltaUsd > 0 ? 'buy' : 'sell', type: 'market',
    qty: qtyText, time_in_force: 'gtc',
  };
  if (DRY) { log('DRY order', body, reason); saveState(); return; }
  const accepted = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  state.ordersPlaced += 1;
  log(`order ${body.side} ${qtyText} ${symbol} (~$${Math.abs(deltaUsd).toFixed(0)}) ${reason} id=${clientOrderId} status=${accepted.order?.status} filled=${accepted.order?.filled_qty ?? '?'}`);
  saveState();
}

async function cycle() {
  const now = new Date();
  const ny = nyParts(now);
  const split = splitLabel(now);
  const [account, posDoc, openDoc] = await Promise.all([
    api('/v1/account'), api('/v1/positions'), api('/v1/orders?status=open&limit=200').catch(() => ({ items: [] })),
  ]);
  const equity = Number(account.equity);
  if (!(equity > 0)) throw new Error('equity unavailable');

  if (state.split !== split) {
    state.split = split; state.splitStartEquity = equity; state.peak = 0; state.trimmed = false;
    log(`new split ${split} startEquity=${equity.toFixed(2)}`);
  }
  const pnlFrac = equity / state.splitStartEquity - 1;
  state.peak = Math.max(state.peak, pnlFrac);

  // Prices and scores.
  const prices = new Map(); const scores = new Map();
  for (const { symbol, kraken } of SYMBOLS) {
    try {
      const closes = await krakenCloses(kraken);
      prices.set(symbol, closes[closes.length - 1]);
      scores.set(symbol, trendScore(closes));
    } catch (err) { log(`price fail ${symbol}: ${err.message}`); }
  }

  // Actual exposure from fills; open orders count toward caps too.
  const current = new Map();
  for (const p of posDoc.items || []) {
    const price = prices.get(p.symbol);
    if (!price) continue;
    current.set(p.symbol, Number(p.qty) * unitValueUsd(p.symbol, price));
  }
  for (const o of openDoc.items || []) {
    if (o.asset_class !== 'fx' || !prices.get(o.symbol)) continue;
    const signed = (o.side === 'buy' ? 1 : -1) * Number(o.qty || 0) * unitValueUsd(o.symbol, prices.get(o.symbol));
    current.set(o.symbol, (current.get(o.symbol) || 0) + signed);
  }
  const grossUsd = [...current.values()].reduce((a, v) => a + Math.abs(v), 0);

  const action = splitAction(pnlFrac, state.peak, state.trimmed);
  const flattening = ny.minutes >= CFG.flattenFromNy || !marketOpen(now) ||
    action === 'flat-halt' || action === 'flat-lock' || state.haltedSplit === split;
  if ((action === 'flat-halt' || action === 'flat-lock') && state.haltedSplit !== split) {
    state.haltedSplit = split;
    log(`split ${action} pnl=${(pnlFrac * 100).toFixed(3)}% peak=${(state.peak * 100).toFixed(3)}%`);
  }
  if (action === 'trim' && !state.trimmed) { state.trimmed = true; log(`split trim at pnl=${(pnlFrac * 100).toFixed(3)}%`); }

  let targets = new Map();
  if (!flattening && ny.minutes < CFG.noEntryAfterNy && marketOpen(now)) {
    targets = targetNotionals(scores, equity, pnlFrac, state.trimmed);
  }

  log(`split=${split} ny=${ny.weekday} ${String(Math.floor(ny.minutes / 60)).padStart(2, '0')}:${String(ny.minutes % 60).padStart(2, '0')} equity=${equity.toFixed(2)} pnl=${(pnlFrac * 100).toFixed(3)}% gross=${(grossUsd / equity).toFixed(2)}x action=${flattening ? 'flatten' : action} scores=${[...scores.entries()].map(([s, v]) => `${s.split('.')[0]}:${v === null ? 'na' : (v * 1e4).toFixed(0)}bp`).join(' ')}`);

  const symbols = new Set([...current.keys(), ...targets.keys()]);
  for (const symbol of symbols) {
    const price = prices.get(symbol);
    if (!price) continue;
    const cur = current.get(symbol) || 0;
    const tgt = flattening ? 0 : (targets.get(symbol) || 0);
    if (!marketOpen(now) && tgt !== 0) continue;
    const step = orderStep({
      targetUsd: tgt, currentUsd: cur, grossUsd, equity,
      probe: state.ordersPlaced === 0,
    });
    if (!step) continue;
    // Exits always allowed; entries only inside the entry window.
    const isExit = Math.abs(cur + step.deltaUsd) < Math.abs(cur);
    if (!isExit && (ny.minutes >= CFG.noEntryAfterNy || !marketOpen(now))) continue;
    try { await placeOrder(symbol, step.deltaUsd, price, step.reason); }
    catch (err) { log(`order refused ${symbol}: ${err.message}`); }
  }
  saveState();
}

log(`Selat Steady Current start commit8=${COMMIT8} dry=${DRY} poll=${POLL_SEC}s`);
while (true) {
  try { await cycle(); } catch (err) { log(`cycle error: ${err.message}`); }
  if (process.env.ONCE === '1') break;
  await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
}
