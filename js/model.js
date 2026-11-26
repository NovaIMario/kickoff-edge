// Kickoff Edge prediction maths. Shared by the browser, the build script and the tests.
//
// 1. Ratings: each team has attack a and defence d. Expected goals:
//      home  λ = exp(cH + a_home − d_away)        away  μ = exp(cA + a_away − d_home)
//    Fitted as a weighted Poisson MAP estimate: each match is weighted by recency
//    (exponential decay), the target mixes real goals with xG (or a shots-on-target
//    proxy), and a Gamma prior shrinks every team toward a prior level (league average,
//    or lower for promoted sides) by `shrink` pseudo-matches.
// 2. Scores: independent Poisson with the Dixon-Coles correction for 0-0, 1-0, 0-1, 1-1.
// 3. Market: bookmaker odds are de-margined, converted to the (λ, μ) that reproduce them,
//    and blended with the model in log space. This is the final forecast.
// 4. Value: a bet is worth taking only when p × odds − 1 > 0 at the best available price.

const DAY = 86400000;
export const MAXG = 10;

// Tuned by scripts/tune.mjs: walk-forward 1X2 log loss on 2024-25 and 2025-26
// (3,504 matches), then checked on the untouched 2026-27 season. See README.
export const CONFIG = {
  halfLife: 270,   // days for a result's weight to halve
  shrink: 3,       // pseudo-matches pulling each team toward its prior level
  wGoals: 0.35,    // weight on real goals; the rest on xG (or 0.32 × shots on target)
  promoted: -0.2,  // prior attack and defence level for newly promoted teams
  stretch: 1.25,   // rating calibration (1 = raw fit)
  rho: -0.06,      // Dixon-Coles low-score dependence
  wModel: 0,       // weight on the model vs the de-margined market; 0 tested best
  valueMin: 0.02,  // edge needed to flag a value bet
  iters: 40,
};

// ---------------------------------------------------------------- ratings fit

export function fit(matches, opts = {}) {
  const o = { ...CONFIG, ...opts };
  const asOf = o.asOf ?? Infinity;
  const ms = matches.filter((m) => m.hg != null && m.t < asOf);
  const idx = new Map(), names = [];
  const id = (n) => {
    let i = idx.get(n);
    if (i === undefined) { i = names.length; idx.set(n, i); names.push(n); }
    return i;
  };
  const N = ms.length;
  const H = new Int32Array(N), A = new Int32Array(N);
  const yH = new Float64Array(N), yA = new Float64Array(N), w = new Float64Array(N);
  let ref = asOf;
  if (ref === Infinity) { ref = -Infinity; for (const m of ms) if (m.t > ref) ref = m.t; }
  const decay = Math.LN2 / (o.halfLife * DAY);
  for (let k = 0; k < N; k++) {
    const m = ms[k];
    H[k] = id(m.home); A[k] = id(m.away);
    yH[k] = mix(m.hg, m.hx, o.wGoals);
    yA[k] = mix(m.ag, m.ax, o.wGoals);
    w[k] = Math.exp(-decay * (ref - m.t));
  }
  // teams that only appear in the prior (e.g. promoted, no games yet)
  for (const n of Object.keys(o.prior || {})) id(n);
  const T = names.length;
  const att = new Float64Array(T), def = new Float64Array(T), pri = new Float64Array(T);
  for (let i = 0; i < T; i++) {
    pri[i] = o.prior?.[names[i]] ?? 0;
    const a0 = o.init?.att?.[names[i]], d0 = o.init?.def?.[names[i]];
    att[i] = a0 ?? pri[i]; def[i] = d0 ?? pri[i];
  }
  let cH = Math.log(1.5), cA = Math.log(1.2);
  const S = new Float64Array(T), E = new Float64Array(T);
  const iters = o.init ? (o.warmIters ?? 10) : o.iters;

  for (let it = 0; ; it++) {
    // intercepts (closed-form MLE given the ratings)
    let sh = 0, eh = 0, sa = 0, ea = 0;
    for (let k = 0; k < N; k++) {
      sh += w[k] * yH[k]; eh += w[k] * Math.exp(att[H[k]] - def[A[k]]);
      sa += w[k] * yA[k]; ea += w[k] * Math.exp(att[A[k]] - def[H[k]]);
    }
    if (N) { cH = Math.log(sh / eh); cA = Math.log(sa / ea); }
    if (it >= iters || !N) break; // the last pass only refreshes intercepts after centring

    const k0 = o.shrink * (Math.exp(cH) + Math.exp(cA)) / 2;
    // attack: a = log((scored + k0·e^prior) / (expected-at-a=0 + k0))
    S.fill(0); E.fill(0);
    for (let k = 0; k < N; k++) {
      S[H[k]] += w[k] * yH[k]; E[H[k]] += w[k] * Math.exp(cH - def[A[k]]);
      S[A[k]] += w[k] * yA[k]; E[A[k]] += w[k] * Math.exp(cA - def[H[k]]);
    }
    for (let i = 0; i < T; i++) att[i] = Math.log((S[i] + k0 * Math.exp(pri[i])) / (E[i] + k0));
    // defence: d = −log((conceded + k0·e^−prior) / (expected-at-d=0 + k0))
    S.fill(0); E.fill(0);
    for (let k = 0; k < N; k++) {
      S[H[k]] += w[k] * yA[k]; E[H[k]] += w[k] * Math.exp(cA + att[A[k]]);
      S[A[k]] += w[k] * yH[k]; E[A[k]] += w[k] * Math.exp(cH + att[H[k]]);
    }
    for (let i = 0; i < T; i++) def[i] = -Math.log((S[i] + k0 * Math.exp(-pri[i])) / (E[i] + k0));
    // centre (the intercepts absorb the shift on the next pass)
    let ma = 0, md = 0;
    for (let i = 0; i < T; i++) { ma += att[i]; md += def[i]; }
    ma /= T; md /= T;
    for (let i = 0; i < T; i++) { att[i] -= ma; def[i] -= md; }
  }
  const out = { att: {}, def: {}, cH, cA, n: N, newTeam: o.promoted, stretch: o.stretch ?? 1 };
  names.forEach((n, i) => { out.att[n] = att[i]; out.def[n] = def[i]; });
  return out;
}

function mix(g, x, wG) { return x == null ? g : wG * g + (1 - wG) * x; }

// `stretch` > 1 undoes the over-shrinking that recency weighting and the prior cause
// (calibration check: raw ratings made favourites too weak and underdogs too strong).
export function lambdas(model, home, away) {
  const a = (t) => model.att[t] ?? model.newTeam ?? 0;
  const d = (t) => model.def[t] ?? model.newTeam ?? 0;
  const s = model.stretch ?? 1;
  return [Math.exp(model.cH + s * (a(home) - d(away))), Math.exp(model.cA + s * (a(away) - d(home)))];
}

export function rating(model, t) {
  return Math.round(100 * Math.exp((model.att[t] ?? 0) + (model.def[t] ?? 0)));
}

// ---------------------------------------------------------------- score distribution

// (MAXG+1)² grid, row = home goals, column = away goals, normalised.
export function scoreGrid(lh, la, rho = CONFIG.rho, maxG = MAXG) {
  const n = maxG + 1, g = new Float64Array(n * n);
  const ph = poissonRow(lh, maxG), pa = poissonRow(la, maxG);
  let total = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let tau = 1;
    if (i === 0 && j === 0) tau = 1 - lh * la * rho;
    else if (i === 0 && j === 1) tau = 1 + lh * rho;
    else if (i === 1 && j === 0) tau = 1 + la * rho;
    else if (i === 1 && j === 1) tau = 1 - rho;
    const p = ph[i] * pa[j] * Math.max(tau, 0);
    g[i * n + j] = p; total += p;
  }
  for (let k = 0; k < g.length; k++) g[k] /= total;
  return g;
}

function poissonRow(l, maxG) {
  const r = new Float64Array(maxG + 1);
  r[0] = Math.exp(-l);
  for (let k = 1; k <= maxG; k++) r[k] = (r[k - 1] * l) / k;
  return r;
}

export function markets(g, maxG = MAXG) {
  const n = maxG + 1;
  let pH = 0, pD = 0, pA = 0, over25 = 0, btts = 0, csHome = 0, csAway = 0;
  const scores = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const p = g[i * n + j];
    if (i > j) pH += p; else if (i === j) pD += p; else pA += p;
    if (i + j >= 3) over25 += p;
    if (i > 0 && j > 0) btts += p;
    if (j === 0) csHome += p;   // home keeps a clean sheet
    if (i === 0) csAway += p;
    scores.push({ h: i, a: j, p });
  }
  scores.sort((x, y) => y.p - x.p);
  return { pH, pD, pA, over25, under25: 1 - over25, btts, csHome, csAway, scores: scores.slice(0, 6) };
}

export function predictLambdas(lh, la, rho = CONFIG.rho) {
  const grid = scoreGrid(lh, la, rho);
  return { lh, la, grid, ...markets(grid) };
}

export function predict(model, home, away, rho = CONFIG.rho) {
  const [lh, la] = lambdas(model, home, away);
  return { home, away, ...predictLambdas(lh, la, rho) };
}

// ---------------------------------------------------------------- market

// Remove the bookmaker margin. "power" finds k with Σ(1/o)^k = 1, which takes more
// margin off long shots than favourites (the favourite-longshot bias).
export function devig(odds, method = "power") {
  const inv = odds.map((o) => 1 / o);
  if (method === "prop") { const s = inv.reduce((a, b) => a + b, 0); return inv.map((x) => x / s); }
  let lo = 0.2, hi = 5;
  for (let it = 0; it < 60; it++) {
    const k = (lo + hi) / 2;
    const s = inv.reduce((a, x) => a + Math.pow(x, k), 0);
    if (s > 1) lo = k; else hi = k;
  }
  const k = (lo + hi) / 2;
  const p = inv.map((x) => Math.pow(x, k));
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((x) => x / s);
}

export const overround = (odds) => odds.reduce((a, o) => a + 1 / o, 0);

// The (λ, μ) whose score grid best reproduces market probabilities {pH, pA, pO?}.
export function impliedLambdas({ pH, pA, pO }, rho = CONFIG.rho) {
  const resid = (x) => {
    const m = markets(scoreGrid(Math.exp(x[0]), Math.exp(x[1]), rho, 8), 8);
    const r = [m.pH - pH, m.pA - pA];
    if (pO != null) r.push(m.over25 - pO);
    return r;
  };
  let x = [Math.log(1.45), Math.log(1.15)];
  for (let it = 0; it < 30; it++) {
    const r = resid(x), h = 1e-5;
    const J = [0, 1].map((c) => { const y = x.slice(); y[c] += h; return resid(y).map((v, k) => (v - r[k]) / h); });
    // normal equations (JᵀJ + εI)Δ = −Jᵀr for 2 unknowns
    const a = dot(J[0], J[0]) + 1e-9, b = dot(J[0], J[1]), c = dot(J[1], J[1]) + 1e-9;
    const g0 = -dot(J[0], r), g1 = -dot(J[1], r), det = a * c - b * b;
    const d0 = (c * g0 - b * g1) / det, d1 = (a * g1 - b * g0) / det;
    const step = Math.min(1, 0.5 / Math.max(Math.abs(d0), Math.abs(d1), 1e-12));
    x = [x[0] + d0 * step, x[1] + d1 * step];
    if (Math.abs(d0) + Math.abs(d1) < 1e-8) break;
  }
  return [Math.exp(x[0]), Math.exp(x[1])];
}
const dot = (u, v) => u.reduce((s, x, i) => s + x * v[i], 0);

// Market probabilities from one odds set (1X2 required, over/under 2.5 optional).
export function marketProbs(odds1x2, oddsOU) {
  const [pH, pD, pA] = devig(odds1x2);
  const pO = oddsOU ? devig(oddsOU)[0] : null;
  return { pH, pD, pA, pO };
}

// Final forecast: blend model and market expected goals in log space.
export function blendLambdas(model, market, wModel = CONFIG.wModel) {
  if (!market) return model;
  return [0, 1].map((k) => Math.exp(wModel * Math.log(model[k]) + (1 - wModel) * Math.log(market[k])));
}

// ---------------------------------------------------------------- betting maths

export const ev = (p, odds) => p * odds - 1;                       // expected profit per 1 staked
export const kelly = (p, odds) => Math.max(0, (p * odds - 1) / (odds - 1)); // growth-optimal stake share
export const netOdds = (odds, commission = 0) => 1 + (odds - 1) * (1 - commission);
// Suggested stake as a share of bankroll: quarter Kelly, never more than 1%.
export const stake = (p, odds) => Math.min(0.01, kelly(p, odds) / 4);

// Every 1X2 selection priced against the best available odds, best edge first.
// `fav`/`dog` labels come from the forecast itself, so a value "dog" is the side
// the forecast thinks is less likely to win.
export function valueOptions(f, odds) {
  if (!odds) return [];
  const fav = f.pH >= f.pA ? "H" : "A";
  return ["H", "D", "A"].map((sel, i) => {
    const p = [f.pH, f.pD, f.pA][i];
    return { sel, p, odds: odds[i], ev: ev(p, odds[i]), type: sel === "D" ? "draw" : sel === fav ? "fav" : "dog" };
  }).filter((o) => o.odds > 1).sort((a, b) => b.ev - a.ev);
}

// One-line tip: the most likely 1X2 outcome.
export function tip(p, home, away) {
  const opts = [
    { side: "H", team: home, p: p.pH },
    { side: "D", team: null, p: p.pD },
    { side: "A", team: away, p: p.pA },
  ].sort((x, y) => y.p - x.p);
  const best = opts[0];
  const conf = best.p >= 0.6 ? "Strong" : best.p >= 0.47 ? "Lean" : "Toss-up";
  const dc = p.pH >= p.pA ? { team: home, p: p.pH + p.pD } : { team: away, p: p.pA + p.pD };
  return { ...best, conf, dc, score: p.scores[0] };
}
