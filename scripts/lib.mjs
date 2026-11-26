// Shared walk-forward machinery for tuning, the nightly build and the backtest.
import { SEASONS, loadSeason, attachProxy, sotConversion } from "./data.mjs";
import {
  fit, lambdas, scoreGrid, markets, MAXG, impliedLambdas, blendLambdas, devig, valueOptions,
} from "../js/model.js";

export function loadLeague(rawDir, code, seasons = SEASONS) {
  const bySeason = {};
  for (const s of seasons) bySeason[s] = loadSeason(rawDir, s, code);
  const conv = sotConversion(seasons.slice(0, -1).flatMap((s) => bySeason[s]));
  const all = seasons.flatMap((s) => bySeason[s]).sort((a, b) => a.t - b.t);
  attachProxy(all, conv);
  const promoted = {};
  seasons.forEach((s, i) => {
    const cur = new Set(bySeason[s].flatMap((m) => [m.home, m.away]));
    if (i === 0) { promoted[s] = new Set(); return; }
    const prev = new Set(bySeason[seasons[i - 1]].flatMap((m) => [m.home, m.away]));
    promoted[s] = new Set([...cur].filter((t) => !prev.has(t)));
  });
  return { code, all, bySeason, promoted, conv };
}

export function priorFor(L, season, cfg) {
  const p = {};
  for (const t of L.promoted[season] || []) p[t] = cfg.promoted;
  return p;
}

// Predict every completed match of `seasons` using only results from before that day.
export function walkForward(L, seasons, cfg, { warm = true } = {}) {
  const out = [];
  let model = null, day = null;
  for (const m of L.all) {
    if (!seasons.includes(m.season) || m.hg == null) continue;
    if (m.date !== day) {
      day = m.date;
      model = fit(L.all, {
        ...cfg, asOf: Date.parse(`${day}T00:00:00Z`), prior: priorFor(L, m.season, cfg),
        init: warm ? model : null,
      });
    }
    const [lh, la] = lambdas(model, m.home, m.away);
    out.push({ m, model: [lh, la] });
  }
  return out;
}

const outcome = (m) => (m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2);

// Attach market-implied expected goals (pre-match average odds) to each prediction.
export function attachMarket(preds, cfg, { odds = "avg", devigMethod = "power" } = {}) {
  for (const p of preds) {
    const o = p.m[odds];
    if (!o) { p.market = null; continue; }
    const [pH, pD, pA] = devig(o, devigMethod);
    const ou = p.m.ouAvg ? devig(p.m.ouAvg, devigMethod)[0] : null;
    p.mp = { pH, pD, pA, pO: ou };
    p.market = impliedLambdas({ pH, pA, pO: ou }, cfg.rho);
  }
  return preds;
}

// Log loss / Brier / exact-score and over-under log loss for a set of λ pairs.
export function score(preds, rho, pick = (p) => p.model) {
  let n = 0, ll = 0, brier = 0, llScore = 0, llOU = 0, hit = 0, exact = 0;
  for (const p of preds) {
    const lam = pick(p);
    if (!lam) continue;
    const g = scoreGrid(lam[0], lam[1], rho);
    const k = markets(g);
    const o = outcome(p.m), pr = [k.pH, k.pD, k.pA];
    n++;
    ll -= Math.log(Math.max(pr[o], 1e-12));
    brier += pr.reduce((s, q, i) => s + (q - (i === o ? 1 : 0)) ** 2, 0);
    if (pr.indexOf(Math.max(...pr)) === o) hit++;
    if (k.scores[0].h === p.m.hg && k.scores[0].a === p.m.ag) exact++;
    const i = Math.min(p.m.hg, MAXG), j = Math.min(p.m.ag, MAXG);
    llScore -= Math.log(Math.max(g[i * (MAXG + 1) + j], 1e-12));
    llOU -= Math.log(p.m.hg + p.m.ag >= 3 ? k.over25 : k.under25);
  }
  return { n, ll: ll / n, brier: brier / n, llScore: llScore / n, llOU: llOU / n, acc: hit / n, exact: exact / n };
}

// Final probabilities for a prediction (model, blended with market when available).
export function finalProbs(p, cfg) {
  const lam = p.market ? blendLambdas(p.model, p.market, cfg.wModel) : p.model;
  return markets(scoreGrid(lam[0], lam[1], cfg.rho));
}

// Price sources: "max" = best anywhere (football-data market maximum),
// "uk" = best of the UK bookmakers in the file (exchange net of commission), "b365" = bet365 only.
export function prices(m, price) {
  if (price === "max") return { odds: m.max, ouOdds: m.ouMax };
  if (price === "uk") return { odds: m.uk, ouOdds: m.ouUk };
  return { odds: m.b365, ouOdds: m.booksOU?.B365 ?? null };
}

// Betting simulation at flat 1-unit stakes, using the same valueOptions() as the website.
// strategy: "value" (best edge above threshold), or always back "fav", "dog" or "draw".
export function simulate(preds, cfg, { strategy = "value", threshold = cfg.valueMin, price = "uk" } = {}) {
  const res = { bets: 0, wins: 0, profit: 0, oddsSum: 0, byType: {} };
  for (const p of preds) {
    const { odds } = prices(p.m, price);
    if (!odds || !p.market) continue;
    const opts = valueOptions(finalProbs(p, cfg), odds);
    const bet = strategy === "value"
      ? (opts[0] && opts[0].ev > threshold ? opts[0] : null)
      : opts.find((x) => x.type === strategy);
    if (!bet) continue;
    const win = "HDA".indexOf(bet.sel) === outcome(p.m);
    const pr = win ? bet.odds - 1 : -1;
    res.bets++; res.profit += pr; res.oddsSum += bet.odds; if (win) res.wins++;
    const t = (res.byType[bet.type] ??= { bets: 0, wins: 0, profit: 0 });
    t.bets++; t.profit += pr; if (win) t.wins++;
  }
  res.roi = res.bets ? res.profit / res.bets : 0;
  res.hit = res.bets ? res.wins / res.bets : 0;
  res.avgOdds = res.bets ? res.oddsSum / res.bets : 0;
  // rough 1-sigma band on ROI from betting luck alone
  res.se = res.bets ? Math.sqrt(Math.max(res.hit * (1 - res.hit), 0.01)) * res.avgOdds / Math.sqrt(res.bets) : 0;
  return res;
}
