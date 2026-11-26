import { normalise, fit, predict, tip, rating, backtest } from "./model.js";
import { STRINGS, LEAGUE_NAMES, BOOK_TEXT, TEAM_ZH } from "./i18n.js";

const LEAGUES = [
  { code: "en.1", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿" },
  { code: "es.1", flag: "🇪🇸" },
  { code: "de.1", flag: "🇩🇪" },
  { code: "it.1", flag: "🇮🇹" },
  { code: "fr.1", flag: "🇫🇷" },
];
const SEASON = "2026-27", PREV = "2025-26";
const RAW = "https://raw.githubusercontent.com/openfootball/football.json/master";
const WINDOW_DAYS = 10;

const BOOKS = [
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

const state = { league: "all", data: {}, sort: "best" };
const $ = (s) => document.querySelector(s);
const pct = (p) => `${Math.round(p * 100)}%`;
const odds = (p) => (1 / p).toFixed(2);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (n) => (lang === "zh" && TEAM_ZH[n]) || NAMES[n] || n
  .replace(/^(AFC|FC|SSC|US|ACF|SS|RC|CA|RCD|SV|VfL|VfB|1\. FC|OGC|AJ|ES)\s+/, "")
  .replace(/\s+(FC|AFC|CF|Calcio|BC|OSC|SCO|AC)$/, "");
const tipText = (tp) => (tp.team ? t("toWin", short(tp.team)) : t("draw"));
const conf = (c) => `<span class="badge ${c}">${t(c)}</span>`;

// ---------- data ----------
async function getJSON(season, code) {
  try {
    const r = await fetch(`${RAW}/${season}/${code}.json`, { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    return { json: await r.json(), live: true };
  } catch {
    const r = await fetch(`data/${season}/${code}.json`);
    return { json: await r.json(), live: false };
  }
}

async function load() {
  let anyLive = false;
  await Promise.all(LEAGUES.map(async (L) => {
    const [cur, prev] = await Promise.all([getJSON(SEASON, L.code), getJSON(PREV, L.code)]);
    anyLive ||= cur.live;
    const season = normalise(cur.json), history = normalise(prev.json);
    const model = fit(history.concat(season));
    const teams = [...new Set(season.flatMap((m) => [m.home, m.away]))].sort();
    state.data[L.code] = { ...L, season, history, model, teams };
  }));
  return anyLive;
}

function upcoming() {
  const now = Date.now() - 2 * 3600e3;
  const out = [];
  for (const L of LEAGUES) {
    const d = state.data[L.code];
    const next = d.season.filter((m) => m.hg == null && m.t >= now).sort((a, b) => a.t - b.t);
    if (!next.length) continue;
    const end = next[0].t + WINDOW_DAYS * 86400e3;
    for (const m of next.filter((m) => m.t <= end)) {
      const p = predict(d.model, m.home, m.away);
      const tp = tip(p);
      const rH = rating(d.model, m.home), rA = rating(d.model, m.away);
      const quality = ((rH + rA) / 200) * 1.2 + (1 - Math.abs(p.pH - p.pA)) + (p.lh + p.la) / 6;
      out.push({ ...m, league: L, p, tp, rH, rA, quality });
    }
  }
  const ranked = [...out].sort((a, b) => b.quality - a.quality);
  ranked.slice(0, Math.max(3, Math.round(out.length * 0.12))).forEach((m) => (m.star = true));
  return out;
}

// ---------- rendering ----------
function renderStatic() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
  $("#theme").setAttribute("aria-label", t("theme"));
  $("#lang").textContent = lang === "zh" ? "EN" : "中文";
  $("#lang").setAttribute("aria-label", lang === "zh" ? "Switch to English" : "切换到中文");
}

function renderStatus() {
  if (!state.fixtures) return;
  const { n, res, last, live } = state.meta;
  $("#status").innerHTML = t("status", n, res.toLocaleString(), fmtDay(last), live);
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
    state.league = b.dataset.l; renderChips(); renderMatches();
    if (state.league !== "all") { $("#rLeague").value = state.league; renderRankings(); setPredLeague(state.league); }
  };
}

function renderMatches() {
  let ms = state.fixtures.filter((m) => state.league === "all" || m.league.code === state.league);
  const pickCard = (tag, m, big, why) => m ? `<div class="card pick" data-id="${m.league.code}|${esc(m.home)}|${esc(m.away)}">
      <div class="tag">${tag}</div>
      <div class="teams">${esc(short(m.home))} ${t("v")} ${esc(short(m.away))}</div>
      <div class="meta muted small">${m.league.flag} ${leagueName(m.league.code)} · ${fmtDate(m)}</div>
      <div class="big">${big}</div><div class="why">${why}</div></div>` : "";
  const by = (f) => [...ms].sort((a, b) => f(b) - f(a))[0];
  const safe = by((m) => m.tp.p), motw = by((m) => m.quality), goals = by((m) => m.p.over25), sc = by((m) => m.p.scores[0].p);
  $("#pickCards").innerHTML = ms.length ? [
    pickCard(t("pick.safe"), safe, pct(safe.tp.p), t("pick.safeWhy", esc(tipText(safe.tp)), odds(safe.tp.p))),
    pickCard(t("pick.motw"), motw, `${motw.tp.score.h}–${motw.tp.score.a}`, t("pick.motwWhy", pct(motw.p.pH), pct(motw.p.pD), pct(motw.p.pA))),
    pickCard(t("pick.goals"), goals, pct(goals.p.over25), t("pick.goalsWhy", (goals.p.lh + goals.p.la).toFixed(1))),
    pickCard(t("pick.score"), sc, `${sc.p.scores[0].h}–${sc.p.scores[0].a}`, t("pick.scoreWhy", pct(sc.p.scores[0].p), odds(sc.p.scores[0].p))),
  ].join("") : `<p class="muted">${t("noFixtures")}</p>`;

  const sorters = { best: (a, b) => b.quality - a.quality, date: (a, b) => a.t - b.t, conf: (a, b) => b.tp.p - a.tp.p };
  ms = [...ms].sort(sorters[state.sort]);
  let html = "", lastDay = "";
  for (const m of ms) {
    if (state.sort === "date" && m.date !== lastDay) { html += `<div class="day">${fmtDay(m.date)}</div>`; lastDay = m.date; }
    html += `<div class="card fx" data-id="${m.league.code}|${esc(m.home)}|${esc(m.away)}">
      <div>
        <div class="meta">${m.league.flag} ${leagueName(m.league.code)} · ${fmtDate(m)} ${m.star ? `<span class="star">${t("topMatch")}</span>` : ""}</div>
        <div class="vs">${esc(short(m.home))}<span>${t("v")}</span>${esc(short(m.away))}</div>
        <div class="meta">${t("tip")}<b>${esc(tipText(m.tp))}</b> ${conf(m.tp.conf)}</div>
      </div>
      <div>${bar(m.p)}</div>
      <div class="side"><div class="meta">${t("likely")}</div><div class="score">${m.tp.score.h}–${m.tp.score.a}</div>
        <div class="meta">${t("o25")} ${pct(m.p.over25)} · ${t("btts")} ${pct(m.p.btts)}</div></div>
    </div>`;
  }
  $("#fixtures").innerHTML = html;
}

function fmtDate(m) {
  const d = new Date(m.date + "T00:00:00Z");
  return `${d.toLocaleDateString(t("locale"), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}${m.time ? " " + m.time : ""}`;
}
function fmtDay(s) {
  return new Date(s + "T00:00:00Z").toLocaleDateString(t("locale"), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

// ---------- predictor ----------
function leagueOptions() {
  const opts = LEAGUES.map((L) => `<option value="${L.code}">${L.flag} ${leagueName(L.code)}</option>`).join("");
  const p = $("#pLeague").value || "en.1", r = $("#rLeague").value || "en.1";
  $("#pLeague").innerHTML = opts; $("#rLeague").innerHTML = opts;
  $("#pLeague").value = p; $("#rLeague").value = r;
}

function setPredLeague(code, home, away) {
  const d = state.data[code];
  $("#pLeague").value = code;
  const opts = d.teams.map((n) => `<option value="${esc(n)}">${esc(short(n))}</option>`).join("");
  $("#pHome").innerHTML = opts; $("#pAway").innerHTML = opts;
  $("#pHome").value = home || d.teams[0];
  $("#pAway").value = away || d.teams[1];
  renderPred();
}

function renderPred() {
  const d = state.data[$("#pLeague").value];
  const h = $("#pHome").value, a = $("#pAway").value;
  if (h === a) { $("#pOut").innerHTML = `<p class="muted">${t("pred.same")}</p>`; return; }
  const p = predict(d.model, h, a), tp = tip(p);
  const H = esc(short(h)), A = esc(short(a));
  const max = Math.max(...p.grid.slice(0, 6).flatMap((r) => r.slice(0, 6)));
  let heat = `<div class="hd"></div>${[0, 1, 2, 3, 4, 5].map((j) => `<div class="hd">${j}</div>`).join("")}`;
  for (let i = 0; i < 6; i++) {
    heat += `<div class="hd">${i}</div>`;
    for (let j = 0; j < 6; j++) {
      const v = p.grid[i][j], c = i > j ? "--home" : i === j ? "--draw" : "--away";
      heat += `<div style="background:color-mix(in srgb, var(${c}) ${Math.round((v / max) * 85)}%, var(--surface-2));color:${v / max > .5 ? "#fff" : "var(--text)"}" title="${i}-${j}: ${(v * 100).toFixed(1)}%">${(v * 100).toFixed(0)}</div>`;
    }
  }
  const row = (lab, prob, key) => `<div class="value-row"><span>${lab}</span>
      <span class="mono muted">${odds(prob)}</span>
      <input type="number" step="0.01" min="1.01" placeholder="${t("val.placeholder")}" data-p="${prob}" data-k="${key}">
      <span class="ev muted" id="ev-${key}">${t("val.enter")}</span></div>`;
  $("#pOut").innerHTML = `<div class="pred-grid">
    <div>
      ${bar(p)}
      <div class="xg"><div><div class="n">${p.lh.toFixed(2)}</div><div class="l">${t("pred.xg", H)}</div></div>
        <div><div class="n">${p.la.toFixed(2)}</div><div class="l">${t("pred.xg", A)}</div></div></div>
      <h3>${t("pred.rec")}</h3>
      <p><b>${esc(tipText(tp))}</b> ${conf(tp.conf)} ${t("pred.at", pct(tp.p))}
      ${tp.conf === "Toss-up" ? t("pred.toss", t("orDraw", esc(short(tp.dc.team))), pct(tp.dc.p)) : t("pred.fair", odds(tp.p))}</p>
      <h3>${t("pred.scores")}</h3>
      <div class="top-scores">${p.scores.map((s) => `<span>${s.h}–${s.a} · ${(s.p * 100).toFixed(1)}%</span>`).join("")}</div>
      <div class="stats">
        <div class="stat"><div class="l">${t("pred.over")}</div><div class="v">${pct(p.over25)}</div></div>
        <div class="stat"><div class="l">${t("pred.btts")}</div><div class="v">${pct(p.btts)}</div></div>
        <div class="stat"><div class="l">${t("pred.cs", H)}</div><div class="v">${pct(p.grid.reduce((s, r) => s + r[0], 0))}</div></div>
        <div class="stat"><div class="l">${t("pred.cs", A)}</div><div class="v">${pct(p.grid[0].reduce((s, v) => s + v, 0))}</div></div>
      </div>
    </div>
    <div>
      <h3>${t("pred.heat")}</h3>
      <p class="muted small">${t("pred.heatAxes", H, A)}</p>
      <div class="heat">${heat}</div>
      <div class="value">
        <h3>${t("val.title")}</h3>
        <p class="muted small">${t("val.text")}</p>
        <div class="value-row muted small"><span>${t("val.bet")}</span><span>${t("val.fair")}</span><span>${t("val.bookie")}</span><span class="ev">${t("val.edge")}</span></div>
        ${row(t("val.win", H), p.pH, "h")}${row(t("draw"), p.pD, "d")}${row(t("val.win", A), p.pA, "a")}
        ${row(t("val.over"), p.over25, "o")}${row(t("val.btts"), p.btts, "b")}
      </div>
    </div></div>`;
  $("#pOut").querySelectorAll("input").forEach((inp) => inp.addEventListener("input", () => {
    const o = parseFloat(inp.value), q = parseFloat(inp.dataset.p), el = $(`#ev-${inp.dataset.k}`);
    if (!(o > 1)) { el.className = "ev muted"; el.textContent = t("val.enter"); return; }
    const ev = q * o - 1;
    el.className = "ev " + (ev > 0 ? "pos" : "neg");
    el.textContent = ev > 0 ? t("val.pos", (ev * 100).toFixed(1)) : t("val.neg", (ev * 100).toFixed(1));
  }));
}

// ---------- rankings ----------
function renderRankings() {
  const d = state.data[$("#rLeague").value];
  const rows = d.teams.map((n) => ({ n, r: rating(d.model, n), at: Math.exp(d.model.att[n] ?? 0), df: Math.exp(d.model.def[n] ?? 0) }))
    .sort((a, b) => b.r - a.r);
  const max = rows[0].r, F = t("form");
  const form = (n) => d.season.filter((m) => m.hg != null && (m.home === n || m.away === n)).slice(-5).map((m) => {
    const gf = m.home === n ? m.hg : m.ag, ga = m.home === n ? m.ag : m.hg;
    return F[gf > ga ? "W" : gf === ga ? "D" : "L"];
  }).join(" ");
  $("#rTable").innerHTML = `<tr><th>#</th><th>${t("rank.team")}</th><th class="num">${t("rank.rating")}</th><th></th><th class="num">${t("rank.att")}</th><th class="num">${t("rank.def")}</th><th>${t("rank.form")}</th></tr>` +
    rows.map((x, i) => `<tr><td class="mono muted">${i + 1}</td><td><b>${esc(short(x.n))}</b></td><td class="num">${x.r}</td>
      <td><span class="rbar" style="width:${Math.round((x.r / max) * 120)}px"></span></td>
      <td class="num">${x.at.toFixed(2)}</td><td class="num">${x.df.toFixed(2)}</td><td class="mono small">${form(x.n)}</td></tr>`).join("");
}

// ---------- accuracy ----------
function renderAccuracy() {
  if (!state.backtest) state.backtest = LEAGUES.map((L) => ({ L, r: backtest(state.data[L.code].history, state.data[L.code].season) }));
  let html = `<tr><th>${t("acc.league")}</th><th class="num">${t("acc.n")}</th><th class="num">${t("acc.correct")}</th><th class="num">${t("acc.exact")}</th><th class="num">${t("acc.brier")}</th><th class="num">${t("acc.base")}</th></tr>`;
  const tot = { n: 0, acc: 0, ex: 0, b: 0, bb: 0 };
  for (const { L, r } of state.backtest) {
    if (!r.n) continue;
    tot.n += r.n; tot.acc += r.accuracy * r.n; tot.ex += r.exact * r.n; tot.b += r.brier * r.n; tot.bb += r.brierBase * r.n;
    html += `<tr><td>${L.flag} ${leagueName(L.code)}</td><td class="num">${r.n}</td><td class="num">${pct(r.accuracy)}</td><td class="num">${pct(r.exact)}</td>
      <td class="num ${r.brier < r.brierBase ? "pos" : "neg"}">${r.brier.toFixed(3)}</td><td class="num">${r.brierBase.toFixed(3)}</td></tr>`;
  }
  if (tot.n) html += `<tr><td><b>${t("acc.all")}</b></td><td class="num"><b>${tot.n}</b></td><td class="num"><b>${pct(tot.acc / tot.n)}</b></td><td class="num"><b>${pct(tot.ex / tot.n)}</b></td>
      <td class="num pos"><b>${(tot.b / tot.n).toFixed(3)}</b></td><td class="num"><b>${(tot.bb / tot.n).toFixed(3)}</b></td></tr>`;
  $("#aTable").innerHTML = html;
}

function renderBooks() {
  $("#books").innerHTML = BOOKS.map((b) => {
    const x = (lang === "zh" && BOOK_TEXT.zh[b.name]) || b;
    return `<div class="card book"><div class="best">${t("book.bestFor", x.best)}</div>
    <h3>${b.name}</h3><div class="type">${x.type}</div><p>${x.text}</p>
    <a class="go" href="${b.url}" target="_blank" rel="noopener nofollow">${t("book.visit")}</a></div>`;
  }).join("");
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
  if (!state.fixtures) return;
  renderStatus(); leagueOptions(); renderChips(); renderMatches();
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
  let live;
  try { live = await load(); }
  catch (e) { $("#status").textContent = t("loadFail"); console.error(e); return; }
  state.fixtures = upcoming();
  state.meta = {
    n: state.fixtures.length, live,
    last: Object.values(state.data).flatMap((d) => d.season.filter((m) => m.hg != null).map((m) => m.date)).sort().at(-1),
    res: Object.values(state.data).reduce((s, d) => s + d.season.filter((m) => m.hg != null).length + d.history.filter((m) => m.hg != null).length, 0),
  };
  renderStatus(); leagueOptions(); renderChips(); renderMatches();
  const first = [...state.fixtures].sort((a, b) => b.quality - a.quality)[0];
  setPredLeague(first ? first.league.code : "en.1", first?.home, first?.away);
  renderRankings();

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
  setTimeout(renderAccuracy, 50);
}
main();
