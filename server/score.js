'use strict';

// Cricket score board. A match is played between two teams of an auction, using the players each team bought.
// Every match is its own document in the "matches" collection, so scoring a ball never touches the auction document.
//
// Who can do what:
//   anyone with the match link       watch the live score
//   anyone with the match scorer key score the match (the host shares this link with the scorer)
//   the auction host                 everything above, plus creating and deleting matches

const crypto = require('crypto');
const { collection } = require('./db');
const { need, notFound, forbidden, conflict } = require('./errors');
const accounts = require('./accounts');

const guid = () => crypto.randomUUID().replace(/-/g, '');
const isGuid = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
const nowIso = () => new Date().toISOString();
const text = (value) => (value === null || value === undefined ? '' : String(value));

const matches = () => collection('matches');
const auctions = () => collection('auctions');

const WICKET_KINDS = ['bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket'];
const BALL_TYPES = ['run', 'wide', 'noball', 'bye', 'legbye'];
const MAX_MATCHES = 100;

const digest = (value) => crypto.createHash('sha256').update(text(value)).digest();
const sameSecret = (a, b) => !!a && !!b && crypto.timingSafeEqual(digest(a), digest(b));

// ---- Access ------------------------------------------------------------------------------------

async function hostTokenOf(roomId) {
  if (!isGuid(roomId)) throw notFound('This auction link does not exist.');
  const doc = await (await auctions()).findOne({ _id: roomId }, { projection: { hostToken: 1 } });
  if (!doc) throw notFound('This auction link does not exist.');
  return doc.hostToken;
}

const isHost = async (roomId, tokens) => {
  if (!tokens.length) return false;
  const host = await hostTokenOf(roomId);
  return tokens.some((token) => sameSecret(token, host));
};
const holdsScorerKey = (match, tokens) => tokens.some((token) => sameSecret(token, match.token));
const canScore = async (match, tokens) => holdsScorerKey(match, tokens) || (await isHost(match.roomId, tokens));

async function loadMatch(roomId, matchId, options) {
  if (!isGuid(roomId) || !isGuid(matchId)) throw notFound('This match does not exist.');
  const doc = await (await matches()).findOne({ _id: matchId, roomId }, options);
  if (!doc || doc.deleted) throw notFound('This match does not exist.');
  return doc;
}

// ---- Small helpers -----------------------------------------------------------------------------

const oversLabel = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;
const rate = (runs, balls) => (balls > 0 ? Math.round((runs * 600) / balls) / 100 : 0);
const strikeRate = (runs, balls) => (balls > 0 ? Math.round((runs * 10000) / balls) / 100 : 0);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const playerName = (match, id) => {
  for (const team of match.teams) {
    const player = team.players.find((item) => item.id === id);
    if (player) return player.name;
  }
  return '';
};
const teamIndexOfPlayer = (match, id) => match.teams.findIndex((team) => team.players.some((player) => player.id === id));

const blankBatter = () => ({ runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
const blankBowler = () => ({ balls: 0, runs: 0, wickets: 0, wd: 0, nb: 0 });

function newInnings(battingTeam, striker, nonStriker, bowler) {
  return {
    battingTeam, runs: 0, wickets: 0, balls: 0, extras: { wd: 0, nb: 0, b: 0, lb: 0 },
    striker, nonStriker, bowler, lastBowler: null, needBatter: null, needBowler: false, freeHit: false,
    batters: { [striker]: blankBatter(), [nonStriker]: blankBatter() }, order: [striker, nonStriker],
    bowlers: { [bowler]: blankBowler() }, fow: [], done: false, events: []
  };
}

/** Everything about an innings except its event list: what an undo has to put back. */
function snapshot(innings) {
  const { events, ...rest } = innings;
  return JSON.parse(JSON.stringify(rest));
}
function restore(innings, saved) {
  const events = innings.events;
  for (const key of Object.keys(innings)) delete innings[key];
  Object.assign(innings, saved, { events });
}

const targetFor = (match, idx) => idx % 2 === 1 ? match.innings[idx - 1].runs + 1 : null;
const oversFor = (match, idx) => idx >= 2 ? 1 : match.overs;
const superOverNumber = (idx) => Math.floor(idx / 2);

function inningsSetup(match, idx) {
  const previous = match.innings[idx - 1];
  const battingTeam = match.innings[idx]?.battingTeam ?? (idx % 2 === 0 ? previous.battingTeam : 1 - previous.battingTeam);
  const past = match.innings.slice(2, idx);
  const dismissed = past.filter(inn => inn.battingTeam === battingTeam)
    .flatMap(inn => Object.keys(inn.batters).filter(id => inn.batters[id].out));
  const priorPairStart = idx - idx % 2 - 2;
  const prior = priorPairStart >= 2 ? match.innings.slice(priorPairStart, priorPairStart + 2)
    .find(inn => inn.battingTeam === battingTeam) : null;
  return {
    battingTeam,
    batters: match.teams[battingTeam].players.filter(p => !dismissed.includes(p.id)),
    bowlers: match.teams[1 - battingTeam].players.filter(p => !prior || !prior.bowlers[p.id])
  };
}

// ---- Public operations -------------------------------------------------------------------------

function snapshotTeam(room, team) {
  const players = (room.players || []).filter(player => player.soldTo === team.id)
    .map(player => ({ id: player.id, name: text(player.name) }));
  return { id: team.id, name: text(team.name), color: text(team.color), players };
}

function newMatch(roomId, title, overs, teams, key = guid()) {
  return {
    _id: key, roomId, title, overs, createdAt: nowIso(), token: guid(), seq: 0, status: 'Upcoming',
    teams, toss: null, innings: [], result: null, potm: null
  };
}

async function createFixtureMatches(room, body, everything, overs) {
  const { fixtures } = body;
  need(Array.isArray(fixtures) && fixtures.length > 0 && fixtures.length <= MAX_MATCHES,
    `Choose a fixture list with 1 to ${MAX_MATCHES} matches.`);
  const teamMap = new Map(room.teams.map(team => [team.id, team]));
  const plan = fixtures.map((row, index) => {
    need(row && Array.isArray(row.slots) && row.slots.length === 2, 'Every fixture needs two sides.');
    const slots = row.slots.map(slot => {
      need(slot && ((typeof slot.teamId === 'string' && teamMap.has(slot.teamId)) ||
        (Number.isInteger(slot.winnerOf) && slot.winnerOf > 0 && slot.winnerOf <= index)), 'Invalid fixture side.');
      return teamMap.has(slot.teamId) ? { teamId: slot.teamId } : { winnerOf: slot.winnerOf };
    });
    need(JSON.stringify(slots[0]) !== JSON.stringify(slots[1]), 'Choose two different sides.');
    return { slots, title: text(row.title).trim().slice(0, 60) || `Fixture ${index + 1}` };
  });
  // The same plan produces the same match IDs, even on retry or another device.
  const planKey = digest(JSON.stringify([room._id, overs, plan])).toString('hex');
  const ids = plan.map((_, index) => digest(`${planKey}:${index}`).toString('hex').slice(0, 32));
  const existing = new Set(everything.map(doc => doc._id));
  const additional = ids.filter(id => !existing.has(id)).length;
  if (!additional) return { created: 0, total: ids.length };
  need(everything.filter(doc => !doc.deleted).length + additional <= MAX_MATCHES,
    `This fixture list exceeds the tournament limit of ${MAX_MATCHES} matches.`);
  await accounts.checkMatchAllowance(room, additional);

  const docs = plan.flatMap(({ slots, title }, index) => {
    if (existing.has(ids[index])) return [];
    const teams = slots.map(slot => slot.teamId ? snapshotTeam(room, teamMap.get(slot.teamId)) :
      { id: ids[slot.winnerOf - 1], name: `Winner of match ${slot.winnerOf}`, color: '#888888', players: [] });
    const doc = newMatch(room._id, title, overs, teams, ids[index]);
    doc.fixture = { number: index + 1, planKey, sources: slots.map(slot => slot.winnerOf ? ids[slot.winnerOf - 1] : null) };
    return [doc];
  });
  const result = await (await matches()).bulkWrite(docs.map(doc => ({
    updateOne: { filter: { _id: doc._id, roomId: room._id }, update: { $setOnInsert: doc }, upsert: true }
  })));
  return { created: result.upsertedCount, total: ids.length };
}

function resolveFixture(doc, byId, squads) {
  if (!doc.fixture || doc.status !== 'Upcoming') return doc;
  let waitingForWinner = false;
  const teams = doc.teams.map((team, index) => {
    const sourceId = doc.fixture.sources[index];
    const source = byId.get(sourceId);
    const winner = source?.status === 'Finished' && source.result?.winner;
    const side = sourceId ? (winner && source.teams.find(item => item.id === winner)) : team;
    if (!side) {
      waitingForWinner = true;
      return team;
    }
    return squads.get(side.id) ?? { ...side, players: [] };
  });
  const ready = teams.every(team => team.players.length >= 2) && teams[0].id !== teams[1].id;
  const pendingReason = ready ? null : waitingForWinner ? 'Waiting for qualifying teams' : 'Waiting for both teams to have at least two players';
  return { ...doc, teams, status: ready ? 'Upcoming' : 'Pending', pendingReason };
}

function managedMatchHasOpenLineup(doc) {
  return !!doc.tournamentCode && ['Upcoming', 'Pending'].includes(doc.status);
}

function resolveManagedMatch(doc, squads) {
  if (!managedMatchHasOpenLineup(doc)) return doc;
  const teams = doc.teams.map(team => squads.get(team.id) ?? { ...team, players: [] });
  const ready = teams.every(team => team.id && team.players.length >= 2) && teams[0].id !== teams[1].id;
  const pendingReason = ready ? null : teams.some(team => !team.id) ? 'Waiting for qualifying teams'
    : 'Waiting for both teams to have at least two players';
  return { ...doc, teams, status: ready ? 'Upcoming' : 'Pending', pendingReason };
}

async function fixtureSquads(roomId) {
  const room = await (await auctions()).findOne({ _id: roomId }, { projection: { teams: 1, 'players.id': 1, 'players.name': 1, 'players.soldTo': 1 } });
  return new Map((room?.teams ?? []).map(team => [team.id, snapshotTeam(room, team)]));
}

async function readyMatch(doc) {
  if (managedMatchHasOpenLineup(doc)) return resolveManagedMatch(doc, await fixtureSquads(doc.roomId));
  if (!doc.fixture || doc.status !== 'Upcoming') return doc;
  const sources = doc.fixture.sources.filter(Boolean);
  const [squads, prior] = await Promise.all([
    fixtureSquads(doc.roomId),
    sources.length ? (await matches()).find({ roomId: doc.roomId, _id: { $in: sources }, deleted: { $ne: true } }).toArray() : []
  ]);
  return resolveFixture(doc, new Map(prior.map(match => [match._id, match])), squads);
}

async function create(roomId, tokens, body) {
  const room = await (await auctions()).findOne({ _id: roomId });
  if (!room) throw notFound('This auction link does not exist.');
  need(tokens.some((token) => sameSecret(token, room.hostToken)), 'Only the auction host can create matches.');
  // Deleted matches are only hidden (they still count towards the account's usage), so they are not part of the room's own cap.
  const everything = await (await matches()).find({ roomId }, { projection: { deleted: 1 } }).toArray();
  const overs = Number(body.overs ?? 4);
  need(Number.isInteger(overs) && overs >= 1 && overs <= 50, 'Overs per innings must be a whole number from 1 to 50.');
  if (body.fixtures !== undefined) return createFixtureMatches(room, body, everything, overs);
  const count = everything.filter((doc) => !doc.deleted).length;
  need(count < MAX_MATCHES, 'This auction already has the maximum number of matches.');
  await accounts.checkMatchAllowance(room);

  const teams = [body.teamA, body.teamB].map((teamId) => (room.teams || []).find((team) => team.id === teamId));
  need(teams[0] && teams[1], 'Choose both teams.');
  need(teams[0].id !== teams[1].id, 'Choose two different teams.');
  const title = text(body.title).trim().slice(0, 60) || `Match ${everything.length + 1}`;
  const squads = teams.map(team => snapshotTeam(room, team));
  for (const team of squads) need(team.players.length >= 2, `${team.name} needs at least 2 players in its squad before a match can be set up.`);
  const doc = newMatch(roomId, title, overs, squads);
  await (await matches()).insertOne(doc);
  return summary(doc, true);
}

async function remove(roomId, matchId, tokens) {
  need(await isHost(roomId, tokens), 'Only the auction host can delete matches.');
  const match = await loadMatch(roomId, matchId);
  need(!match.tournamentCode, 'Manage this match from Tournament Management.');
  need(!match.fixture || match.status === 'Upcoming', 'A fixture can only be deleted before it starts.');
  const collection = await matches();
  need(!(await collection.findOne({ roomId, 'fixture.sources': matchId, deleted: { $ne: true } })),
    'Another knockout fixture depends on this match. Delete that fixture first.');
  // Hidden rather than erased, so the account's usage report stays complete.
  const filter = { _id: matchId, roomId, deleted: { $ne: true } };
  if (match.fixture) filter.status = 'Upcoming';
  const result = await collection.updateOne(filter, { $set: { deleted: true, deletedAt: nowIso() } });
  if (!result.matchedCount) throw conflict('This match changed. Refresh the match list and try again.');
}

async function list(roomId, tokens) {
  const host = await isHost(roomId, tokens);
  const docs = (await (await matches()).find({ roomId }, { projection: { 'innings.events': 0 } }).toArray()).filter((doc) => !doc.deleted);
  const byId = new Map(docs.map(doc => [doc._id, doc]));
  const squads = docs.some(doc => managedMatchHasOpenLineup(doc) || (doc.fixture && doc.status === 'Upcoming')) ? await fixtureSquads(roomId) : new Map();
  const resolved = docs.map(doc => doc.tournamentCode ? resolveManagedMatch(doc, squads) : resolveFixture(doc, byId, squads));
  const order = { Live: 0, Upcoming: 1, Pending: 2, Finished: 3 };
  resolved.sort((a, b) => (order[a.status] - order[b.status])
    || (a.fixture?.planKey && a.fixture.planKey === b.fixture?.planKey ? a.fixture.number - b.fixture.number : 0)
    || (a.status === 'Finished' ? text(b.createdAt).localeCompare(text(a.createdAt)) : text(a.createdAt).localeCompare(text(b.createdAt))));
  return resolved.map(doc => summary(doc, host));
}

async function shareDetails(roomId, matchId) {
  const match = await loadMatch(roomId, matchId, { projection: { title: 1, 'teams.name': 1, deleted: 1 } });
  return { title: match.title, teams: match.teams.map(team => team.name) };
}

async function read(roomId, matchId, tokens, since) {
  const match = await readyMatch(await loadMatch(roomId, matchId));
  // Watchers poll with the version they already have, so there is nothing to send when it has not changed.
  if (since !== null && since !== undefined && Number(since) === match.seq && !((match.fixture || match.tournamentCode) && ['Upcoming', 'Pending'].includes(match.status))) return null;
  return view(match, await canScore(match, tokens));
}

/** Applies one scoring command. `seq` must be the version the scorer is looking at, so double taps cannot score twice. */
async function command(roomId, matchId, tokens, cmd) {
  const match = await readyMatch(await loadMatch(roomId, matchId));
  if (!(await canScore(match, tokens))) throw forbidden('Your link does not allow scoring this match.');
  need(!match.tournamentConfirmed, 'This tournament result is confirmed and locked.');
  need(Number(cmd.seq) === match.seq, 'The score changed on another device. It has been refreshed, please try again.');
  need(match.status !== 'Pending', match.pendingReason || 'This fixture is not ready to start.');
  if (cmd.action === 'undo' && match.status === 'Finished' && match.fixture) {
    need(!(await (await matches()).findOne({ roomId, 'fixture.sources': matchId,
      deleted: { $ne: true }, status: { $ne: 'Upcoming' } })), 'A dependent fixture has already started.');
  }
  const expected = match.seq;
  apply(match, cmd);
  match.seq++;
  const saved = await (await matches()).replaceOne({ _id: match._id, seq: expected, deleted: { $ne: true } }, match);
  if (!saved.matchedCount) throw conflict('The score changed on another device. It has been refreshed, please try again.');
  return view(match, true);
}

// ---- Scoring rules -----------------------------------------------------------------------------

function apply(match, cmd) {
  const action = text(cmd.action);
  switch (action) {
    case 'start': return startMatch(match, cmd);
    case 'startFixture': return startFixtureMatch(match, cmd);
    case 'startInnings': return startFollowingInnings(match, cmd);
    case 'startSuperOver': return startFollowingInnings(match, cmd, true);
    case 'abandon': return abandon(match, cmd);
    case 'potm': return setPlayerOfMatch(match, cmd);
    case 'autoPotm': return setAutomaticPlayerOfMatch(match);
    default: break;
  }
  const idx = match.innings.length - 1;
  need(idx >= 0, 'Start the match first.');
  const innings = match.innings[idx];
  switch (action) {
    case 'ball': return scoreBall(match, innings, idx, cmd);
    case 'batter': return pickBatter(match, innings, cmd);
    case 'bowler': return pickBowler(match, innings, cmd);
    case 'swap': return swapStrike(match, innings);
    case 'endInnings': return endInnings(match, innings, idx);
    case 'undo': return undo(match, innings);
    default: throw conflict('Unknown scoring action.');
  }
}

function checkOpeners(match, battingTeam, cmd) {
  const batting = match.teams[battingTeam].players, bowling = match.teams[1 - battingTeam].players;
  const striker = text(cmd.striker), nonStriker = text(cmd.nonStriker), bowler = text(cmd.bowler);
  need(batting.some((p) => p.id === striker) && batting.some((p) => p.id === nonStriker), `Choose both opening batters from ${match.teams[battingTeam].name}.`);
  need(striker !== nonStriker, 'The two opening batters must be different players.');
  need(bowling.some((p) => p.id === bowler), `Choose the opening bowler from ${match.teams[1 - battingTeam].name}.`);
  return { striker, nonStriker, bowler };
}

function startFixtureMatch(match, cmd) {
  need((match.fixture || match.tournamentCode) && match.status === 'Upcoming' && !match.innings.length, 'This fixture is not ready to start.');
  const overs = Number(cmd.overs);
  need(Number.isInteger(overs) && overs >= 1 && overs <= 50, 'Overs per innings must be a whole number from 1 to 50.');
  const tossWinner = match.teams.findIndex(team => team.id === cmd.tossWinner);
  need(tossWinner >= 0, 'Choose who won the toss.');
  need(cmd.choice === 'bat' || cmd.choice === 'bowl', 'Choose whether the toss winner bats or bowls first.');
  const battingTeam = cmd.choice === 'bat' ? tossWinner : 1 - tossWinner;
  const batting = match.teams[battingTeam], bowling = match.teams[1 - battingTeam];
  need(batting.players.length >= 2 && bowling.players.length >= 2, 'Both teams need at least two players.');
  startMatch(match, {
    tossWinner: cmd.tossWinner, choice: cmd.choice,
    striker: cmd.striker || batting.players[0].id,
    nonStriker: cmd.nonStriker || batting.players[1].id,
    bowler: cmd.bowler || bowling.players[0].id
  });
  match.overs = overs;
}

function startMatch(match, cmd) {
  need(match.status === 'Upcoming' && match.innings.length === 0, 'This match has already started.');
  const winner = match.teams.findIndex((team) => team.id === cmd.tossWinner);
  need(winner >= 0, 'Choose who won the toss.');
  need(cmd.choice === 'bat' || cmd.choice === 'bowl', 'Choose whether the toss winner bats or bowls first.');
  const battingTeam = cmd.choice === 'bat' ? winner : 1 - winner;
  const { striker, nonStriker, bowler } = checkOpeners(match, battingTeam, cmd);
  match.toss = { winner: match.teams[winner].id, choice: cmd.choice };
  match.status = 'Live';
  match.innings.push(newInnings(battingTeam, striker, nonStriker, bowler));
}

function startFollowingInnings(match, cmd, superOver = false) {
  const idx = match.innings.length;
  const previous = match.innings[idx - 1];
  if (superOver) {
    need(idx >= 2 && idx % 2 === 0 && match.status === 'Finished' &&
      match.result?.type === 'tie' && !match.result.superOverAbandoned, 'A Super Over requires a completed tie.');
  } else {
    need(match.status === 'Live' && idx % 2 === 1 && previous?.done, 'The first innings is not finished yet.');
  }
  const setup = inningsSetup(match, idx);
  const { striker, nonStriker, bowler } = checkOpeners(match, setup.battingTeam, cmd);
  need(setup.batters.some(p => p.id === striker) && setup.batters.some(p => p.id === nonStriker),
    'Batters dismissed in a previous Super Over are ineligible.');
  need(setup.bowlers.some(p => p.id === bowler), 'The bowler from the previous Super Over is ineligible.');
  match.innings.push(newInnings(setup.battingTeam, striker, nonStriker, bowler));
  match.status = 'Live';
  match.result = null;
  match.potm = null;
}

function abandon(match, cmd) {
  need(match.status !== 'Finished', 'This match is already finished.');
  match.status = 'Finished';
  match.result = match.innings.length > 2
    ? { text: 'Match tied · Super Over abandoned', winner: null, type: 'tie', superOverAbandoned: true }
    : { text: text(cmd.text).trim().slice(0, 120) || 'Match abandoned', winner: null, type: 'none' };
  for (const innings of match.innings) {
    innings.done = true; innings.needBatter = null; innings.needBowler = false;
  }
}

// Rank recorded contributions from the winning team. Pace and economy bonuses are bounded
// so a short cameo cannot outweigh a much larger contribution by itself.
function recommendPlayerOfMatch(match) {
  if (match.status !== 'Finished' || !match.result?.winner) return null;
  const winner = match.teams.find(team => team.id === match.result.winner);
  if (!winner) return null;
  const players = new Map(winner.players.map(player => [
    player.id, { id: player.id, name: player.name, runs: 0, wickets: 0, dismissals: 0, points: 0 }
  ]));

  for (const innings of match.innings) {
    const pace = innings.balls ? innings.runs / innings.balls : 0;
    for (const [id, batter] of Object.entries(innings.batters)) {
      const player = players.get(id);
      if (player) {
        player.runs += batter.runs;
        player.points += batter.runs;
        if (batter.balls >= 6) player.points += Math.min(10, Math.max(0, Math.floor(batter.runs - pace * batter.balls)));
      }
      const out = batter.out;
      const fielder = players.get(out?.fielder);
      if (fielder && ['caught', 'stumped', 'runout'].includes(out.kind)) {
        fielder.dismissals++;
        fielder.points += 8;
      }
    }
    for (const [id, bowler] of Object.entries(innings.bowlers)) {
      const player = players.get(id);
      if (!player) continue;
      player.wickets += bowler.wickets;
      player.points += 20 * bowler.wickets;
      if (bowler.balls >= 6) player.points += Math.min(10, Math.max(0, Math.floor(pace * bowler.balls - bowler.runs)));
    }
  }

  const ranked = [...players.values()].filter(player => player.points > 0);
  ranked.sort((a, b) => b.points - a.points ||
    b.wickets - a.wickets || b.runs - a.runs ||
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return ranked[0] ?? null;
}

function setAutomaticPlayerOfMatch(match) {
  const pick = recommendPlayerOfMatch(match);
  need(!!pick, 'Automatic selection needs a winning team with recorded performances.');
  match.potm = pick.id;
}

function setPlayerOfMatch(match, cmd) {
  need(match.status === 'Finished', 'Choose the player of the match once the match is finished.');
  if (!cmd.playerId) { match.potm = null; return; }
  const winner = match.teams.find(team => team.id === match.result?.winner);
  need(winner?.players.some(player => player.id === text(cmd.playerId)), 'Choose a player from the winning team.');
  match.potm = text(cmd.playerId);
}

function record(innings, kind, label, textLine, before, over) {
  innings.events.push({ k: kind, label, text: textLine, over, before });
}

function scoreBall(match, innings, idx, cmd) {
  need(match.status === 'Live', 'The match is not live.');
  need(!innings.done, 'This innings is finished.');
  need(!innings.needBatter, 'Choose the new batter first.');
  need(!innings.needBowler, 'Choose the bowler for the next over first.');
  const type = text(cmd.type);
  need(BALL_TYPES.includes(type), 'Choose what happened on the ball.');
  const runs = Number(cmd.runs ?? 0);
  const limits = { run: [0, 6], noball: [0, 6], wide: [0, 4], bye: [1, 4], legbye: [1, 4] }[type];
  need(Number.isInteger(runs) && runs >= limits[0] && runs <= limits[1], `Runs for this kind of ball must be from ${limits[0]} to ${limits[1]}.`);

  let wicket = null;
  if (cmd.wicket) {
    const kind = text(cmd.wicket.kind);
    need(WICKET_KINDS.includes(kind), 'Choose how the batter was out.');
    const allowed = innings.freeHit || type === 'noball' ? ['runout']
      : type === 'wide' ? ['stumped', 'runout', 'hitwicket']
        : type === 'bye' || type === 'legbye' ? ['runout']
          : WICKET_KINDS;
    need(allowed.includes(kind), innings.freeHit || type === 'noball'
      ? 'Only a run out is possible on a no-ball or a free hit.'
      : 'That kind of dismissal is not possible on this kind of ball.');
    const end = kind === 'runout' && cmd.wicket.out === 'nonStriker' ? 'nonStriker' : 'striker';
    const bowlingTeam = match.teams[1 - innings.battingTeam].players;
    const fielder = bowlingTeam.some((p) => p.id === cmd.wicket.fielder) ? cmd.wicket.fielder : null;
    wicket = { kind, end, fielder };
  }

  const before = snapshot(innings);
  const ballsBefore = innings.balls;
  const legal = type === 'run' || type === 'bye' || type === 'legbye';
  const penalty = type === 'wide' || type === 'noball' ? 1 : 0;
  const added = penalty + runs;

  const batterId = innings.striker, bowlerId = innings.bowler;
  const batter = innings.batters[batterId], bowler = innings.bowlers[bowlerId];

  innings.runs += added;
  if (type === 'run' || type === 'noball') {
    batter.runs += runs;
    if (runs === 4) batter.fours++;
    if (runs === 6) batter.sixes++;
  }
  if (type !== 'wide') batter.balls++;

  if (type === 'wide') { innings.extras.wd += added; bowler.runs += added; bowler.wd += added; }
  else if (type === 'noball') { innings.extras.nb += 1; bowler.runs += added; bowler.nb += 1; }
  else if (type === 'bye') innings.extras.b += runs;
  else if (type === 'legbye') innings.extras.lb += runs;
  else bowler.runs += runs;
  if (legal) { innings.balls++; bowler.balls++; }

  let striker = innings.striker, nonStriker = innings.nonStriker;
  let outId = null;
  if (wicket) {
    outId = wicket.end === 'striker' ? striker : nonStriker;
    innings.batters[outId].out = { kind: wicket.kind, bowler: wicket.kind === 'runout' ? null : bowlerId, fielder: wicket.fielder };
    innings.wickets++;
    if (wicket.kind !== 'runout') bowler.wickets++;
    innings.fow.push({ n: innings.wickets, runs: innings.runs, over: oversLabel(innings.balls), id: outId });
    if (wicket.end === 'striker') striker = null; else nonStriker = null;
  }
  if (runs % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
  const overEnded = legal && innings.balls % 6 === 0;
  if (overEnded) [striker, nonStriker] = [nonStriker, striker];
  innings.striker = striker;
  innings.nonStriker = nonStriker;
  innings.freeHit = type === 'noball' ? true : legal ? false : innings.freeHit;

  const squadSize = match.teams[innings.battingTeam].players.length;
  const target = targetFor(match, idx);
  const eligibleBatters = idx >= 2 ? inningsSetup(match, idx).batters.length : squadSize;
  const wicketLimit = idx >= 2 ? Math.min(2, eligibleBatters - 1) : squadSize - 1;
  const finished = innings.wickets >= wicketLimit || innings.balls >= oversFor(match, idx) * 6 || (target !== null && innings.runs >= target);
  if (finished) {
    innings.done = true;
    innings.needBatter = null;
    innings.needBowler = false;
  } else {
    if (striker === null) innings.needBatter = 'striker';
    else if (nonStriker === null) innings.needBatter = 'nonStriker';
    if (overEnded) { innings.lastBowler = bowlerId; innings.bowler = null; innings.needBowler = true; }
  }

  const labelRuns = { run: runs === 0 ? '•' : String(runs), wide: runs ? `Wd+${runs}` : 'Wd', noball: runs ? `Nb+${runs}` : 'Nb', bye: `B${runs}`, legbye: `Lb${runs}` }[type];
  const label = wicket ? (runs ? `W+${runs}` : 'W') : labelRuns;
  const who = `${playerName(match, bowlerId)} to ${playerName(match, batterId)}`;
  const what = wicket
    ? `OUT! ${playerName(match, outId)} ${{ bowled: 'bowled', caught: 'caught', lbw: 'lbw', runout: 'run out', stumped: 'stumped', hitwicket: 'hit wicket' }[wicket.kind]}`
    : { run: runs === 0 ? 'no run' : runs === 4 ? 'FOUR' : runs === 6 ? 'SIX' : plural(runs, 'run'),
        wide: runs ? `wide and ${plural(runs, 'run')}` : 'wide', noball: runs ? `no ball, ${plural(runs, 'run')} off the bat` : 'no ball',
        bye: plural(runs, 'bye'), legbye: plural(runs, 'leg bye') }[type];
  record(innings, 'ball', label, `${oversLabel(innings.balls)}  ${who}, ${what}`, before, Math.floor(ballsBefore / 6));

  if (innings.done && idx % 2 === 1) finishMatch(match, idx);
}

function finishMatch(match, idx) {
  const first = match.innings[idx - 1], second = match.innings[idx];
  const firstTeam = match.teams[first.battingTeam], secondTeam = match.teams[second.battingTeam];
  let result;
  if (idx >= 3) {
    const winner = second.runs === first.runs ? null : second.runs > first.runs ? secondTeam : firstTeam;
    result = winner ? { text: `${winner.name} won the Super Over`, winner: winner.id, type: 'superOver' }
      : { text: 'Super Over tied', winner: null, type: 'tie' };
  } else if (second.runs > first.runs) {
    const left = secondTeam.players.length - 1 - second.wickets;
    result = { text: `${secondTeam.name} won by ${plural(left, 'wicket')}`, winner: secondTeam.id, type: 'wickets' };
  } else if (second.runs < first.runs) {
    result = { text: `${firstTeam.name} won by ${plural(first.runs - second.runs, 'run')}`, winner: firstTeam.id, type: 'runs' };
  } else result = { text: 'Match tied', winner: null, type: 'tie' };
  match.status = 'Finished';
  match.result = result;
}

function pickBatter(match, innings, cmd) {
  need(innings.needBatter, 'No new batter is needed right now.');
  const id = text(cmd.playerId);
  need(match.teams[innings.battingTeam].players.some((p) => p.id === id), `Choose a player from ${match.teams[innings.battingTeam].name}.`);
  need(!innings.batters[id], 'That player has already batted.');
  const idx = match.innings.length - 1;
  need(idx < 2 || inningsSetup(match, idx).batters.some(p => p.id === id), 'This batter was dismissed in a previous Super Over.');
  const before = snapshot(innings);
  innings.batters[id] = blankBatter();
  innings.order.push(id);
  innings[innings.needBatter] = id;
  innings.needBatter = null;
  record(innings, 'batter', '', `${playerName(match, id)} comes in to bat`, before, Math.floor(innings.balls / 6));
}

function pickBowler(match, innings, cmd) {
  need(innings.needBowler, 'A new bowler is only needed at the end of an over.');
  const id = text(cmd.playerId);
  const squad = match.teams[1 - innings.battingTeam].players;
  need(squad.some((p) => p.id === id), `Choose a player from ${match.teams[1 - innings.battingTeam].name}.`);
  need(id !== innings.lastBowler || squad.length < 2, 'The same bowler cannot bowl two overs in a row.');
  const before = snapshot(innings);
  innings.bowlers[id] ||= blankBowler();
  innings.bowler = id;
  innings.needBowler = false;
  record(innings, 'bowler', '', `${playerName(match, id)} to bowl`, before, Math.floor(innings.balls / 6));
}

function swapStrike(match, innings) {
  need(match.status === 'Live' && !innings.done && !innings.needBatter && !innings.needBowler, 'Strike can only be changed during play.');
  const before = snapshot(innings);
  [innings.striker, innings.nonStriker] = [innings.nonStriker, innings.striker];
  record(innings, 'swap', '', 'Batters swapped ends', before, Math.floor(innings.balls / 6));
}

function endInnings(match, innings, idx) {
  need(match.status === 'Live' && !innings.done, 'This innings is already finished.');
  need(idx < 2, 'Score the Super Over to completion or abandon it.');
  const before = snapshot(innings);
  innings.done = true;
  innings.needBatter = null;
  innings.needBowler = false;
  record(innings, 'end', '', 'Innings ended by the scorer', before, Math.floor(innings.balls / 6));
  if (idx % 2 === 1) finishMatch(match, idx);
}

function undo(match, innings) {
  need(!(match.status === 'Finished' && (match.result?.type === 'none' || match.result?.superOverAbandoned)), 'An abandoned match cannot be changed.');
  need(innings.events.length > 0, 'There is nothing to undo.');
  const event = innings.events.pop();
  restore(innings, event.before);
  if (match.status === 'Finished' && match.result?.type !== 'none') { match.status = 'Live'; match.result = null; match.potm = null; }
}

// ---- Views -------------------------------------------------------------------------------------

function dismissal(match, out) {
  if (!out) return null;
  const bowler = out.bowler ? playerName(match, out.bowler) : '';
  const fielder = out.fielder ? playerName(match, out.fielder) : '';
  switch (out.kind) {
    case 'bowled': return `b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'caught': return fielder ? `c ${fielder} b ${bowler}` : `c b ${bowler}`;
    case 'stumped': return fielder ? `st ${fielder} b ${bowler}` : `st b ${bowler}`;
    case 'hitwicket': return `hit wicket b ${bowler}`;
    default: return fielder ? `run out (${fielder})` : 'run out';
  }
}

function inningsView(match, innings, idx) {
  const team = match.teams[innings.battingTeam];
  const name = (id) => playerName(match, id);
  const maxOvers = oversFor(match, idx);
  const maxBalls = maxOvers * 6;
  const target = targetFor(match, idx);
  const lastBall = [...innings.events].reverse().find((event) => event.k === 'ball');
  const overIndex = lastBall ? lastBall.over : 0;
  const live = match.status === 'Live' && !innings.done;
  const view = {
    index: idx, superOver: superOverNumber(idx), team: team.name, teamId: team.id, color: team.color, runs: innings.runs, wickets: innings.wickets,
    balls: innings.balls, overs: oversLabel(innings.balls), maxOvers, done: innings.done,
    runRate: rate(innings.runs, innings.balls),
    extras: { ...innings.extras, total: innings.extras.wd + innings.extras.nb + innings.extras.b + innings.extras.lb },
    batting: innings.order.map((id) => {
      const b = innings.batters[id];
      return { id, name: name(id), runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, strikeRate: strikeRate(b.runs, b.balls),
        out: dismissal(match, b.out), striker: live && id === innings.striker, nonStriker: live && id === innings.nonStriker };
    }),
    yetToBat: (idx >= 2 ? inningsSetup(match, idx).batters : team.players).filter((p) => !innings.batters[p.id]).map((p) => ({ id: p.id, name: p.name })),
    bowling: Object.entries(innings.bowlers).map(([id, b]) => ({
      id, name: name(id), overs: oversLabel(b.balls), runs: b.runs, wickets: b.wickets, economy: rate(b.runs, b.balls), wides: b.wd, noBalls: b.nb,
      current: live && id === innings.bowler })),
    fow: innings.fow.map((item) => ({ n: item.n, runs: item.runs, over: item.over, name: name(item.id) })),
    striker: innings.striker, nonStriker: innings.nonStriker, bowler: innings.bowler,
    needBatter: innings.needBatter, needBowler: innings.needBowler, freeHit: live && innings.freeHit,
    thisOver: innings.events.filter((event) => event.k === 'ball' && event.over === overIndex).map((event) => event.label),
    recent: innings.events.filter((event) => event.k === 'ball').slice(-8).reverse().map((event) => event.text),
    canUndo: innings.events.length > 0
  };
  if (target !== null) {
    const runsNeeded = Math.max(0, target - innings.runs), left = Math.max(0, maxBalls - innings.balls);
    view.target = target;
    view.need = runsNeeded;
    view.ballsLeft = left;
    view.requiredRate = runsNeeded > 0 && left > 0 ? rate(runsNeeded, left) : 0;
  }
  return view;
}

const displayedOvers = match => match.fixture && !match.innings.length ? null : match.overs;

function summary(doc, host) {
  const scores = doc.tournamentResult?.innings?.length ? doc.tournamentResult.innings.map((innings, i) => ({
    superOver: 0, team: doc.teams[i].name, color: doc.teams[i].color, runs: innings.runs,
    wickets: innings.wickets, overs: oversLabel(innings.balls), done: true
  })) : (doc.innings || []).map((innings, idx) => ({
    superOver: superOverNumber(idx), team: doc.teams[innings.battingTeam].name, color: doc.teams[innings.battingTeam].color,
    runs: innings.runs, wickets: innings.wickets, overs: oversLabel(innings.balls), done: innings.done
  }));
  return {
    id: doc._id, title: doc.title, overs: displayedOvers(doc), status: doc.status, createdAt: doc.createdAt,
    fixture: !!doc.fixture,
    managedTournament: !!doc.tournamentCode,
    fixtureNumber: doc.fixture?.number ?? null,
    pendingReason: doc.pendingReason ?? null,
    teams: doc.teams.map((team) => ({ id: team.id, name: team.name, color: team.color })),
    scores, result: doc.result?.text ?? null,
    potm: doc.potm ? playerName(doc, doc.potm) : null,
    scorerKey: host ? doc.token : null
  };
}

function view(match, scorer) {
  const innings = match.innings.map((item, idx) => inningsView(match, item, idx));
  const current = innings.at(-1);
  const next = innings.length;
  const awaitingSecondInnings = match.status === 'Live' && next % 2 === 1 && current.done;
  const canStartSuperOver = match.status === 'Finished' && next >= 2 && next % 2 === 0 &&
    match.result?.type === 'tie' && !match.result.superOverAbandoned;
  const nextInnings = scorer && (awaitingSecondInnings || canStartSuperOver) ? inningsSetup(match, next) : null;
  const target = awaitingSecondInnings ? current.runs + 1 : current?.target ?? null;
  return {
    id: match._id, roomId: match.roomId, title: match.title, overs: displayedOvers(match), status: match.status, seq: match.seq,
    teams: match.teams.map((team) => ({ id: team.id, name: team.name, color: team.color, players: team.players })),
    toss: match.toss ? { team: match.teams.find((team) => team.id === match.toss.winner)?.name, choice: match.toss.choice } : null,
    innings, result: match.result, potm: match.potm ? { id: match.potm, name: playerName(match, match.potm) } : null,
    canScore: scorer && !match.tournamentConfirmed,
    fixture: !!(match.fixture || match.tournamentCode),
    tournamentConfirmed: !!match.tournamentConfirmed,
    tournamentScheduledOvers: match.tournamentScheduledOvers ?? null,
    tournamentResult: match.tournamentResult ?? null,
    pendingReason: match.pendingReason ?? null,
    potmRecommendation: scorer ? recommendPlayerOfMatch(match) : null,
    awaitingSecondInnings, canStartSuperOver, nextInnings, target,
    headline: current ? `${current.team} ${current.runs}/${current.wickets} (${current.overs} ov)` : 'Match not started'
  };
}

// ---- Points table ------------------------------------------------------------------------------

/**
 * Points table for every team of the auction, from finished matches. Win 2 points, tie 1, no result 1.
 * NRR = runs per over scored minus runs per over conceded. A team that was all out is credited with its full overs.
 * Abandoned matches count as no result and are left out of NRR.
 */
async function standings(roomId) {
  if (!isGuid(roomId)) throw notFound('This auction link does not exist.');
  const room = await (await auctions()).findOne({ _id: roomId }, { projection: { teams: 1 } });
  if (!room) throw notFound('This auction link does not exist.');
  const docs = (await (await matches()).find({ roomId, status: 'Finished', tournamentCode: { $exists: false } }, { projection: { 'innings.events': 0 } }).toArray()).filter((doc) => !doc.deleted);

  const rows = new Map();
  const rowFor = (team) => {
    if (!rows.has(team.id)) {
      rows.set(team.id, { id: team.id, name: text(team.name), color: text(team.color), P: 0, W: 0, L: 0, T: 0, NR: 0,
        runsFor: 0, ballsFaced: 0, runsAgainst: 0, ballsBowled: 0 });
    }
    return rows.get(team.id);
  };
  for (const team of room.teams || []) rowFor(team);

  for (const doc of docs) {
    const [a, b] = doc.teams;
    const rowA = rowFor(a), rowB = rowFor(b);
    rowA.P++; rowB.P++;
    const result = doc.result || {};
    if (result.type === 'none') { rowA.NR++; rowB.NR++; continue; }
    if (result.type === 'tie') { rowA.T++; rowB.T++; }
    else if (result.winner === a.id) { rowA.W++; rowB.L++; }
    else if (result.winner === b.id) { rowB.W++; rowA.L++; }

    for (const innings of doc.innings.slice(0, 2)) {
      const battingTeam = doc.teams[innings.battingTeam];
      const bowlingTeam = doc.teams[1 - innings.battingTeam];
      const allOut = innings.wickets >= battingTeam.players.length - 1;
      const balls = allOut ? doc.overs * 6 : innings.balls;
      const bat = rowFor(battingTeam), bowl = rowFor(bowlingTeam);
      bat.runsFor += innings.runs; bat.ballsFaced += balls;
      bowl.runsAgainst += innings.runs; bowl.ballsBowled += balls;
    }
  }

  const table = [...rows.values()].map((row) => {
    const faced = row.ballsFaced > 0 ? (row.runsFor * 6) / row.ballsFaced : 0;
    const conceded = row.ballsBowled > 0 ? (row.runsAgainst * 6) / row.ballsBowled : 0;
    return {
      id: row.id, name: row.name, color: row.color, P: row.P, W: row.W, L: row.L, T: row.T, NR: row.NR,
      Pts: row.W * 2 + row.T + row.NR,
      NRR: Math.round((faced - conceded) * 1000) / 1000
    };
  });
  table.sort((x, y) => (y.Pts - x.Pts) || (y.NRR - x.NRR) || x.name.localeCompare(y.name));
  return table;
}

module.exports = { create, remove, list, read, command, standings, shareDetails, snapshotTeam, newMatch, summary, resolveManagedMatch };
