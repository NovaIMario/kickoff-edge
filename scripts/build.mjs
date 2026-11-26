// Nightly build: refresh data, fit the tuned model, price upcoming fixtures against
// bookmaker odds, run the walk-forward backtest, and write data/site.json.
// Usage: node scripts/build.mjs [--offline] [--replay=YYYY-MM-DD]
// --replay rewinds to a past date: later results are hidden and the following matches
// (with their real pre-match odds) become the "upcoming" fixtures. Output: data/raw/replay.json
import fs from "node:fs";
import { LEAGUES, SEASONS, CURRENT, BOOKS, download, loadFixtures, kickoffUTC } from "./data.mjs";
import { loadLeague, walkForward, attachMarket, score, simulate, priorFor } from "./lib.mjs";
import { CONFIG, fit, lambdas, devig, impliedLambdas, scoreGrid, markets, overround } from "../js/model.js";

const RAW = "data/raw";
const REPLAY = process.argv.find((a) => a.startsWith("--replay="))?.slice(9);
const NOW = REPLAY ? Date.parse(`${REPLAY}T00:00:00Z`) : Date.now();
const WINDOW = 10 * 864e5;
const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);

// ---------- 1. data
if (!process.argv.includes("--offline") && !REPLAY) {
  const past = SEASONS.filter((s) => s !== CURRENT && !fs.existsSync(`${RAW}/${s}_E0.csv`));
  if (past.length) await download(RAW, past, { fixtures: false, schedule: false });
  await download(RAW, [CURRENT]);
}
const leagues = Object.fromEntries(LEAGUES.map((L) => [L.code, loadLeague(RAW, L.code)]));
const fdFixtures = REPLAY
  ? LEAGUES.flatMap((L) => leagues[L.code].bySeason[CURRENT].filter((m) => m.t >= NOW).map((m) => ({ ...m, hg: null, ag: null })))
  : loadFixtures(RAW);
const schedule = Object.fromEntries(LEAGUES.map((L) => {
  const f = `${RAW}/of_${L.code}.json`;
  return [L.code, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).matches : []];
}));

// ---------- 2. team names: football-data name -> openfootball full name (for display/i18n)
const TEAMS_FILE = "data/teams.json";
const names = fs.existsSync(TEAMS_FILE) ? JSON.parse(fs.readFileSync(TEAMS_FILE, "utf8")) : {};
for (const L of LEAGUES) {
  const res = leagues[L.code].bySeason[CURRENT];
  const votes = {};
  for (const o of schedule[L.code].filter((m) => m.score?.ft)) for (const f of res) {
    if (Math.abs(Date.parse(o.date) - Date.parse(f.date)) <= 864e5 && o.score.ft[0] === f.hg && o.score.ft[1] === f.ag) {
      (votes[f.home] ??= {})[o.team1] = (votes[f.home][o.team1] || 0) + 1;
      (votes[f.away] ??= {})[o.team2] = (votes[f.away][o.team2] || 0) + 1;
    }
  }
  for (const [fd, v] of Object.entries(votes)) {
    if (names[fd]) continue;
    const best = Object.entries(v).sort((a, b) => b[1] - a[1]);
    if (best[0][1] >= 2 && (!best[1] || best[0][1] >= 2 * best[1][1])) names[fd] = best[0][0];
  }
}
fs.writeFileSync(TEAMS_FILE, JSON.stringify(Object.fromEntries(Object.entries(names).sort()), null, 1) + "\n");
const toFd = Object.fromEntries(Object.entries(names).map(([fd, full]) => [full, fd]));

// ---------- 3. current models + team tables
const out = { updated: new Date(NOW).toISOString(), replay: REPLAY || undefined, config: CONFIG, books: Object.fromEntries(Object.entries(BOOKS).map(([k, v]) => [k, v.name])), leagues: {}, fixtures: [] };
let dataThrough = "";
const models = {};
for (const L of LEAGUES) {
  const Ld = leagues[L.code];
  const model = fit(Ld.all, { ...CONFIG, asOf: NOW, prior: priorFor(Ld, CURRENT, CONFIG) });
  models[L.code] = model;
  const season = Ld.bySeason[CURRENT].filter((m) => m.hg != null && m.t < NOW);
  for (const m of season) if (m.date > dataThrough) dataThrough = m.date;
  const teamSet = new Set(season.flatMap((m) => [m.home, m.away]));
  for (const t of Ld.promoted[CURRENT] || []) teamSet.add(t);
  const teams = {};
  for (const t of teamSet) {
    const games = season.filter((m) => m.home === t || m.away === t);
    const row = { full: names[t] || t, att: r4(model.att[t] ?? model.newTeam), def: r4(model.def[t] ?? model.newTeam), p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, xgf: 0, xga: 0, form: "" };
    for (const m of games) {
      const home = m.home === t;
      const gf = home ? m.hg : m.ag, ga = home ? m.ag : m.hg;
      row.p++; row.gf += gf; row.ga += ga;
      row.xgf += (home ? m.hxg : m.axg) ?? 0; row.xga += (home ? m.axg : m.hxg) ?? 0;
      const r = gf > ga ? "W" : gf === ga ? "D" : "L";
      row[r.toLowerCase()]++; row.form = (row.form + r).slice(-5);
    }
    row.xgf = r4(row.xgf); row.xga = r4(row.xga);
    teams[t] = row;
  }
  out.leagues[L.code] = { cH: r4(model.cH), cA: r4(model.cA), stretch: CONFIG.stretch, newTeam: CONFIG.promoted, teams };
}
out.dataThrough = dataThrough;

// ---------- 4. upcoming fixtures
const played = new Set(LEAGUES.flatMap((L) => leagues[L.code].bySeason[CURRENT].filter((m) => m.hg != null && m.t < NOW).map((m) => `${L.code}|${m.home}|${m.away}`)));
const fixtures = new Map();
for (const m of fdFixtures) {
  const k = kickoffUTC(m.date, m.time, 0);
  if (k < NOW - 2 * 3600e3 || k > NOW + WINDOW) continue;
  fixtures.set(`${m.lg}|${m.home}|${m.away}`, { ...m, kickoff: k, timeKnown: !!m.time, src: "fd" });
}
for (const L of LEAGUES) for (const o of schedule[L.code]) {
  if (o.score?.ft && !REPLAY) continue;
  const home = toFd[o.team1], away = toFd[o.team2];
  if (!home || !away) continue;
  const key = `${L.code}|${home}|${away}`;
  if (played.has(key) || fixtures.has(key)) continue;
  const k = kickoffUTC(o.date, o.time, L.tz);
  if (k < NOW - 2 * 3600e3 || k > NOW + WINDOW) continue;
  fixtures.set(key, { lg: L.code, home, away, date: o.date, kickoff: k, timeKnown: false, src: "of" });
}
for (const m of [...fixtures.values()].sort((a, b) => a.kickoff - b.kickoff)) {
  const [lh, la] = lambdas(models[m.lg], m.home, m.away);
  const f = { lg: m.lg, home: m.home, away: m.away, kickoff: new Date(m.kickoff).toISOString(), timeKnown: m.timeKnown, model: [r4(lh), r4(la)], market: null, odds: null };
  if (m.avg) {
    const [pH, pD, pA] = devig(m.avg);
    const pO = m.ouAvg ? devig(m.ouAvg)[0] : null;
    const [mh, ma] = impliedLambdas({ pH, pA, pO }, CONFIG.rho);
    f.market = { pH: r4(pH), pD: r4(pD), pA: r4(pA), pO: r4(pO), lam: [r4(mh), r4(ma)], margin: r4(overround(m.avg) - 1) };
    f.odds = { avg: m.avg, max: m.max, uk: m.uk, ukBook: m.ukBook, books: m.books, ouAvg: m.ouAvg, ouUk: m.ouUk, ouUkBook: m.ouUkBook };
  }
  out.fixtures.push(f);
}

// ---------- 5. which bookmaker gives the best prices this season
const bookStats = {};
for (const L of LEAGUES) for (const m of leagues[L.code].bySeason[CURRENT]) {
  const entries = Object.entries(m.books);
  if (entries.length < 3) continue;
  const net = entries.map(([k, v]) => [k, v.map((o) => 1 + (o - 1) * (1 - (BOOKS[k].commission || 0)))]);
  for (const [k, v] of net) {
    const s = (bookStats[k] ??= { name: BOOKS[k].name, n: 0, margin: 0, best: 0, sel: 0 });
    s.n++; s.margin += overround(v) - 1;
  }
  for (let i = 0; i < 3; i++) {
    const top = Math.max(...net.map(([, v]) => v[i]));
    for (const [k, v] of net) { bookStats[k].sel++; if (v[i] >= top - 1e-9) bookStats[k].best++; }
  }
}
out.bookStats = Object.entries(bookStats).filter(([, s]) => s.n > 50).map(([k, s]) => ({
  key: k, name: s.name, matches: s.n, margin: r4(s.margin / s.n), bestShare: r4(s.best / s.sel),
})).sort((a, b) => a.margin - b.margin);

// ---------- 6. walk-forward backtest
const PERIODS = [
  { id: "past", seasons: ["2425", "2526"] },
  { id: "now", seasons: [CURRENT] },
];
out.backtest = { valueMin: CONFIG.valueMin, periods: [] };
for (const P of PERIODS) {
  const per = {};
  const all = [];
  for (const L of LEAGUES) {
    const preds = attachMarket(walkForward(leagues[L.code], P.seasons, CONFIG), CONFIG);
    all.push(...preds);
    per[L.code] = { model: slim(score(preds, CONFIG.rho)), market: slim(score(preds, CONFIG.rho, (p) => p.market)) };
  }
  const strategies = {};
  for (const price of ["uk", "max"]) for (const s of ["fav", "draw", "dog", "value"]) {
    strategies[`${s}_${price}`] = slimSim(simulate(all, CONFIG, { strategy: s, price }));
  }
  out.backtest.periods.push({
    id: P.id, seasons: P.seasons, n: all.length,
    from: all[0]?.m.date, to: all.at(-1)?.m.date,
    model: slim(score(all, CONFIG.rho)), market: slim(score(all, CONFIG.rho, (p) => p.market)),
    calibration: calibration(all), leagues: per, strategies,
  });
}

const OUT = REPLAY ? `${RAW}/replay.json` : "data/site.json";
fs.writeFileSync(OUT, JSON.stringify(out));
const nOdds = out.fixtures.filter((f) => f.odds).length;
console.log(`${OUT}: ${out.fixtures.length} fixtures (${nOdds} with odds), results through ${dataThrough}, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
for (const p of out.backtest.periods) {
  console.log(`${p.id}: n=${p.n} model ll ${p.model.ll} acc ${p.model.acc} | market ll ${p.market.ll} acc ${p.market.acc} | value(uk) ${JSON.stringify(p.strategies.value_uk)} dog(uk) roi ${p.strategies.dog_uk.roi}`);
}

function slim(s) { return { n: s.n, ll: r4(s.ll), brier: r4(s.brier), acc: r4(s.acc), exact: r4(s.exact) }; }
function slimSim(r) {
  return { bets: r.bets, hit: r4(r.hit), odds: r4(r.avgOdds), roi: r4(r.roi), se: r4(r.se),
    byType: Object.fromEntries(Object.entries(r.byType).map(([k, v]) => [k, { bets: v.bets, roi: r4(v.profit / v.bets) }])) };
}
function calibration(preds) {
  const B = [...Array(10)].map(() => ({ model: [0, 0, 0], market: [0, 0, 0] }));
  for (const p of preds) {
    const o = p.m.hg > p.m.ag ? 0 : p.m.hg === p.m.ag ? 1 : 2;
    for (const [key, lam] of [["model", p.model], ["market", p.market]]) {
      if (!lam) continue;
      const k = markets(scoreGrid(lam[0], lam[1], CONFIG.rho));
      [k.pH, k.pD, k.pA].forEach((q, i) => {
        const b = B[Math.min(9, Math.floor(q * 10))][key];
        b[0]++; b[1] += q; b[2] += o === i ? 1 : 0;
      });
    }
  }
  return B.map((b, i) => ({
    bin: i,
    model: b.model[0] ? { n: b.model[0], p: r4(b.model[1] / b.model[0]), y: r4(b.model[2] / b.model[0]) } : null,
    market: b.market[0] ? { n: b.market[0], p: r4(b.market[1] / b.market[0]), y: r4(b.market[2] / b.market[0]) } : null,
  }));
}
