# Kickoff Edge: notes for Claude

Football predictions: win chances and likely scores, tested on past matches. Live: https://novaimario.github.io/kickoff-edge/

## Commands
| Do | Command |
|---|---|
| test | `node --test` |
| download data and build | `node scripts/build.mjs` |
| rewind to a day | `node scripts/build.mjs --replay=2026-10-24` |
| tune again, a few minutes | `node scripts/tune.mjs` |
| run it locally | `python -m http.server 8000` |

## Where to start reading
- `README.md`, "How the forecasts work" and "Testing".

## Going live
Push to `main`: GitHub Actions runs the tests, then publishes the site to GitHub Pages. Every six hours it also builds new predictions and commits them.

## Watch out
- Plain ES modules with no build step and no dependencies. They don't load from `file://`: use a local server, and
  reload without the cache (Ctrl+Shift+R) after an edit.
- **A bot commits to `main` every day: `git pull` before you start and before you push.**
- Never let a forecast see the result (no lookahead).
- Keep the numbers in `README.md` true: measure again when you change what they describe.
- Never commit keys, passwords or `.env` files.
