export function generateFixtures(format, pools) {
  const fixtures = [];
  const add = (pool, round, home, away) => {
    const fixture = { number: fixtures.length + 1, pool, round, home, away };
    fixtures.push(fixture);
    return { winnerOf: fixture.number, name: `Winner of match ${fixture.number}` };
  };

  function knockout(pool, teams) {
    let size = 2;
    while (size < teams.length) size *= 2;
    let seeds = [1, 2];
    for (let width = 4; width <= size; width *= 2) {
      seeds = seeds.flatMap(seed => [seed, width + 1 - seed]);
    }
    let round = seeds.map(seed => teams[seed - 1]);
    while (round.length > 1) {
      const label = { 2: 'Final', 4: 'Semi-final', 8: 'Quarter-final' }[round.length] ?? `Round of ${round.length}`;
      const next = [];
      for (let i = 0; i < round.length; i += 2) {
        const [home, away] = [round[i], round[i + 1]];
        next.push(home && away ? add(pool, label, home, away) : home ?? away);
      }
      round = next;
    }
    return round[0];
  }

  if (format === 'knockout') {
    const winners = pools.map(({ name, teams }) => knockout(name, teams));
    if (winners.length > 1) knockout('Championship', winners);
  } else {
    for (const { name, teams } of pools) {
      const rotation = [...teams];
      if (rotation.length % 2) rotation.push(null);
      for (let round = 1; round < rotation.length; round++) {
        for (let i = 0; i < rotation.length / 2; i++) {
          const home = rotation[i], away = rotation[rotation.length - 1 - i];
          if (home && away) add(name, `Round ${round}`, home, away);
        }
        rotation.splice(1, 0, rotation.pop());
      }
    }
  }
  return spaceFixtures(fixtures, format);
}

function spaceFixtures(fixtures, format) {
  const pending = [...fixtures];
  const teamIds = new Map();
  const numbers = new Map();
  const schedule = [];
  let previous = new Set();

  for (const fixture of fixtures) {
    teamIds.set(fixture.number, new Set([fixture.home, fixture.away].flatMap(side =>
      side.winnerOf ? [...teamIds.get(side.winnerOf)] : [side.id ?? side.name])));
  }
  while (pending.length) {
    const nextRound = new Map();
    for (const row of pending) {
      if (!nextRound.has(row.pool)) nextRound.set(row.pool, row.round);
    }
    const ready = pending.filter(row =>
      (format !== 'league' || nextRound.get(row.pool) === row.round) &&
      [row.home, row.away].every(side => !side.winnerOf || numbers.has(side.winnerOf)));
    let pick = ready[0], fewest = Infinity;
    for (const row of ready) {
      const overlap = [...teamIds.get(row.number)].filter(id => previous.has(id)).length;
      if (overlap < fewest) {
        pick = row;
        fewest = overlap;
      }
      if (!overlap) break;
    }

    pending.splice(pending.indexOf(pick), 1);
    const number = schedule.length + 1;
    numbers.set(pick.number, number);
    const renumberSide = side => {
      if (!side.winnerOf) return side;
      const winnerOf = numbers.get(side.winnerOf);
      return { winnerOf, name: `Winner of match ${winnerOf}` };
    };
    schedule.push({ ...pick, number, home: renumberSide(pick.home), away: renumberSide(pick.away) });
    previous = teamIds.get(pick.number);
  }
  return schedule;
}
