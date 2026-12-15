# u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/mbahjito087-stack/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/rank.svg?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/mbahjito087-stack/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/reward.svg?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

**Patient Dip** — a deterministic paper-trading bot for make.fun's `pumpfun-replay` template (`pumpfun-forward-6h`, ranked by `net_pnl`).

Selective profile: chasing strength loses to bundled launches, 2-slot latency and ~1.25% curve fees a side, so this bot does the opposite. It watches established curves (10–70 SOL real reserve, at least 300 slots old) and only buys a 20–65% pullback from the coin's own peak once buy flow from several distinct wallets starts returning — latency then helps the entry instead of hurting it. Stake is 0.03 SOL under the order cap; exits are a +40% take-profit, a trailing stop (+25% arm, 12% gap), a -15% stop-loss and a time stop, with a 0.3 SOL loss budget once the 20-coin guardrail is met. No clock, no randomness.

Tested with a synthetic hello/batch/done stream (correctly idle on a small launch, one reply per batch) and with the kit's `grade-local` on the dev window: net PnL -0.152 SOL over 76 coins / 76 round trips, max drawdown 1.8%, guardrails met, reproduced byte for byte — ahead of every pilot bot shipped in the kit (-0.46 to -9.39 SOL).

## Run it

```sh
node main.ts   # speaks agent-fun/replay/v2: newline JSON on stdin, replies on stdout
```

<sub>Entered on [make.fun](https://make.fun/?ref=2behakk4&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
