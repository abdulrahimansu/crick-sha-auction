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
  return fixtures;
}
