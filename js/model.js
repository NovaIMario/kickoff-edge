// Poisson goals model with Dixon-Coles low-score correction.
// Each team gets an attack and a defence rating; expected goals are
//   home: exp(cHome + att[home] - def[away])
//   away: exp(cAway + att[away] - def[home])
// Fitted by iterative weighted updates with exponential time decay and
// shrinkage toward the league average so small samples don't run wild.

const DAY = 86400000;

export function normalise(raw) {
  const out = [];
  for (const m of raw.matches || []) {
    const t = Date.parse(`${m.date}T${(m.time || "15:00").slice(0, 5)}:00Z`);
    const ft = m.score && m.score.ft;
    out.push({
      t, date: m.date, time: m.time || "", round: m.round || "",
      home: m.team1, away: m.team2,
      hg: ft ? ft[0] : null, ag: ft ? ft[1] : null,
    });
  }
  return out;
}

export function fit(matches, { asOf = Infinity, halfLife = 160, shrink = 4, iters = 40 } = {}) {
  const ms = matches.filter((m) => m.hg != null && m.t < asOf);
  const teams = new Set();
  for (const m of ms) { teams.add(m.home); teams.add(m.away); }
  const att = {}, def = {};
  for (const t of teams) { att[t] = 0; def[t] = 0; }
  if (!ms.length) return { att, def, cHome: Math.log(1.5), cAway: Math.log(1.2), n: 0 };

  const ref = asOf === Infinity ? Math.max(...ms.map((m) => m.t)) : asOf;
  const w = ms.map((m) => Math.pow(0.5, (ref - m.t) / DAY / halfLife));
  let cHome = 0, cAway = 0;

  for (let it = 0; it < iters; it++) {
    // intercepts
    let sh = 0, eh = 0, sa = 0, ea = 0;
    ms.forEach((m, k) => {
      sh += w[k] * m.hg; eh += w[k] * Math.exp(att[m.home] - def[m.away]);
      sa += w[k] * m.ag; ea += w[k] * Math.exp(att[m.away] - def[m.home]);
    });
    cHome = Math.log(sh / eh); cAway = Math.log(sa / ea);
    const g0 = (Math.exp(cHome) + Math.exp(cAway)) / 2;

    // attack
    const S = {}, E = {};
    for (const t of teams) { S[t] = 0; E[t] = 0; }
    ms.forEach((m, k) => {
      S[m.home] += w[k] * m.hg; E[m.home] += w[k] * Math.exp(cHome - def[m.away]);
      S[m.away] += w[k] * m.ag; E[m.away] += w[k] * Math.exp(cAway - def[m.home]);
    });
    for (const t of teams) att[t] = Math.log((S[t] + shrink * g0) / (E[t] + shrink * g0));

    // defence (higher = concedes less)
    const C = {}, F = {};
    for (const t of teams) { C[t] = 0; F[t] = 0; }
    ms.forEach((m, k) => {
      C[m.home] += w[k] * m.ag; F[m.home] += w[k] * Math.exp(cAway + att[m.away]);
      C[m.away] += w[k] * m.hg; F[m.away] += w[k] * Math.exp(cHome + att[m.home]);
    });
    for (const t of teams) def[t] = -Math.log((C[t] + shrink * g0) / (F[t] + shrink * g0));

    // centre so the intercepts carry the league average
    const n = teams.size;
    const ma = [...teams].reduce((s, t) => s + att[t], 0) / n;
    const md = [...teams].reduce((s, t) => s + def[t], 0) / n;
    for (const t of teams) { att[t] -= ma; def[t] -= md; }
  }
  return { att, def, cHome, cAway, n: ms.length };
}

function pois(k, l) {
  let p = Math.exp(-l);
  for (let i = 1; i <= k; i++) p *= l / i;
  return p;
}

export function predict(model, home, away, { rho = -0.06, maxG = 10 } = {}) {
  const a = (t) => model.att[t] ?? -0.1;   // unseen team: slightly below average
  const d = (t) => model.def[t] ?? -0.1;
  const lh = Math.exp(model.cHome + a(home) - d(away));
  const la = Math.exp(model.cAway + a(away) - d(home));
  const grid = [];
  let total = 0;
  for (let i = 0; i <= maxG; i++) {
    grid.push([]);
    for (let j = 0; j <= maxG; j++) {
      let tau = 1;
      if (i === 0 && j === 0) tau = 1 - lh * la * rho;
      else if (i === 0 && j === 1) tau = 1 + lh * rho;
      else if (i === 1 && j === 0) tau = 1 + la * rho;
      else if (i === 1 && j === 1) tau = 1 - rho;
      const p = pois(i, lh) * pois(j, la) * tau;
      grid[i].push(p); total += p;
    }
  }
  let pH = 0, pD = 0, pA = 0, over25 = 0, btts = 0;
  const scores = [];
  for (let i = 0; i <= maxG; i++) for (let j = 0; j <= maxG; j++) {
    const p = (grid[i][j] /= total);
    if (i > j) pH += p; else if (i === j) pD += p; else pA += p;
    if (i + j > 2) over25 += p;
    if (i > 0 && j > 0) btts += p;
    scores.push({ h: i, a: j, p });
  }
  scores.sort((x, y) => y.p - x.p);
  return { home, away, lh, la, pH, pD, pA, over25, btts, scores: scores.slice(0, 6), grid };
}

// One-line recommendation from a prediction.
export function tip(p) {
  const opts = [
    { side: "H", team: p.home, short: "Home win", p: p.pH },
    { side: "D", team: null, short: "Draw", p: p.pD },
    { side: "A", team: p.away, short: "Away win", p: p.pA },
  ].sort((x, y) => y.p - x.p);
  const best = opts[0];
  const conf = best.p >= 0.6 ? "Strong" : best.p >= 0.47 ? "Lean" : "Toss-up";
  // double chance safety net when nothing stands out
  const dc = p.pH >= p.pA ? { team: p.home, p: p.pH + p.pD } : { team: p.away, p: p.pA + p.pD };
  return { ...best, conf, dc, score: p.scores[0] };
}

export function rating(model, t) {
  return Math.round(100 * Math.exp((model.att[t] ?? 0) + (model.def[t] ?? 0)));
}

// Walk-forward test: every result is predicted using only earlier results.
export function backtest(history, season) {
  const played = season.filter((m) => m.hg != null).sort((x, y) => x.t - y.t);
  const all = history.concat(season);
  let n = 0, hits = 0, exact = 0, brier = 0, brierBase = 0, logloss = 0;
  // baseline = outcome frequencies from the history set
  const hist = history.filter((m) => m.hg != null);
  const fH = hist.filter((m) => m.hg > m.ag).length / (hist.length || 1);
  const fD = hist.filter((m) => m.hg === m.ag).length / (hist.length || 1);
  const fA = 1 - fH - fD;
  const cache = new Map();
  for (const m of played) {
    const day = m.date;
    if (!cache.has(day)) cache.set(day, fit(all, { asOf: Date.parse(day + "T00:00:00Z") }));
    const p = predict(cache.get(day), m.home, m.away);
    const o = m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2;
    const probs = [p.pH, p.pD, p.pA];
    const pick = probs.indexOf(Math.max(...probs));
    n++;
    if (pick === o) hits++;
    if (p.scores[0].h === m.hg && p.scores[0].a === m.ag) exact++;
    brier += probs.reduce((s, q, k) => s + (q - (k === o ? 1 : 0)) ** 2, 0);
    brierBase += [fH, fD, fA].reduce((s, q, k) => s + (q - (k === o ? 1 : 0)) ** 2, 0);
    logloss -= Math.log(Math.max(probs[o], 1e-9));
  }
  return {
    n, accuracy: hits / n, exact: exact / n,
    brier: brier / n, brierBase: brierBase / n, logloss: logloss / n,
  };
}
