# ⚽ Kickoff Edge

Football predictions for Europe's top five leagues: win chances, likely scores, **value bets** (including underdogs when the price is right), and where to find the best odds. English and 中文.

**Live site:** https://novaimario.github.io/kickoff-edge/. It updates every 6 hours via GitHub Actions.

## How the forecasts work
1. **Team ratings.** Each team has an attack and defence rating in a Dixon-Coles Poisson model. The ratings are fitted to 35% real goals and 65% expected goals: xG this season, and a shots-on-target proxy for earlier seasons. Recent matches count more (270-day half-life), and promoted sides start below average.
2. **Bookmaker consensus.** When odds are published, the average odds across bookmakers are de-margined (power method) and converted into the expected goals that reproduce them.
3. **Final forecast.** In testing, the de-margined market beat our model at every blend weight, so it is used whenever odds exist. The model covers matches without odds and the predictor.
4. **Value bets.** A selection is flagged when the best UK price (Betfair Exchange taken after 5% commission) beats the fair odds by at least 2%. That can be the favourite, the draw or the underdog. The suggested stake is a quarter of the Kelly stake, capped at 1% of bankroll.

## Testing (walk-forward, no lookahead)
Settings were tuned on 2024-25 and 2025-26 (3,504 matches), each match predicted only from earlier data. 2026-27 is held out as a clean test.

| 2026-27 test (548 matches) | Log loss ↓ | Correct result |
|---|---|---|
| Original settings | 0.970 | 53.3% |
| Tuned model | 0.959 | 54.6% |
| Bookmaker consensus | **0.948** | **55.8%** |

Betting strategies at the best UK price, £1 flat stakes:

| Strategy | 2024-26 ROI | 2026-27 ROI |
|---|---|---|
| Always back the favourite | −1.7% | +1.9% |
| Always back the draw | −2.2% | −7.5% |
| **Always back the underdog** | **−9.3%** | **−12.8%** |
| Value bets only (edge ≥ 2%) | +17.8% (110 bets, ±21%) | −41.6% (20 bets, ±44%) |

Backing every underdog is the worst strategy because bookmakers price long shots too short (the favourite-longshot bias). Value bets were profitable in 2024-26 but the samples are small and noisy. The site shows these numbers, refreshed on every build.

## Data
- Results, xG, shots and odds from [football-data.co.uk](https://www.football-data.co.uk)
- Fixture list from [openfootball](https://github.com/openfootball/football.json)

## Run locally
```sh
node --test                              # maths checks
node scripts/build.mjs                   # download data, write data/site.json
node scripts/build.mjs --replay=2026-10-24  # rewind to a past date (writes data/raw/replay.json)
node scripts/tune.mjs                    # re-tune settings (a few minutes)
npx http-server .                        # serve the site
```

---
18+ only. These are estimates, not guarantees. Please gamble responsibly ([BeGambleAware](https://www.begambleaware.org), National Gambling Helpline 0808 8020 133).
