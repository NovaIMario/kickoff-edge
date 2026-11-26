// Tune model settings by walk-forward log loss on the tuning seasons, then report
// the untouched test season. Usage: node scripts/tune.mjs [rawDir]
import fs from "node:fs";
import { LEAGUES, download } from "./data.mjs";
import { loadLeague, walkForward, attachMarket, score, simulate } from "./lib.mjs";
import { CONFIG } from "../js/model.js";

const RAW = process.argv[2] || "data/raw";
if (!fs.existsSync(`${RAW}/2627_E0.csv`)) await download(RAW);

const TUNE = ["2425", "2526"], TEST = ["2627"];
const leagues = LEAGUES.map((L) => loadLeague(RAW, L.code));

const run = (cfg, seasons) => leagues.flatMap((L) => walkForward(L, seasons, cfg));
const ll = (cfg) => score(run(cfg, TUNE), cfg.rho).ll;

let cfg = { ...CONFIG, rho: -0.06 };
const grid = {
  halfLife: [120, 180, 270, 365],
  shrink: [1, 2, 3, 4, 6],
  wGoals: [0.2, 0.35, 0.5, 0.65, 1],
  promoted: [-0.1, -0.2, -0.3, -0.4],
  stretch: [1, 1.05, 1.1, 1.15, 1.2, 1.25],
};
const t0 = Date.now();
console.log("start", cfg, "ll", ll(cfg).toFixed(5));
for (let pass = 0; pass < 2; pass++) {
  for (const [k, vals] of Object.entries(grid)) {
    let best = null;
    for (const v of vals) {
      const c = { ...cfg, [k]: v };
      const s = ll(c);
      if (!best || s < best.s) best = { v, s };
      process.stdout.write(`  ${k}=${v}: ${s.toFixed(5)}\n`);
    }
    cfg[k] = best.v;
    console.log(`pass ${pass} ${k} -> ${best.v} (${best.s.toFixed(5)})  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
}

// rho: best joint result + exact-score likelihood
const preds = run(cfg, TUNE);
let bestRho = null;
for (const r of [-0.12, -0.1, -0.08, -0.06, -0.04, -0.02, 0]) {
  const s = score(preds, r);
  console.log(`  rho=${r}: score-ll ${s.llScore.toFixed(5)} 1x2-ll ${s.ll.toFixed(5)}`);
  if (!bestRho || s.llScore + s.ll < bestRho.s) bestRho = { r, s: s.llScore + s.ll };
}
cfg.rho = bestRho.r;

// market blend weight and de-margin method
for (const method of ["prop", "power"]) {
  attachMarket(preds, cfg, { devigMethod: method });
  const mk = score(preds, cfg.rho, (p) => p.market);
  console.log(`market only (${method}):`, fmt(mk));
}
attachMarket(preds, cfg, { devigMethod: "power" });
let bestW = null;
for (const w of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1]) {
  const s = score(preds, cfg.rho, (p) => p.market ? blendW(p, w) : null);
  console.log(`  wModel=${w}: ${fmt(s)}`);
  if (!bestW || s.ll < bestW.s) bestW = { w, s: s.ll };
}
cfg.wModel = bestW.w;
console.log("\nTUNED", JSON.stringify(cfg));

// value thresholds on tuning seasons
for (const price of ["uk", "max"]) for (const th of [0, 0.02, 0.03, 0.05, 0.08]) {
  const r = simulate(preds, cfg, { threshold: th, price });
  console.log(`  ${price} value>${th}: bets ${r.bets} roi ${(r.roi * 100).toFixed(2)}% ±${(r.se * 100).toFixed(1)} hit ${(r.hit * 100).toFixed(1)}% odds ${r.avgOdds.toFixed(2)}`);
}

// untouched test season
const test = attachMarket(run(cfg, TEST), cfg);
console.log("\nTEST 2026-27 model:", fmt(score(test, cfg.rho)));
console.log("TEST 2026-27 market:", fmt(score(test, cfg.rho, (p) => p.market)));
console.log("TEST 2026-27 blend:", fmt(score(test, cfg.rho, (p) => p.market ? blendW(p, cfg.wModel) : p.model)));
fs.writeFileSync("scripts/tuned.json", JSON.stringify(cfg, null, 2));

function blendW(p, w) { return [0, 1].map((k) => Math.exp(w * Math.log(p.model[k]) + (1 - w) * Math.log(p.market[k]))); }
function fmt(s) { return `n=${s.n} ll=${s.ll.toFixed(5)} brier=${s.brier.toFixed(4)} acc=${(s.acc * 100).toFixed(1)}% exact=${(s.exact * 100).toFixed(1)}% scoreLL=${s.llScore.toFixed(4)} ouLL=${s.llOU.toFixed(4)}`; }
