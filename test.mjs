import assert from 'node:assert';
import { trendScore, splitAction, targetNotionals, orderStep, marketOpen, CFG } from './lib.mjs';
import { bindNonce } from './bind.mjs';

let n = 0;
const ok = (name, fn) => { fn(); n += 1; console.log(`ok ${name}`); };

ok('uptrend scores positive, downtrend negative', () => {
  const up = Array.from({ length: 64 }, (_, i) => 100 * (1 + i * 0.0004));
  const down = Array.from({ length: 64 }, (_, i) => 100 * (1 - i * 0.0004));
  assert(trendScore(up) > CFG.signalMin);
  assert(trendScore(down) < -CFG.signalMin);
});
ok('flat tape scores below floor', () => {
  const flat = Array.from({ length: 64 }, () => 100);
  assert(Math.abs(trendScore(flat)) < CFG.signalMin);
});
ok('split lock, halt, trim, giveback', () => {
  assert.equal(splitAction(0.016, 0.016, false), 'flat-lock');
  assert.equal(splitAction(-0.008, 0, false), 'flat-halt');
  assert.equal(splitAction(0.011, 0.011, false), 'trim');
  assert.equal(splitAction(0.005, 0.011, true), 'flat-lock');
  assert.equal(splitAction(0.004, 0.009, false), 'flat-lock'); // giveback
  assert.equal(splitAction(0.002, 0.003, false), 'trade');
});
ok('targets stage then add only after profit', () => {
  const scores = new Map([['USD-JPY.MASSIVE_FX', 0.002], ['EUR-USD.KRAKEN', -0.001]]);
  const s1 = targetNotionals(scores, 100000, 0, false);
  const gross1 = [...s1.values()].reduce((a, v) => a + Math.abs(v), 0);
  assert(Math.abs(gross1 - CFG.stage1Gross * 100000) < 1);
  const s2 = targetNotionals(scores, 100000, 0.003, false);
  const gross2 = [...s2.values()].reduce((a, v) => a + Math.abs(v), 0);
  assert(gross2 > gross1 && gross2 <= CFG.grossCap * 100000 + 1);
  assert(s1.get('EUR-USD.KRAKEN') < 0);
});
ok('order step chunks and respects caps', () => {
  const step = orderStep({ targetUsd: 150000, currentUsd: 0, grossUsd: 0, equity: 100000, probe: false });
  assert.equal(step.deltaUsd, CFG.chunkUsd);
  const probe = orderStep({ targetUsd: 150000, currentUsd: 0, grossUsd: 0, equity: 100000, probe: true });
  assert.equal(probe.deltaUsd, CFG.probeUsd);
  const capped = orderStep({ targetUsd: 150000, currentUsd: 145000, grossUsd: 255000, equity: 100000, probe: false });
  assert(capped === null || Math.abs(145000 + capped.deltaUsd) <= CFG.pairCap * 100000);
});
ok('flip closes first, never stacks', () => {
  const step = orderStep({ targetUsd: -80000, currentUsd: 60000, grossUsd: 60000, equity: 100000, probe: false });
  assert.equal(step.deltaUsd, -60000);
  assert.equal(step.reason, 'flip-close');
});
ok('year-end close and rollover are shut', () => {
  assert.equal(marketOpen(new Date('2027-01-01T15:00:00Z')), false);
  assert.equal(marketOpen(new Date('2026-12-28T21:58:00Z')), false); // 16:58 NY rollover
  assert.equal(marketOpen(new Date('2026-12-28T15:00:00Z')), true);  // 10:00 NY
});
ok('bind nonce shape', () => {
  assert.match(bindNonce('predicted-forex-week-01', 'acct', 'agt_x'), /^mf1:[a-z2-7]{40}$/);
});
console.log(`${n} tests passed`);
