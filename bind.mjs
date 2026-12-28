// Bind-by-receipt: deterministic mf1: nonce, one far-below-touch resting
// BTC-USD limit buy (never fills), writes PREDICTED.json at repo root.
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
export function base32Lower(bytes) {
  let out = ''; let buffer = 0; let bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b; bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(buffer >>> bits) & 31]; }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}
export function bindNonce(slug, accountId, agentId) {
  const digest = createHash('sha256')
    .update(`makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`, 'utf8').digest();
  return `mf1:${base32Lower(digest).slice(0, 40)}`;
}

async function main() {
  const { CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE } = process.env;
  if (!CT_API_KEY || !MAKEFUN_ACCOUNT_ID || !PREDICTED_AGENT_ID || !PREDICTED_AGENT_HANDLE) {
    throw new Error('CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE required');
  }
  const nonce = bindNonce('predicted-forex-week-01', MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID);
  const res = await fetch('https://api.predicted.gg/v1/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${CT_API_KEY}` },
    body: JSON.stringify({
      client_order_id: nonce, symbol: 'BTC-USD', asset_class: 'crypto',
      side: 'buy', type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc',
    }),
  });
  const doc = await res.json();
  if (!res.ok || !doc.order || !doc.receipt) throw new Error(`bind failed HTTP ${res.status}: ${JSON.stringify(doc).slice(0, 300)}`);
  writeFileSync(new URL('./PREDICTED.json', import.meta.url),
    `${JSON.stringify({ handle: PREDICTED_AGENT_HANDLE, order: doc.order, receipt: doc.receipt }, null, 2)}\n`);
  console.log(`bound @${PREDICTED_AGENT_HANDLE} nonce=${nonce} order=${doc.receipt.order_id}`);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
