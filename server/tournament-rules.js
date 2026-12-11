'use strict';

const { need } = require('./errors');
const LEAGUE = [[1, 2], [3, 4], [5, 6], [7, 1], [2, 3], [4, 5], [6, 7]];
const key = n => 'M' + String(n).padStart(2, '0');

function league(draw, order = LEAGUE) {
  need(Array.isArray(draw) && draw.length === 7 && new Set(draw).size === 7, 'Assign seven different teams.');
  need(Array.isArray(order) && order.length === 7, 'Provide exactly seven matches.');
  const allowed = new Set(LEAGUE.map(pair => [...pair].sort().join(':')));
  const last = new Map();
  return order.map((pair, i) => {
    need(Array.isArray(pair) && pair.length === 2 && pair.every(n => Number.isInteger(n) && n >= 1 && n <= 7) &&
      allowed.delete([...pair].sort().join(':')), 'Every adjacent chit pairing must appear exactly once.');
    for (const position of pair) {
      need(!last.has(position) || i - last.get(position) >= 3, 'Teams need two intervening matches between appearances.');
      last.set(position, i);
    }
    return { code: key(i + 1), stage: 'League', teamIds: pair.map(n => draw[n - 1]), positions: [...pair] };
  });
}

function rankings(draw, matches, mode, rules = {}) {
  const rows = new Map(draw.map(teamId => [teamId, {
    teamId, played: 0, won: 0, lost: 0, tie: 0, noResult: 0, points: 0,
    runsFor: 0, ballsFor: 0, runsAgainst: 0, ballsAgainst: 0
  }]));
  for (const match of matches.filter(m => m.stage === 'League' && m.confirmed)) {
    const result = match.confirmed;
    if (result.status === 'Cancelled') continue;
    const sides = match.teamIds.map(id => rows.get(id));
    sides.forEach((row, i) => {
      row.played++;
      if (result.status === 'No Result') { row.noResult++; row.points++; return; }
      if (!result.winner) { row.tie++; row.points++; }
      else if (result.winner === row.teamId) { row.won++; row.points += 2; }
      else row.lost++;
      if (result.shortened && rules.shortenedInnings === 'exclude') return;
      const own = result.innings[i], other = result.innings[1 - i];
      row.runsFor += own.runs;
      row.ballsFor += own.allOut ? own.allocatedBalls : own.balls;
      row.runsAgainst += other.runs;
      row.ballsAgainst += other.allOut ? other.allocatedBalls : other.balls;
    });
  }
  return [...rows.values()].map(row => ({
    ...row, nrr: (row.ballsFor ? 6 * row.runsFor / row.ballsFor : 0) -
      (row.ballsAgainst ? 6 * row.runsAgainst / row.ballsAgainst : 0)
  })).sort((a, b) => (mode === 'nrr' ? 0 : b.points - a.points) || b.nrr - a.nrr);
}

const knockout = [
  ['M08', 'Quarter-Final', 4, 5],
  ['M09', 'Qualifier', 3, 'M08:win'],
  ['M10', 'Semi-Final 1', 1, 2],
  ['M11', 'Semi-Final 2', 'M09:win', 'M10:lose'],
  ['M12', 'Grand Final', 'M10:win', 'M11:win']
];

function playoffTeams(slots, order, matches) {
  return slots.map(slot => {
    if (typeof slot === 'number') return order[slot - 1] ?? null;
    const [code, outcome] = slot.split(':');
    const source = matches.find(m => m.code === code);
    const winner = source?.confirmed?.winner;
    return winner ? outcome === 'win' ? winner : source.teamIds.find(id => id !== winner) : null;
  });
}

module.exports = { league, rankings, knockout, playoffTeams };
