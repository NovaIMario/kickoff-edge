// Checks of the prediction maths. Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONFIG, fit, lambdas, scoreGrid, markets, predictLambdas, devig, overround, impliedLambdas,
  blendLambdas, ev, kelly, stake, valueOptions, tip, MAXG,
} from "../js/model.js";
import { kickoffUTC, ukOffset, parseCSV, toMatch } from "../scripts/data.mjs";

// deterministic RNG + Poisson sampler for synthetic leagues
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function synthLeague(seed, seasons = 4, T = 20) {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const pois = (l) => { let k = 0, p = Math.exp(-l), c = p; const u = r(); while (u > c) { k++; p *= l / k; c += p; } return k; };
  const teams = [...Array(T)].map((_, i) => `T${i}`);
  const att = teams.map(() => 0.3 * gauss()), def = teams.map(() => 0.3 * gauss());
  const ma = att.reduce((a, b) => a + b) / T, md = def.reduce((a, b) => a + b) / T;
  att.forEach((_, i) => { att[i] -= ma; def[i] -= md; });
  const cH = Math.log(1.5), cA = Math.log(1.15), ms = [];
  let t = 0;
  for (let s = 0; s < seasons; s++) for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) if (i !== j) {
    ms.push({ t: (t++) * 3600e3, home: teams[i], away: teams[j],
      hg: pois(Math.exp(cH + att[i] - def[j])), ag: pois(Math.exp(cA + att[j] - def[i])) });
  }
  return { teams, att, def, ms };
}
const corr = (x, y) => {
  const n = x.length, mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
  let sxy = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; }
  return sxy / Math.sqrt(sx * sy);
};
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);
const RAW = { halfLife: 1e9, shrink: 1e-6, wGoals: 1, promoted: 0, stretch: 1 };

test("fit recovers known team strengths from a simulated league", () => {
  const L = synthLeague(42);
  const m = fit(L.ms, RAW);
  assert.ok(corr(L.att, L.teams.map((n) => m.att[n])) > 0.93);
  assert.ok(corr(L.def, L.teams.map((n) => m.def[n])) > 0.93);
  close(Math.exp(m.cH), 1.5, 0.06, "home baseline");
  close(Math.exp(m.cA), 1.15, 0.06, "away baseline");
});

test("unpenalised fit matches total goals exactly (Poisson MLE property)", () => {
  const L = synthLeague(7, 2);
  const m = fit(L.ms, RAW);
  let eh = 0, ah = 0, ea = 0, aa = 0;
  for (const x of L.ms) { const [l1, l2] = lambdas(m, x.home, x.away); eh += l1; ah += x.hg; ea += l2; aa += x.ag; }
  close(eh, ah, 1e-6 * ah + 0.5, "home goals");
  close(ea, aa, 1e-6 * aa + 0.5, "away goals");
});

test("fit never uses results on or after asOf (no lookahead)", () => {
  const L = synthLeague(3, 2);
  const cut = L.ms[400].t;
  const a = fit(L.ms, { ...CONFIG, asOf: cut });
  const tampered = L.ms.map((x, i) => (i >= 400 ? { ...x, hg: 9, ag: 0 } : x));
  const b = fit(tampered, { ...CONFIG, asOf: cut });
  for (const n of L.teams) { assert.equal(a.att[n], b.att[n]); assert.equal(a.def[n], b.def[n]); }
});

test("shrinkage and promoted-team prior pull a team with no games to its prior", () => {
  const L = synthLeague(5, 1);
  const m = fit(L.ms, { ...CONFIG, prior: { Newbie: -0.2 } });
  close(m.att.Newbie, -0.2 - 0, 0.05, "attack prior (after centring)");
  assert.ok(m.def.Newbie < 0, "defence prior is weak");
});

test("score grid: Dixon-Coles correction keeps total probability at 1", () => {
  for (const [lh, la, rho] of [[1.6, 1.1, -0.1], [0.4, 3.0, -0.06], [2.5, 0.3, 0.05]]) {
    const g = scoreGrid(lh, la, rho, 30);
    close(g.reduce((a, b) => a + b, 0), 1, 1e-12);
  }
  const k = markets(scoreGrid(1.4, 1.2, CONFIG.rho));
  close(k.pH + k.pD + k.pA, 1, 1e-12, "1X2 sums to 1");
  close(k.over25 + k.under25, 1, 1e-12, "O/U sums to 1");
  for (let i = 1; i < k.scores.length; i++) assert.ok(k.scores[i - 1].p >= k.scores[i].p);
});

test("rho > 0 lowers draws, rho < 0 raises them", () => {
  const d = (rho) => markets(scoreGrid(1.3, 1.1, rho)).pD;
  assert.ok(d(-0.1) > d(0) && d(0) > d(0.1));
});

test("clean sheets are read from the right row/column", () => {
  const g = scoreGrid(2.0, 0.5, 0);
  const k = markets(g);
  // (tiny differences come from capping the grid at ${MAXG} goals and renormalising)
  close(k.csHome, Math.exp(-0.5), 1e-5, "home clean sheet = P(away scores 0)");
  close(k.csAway, Math.exp(-2.0), 1e-5, "away clean sheet = P(home scores 0)");
});

test("de-margining: probabilities sum to 1 and power method shades long shots", () => {
  const odds = [1.5, 4.2, 7.0];
  const pw = devig(odds), pr = devig(odds, "prop");
  close(pw.reduce((a, b) => a + b), 1, 1e-9); close(pr.reduce((a, b) => a + b), 1, 1e-9);
  assert.ok(pw[2] < pr[2] && pw[0] > pr[0]);
  close(overround([2, 2]), 1, 1e-12);
  const fair = devig([2.5, 3.4, 2.9].map((o) => o)); // fair odds stay unchanged
  close(fair.reduce((a, b) => a + b), 1, 1e-9);
});

test("market-implied expected goals reproduce the market", () => {
  for (const [lh, la] of [[1.7, 0.9], [0.8, 2.2], [1.3, 1.3]]) {
    const k = markets(scoreGrid(lh, la, CONFIG.rho));
    const [h, a] = impliedLambdas({ pH: k.pH, pA: k.pA, pO: k.over25 }, CONFIG.rho);
    close(h, lh, 1e-3); close(a, la, 1e-3);
  }
});

test("blend weights: 0 = market, 1 = model", () => {
  assert.deepEqual(blendLambdas([1, 2], [3, 4], 0).map((x) => +x.toFixed(9)), [3, 4]);
  assert.deepEqual(blendLambdas([1, 2], [3, 4], 1).map((x) => +x.toFixed(9)), [1, 2]);
  close(blendLambdas([1, 4], [4, 1], 0.5)[0], 2, 1e-12, "geometric mean");
});

test("betting maths: EV, Kelly and capped stake", () => {
  close(ev(0.3, 4), 0.2, 1e-12);
  close(ev(0.25, 4), 0, 1e-12);
  close(kelly(0.3, 4), 0.2 / 3, 1e-12);
  assert.equal(kelly(0.2, 4), 0);
  close(stake(0.3, 4), Math.min(0.01, 0.2 / 12), 1e-12);
  assert.ok(stake(0.9, 2) <= 0.01);
});

test("valueOptions labels favourite/draw/underdog and sorts by edge", () => {
  const f = { pH: 0.2, pD: 0.25, pA: 0.55 };
  const o = valueOptions(f, [6.0, 3.8, 1.75]);
  assert.equal(o[0].sel, "H");               // 0.2 × 6.0 − 1 = +20%
  close(o[0].ev, 0.2, 1e-12);
  assert.equal(o.find((x) => x.sel === "H").type, "dog");
  assert.equal(o.find((x) => x.sel === "A").type, "fav");
  assert.equal(o.find((x) => x.sel === "D").type, "draw");
  for (let i = 1; i < o.length; i++) assert.ok(o[i - 1].ev >= o[i].ev);
});

test("tip picks the most likely result", () => {
  const p = predictLambdas(2.4, 0.6);
  const t = tip(p, "A", "B");
  assert.equal(t.side, "H"); assert.equal(t.team, "A"); assert.equal(t.conf, "Strong");
});

test("UK/European kickoff times convert to UTC across daylight saving", () => {
  assert.equal(ukOffset("2026-07-01"), 1);
  assert.equal(ukOffset("2026-12-01"), 0);
  assert.equal(new Date(kickoffUTC("2026-11-28", "15:00", 0)).toISOString(), "2026-11-28T15:00:00.000Z");
  assert.equal(new Date(kickoffUTC("2026-08-22", "15:00", 0)).toISOString(), "2026-08-22T14:00:00.000Z");
  assert.equal(new Date(kickoffUTC("2026-11-27", "20:30", 1)).toISOString(), "2026-11-27T19:30:00.000Z"); // CET
});

test("football-data rows parse, including best UK price after exchange commission", () => {
  const csv = "Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,HST,AST,HxG,AxG,B365H,B365D,B365A,BFEH,BFED,BFEA,AvgH,AvgD,AvgA,MaxH,MaxD,MaxA\n" +
    "E0,22/11/2026,16:30,Liverpool,Man United,4,0,11,3,4.35,0.65,1.70,4.20,4.33,1.75,4.40,4.60,1.72,4.10,4.20,1.80,4.40,4.70";
  const m = toMatch(parseCSV(csv)[0], "2627", "en.1");
  assert.equal(m.date, "2026-11-22"); assert.equal(m.hg, 4); assert.equal(m.hxg, 4.35);
  // Betfair 4.60 → 1 + 3.60 × 0.95 = 4.42 beats bet365 4.33 on the away price
  assert.equal(m.ukBook[2], "BFE"); close(m.uk[2], 4.42, 1e-9);
  // Betfair 1.75 → 1.7125 after commission, still above bet365's 1.70
  assert.equal(m.ukBook[0], "BFE"); close(m.uk[0], 1.7125, 1e-9);
  // Betfair 4.40 → 1 + 3.40 × 0.95 = 4.23, above bet365's 4.20
  assert.equal(m.ukBook[1], "BFE"); close(m.uk[1], 4.23, 1e-9);
});
