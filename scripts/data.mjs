// Download and parse football-data.co.uk results/odds and openfootball schedules.
import fs from "node:fs";
import path from "node:path";

export const LEAGUES = [
  { code: "en.1", fd: "E0", tz: 0 },   // tz: hours to subtract from local kickoff to get UK time
  { code: "es.1", fd: "SP1", tz: 1 },
  { code: "de.1", fd: "D1", tz: 1 },
  { code: "it.1", fd: "I1", tz: 1 },
  { code: "fr.1", fd: "F1", tz: 1 },
];
export const SEASONS = ["2324", "2425", "2526", "2627"];
export const CURRENT = "2627";

// UK-facing bookmakers that appear in the current odds files.
// Betfair Exchange prices are shown raw but compared after 5% commission on winnings.
export const BOOKS = {
  B365: { name: "bet365" }, BFD: { name: "Betfred" }, BV: { name: "BetVictor" }, BW: { name: "Bwin" },
  PP: { name: "Paddy Power" }, SKB: { name: "Sky Bet" }, WH: { name: "William Hill" },
  CL: { name: "Coral" }, LB: { name: "Ladbrokes" }, BFE: { name: "Betfair Exchange", commission: 0.05 },
};

const UA = { "User-Agent": "kickoff-edge-data-bot (+https://github.com/NovaIMario/kickoff-edge)" };

export async function fetchText(url) {
  const r = await fetch(url, { headers: UA, redirect: "follow" });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return new TextDecoder("latin1").decode(await r.arrayBuffer());
}

export async function download(dir, seasons = SEASONS, { fixtures = true, schedule = true } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  for (const s of seasons) for (const L of LEAGUES) {
    const txt = await fetchText(`https://football-data.co.uk/mmz4281/${s}/${L.fd}.csv`);
    fs.writeFileSync(path.join(dir, `${s}_${L.fd}.csv`), txt, "latin1");
  }
  if (fixtures) fs.writeFileSync(path.join(dir, "fixtures.csv"), await fetchText("https://football-data.co.uk/fixtures.csv"), "latin1");
  if (schedule) for (const L of LEAGUES) {
    const r = await fetch(`https://raw.githubusercontent.com/openfootball/football.json/master/20${CURRENT.slice(0, 2)}-${CURRENT.slice(2)}/${L.code}.json`, { headers: UA });
    if (r.ok) fs.writeFileSync(path.join(dir, `of_${L.code}.json`), await r.text());
  }
}

// Hours the UK is ahead of UTC on a date (BST: last Sunday of March to last Sunday of October).
export function ukOffset(date) {
  const y = +date.slice(0, 4);
  const lastSunday = (m) => { const d = new Date(Date.UTC(y, m + 1, 0)); return d.getTime() - d.getUTCDay() * 864e5; };
  const t = Date.parse(`${date}T12:00:00Z`);
  return t >= lastSunday(2) && t < lastSunday(9) ? 1 : 0;
}

// Kickoff in UTC ms from a local date/time; `tz` = hours the league's clock is ahead of the UK.
export function kickoffUTC(date, time, tz = 0) {
  return Date.parse(`${date}T${(time || "15:00").padStart(5, "0")}:00Z`) - (ukOffset(date) + tz) * 3600e3;
}

export function parseCSV(text) {
  const lines = text.replace(/^﻿/, "").replace(/^ï»¿/, "").split(/\r?\n/).filter((l) => l.trim() && !/^,+$/.test(l));
  const head = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((l) => {
    const cells = l.split(",");
    const o = {};
    head.forEach((h, i) => { if (h) o[h] = (cells[i] ?? "").trim(); });
    return o;
  });
}

const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
const int = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) ? x : null; };
const triple = (r, pre, suf = "") => {
  const v = [num(r[`${pre}H${suf}`]), num(r[`${pre}D${suf}`]), num(r[`${pre}A${suf}`])];
  return v.every((x) => x && x > 1) ? v : null;
};
const pair = (r, pre) => {
  const v = [num(r[`${pre}>2.5`]), num(r[`${pre}<2.5`])];
  return v.every((x) => x && x > 1) ? v : null;
};

export function isoDate(d) {
  const [dd, mm, yy] = d.split("/");
  const y = yy.length === 2 ? `20${yy}` : yy;
  return `${y}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
}

// One football-data row -> match object.
export function toMatch(r, season, league) {
  const date = isoDate(r.Date), time = r.Time || "";
  const books = {};
  for (const k of Object.keys(BOOKS)) { const v = triple(r, k); if (v) books[k] = v; }
  const booksOU = {};
  for (const k of ["B365", "BFE"]) { const v = pair(r, k); if (v) booksOU[k] = v; }
  // best price per selection among the UK bookmakers, after exchange commission
  const bestOf = (src, n) => [...Array(n)].map((_, i) => {
    let b = null;
    for (const [k, v] of Object.entries(src)) {
      const net = 1 + (v[i] - 1) * (1 - (BOOKS[k].commission || 0));
      if (!b || net > b.net) b = { book: k, odds: v[i], net: +net.toFixed(4) };
    }
    return b;
  });
  const uk = Object.keys(books).length ? bestOf(books, 3) : null;
  const ukOU = Object.keys(booksOU).length ? bestOf(booksOU, 2) : null;
  return {
    lg: league, season, date, time,
    t: Date.parse(`${date}T${(time || "15:00").padStart(5, "0")}:00Z`),
    home: r.HomeTeam, away: r.AwayTeam,
    hg: int(r.FTHG), ag: int(r.FTAG),
    hst: int(r.HST), ast: int(r.AST),
    hxg: num(r.HxG), axg: num(r.AxG),
    avg: triple(r, "Avg"), max: triple(r, "Max"), b365: triple(r, "B365"),
    cavg: triple(r, "AvgC"),
    ouAvg: pair(r, "Avg"), ouMax: pair(r, "Max"),
    books, booksOU,
    uk: uk && uk.map((b) => b.net), ukBook: uk && uk.map((b) => b.book),
    ouUk: ukOU && ukOU.map((b) => b.net), ouUkBook: ukOU && ukOU.map((b) => b.book),
  };
}

export function loadSeason(dir, season, league) {
  const L = LEAGUES.find((x) => x.code === league);
  const file = path.join(dir, `${season}_${L.fd}.csv`);
  if (!fs.existsSync(file)) return [];
  return parseCSV(fs.readFileSync(file, "latin1"))
    .filter((r) => r.HomeTeam && r.Date)
    .map((r) => toMatch(r, season, league));
}

export function loadFixtures(dir) {
  const file = path.join(dir, "fixtures.csv");
  if (!fs.existsSync(file)) return [];
  const byFd = Object.fromEntries(LEAGUES.map((L) => [L.fd, L.code]));
  return parseCSV(fs.readFileSync(file, "latin1"))
    .filter((r) => byFd[r.Div] && r.HomeTeam)
    .map((r) => ({ ...toMatch(r, CURRENT, byFd[r.Div]), hg: null, ag: null }));
}

// Signal used by the rating model: xG when available, else a shots-on-target proxy.
export function attachProxy(matches, conv) {
  for (const m of matches) {
    m.hx = m.hxg ?? (m.hst != null ? conv * m.hst : null);
    m.ax = m.axg ?? (m.ast != null ? conv * m.ast : null);
  }
  return matches;
}

// Goals per shot on target, from completed seasons of one league.
export function sotConversion(matches) {
  let g = 0, s = 0;
  for (const m of matches) if (m.hg != null && m.hst != null && m.ast != null) { g += m.hg + m.ag; s += m.hst + m.ast; }
  return s ? g / s : 0.3;
}
