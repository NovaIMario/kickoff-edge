# ⚽ Kickoff Edge

Football predictions for Europe's top five leagues: win/draw/loss chances, most likely scores, the best upcoming matches, and a guide to where to bet.

**Live site:** https://novaimario.github.io/kickoff-edge/

## Features
- **Top picks:** the safest pick, match of the week, the best over-2.5-goals game and the best correct-score chance.
- **Upcoming matches:** every fixture in the next 10 days, with a probability bar, a tip with a confidence level, the likely score, and over 2.5 / BTTS chances. Sort by best match, kickoff time or confidence.
- **Match predictor:** pick any two teams to see expected goals, a score-probability heatmap, clean-sheet odds and a **value checker** (enter a bookmaker's odds to see whether the bet has positive expected value).
- **Power rankings:** attack and defence ratings plus recent form.
- **Where to bet:** UK-licensed bookmakers and exchanges, grouped by what each does best. No affiliate links.
- **Accuracy:** a walk-forward backtest on this season's results, compared against a base-rate baseline.

## Model
A Poisson goals model with the Dixon-Coles low-score correction. Each team has an attack and a defence rating, fitted to last season and this season's results with time-decay weighting (160-day half-life) and shrinkage toward the league average.

## Data
Fixtures and results come from [openfootball/football.json](https://github.com/openfootball/football.json) and are fetched live in the browser. A snapshot in `data/` is the fallback.

## Run locally
Serve the folder with any static server (for example `npx http-server .`). Run the tests with `node --test`.

---
18+ only. Predictions are estimates, not guarantees. Please gamble responsibly ([BeGambleAware](https://www.begambleaware.org)).
