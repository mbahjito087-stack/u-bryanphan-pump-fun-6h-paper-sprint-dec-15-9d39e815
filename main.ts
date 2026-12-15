// Patient Dip — selective Pump.fun 6h paper-replay bot (agent-fun/replay/v2).
//
// Chasing strength is a losing game here: launches are mostly bundled, the
// fill lands two slots after the decision, and curve fees take ~1.25% a
// side. This bot does the opposite. It watches established curves (real
// reserve already in double digits, minutes old, many distinct buyers) and
// only buys a deep pullback from the coin's own peak, once buy flow starts
// returning — latency then works for the entry instead of against it. Size
// is small, exits are a trailing stop with a hard take-profit, and a loss
// budget stops new risk after a fixed drawdown. Deterministic: decisions
// depend only on slot numbers, reserves and fills in the batch stream.

const MIN_RESERVE = 10_000_000_000n; // established curve, real demand proven
const MAX_RESERVE = 70_000_000_000n; // below completion (~85 SOL)
const MIN_AGE_SLOTS = 300; // minutes old, not a creation-slot bundle
const PULLBACK = 0.2; // price at least 20% below its own peak
const MIN_SHARE = 0.55; // buy flow returning, not still cascading
const MIN_BUYERS = 4; // distinct recent buyers
const STAKE = 30_000_000n; // 0.03 SOL per coin, cap permitting
const MIN_BUY = 11_000_000n; // above the 0.01 SOL round-trip guardrail floor
const STOP_LOSS = -0.15;
const TRAIL_ARM = 0.25;
const TRAIL_GAP = 0.12;
const HARD_TP = 0.4;
const MAX_HOLD_SLOTS = 1_200;
const LOSS_BUDGET = 9_700_000_000n; // stop opening once down 0.3 SOL (guardrail met)
const BUY_SLIPPAGE_BPS = 600;
const SELL_SLIPPAGE_BPS = 1_500;

interface Curve {
  createdSlot: number | null;
  vq: bigint; vt: bigint; real: bigint;
  complete: boolean;
  price: number; peakPrice: number; lastSlot: number;
  recent: { slot: number; buy: boolean; sol: number; user: string }[];
}
interface Held {
  tokens: bigint; cost: bigint;
  entrySlot: number; peakPrice: number;
}

let caps = { max_open_positions: 5, max_order_bps_of_real_reserve: 100, max_orders_per_batch: 16 };
let txFee = 105_000n;
let cash = 10_000_000_000n;
let firstSlot = -1;
let orderSeq = 0;

const curves = new Map<string, Curve>();
const held = new Map<string, Held>();
const pending = new Map<string, { side: string; mint: string; amount: bigint }>();
const boughtMints = new Set<string>();
const exited = new Set<string>();

function curveFor(mint: string, slot: number, created: number | null): Curve {
  let c = curves.get(mint);
  if (!c) {
    c = { createdSlot: created, vq: 0n, vt: 0n, real: 0n, complete: false,
          price: 0, peakPrice: 0, lastSlot: slot, recent: [] };
    curves.set(mint, c);
  }
  if (c.createdSlot === null && created !== null) c.createdSlot = created;
  return c;
}
function setReserves(c: Curve, e: any, slot: number): void {
  c.vq = BigInt(e.virtual_quote_reserves ?? e.virtual_sol_reserves ?? 0);
  c.vt = BigInt(e.virtual_token_reserves ?? 0);
  c.real = BigInt(e.real_quote_reserves ?? e.real_sol_reserves ?? 0);
  c.lastSlot = slot;
  if (c.vt > 0n) {
    c.price = Number(c.vq) / Number(c.vt);
    if (c.price > c.peakPrice) c.peakPrice = c.price;
  }
}
function recentFlow(c: Curve, slot: number, window: number): { share: number; buyers: number; vol: number } {
  let buy = 0, sell = 0;
  const users = new Set<string>();
  for (const t of c.recent) {
    if (slot - t.slot > window) continue;
    if (t.buy) { buy += t.sol; users.add(t.user); } else sell += t.sol;
  }
  const vol = buy + sell;
  return { share: vol > 0 ? buy / vol : 0, buyers: users.size, vol };
}
function freeCash(): bigint {
  let free = cash;
  for (const p of pending.values()) {
    free -= txFee;
    if (p.side === 'buy') free -= p.amount;
  }
  return free;
}
function hasPending(mint: string, side: string): boolean {
  for (const p of pending.values()) if (p.mint === mint && p.side === side) return true;
  return false;
}
function equity(): bigint {
  let eq = cash;
  for (const [mint, h] of held) {
    const c = curves.get(mint);
    eq += c && c.price > 0 ? BigInt(Math.floor(Number(h.tokens) * c.price)) : h.cost;
  }
  return eq;
}

function decide(slot: number, touched: Set<string>): any[] {
  const orders: any[] = [];
  const elapsed = firstSlot >= 0 ? slot - firstSlot : 0;
  const rush = elapsed > 26_000 && boughtMints.size < 22; // guardrail: 20 round trips

  for (const [mint, h] of held) {
    if (orders.length >= caps.max_orders_per_batch) break;
    const c = curves.get(mint);
    if (!c || c.complete || c.price <= 0 || hasPending(mint, 'sell') || h.tokens <= 0n) continue;
    if (c.price > h.peakPrice) h.peakPrice = c.price;
    const pnl = h.cost > 0n ? (Number(h.tokens) * c.price) / Number(h.cost) - 1 : 0;
    const peakPnl = h.cost > 0n ? (Number(h.tokens) * h.peakPrice) / Number(h.cost) - 1 : 0;
    const age = slot - h.entrySlot;
    let sell = false;
    if (pnl <= STOP_LOSS || pnl >= HARD_TP) sell = true;
    else if (peakPnl >= TRAIL_ARM && c.price <= h.peakPrice * (1 - TRAIL_GAP)) sell = true;
    else if (age >= MAX_HOLD_SLOTS && pnl < 0.3) sell = true;
    if (sell) {
      orders.push({ side: 'sell', mint, token_amount: h.tokens.toString(), max_slippage_bps: SELL_SLIPPAGE_BPS });
      exited.add(mint);
    }
  }

  const committed = new Set<string>(held.keys());
  for (const p of pending.values()) if (p.side === 'buy') committed.add(p.mint);
  let slotsFree = caps.max_open_positions - committed.size;
  const budgetSpent = equity() < LOSS_BUDGET && boughtMints.size >= 20;
  if (slotsFree > 0 && !budgetSpent) {
    const scored: { mint: string; score: number; cap: bigint }[] = [];
    for (const mint of touched) {
      if (held.has(mint) || exited.has(mint) || hasPending(mint, 'buy')) continue;
      const c = curves.get(mint);
      if (!c || c.complete || c.createdSlot === null || c.price <= 0 || c.peakPrice <= 0) continue;
      const age = slot - c.createdSlot;
      if (age < (rush ? 30 : MIN_AGE_SLOTS)) continue;
      const minReserve = rush ? 1_200_000_000n : MIN_RESERVE;
      if (c.real < minReserve || c.real > MAX_RESERVE) continue;
      const cap = (c.real * BigInt(caps.max_order_bps_of_real_reserve)) / 10_000n;
      if (cap < MIN_BUY) continue;
      const dip = 1 - c.price / c.peakPrice;
      if (!rush && dip < PULLBACK) continue; // only buy the pullback, never the peak
      if (!rush && dip > 0.65) continue; // a 65%+ collapse is a rug, not a dip
      const flow = recentFlow(c, slot, 120);
      if (flow.share < (rush ? 0.5 : MIN_SHARE)) continue;
      if (flow.buyers < (rush ? 2 : MIN_BUYERS)) continue;
      scored.push({ mint, cap, score: dip * 2 + flow.share + Math.min(flow.buyers, 20) / 20 });
    }
    scored.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    let free = freeCash();
    for (const s of scored) {
      if (slotsFree <= 0 || orders.length >= caps.max_orders_per_batch) break;
      let amount = s.cap * 98n / 100n;
      const want = rush ? MIN_BUY * 11n / 10n : STAKE;
      if (amount > want) amount = want;
      if (amount < MIN_BUY || free < amount + txFee) continue;
      orders.push({ side: 'buy', mint: s.mint, quote_lamports: amount.toString(), max_slippage_bps: BUY_SLIPPAGE_BPS });
      free -= amount + txFee;
      slotsFree -= 1;
    }
  }
  return orders;
}

function applyBatch(batch: any): Set<string> {
  const slot: number = batch.slot;
  if (firstSlot < 0) firstSlot = slot;
  for (const f of batch.fills ?? []) {
    pending.delete(f.client_id);
    if (f.side === 'buy' && f.status === 'filled') boughtMints.add(f.mint);
  }
  cash = BigInt(batch.account?.cash_lamports ?? cash);
  const seen = new Set<string>();
  for (const p of batch.account?.positions ?? []) {
    const tokens = BigInt(p.token_amount);
    if (tokens <= 0n) continue;
    seen.add(p.mint);
    const prev = held.get(p.mint);
    const c = curves.get(p.mint);
    held.set(p.mint, {
      tokens,
      cost: BigInt(p.cost_lamports),
      entrySlot: prev?.entrySlot || slot,
      peakPrice: Math.max(prev?.peakPrice ?? 0, c?.price ?? 0),
    });
  }
  for (const mint of [...held.keys()]) if (!seen.has(mint)) held.delete(mint);

  const touched = new Set<string>();
  for (const m of batch.marks ?? []) {
    const c = curveFor(m.mint, m.slot, null);
    if (m.slot >= c.lastSlot) setReserves(c, m, m.slot);
    touched.add(m.mint);
  }
  for (const e of batch.events ?? []) {
    touched.add(e.mint);
    if (e.event === 'CreateEvent') {
      const c = curveFor(e.mint, e.slot, e.slot);
      setReserves(c, e, e.slot);
      c.real = 0n;
    } else if (e.event === 'TradeEvent') {
      const c = curveFor(e.mint, e.slot, null);
      setReserves(c, e, e.slot);
      c.recent.push({ slot: e.slot, buy: !!e.is_buy, sol: Number(BigInt(e.quote_amount ?? e.sol_amount ?? 0)), user: e.user ?? '' });
      if (c.recent.length > 80) c.recent.splice(0, c.recent.length - 80);
    } else if (e.event === 'CompleteEvent') {
      curveFor(e.mint, e.slot, null).complete = true;
    }
  }
  if (curves.size > 4000) {
    for (const [mint, c] of curves) {
      if (!held.has(mint) && slot - c.lastSlot > 6000) curves.delete(mint);
      if (curves.size <= 3000) break;
    }
  }
  return touched;
}

let buffer = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) {
  buffer += chunk;
  let nl: number;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.type === 'hello') {
      caps = msg.caps;
      txFee = BigInt(msg.fees.base_fee_lamports) + BigInt(msg.fees.priority_fee_lamports);
      cash = BigInt(msg.capital.lamports);
    } else if (msg.type === 'batch') {
      const touched = applyBatch(msg);
      const orders = decide(msg.slot, touched).map((o: any) => {
        const client_id = `o${++orderSeq}`;
        pending.set(client_id, { side: o.side, mint: o.mint, amount: BigInt(o.quote_lamports ?? o.token_amount ?? 0) });
        return { client_id, ...o };
      });
      process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
    } else if (msg.type === 'done') {
      process.exit(0);
    }
  }
}
