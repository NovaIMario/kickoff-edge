import { CONFIG, predictLambdas, lambdas, blendLambdas, valueOptions, stake, tip } from "./model.js";
import { STRINGS, LEAGUE_NAMES, BOOK_TEXT, TEAM_ZH } from "./i18n.js";

const LEAGUES = [
  { code: "en.1", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿" },
  { code: "es.1", flag: "🇪🇸" },
  { code: "de.1", flag: "🇩🇪" },
  { code: "it.1", flag: "🇮🇹" },
  { code: "fr.1", flag: "🇫🇷" },
];
const flag = (code) => LEAGUES.find((L) => L.code === code)?.flag ?? "";

const BOOK_CARDS = [
  { name: "Betfair Exchange", best: "Best odds", type: "Betting exchange", url: "https://www.betfair.com/exchange",
    text: "You bet against other punters instead of a bookmaker, so prices on big matches are usually the highest you'll find. It charges a commission on net winnings." },
  { name: "Smarkets", best: "Lowest commission", type: "Betting exchange", url: "https://smarkets.com",
    text: "An exchange like Betfair, with a flat low commission and a clean app. Liquidity is thinner outside the major leagues." },
  { name: "bet365", best: "In-play & streaming", type: "Bookmaker", url: "https://www.bet365.com",
    text: "Has the widest range of live in-play markets and streams many matches. A good all-rounder for football." },
  { name: "Sky Bet", best: "Bet builders", type: "Bookmaker", url: "https://www.skybet.com",
    text: "Its bet builder and 'Request a Bet' let you combine scorer, cards and corners on one match. Popular for accumulators." },
  { name: "Paddy Power", best: "Price boosts", type: "Bookmaker", url: "https://www.paddypower.com",
    text: "Runs regular boosted odds and money-back specials on big games. The boosts are often its best-value offers." },
  { name: "William Hill", best: "Market depth", type: "Bookmaker", url: "https://www.williamhill.com",
    text: "A long-established UK brand with deep football markets, including lower leagues and international fixtures." },
  { name: "Betfred", best: "Goalscorer bets", type: "Bookmaker", url: "https://www.betfred.com",
    text: "Its 'Double Delight' and 'Hat-trick Heaven' rules boost first-goalscorer and correct-score combination bets." },
];

// English display names, keyed by openfootball full name.
const NAMES = {
  "Brighton & Hove Albion FC": "Brighton", "Tottenham Hotspur FC": "Tottenham", "Newcastle United FC": "Newcastle",
  "Manchester City FC": "Man City", "Manchester United FC": "Man United", "Nottingham Forest FC": "Nottm Forest",
  "Club Atlético de Madrid": "Atlético Madrid", "Real Racing Club de Santander": "Racing Santander",
  "RCD Espanyol de Barcelona": "Espanyol", "Rayo Vallecano de Madrid": "Rayo Vallecano", "Real Betis Balompié": "Real Betis",
  "Real Sociedad de Fútbol": "Real Sociedad", "Levante UD": "Levante", "RC Celta de Vigo": "Celta Vigo",
  "Deportivo Alavés": "Alavés", "RC Deportivo La Coruña": "Deportivo", "1. FSV Mainz 05": "Mainz 05",
  "SV 07 Elversberg": "Elversberg", "TSG 1899 Hoffenheim": "Hoffenheim", "Bayer 04 Leverkusen": "Leverkusen",
  "Borussia Mönchengladbach": "M'gladbach", "SC Paderborn 07": "Paderborn", "Hamburger SV": "Hamburg",
  "FC Internazionale Milano": "Inter", "Genoa CFC": "Genoa", "Parma Calcio 1913": "Parma", "Bologna FC 1909": "Bologna",
  "AS Roma": "Roma", "AC Monza": "Monza", "Como 1907": "Como", "Olympique de Marseille": "Marseille",
  "Racing Club de Lens": "Lens", "Stade Rennais FC 1901": "Rennes", "RC Strasbourg Alsace": "Strasbourg",
  "Olympique Lyonnais": "Lyon", "Stade Brestois 29": "Brest", "Paris FC": "Paris FC", "AS Monaco FC": "Monaco",
  "Paris Saint-Germain FC": "PSG", "FC Bayern München": "Bayern Munich", "SC Freiburg": "Freiburg",
};

// ---------- language ----------
let saved = null;
try { saved = localStorage.getItem("ke-lang"); } catch {}
let lang = saved === "zh" || saved === "en" ? saved
  : (globalThis.navigator?.language || "").toLowerCase().startsWith("zh") ? "zh" : "en";
const t = (key, ...args) => {
  const v = STRINGS[lang][key] ?? STRINGS.en[key];
  return typeof v === "function" ? v(...args) : v;
};
const leagueName = (code) => LEAGUE_NAMES[lang][code];

// ---------- helpers ----------
const state = { league: "all", sort: "best", site: null, models: {}, fixtures: [] };
const $ = (s) => document.querySelector(s);
const pct = (p, d = 0) => `${(p * 100).toFixed(d)}%`;
const signed = (p, d = 1) => `${p > 0 ? "+" : ""}${(p * 100).toFixed(d)}%`;
const odds = (p) => (1 / p).toFixed(2);
const fx2 = (o) => (Math.round(o * 100) / 100).toFixed(2);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fullName = (lg, team) => state.site?.leagues[lg]?.teams[team]?.full || team;
const short = (lg, team) => {
  const f = fullName(lg, team);
  return (lang === "zh" && TEAM_ZH[f]) || NAMES[f] || f
    .replace(/^(AFC|FC|SSC|US|ACF|SS|RC|CA|RCD|SV|VfL|VfB|1\. FC|OGC|AJ|ES)\s+/, "")
    .replace(/\s+(FC|AFC|CF|Calcio|BC|OSC|SCO|AC)$/, "");
};
const bookName = (k) => esc(state.site?.books?.[k] || k);
const tipText = (f, tp) => (tp.team ? t("toWin", short(f.lg, tp.team)) : t("draw"));
const selText = (f, sel) => (sel === "D" ? t("draw") : t("toWin", short(f.lg, sel === "H" ? f.home : f.away)));
const conf = (c) => `<span class="badge ${c}">${t(c)}</span>`;
const typeBadge = (type) => `<span class="badge type-${type}">${t(`type.${type}`)}</span>`;
const rating = (M, team) => Math.round(100 * Math.exp(M.stretch * ((M.att[team] ?? M.newTeam) + (M.def[team] ?? M.newTeam))));

function fmtKick(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString(t("locale"), { weekday: "short", day: "numeric", month: "short" })} ${d.toLocaleTimeString(t("locale"), { hour: "2-digit", minute: "2-digit" })}`;
}
function fmtDay(s) {
  return new Date(`${s}T12:00:00Z`).toLocaleDateString(t("locale"), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
const dayKey = (iso) => new Date(iso).toLocaleDateString("en-CA");

// ---------- data ----------
function buildModels() {
  for (const [code, L] of Object.entries(state.site.leagues)) {
    const att = {}, def = {};
    for (const [n, tm] of Object.entries(L.teams)) { att[n] = tm.att; def[n] = tm.def; }
    state.models[code] = { att, def, cH: L.cH, cA: L.cA, stretch: L.stretch, newTeam: L.newTeam };
  }
}

// Forecast for a fixture: market consensus when odds exist (blended with the model by
// CONFIG.wModel, which testing set to 0), otherwise the model.
function enrich(f) {
  const M = state.models[f.lg];
  const lam = f.market ? blendLambdas(f.model, f.market.lam, CONFIG.wModel) : f.model;
  const p = predictLambdas(lam[0], lam[1], CONFIG.rho);
  const pm = predictLambdas(f.model[0], f.model[1], CONFIG.rho);
  const tp = tip(p, f.home, f.away);
  const opts = f.odds?.uk ? valueOptions(p, f.odds.uk).map((o) => {
    const i = "HDA".indexOf(o.sel), book = f.odds.ukBook[i];
    return { ...o, book, raw: f.odds.books?.[book]?.[i] ?? o.odds };
  }) : [];
  const value = opts[0] && opts[0].ev > CONFIG.valueMin ? opts[0] : null;
  const rH = rating(M, f.home), rA = rating(M, f.away);
  const quality = ((rH + rA) / 200) * 1.2 + (1 - Math.abs(p.pH - p.pA)) + (p.lh + p.la) / 6;
  return { ...f, t: Date.parse(f.kickoff), p, pm, tp, opts, value, quality };
}

function prepareFixtures() {
  // a replay build (scripts/build.mjs --replay) treats its own date as "now"
  const now = (state.site.replay ? Date.parse(state.site.updated) : Date.now()) - 2 * 3600e3;
  state.fixtures = state.site.fixtures.filter((f) => Date.parse(f.kickoff) >= now).map(enrich);
  const ranked = [...state.fixtures].sort((a, b) => b.quality - a.quality);
  ranked.slice(0, Math.max(3, Math.round(ranked.length * 0.12))).forEach((m) => (m.star = true));
}

const visible = () => state.fixtures.filter((m) => state.league === "all" || m.lg === state.league);

// ---------- rendering ----------
function renderStatic() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
  $("#theme").setAttribute("aria-label", t("theme"));
  $("#lang").textContent = lang === "zh" ? "EN" : "中文";
  $("#lang").setAttribute("aria-label", lang === "zh" ? "Switch to English" : "切换到中文");
}

function renderStatus() {
  const s = state.site;
  const upd = new Date(s.updated).toLocaleString(t("locale"), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  $("#status").innerHTML = t("status", state.fixtures.length, state.fixtures.filter((f) => f.odds).length, upd, fmtDay(s.dataThrough));
}

function bar(p) {
  const seg = (cls, v) => `<div class="${cls}" style="width:${v * 100}%">${v > 0.12 ? pct(v) : ""}</div>`;
  return `<div class="bar">${seg("h", p.pH)}${seg("d", p.pD)}${seg("a", p.pA)}</div>
    <div class="bar-lab"><span>${t("bar.home")}</span><span>${t("bar.draw")}</span><span>${t("bar.away")}</span></div>`;
}

function renderChips() {
  const all = [{ code: "all", flag: "🌍" }, ...LEAGUES];
  $("#leagues").innerHTML = all.map((L) =>
    `<button class="chip ${state.league === L.code ? "on" : ""}" data-l="${L.code}">${L.flag} ${L.code === "all" ? t("all") : leagueName(L.code)}</button>`).join("");
  $("#leagues").onclick = (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    state.league = b.dataset.l;
    renderChips(); renderPicks(); renderValue(); renderMatches();
    if (state.league !== "all") { $("#rLeague").value = state.league; renderRankings(); setPredLeague(state.league); }
  };
}

const fxId = (m) => `${m.lg}|${esc(m.home)}|${esc(m.away)}`;
const vs = (m) => `${esc(short(m.lg, m.home))} ${t("v")} ${esc(short(m.lg, m.away))}`;
const meta = (m) => `${flag(m.lg)} ${leagueName(m.lg)} · ${fmtKick(m.kickoff)}`;
const oddsShown = (v) => v.book === "BFE" ? `<span title="${esc(t("afterComm", fx2(v.odds)))}">${fx2(v.raw)}</span>` : fx2(v.raw);

function renderPicks() {
  const ms = visible();
  const card = (tag, m, big, why, extra = "") => `<div class="card pick ${extra}" ${m ? `data-id="${fxId(m)}"` : ""}>
      <div class="tag">${tag}</div>
      ${m ? `<div class="teams">${vs(m)}</div><div class="meta muted small">${meta(m)}</div>` : ""}
      <div class="big">${big}</div><div class="why">${why}</div></div>`;
  if (!ms.length) { $("#pickCards").innerHTML = `<p class="muted">${t("noFixtures")}</p>`; return; }
  const by = (arr, f) => [...arr].sort((a, b) => f(b) - f(a))[0];
  const safe = by(ms, (m) => m.tp.p), motw = by(ms, (m) => m.quality);
  const goals = by(ms, (m) => m.p.over25), sc = by(ms, (m) => m.p.scores[0].p);
  const vals = ms.filter((m) => m.value);
  const bestVal = by(vals, (m) => m.value.ev);
  // underdog card: best underdog value that isn't already the headline value bet
  const dogs = vals.filter((m) => m.value.type === "dog").sort((a, b) => b.value.ev - a.value.ev);
  const dogVal = dogs.find((m) => m !== bestVal);
  const dogEmpty = !ms.some((m) => m.odds) ? t("pick.waitOdds") : dogs.length ? t("pick.dogIsBest") : t("pick.noDog");
  const valueCard = (tag, m, emptyWhy) => m
    ? card(tag, m, `${esc(selText(m, m.value.sel))} @ ${oddsShown(m.value)}`,
        `${typeBadge(m.value.type)} ${t("pick.valueWhy", bookName(m.value.book), signed(m.value.ev), odds(m.value.p))}`, "pick-value")
    : card(tag, null, t("pick.noValue"), emptyWhy, "pick-empty");
  $("#pickCards").innerHTML = [
    card(t("pick.safe"), safe, pct(safe.tp.p), t("pick.safeWhy", esc(tipText(safe, safe.tp)), odds(safe.tp.p))),
    valueCard(t("pick.value"), bestVal, ms.some((m) => m.odds) ? t("pick.noValueWhy") : t("pick.waitOdds")),
    valueCard(t("pick.dog"), dogVal, dogEmpty),
    card(t("pick.motw"), motw, `${motw.tp.score.h}–${motw.tp.score.a}`, t("pick.motwWhy", pct(motw.p.pH), pct(motw.p.pD), pct(motw.p.pA))),
    card(t("pick.goals"), goals, pct(goals.p.over25), t("pick.goalsWhy", (goals.p.lh + goals.p.la).toFixed(1))),
    card(t("pick.score"), sc, `${sc.p.scores[0].h}–${sc.p.scores[0].a}`, t("pick.scoreWhy", pct(sc.p.scores[0].p), odds(sc.p.scores[0].p))),
  ].join("");
}

function renderValue() {
  const ms = visible();
  const vals = ms.filter((m) => m.value).sort((a, b) => b.value.ev - a.value.ev);
  if (!vals.length) {
    $("#valueList").innerHTML = `<div class="card empty">${ms.some((m) => m.odds) ? t("value.none") : t("value.noOdds")}</div>`;
  } else {
    $("#valueList").innerHTML = `<div class="card table-wrap"><table class="vtable">
      <tr><th>${t("vt.match")}</th><th>${t("vt.pick")}</th><th class="num">${t("vt.odds")}</th><th class="num">${t("vt.fair")}</th><th class="num">${t("vt.edge")}</th><th class="num">${t("vt.stake")}</th></tr>
      ${vals.map((m) => `<tr data-id="${fxId(m)}">
        <td><b>${vs(m)}</b><div class="meta">${meta(m)}</div></td>
        <td>${esc(selText(m, m.value.sel))}<div>${typeBadge(m.value.type)}</div></td>
        <td class="num"><b>${oddsShown(m.value)}</b><div class="meta">${bookName(m.value.book)}</div></td>
        <td class="num">${odds(m.value.p)}</td>
        <td class="num pos">${signed(m.value.ev)}</td>
        <td class="num">${t("stakeOf", pct(stake(m.value.p, m.value.odds), 2))}</td></tr>`).join("")}
    </table></div><p class="muted small">${t("stakeNote")}</p>`;
  }
  const P = Object.fromEntries(state.site.backtest.periods.map((p) => [p.id, p]));
  const dv = P.past?.strategies.value_uk.byType.dog;
  $("#dogText").innerHTML = P.past ? t("value.dogText", {
    dogPast: signed(P.past.strategies.dog_uk.roi), nPast: P.past.n.toLocaleString(t("locale")),
    dogNow: P.now ? signed(P.now.strategies.dog_uk.roi) : "–",
    dogValPast: dv ? signed(dv.roi) : "–", dogValPastBets: dv?.bets ?? 0, dogValPastPos: (dv?.roi ?? 0) > 0,
  }) : "";
}

function renderMatches() {
  let ms = visible();
  const sorters = {
    best: (a, b) => b.quality - a.quality,
    value: (a, b) => (b.value?.ev ?? -1) - (a.value?.ev ?? -1) || b.quality - a.quality,
    date: (a, b) => a.t - b.t,
    conf: (a, b) => b.tp.p - a.tp.p,
  };
  ms = [...ms].sort(sorters[state.sort]);
  let html = "", lastDay = "";
  for (const m of ms) {
    const dk = dayKey(m.kickoff);
    if (state.sort === "date" && dk !== lastDay) { html += `<div class="day">${fmtDay(dk)}</div>`; lastDay = dk; }
    html += `<div class="card fx ${m.value ? "has-value" : ""}" data-id="${fxId(m)}">
      <div>
        <div class="meta">${meta(m)} ${m.star ? `<span class="star">${t("topMatch")}</span>` : ""}</div>
        <div class="vs">${esc(short(m.lg, m.home))}<span>${t("v")}</span>${esc(short(m.lg, m.away))}</div>
        <div class="meta">${t("tip")}<b>${esc(tipText(m, m.tp))}</b> ${conf(m.tp.conf)}</div>
      </div>
      <div>${bar(m.p)}<div class="src ${m.market ? "src-market" : "src-model"}">${m.market ? t("src.market") : t("src.model")}</div></div>
      <div class="side"><div class="meta">${t("likely")}</div><div class="score">${m.tp.score.h}–${m.tp.score.a}</div>
        <div class="meta">${t("o25")} ${pct(m.p.over25)} · ${t("btts")} ${pct(m.p.btts)}</div></div>
      ${m.value ? `<div class="vchip">${t("valueChip", esc(selText(m, m.value.sel)), fx2(m.value.raw), bookName(m.value.book), pct(m.value.ev, 1))}</div>` : ""}
    </div>`;
  }
  $("#fixtures").innerHTML = html || `<p class="muted">${t("noFixtures")}</p>`;
}

// ---------- predictor ----------
function leagueOptions() {
  const opts = LEAGUES.map((L) => `<option value="${L.code}">${L.flag} ${leagueName(L.code)}</option>`).join("");
  const p = $("#pLeague").value || "en.1", r = $("#rLeague").value || "en.1";
  $("#pLeague").innerHTML = opts; $("#rLeague").innerHTML = opts;
  $("#pLeague").value = p; $("#rLeague").value = r;
}

function setPredLeague(code, home, away) {
  const teams = Object.keys(state.site.leagues[code].teams).sort((a, b) => short(code, a).localeCompare(short(code, b), t("locale")));
  $("#pLeague").value = code;
  const opts = teams.map((n) => `<option value="${esc(n)}">${esc(short(code, n))}</option>`).join("");
  $("#pHome").innerHTML = opts; $("#pAway").innerHTML = opts;
  $("#pHome").value = home && teams.includes(home) ? home : teams[0];
  $("#pAway").value = away && teams.includes(away) ? away : teams[1];
  renderPred();
}

function oddsTable(m) {
  const books = Object.entries(m.odds.books || {});
  if (!books.length) return "";
  const net = (k, o) => (k === "BFE" ? 1 + (o - 1) * 0.95 : o);
  const best = [0, 1, 2].map((i) => Math.max(...books.map(([k, v]) => net(k, v[i]))));
  const fair = [m.p.pH, m.p.pD, m.p.pA];
  return `<h3>${t("odds.title")}</h3>
    <div class="table-wrap"><table class="otable">
    <tr><th>${t("odds.book")}</th><th class="num">${t("bar.home")}</th><th class="num">${t("bar.draw")}</th><th class="num">${t("bar.away")}</th></tr>
    ${books.sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `<tr><td>${bookName(k)}</td>${v.map((o, i) =>
      `<td class="num ${net(k, o) >= best[i] - 1e-9 ? "best" : ""}">${fx2(o)}</td>`).join("")}</tr>`).join("")}
    <tr class="fair"><td>${t("odds.fair")}</td>${fair.map((q) => `<td class="num">${odds(q)}</td>`).join("")}</tr>
    <tr><td>${t("odds.edge")}</td>${fair.map((q, i) => { const e = q * best[i] - 1; return `<td class="num ${e > CONFIG.valueMin ? "pos" : e > 0 ? "" : "neg"}">${signed(e)}</td>`; }).join("")}</tr>
    </table></div><p class="muted small">${t("odds.note")}</p>`;
}

function renderPred() {
  const lg = $("#pLeague").value, h = $("#pHome").value, a = $("#pAway").value;
  if (h === a) { $("#pOut").innerHTML = `<p class="muted">${t("pred.same")}</p>`; return; }
  const fx = state.fixtures.find((f) => f.lg === lg && f.home === h && f.away === a);
  let p, pm;
  if (fx) { p = fx.p; pm = fx.pm; }
  else { const [lh, la] = lambdas(state.models[lg], h, a); p = pm = predictLambdas(lh, la, CONFIG.rho); }
  const m = fx || { lg, home: h, away: a, p };
  const tp = tip(p, h, a);
  const H = esc(short(lg, h)), A = esc(short(lg, a));
  const N = 11, max = Math.max(...[0, 1, 2, 3, 4, 5].flatMap((i) => [0, 1, 2, 3, 4, 5].map((j) => p.grid[i * N + j])));
  let heat = `<div class="hd"></div>${[0, 1, 2, 3, 4, 5].map((j) => `<div class="hd">${j}</div>`).join("")}`;
  for (let i = 0; i < 6; i++) {
    heat += `<div class="hd">${i}</div>`;
    for (let j = 0; j < 6; j++) {
      const v = p.grid[i * N + j], c = i > j ? "--home" : i === j ? "--draw" : "--away";
      heat += `<div style="background:color-mix(in srgb, var(${c}) ${Math.round((v / max) * 85)}%, var(--surface-2));color:${v / max > .5 ? "#fff" : "var(--text)"}" title="${i}-${j}: ${(v * 100).toFixed(1)}%">${(v * 100).toFixed(0)}</div>`;
    }
  }
  const pre = (i) => (fx?.odds?.uk ? fx2(fx.odds.uk[i]) : "");
  const preOU = (i) => (fx?.odds?.ouUk ? fx2(fx.odds.ouUk[i]) : "");
  const row = (lab, prob, key, val) => `<div class="value-row"><span>${lab}</span>
      <span class="mono muted">${odds(prob)}</span>
      <input type="number" step="0.01" min="1.01" placeholder="${t("val.placeholder")}" value="${val}" data-p="${prob}" data-k="${key}">
      <span class="ev muted" id="ev-${key}">${t("val.enter")}</span></div>`;
  const rec = fx?.value
    ? t("pred.valueLine", esc(selText(m, fx.value.sel)), fx2(fx.value.raw), bookName(fx.value.book), signed(fx.value.ev))
    : tp.conf === "Toss-up" ? t("pred.toss", t("orDraw", esc(short(lg, tp.dc.team))), pct(tp.dc.p)) : t("pred.fair", odds(tp.p));
  $("#pOut").innerHTML = `<div class="pred-grid">
    <div>
      ${bar(p)}
      <p class="muted small src-line">${fx?.market ? t("pred.srcMarket", pct(pm.pH), pct(pm.pD), pct(pm.pA)) : t("pred.srcModel")}</p>
      <div class="xg"><div><div class="n">${p.lh.toFixed(2)}</div><div class="l">${t("pred.xg", H)}</div></div>
        <div><div class="n">${p.la.toFixed(2)}</div><div class="l">${t("pred.xg", A)}</div></div></div>
      <h3>${t("pred.rec")}</h3>
      <p><b>${esc(tipText(m, tp))}</b> ${conf(tp.conf)} ${t("pred.at", pct(tp.p))} ${rec}</p>
      <h3>${t("pred.scores")}</h3>
      <div class="top-scores">${p.scores.map((s) => `<span>${s.h}–${s.a} · ${(s.p * 100).toFixed(1)}%</span>`).join("")}</div>
      <div class="stats">
        <div class="stat"><div class="l">${t("pred.over")}</div><div class="v">${pct(p.over25)}</div></div>
        <div class="stat"><div class="l">${t("pred.btts")}</div><div class="v">${pct(p.btts)}</div></div>
        <div class="stat"><div class="l">${t("pred.cs", H)}</div><div class="v">${pct(p.csHome)}</div></div>
        <div class="stat"><div class="l">${t("pred.cs", A)}</div><div class="v">${pct(p.csAway)}</div></div>
      </div>
      ${fx?.odds ? oddsTable(fx) : ""}
    </div>
    <div>
      <h3>${t("pred.heat")}</h3>
      <p class="muted small">${t("pred.heatAxes", H, A)}</p>
      <div class="heat">${heat}</div>
      <div class="value">
        <h3>${t("val.title")}</h3>
        <p class="muted small">${t("val.text")}${fx?.odds ? " " + t("val.prefilled") : ""}</p>
        <div class="value-row muted small"><span>${t("val.bet")}</span><span>${t("val.fair")}</span><span>${t("val.bookie")}</span><span class="ev">${t("val.edge")}</span></div>
        ${row(t("val.win", H), p.pH, "h", pre(0))}${row(t("draw"), p.pD, "d", pre(1))}${row(t("val.win", A), p.pA, "a", pre(2))}
        ${row(t("val.over"), p.over25, "o", preOU(0))}${row(t("val.btts"), p.btts, "b", "")}
      </div>
    </div></div>`;
  $("#pOut").querySelectorAll("input").forEach((inp) => {
    const upd = () => {
      const o = parseFloat(inp.value), q = parseFloat(inp.dataset.p), el = $(`#ev-${inp.dataset.k}`);
      if (!(o > 1)) { el.className = "ev muted"; el.textContent = t("val.enter"); return; }
      const e = q * o - 1;
      el.className = "ev " + (e > 0 ? "pos" : "neg");
      el.textContent = e > 0 ? t("val.pos", (e * 100).toFixed(1)) : t("val.neg", (e * 100).toFixed(1));
    };
    inp.addEventListener("input", upd);
    upd();
  });
}

// ---------- rankings ----------
function renderRankings() {
  const code = $("#rLeague").value, L = state.site.leagues[code], s = L.stretch;
  const rows = Object.entries(L.teams).map(([n, tm]) => ({
    n, ...tm, r: Math.round(100 * Math.exp(s * (tm.att + tm.def))), at: Math.exp(s * tm.att), df: Math.exp(s * tm.def), pts: 3 * tm.w + tm.d,
  })).sort((a, b) => b.r - a.r);
  const max = rows[0]?.r || 1, F = t("form");
  $("#rTable").innerHTML = `<tr><th>#</th><th>${t("rank.team")}</th><th class="num">${t("rank.rating")}</th><th></th>
    <th class="num">${t("rank.p")}</th><th class="num">${t("rank.pts")}</th><th class="num">${t("rank.goals")}</th><th class="num">${t("rank.xg")}</th>
    <th class="num">${t("rank.att")}</th><th class="num">${t("rank.def")}</th><th>${t("rank.form")}</th></tr>` +
    rows.map((x, i) => `<tr><td class="mono muted">${i + 1}</td><td><b>${esc(short(code, x.n))}</b></td><td class="num">${x.r}</td>
      <td><span class="rbar" style="width:${Math.round((x.r / max) * 100)}px"></span></td>
      <td class="num">${x.p}</td><td class="num"><b>${x.pts}</b></td><td class="num">${x.gf}–${x.ga}</td>
      <td class="num">${x.xgf.toFixed(1)}–${x.xga.toFixed(1)}</td>
      <td class="num">${x.at.toFixed(2)}</td><td class="num">${x.df.toFixed(2)}</td>
      <td class="mono small form">${[...x.form].map((r) => `<span class="f-${r}">${F[r]}</span>`).join("")}</td></tr>`).join("");
}

// ---------- bookmakers ----------
function renderBooks() {
  $("#books").innerHTML = BOOK_CARDS.map((b) => {
    const x = (lang === "zh" && BOOK_TEXT.zh[b.name]) || b;
    return `<div class="card book"><div class="best">${t("book.bestFor", x.best)}</div>
    <h3>${b.name}</h3><div class="type">${x.type}</div><p>${x.text}</p>
    <a class="go" href="${b.url}" target="_blank" rel="noopener nofollow">${t("book.visit")}</a></div>`;
  }).join("");
  const bs = state.site?.bookStats;
  if (!bs) return;
  const maxShare = Math.max(...bs.map((b) => b.bestShare));
  $("#bookTable").innerHTML = `<tr><th>#</th><th>${t("books.site")}</th><th class="num" title="${esc(t("books.marginTip"))}">${t("books.margin")} ⓘ</th>
    <th class="num" title="${esc(t("books.bestTip"))}">${t("books.best")} ⓘ</th><th></th><th class="num">${t("books.n")}</th></tr>` +
    bs.map((b, i) => `<tr><td class="mono muted">${i + 1}</td><td><b>${esc(b.name)}</b></td>
      <td class="num ${i === 0 ? "pos" : ""}">${pct(b.margin, 1)}</td><td class="num">${pct(b.bestShare)}</td>
      <td><span class="rbar" style="width:${Math.round((b.bestShare / maxShare) * 90)}px"></span></td>
      <td class="num muted">${b.matches}</td></tr>`).join("");
}

// ---------- accuracy ----------
function renderAccuracy() {
  const P = state.site.backtest.periods;
  const label = (id) => t(`acc.period.${id}`);
  let a = `<tr><th>${t("acc.col.period")}</th><th>${t("acc.col.source")}</th><th class="num">${t("acc.col.n")}</th>
    <th class="num" title="${esc(t("acc.llTip"))}">${t("acc.col.ll")} ⓘ</th><th class="num">${t("acc.col.acc")}</th><th class="num">${t("acc.col.brier")}</th></tr>`;
  for (const p of P) {
    for (const [k, s] of [["model", p.model], ["market", p.market]]) {
      const better = k === "market" ? p.market.ll <= p.model.ll : p.model.ll < p.market.ll;
      a += `<tr><td>${k === "model" ? `<b>${label(p.id)}</b>` : ""}</td><td>${t(`acc.src.${k}`)}</td><td class="num">${s.n.toLocaleString(t("locale"))}</td>
        <td class="num ${better ? "pos" : ""}">${s.ll.toFixed(3)}</td><td class="num">${pct(s.acc, 1)}</td><td class="num">${s.brier.toFixed(3)}</td></tr>`;
    }
  }
  $("#aTable").innerHTML = a;

  const rows = [
    ["fav_uk", t("strat.fav")], ["draw_uk", t("strat.draw")], ["dog_uk", t("strat.dog")],
    ["value_uk", t("strat.value", pct(CONFIG.valueMin))], ["value_max", `${t("strat.value", pct(CONFIG.valueMin))}<div class="meta">${t("strat.priceMax")}</div>`],
  ];
  const cell = (s) => s && s.bets
    ? `<td class="num">${s.bets}</td><td class="num ${s.roi > 0 ? "pos" : "neg"}">${signed(s.roi)} <span class="muted small">±${(s.se * 100).toFixed(0)}%</span></td>`
    : `<td class="num">0</td><td class="num muted">–</td>`;
  $("#sTable").innerHTML = `<tr><th>${t("strat.col.strategy")}<div class="meta">${t("strat.priceUk")}</div></th>${P.map((p) => `<th class="num" colspan="2">${label(p.id)}<div class="meta">${t("strat.col.bets")} · ${t("strat.col.roi")}</div></th>`).join("")}</tr>` +
    rows.map(([k, lab]) => `<tr class="${k.startsWith("value") ? "hl" : ""}"><td>${lab}</td>${P.map((p) => cell(p.strategies[k])).join("")}</tr>`).join("");

  // calibration across both periods
  const bins = [...Array(10)].map(() => ({ model: [0, 0, 0], market: [0, 0, 0] }));
  for (const p of P) p.calibration.forEach((b, i) => {
    for (const k of ["model", "market"]) if (b[k]) { bins[i][k][0] += b[k].n; bins[i][k][1] += b[k].p * b[k].n; bins[i][k][2] += b[k].y * b[k].n; }
  });
  const said = (x) => x[0] >= 40 ? `${pct(x[1] / x[0])} → <b>${pct(x[2] / x[0])}</b>` : "–";
  $("#cTable").innerHTML = `<tr><th>${t("cal.said")}</th><th class="num">${t("cal.model")}</th><th class="num">${t("cal.market")}</th></tr>` +
    bins.map((b, i) => [b, i]).filter(([b]) => b.model[0] >= 40 || b.market[0] >= 40).map(([b, i]) =>
      `<tr><td class="mono">${i * 10}–${i * 10 + 10}%</td><td class="num">${said(b.model)}</td><td class="num">${said(b.market)}</td></tr>`).join("");
}

// ---------- theme & language ----------
function initTheme() {
  let th = null; try { th = localStorage.getItem("ke-theme"); } catch {}
  if (th) document.documentElement.dataset.theme = th;
  $("#theme").onclick = () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("ke-theme", next); } catch {}
  };
}

function renderAll() {
  renderStatic(); renderBooks();
  if (!state.site) return;
  renderStatus(); leagueOptions(); renderChips(); renderPicks(); renderValue(); renderMatches();
  setPredLeague($("#pLeague").value, $("#pHome").value, $("#pAway").value);
  renderRankings(); renderAccuracy();
}

function initLang() {
  $("#lang").onclick = () => {
    lang = lang === "zh" ? "en" : "zh";
    try { localStorage.setItem("ke-lang", lang); } catch {}
    renderAll();
  };
}

// ---------- boot ----------
async function main() {
  initTheme(); initLang(); renderStatic(); renderBooks();
  try {
    const r = await fetch("data/site.json", { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    state.site = await r.json();
  } catch (e) { $("#status").textContent = t("loadFail"); console.error(e); return; }
  buildModels(); prepareFixtures();
  renderStatus(); leagueOptions(); renderChips(); renderPicks(); renderValue(); renderMatches(); renderBooks();
  const first = [...state.fixtures].sort((a, b) => (b.value?.ev ?? -1) - (a.value?.ev ?? -1) || b.quality - a.quality)[0];
  setPredLeague(first ? first.lg : "en.1", first?.home, first?.away);
  $("#rLeague").value = first ? first.lg : "en.1";
  renderRankings(); renderAccuracy();

  $("#sort").onchange = (e) => { state.sort = e.target.value; renderMatches(); };
  $("#pLeague").onchange = (e) => setPredLeague(e.target.value);
  $("#pHome").onchange = renderPred; $("#pAway").onchange = renderPred;
  $("#rLeague").onchange = renderRankings;
  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-id]"); if (!c) return;
    const [code, h, a] = c.dataset.id.split("|");
    setPredLeague(code, h, a);
    $("#predictor").scrollIntoView();
  });
}
main();
