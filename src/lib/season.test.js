import { describe, expect, it } from "vitest";
import { computeStandings } from "./standings.js";
import { resolveBracket, playoffMatchId, BRACKET } from "./bracket.js";
import { REGULAR_MATCHES } from "./schedule.js";
import { TEAMS } from "./teams.js";
import { buildOdds, fitRatings, lineFor } from "./odds.js";
import { LAST_SEASON } from "./lastSeason.js";
let seed = 4242; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const game = (a, b, bias = 0) => (rnd() + bias > 0.5 ? [21, ri(0, 20)] : [ri(0, 20), 21]);
const ids = TEAMS.map((t) => t.id);

describe("full season simulation", () => {
  it("1000 random seasons: standings add up, seeds are unique, the bracket always finishes with one champion", () => {
    for (let s = 0; s < 1000; s++) {
      const results = {};
      for (const m of REGULAR_MATCHES) { const [x, y] = game(m.a, m.b); results[m.id] = { a: m.a, b: m.b, scoreA: x, scoreB: y }; }
      const st = computeStandings(results);
      expect(st.reduce((n, r) => n + r.w, 0)).toBe(30);
      expect(st.reduce((n, r) => n + r.l, 0)).toBe(30);
      expect(st.reduce((n, r) => n + r.diff, 0)).toBe(0);
      expect(st.every((r) => r.gp === 10)).toBe(true);
      expect(new Set(st.map((r) => r.seed)).size).toBe(6);
      // Play the whole bracket, always the next match whose teams are known.
      let br = resolveBracket(st.map((r) => r.id), results);
      let played = 0;
      for (let guard = 0; guard < 20; guard++) {
        const next = br.matches.find((m) => m.a && m.b && !m.result && (!m.reset || m.needed));
        if (!next) break;
        const [x, y] = game(next.a, next.b);
        results[playoffMatchId(next.id)] = { a: next.a, b: next.b, scoreA: x, scoreB: y };
        played++;
        br = resolveBracket(st.map((r) => r.id), results);
      }
      expect(br.champion).toBeTruthy();
      expect([10, 11]).toContain(played);
      // Nobody in the bracket loses more than twice.
      const losses = {};
      for (const m of br.matches) if (m.result) losses[m.loser] = (losses[m.loser] || 0) + 1;
      expect(Math.max(...Object.values(losses))).toBeLessThanOrEqual(2);
      expect(losses[br.champion] || 0).toBeLessThanOrEqual(1);
    }
  });

  it("odds fuzz: never NaN or out of range, whatever the results", () => {
    for (let s = 0; s < 300; s++) {
      const n = ri(0, 60); const games = [];
      for (let i = 0; i < n; i++) {
        const a = ids[ri(0, 5)]; let b = ids[ri(0, 5)]; if (a === b) b = ids[(ids.indexOf(a) + 1) % 6];
        const w = ri(21, 99); const l = ri(0, w === 21 ? 20 : w - 2); // winner may overshoot 21
        games.push(rnd() > 0.5 ? { a, b, scoreA: w, scoreB: l } : { a, b, scoreA: l, scoreB: w });
      }
      const rt = fitRatings([...LAST_SEASON.map((g) => ({ ...g, w: 0.25 })), ...games], ids);
      expect(Number.isFinite(rt.sigma) && rt.sigma > 0).toBe(true);
      for (const a of ids) for (const b of ids) {
        if (a === b) continue;
        const L = lineFor(rt, a, b);
        for (const v of [L.pA, L.pB, L.mlA, L.mlB, L.spreadA, L.spreadB]) expect(Number.isFinite(v)).toBe(true);
        expect(L.pA).toBeGreaterThan(0); expect(L.pA).toBeLessThan(1);
        expect(L.pA + L.pB).toBeCloseTo(1, 9);
        expect(Math.abs(L.mlA)).toBeGreaterThanOrEqual(100); expect(Math.abs(L.mlB)).toBeGreaterThanOrEqual(100);
        const back = lineFor(rt, b, a); expect(back.pA).toBeCloseTo(L.pB, 9);
      }
    }
  });

  it("odds with nothing, and with one team having played everything", () => {
    expect(Number.isFinite(lineFor(fitRatings([], ids), ids[0], ids[1]).mlA)).toBe(true);
    const lopsided = Array.from({ length: 12 }, () => ({ a: ids[0], b: ids[1], scoreA: 21, scoreB: 0 }));
    const L = lineFor(fitRatings(lopsided, ids), ids[0], ids[1]);
    expect(L.pA).toBeLessThan(0.9);
  });
});
