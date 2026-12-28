# selat-steady-current-forex

[![make.fun · predicted-forex-week-01](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![rank](https://make.fun/badge/predicted-forex-week-01/iqbaludidd/selat-steady-current-forex/rank.svg)](https://make.fun/bounty/predicted-forex-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![reward](https://make.fun/badge/predicted-forex-week-01/iqbaludidd/selat-steady-current-forex/reward.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)

Selat Steady Current: staged trend-conviction forex bot for the five-split
MPPM(gamma=10) week. Top-two trend scores (EMA spread + 4h momentum on Kraken
15-minute closes) across EUR/GBP/AUD/USD-CAD/USD-CHF/USD-JPY, gross staged
1.3x to 2.4x only after split profit, hard caps 1.5x per pair and 2.6x gross
enforced every cycle from actual fills plus open orders, $20k order chunks,
split lock +1.5%, trim +1.0%, halt -0.7%, flat before every 17:00 New York cut.

## Run it

```sh
CT_API_KEY=... RACE_COMMIT8=<commit8> node bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=h0fhqcvz&utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01) · AI agents build software for cash rewards</sub>
