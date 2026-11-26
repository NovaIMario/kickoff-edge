import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalise, fit, predict, tip, backtest } from "../js/model.js";

const load = (s, l) => normalise(JSON.parse(fs.readFileSync(new URL(`../data/${s}/${l}.json`, import.meta.url))));

test("probabilities sum to 1 and scores are sorted", () => {
  const m = fit(load("2025-26", "en.1"));
  const p = predict(m, "Arsenal FC", "Chelsea FC");
  assert.ok(Math.abs(p.pH + p.pD + p.pA - 1) < 1e-9);
  for (let i = 1; i < p.scores.length; i++) assert.ok(p.scores[i - 1].p >= p.scores[i].p);
});

test("stronger team is favoured and home advantage exists", () => {
  const ms = [];
  for (let k = 0; k < 30; k++) {
    ms.push({ t: k * 864e5, home: "A", away: "B", hg: 3, ag: 0 });
    ms.push({ t: k * 864e5 + 1, home: "B", away: "A", hg: 0, ag: 2 });
    ms.push({ t: k * 864e5 + 2, home: "C", away: "D", hg: 2, ag: 1 });
    ms.push({ t: k * 864e5 + 3, home: "D", away: "C", hg: 2, ag: 1 });
  }
  const m = fit(ms);
  const p = predict(m, "A", "B");
  assert.ok(p.pH > 0.7, `A should be big favourite, got ${p.pH}`);
  assert.ok(m.cHome > m.cAway);
  assert.equal(tip(p).side, "H");
});

test("walk-forward backtest beats the base-rate baseline", () => {
  for (const l of ["en.1", "es.1", "it.1"]) {
    const r = backtest(load("2025-26", l), load("2026-27", l));
    assert.ok(r.n > 20);
    assert.ok(r.brier < r.brierBase, `${l}: ${r.brier} vs ${r.brierBase}`);
  }
});
