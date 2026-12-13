'use strict';

const { getDb } = require('./db');
const { need, forbidden, notFound } = require('./errors');
const { league, rankings, knockout, playoffTeams } = require('./tournament-rules');
const score = require('./score');
const accounts = require('./accounts');

const placeholder = i => ({ id: '', name: i ? 'Awaiting Opponent' : 'Awaiting qualifier', color: '#777777', players: [] });
const label = { win: 'Winner', lose: 'Loser' };
const slotName = slot => typeof slot === 'number' ? `Rank ${slot}` :
  `${knockout.find(([code]) => code === slot.split(':')[0])[1]} ${label[slot.split(':')[1]]}`;

function permissions(room, actor) {
  return actor.owner || (!!actor.key && room.hostToken === actor.key);
}

async function read(roomId, actor) {
  const db = await getDb();
  const room = await db.collection('auctions').findOne({ _id: roomId }, { projection: {
    teams: 1, hostToken: 1, 'players.id': 1, 'players.name': 1, 'players.soldTo': 1,
    'settings.name': 1
  } });
  if (!room) throw notFound('This auction link does not exist.');
  const tournament = await db.collection('tournaments').findOne({ _id: roomId });
  const docs = tournament ? await db.collection('matches').find({ roomId, tournamentCode: { $exists: true }, deleted: { $ne: true } },
    { projection: { 'innings.events': 0 } }).toArray() : [];
  const admin = permissions(room, actor);
  const teams = room.teams.map(team => ({
    id: team.id, name: team.name, color: team.color, logo: team.logo ?? '', captain: team.captain,
    players: (room.players || []).filter(player => player.soldTo === team.id).map(({ id, name }) => ({ id, name }))
  }));
  const squads = new Map(room.teams.map(team => [team.id, score.snapshotTeam(room, team)]));
  const matches = (tournament?.matches ?? []).map(match => {
    const raw = docs.find(item => item._id === match.matchId);
    const doc = raw && score.resolveManagedMatch(raw, squads);
    return { ...match, draft: admin ? match.draft : undefined,
      live: doc ? score.summary(doc, false) : null,
      scorerKey: admin ? doc?.token : undefined };
  });
  return { admin, name: room.settings.name, teams, matches, status: tournament?.status ?? 'Draw',
    draw: tournament?.draw ?? [], rankingMode: tournament?.rankingMode ?? 'points',
    rules: tournament?.rules ?? null, standings: tournament?.standings ?? [], ranking: tournament?.ranking ?? [],
    champion: tournament?.champion ?? null, runnerUp: tournament?.runnerUp ?? null,
    audit: admin ? tournament?.audit ?? [] : undefined };
}

function resultFromScore(doc, match) {
  need(doc.status === 'Finished', 'Finish scoring the match first, or enter a result manually.');
  const status = doc.result?.type === 'none' ? 'No Result' : 'Completed';
  const innings = match.teamIds.map(teamId => {
    const i = doc.innings.slice(0, 2).find(inn => doc.teams[inn.battingTeam].id === teamId);
    const team = doc.teams.find(team => team.id === teamId);
    return i && { runs: i.runs, balls: i.balls, wickets: i.wickets, overs: doc.overs, allOut: i.wickets >= team.players.length - 1 };
  });
  return { status, winner: doc.result?.winner ?? null, innings, potm: doc.potm ?? null,
    tossWinner: doc.toss?.winner ?? null, battingFirst: doc.teams[doc.innings[0]?.battingTeam]?.id ?? null,
    tieBreak: doc.result?.type === 'superOver' };
}

function normalizeResult(input, match, doc) {
  need(['Completed', 'Cancelled', 'No Result'].includes(input?.status), 'Choose a final match status.');
  if (input.status !== 'Completed') {
    need(match.stage === 'League', 'A knockout match requires a winner.');
    return { status: input.status, winner: null, innings: [] };
  }
  const integer = (value, min, max, message) => {
    need(Number.isInteger(value) && value >= min && value <= max, message);
    return value;
  };
  need(input.innings?.length === 2, 'Enter both innings.');
  const innings = input.innings.map((inn, i) => {
    const allocatedBalls = integer(inn.overs, 1, 50, 'Enter allocated overs from 1 to 50.') * 6;
    const maxWickets = doc.teams[i].players.length - 1;
    return { allocatedBalls, runs: integer(inn.runs, 0, 100000, 'Enter valid runs.'),
      balls: integer(inn.balls, 0, allocatedBalls, 'Enter legal deliveries within the allocated overs.'),
      wickets: integer(inn.wickets, 0, maxWickets, 'Enter valid wickets.'),
      allOut: inn.wickets === maxWickets };
  });
  const difference = innings[0].runs - innings[1].runs;
  const winner = difference ? match.teamIds[difference > 0 ? 0 : 1] : input.winner || null;
  need(!input.winner || input.winner === winner, 'The winner must agree with the scores.');
  need(!winner || match.teamIds.includes(winner), 'Choose a participating team as winner.');
  need(difference || !winner || input.tieBreak === true, 'Confirm a decisive Super Over before selecting a winner from a tie.');
  need(match.stage === 'League' || !!winner, 'Resolve the knockout tie through a Super Over before confirming.');
  for (const id of [input.tossWinner, input.battingFirst]) need(!id || match.teamIds.includes(id), 'Choose a participating team.');
  need(!input.potm || doc.teams.some(team => team.id === winner && team.players.some(p => p.id === input.potm)),
    'Player of the Match must be from the winning team.');
  return { status: 'Completed', winner, innings, potm: input.potm || null, tossWinner: input.tossWinner || null,
    battingFirst: input.battingFirst || null, tieBreak: !difference && !!winner };
}

async function withOptionalTransaction(db, work) {
  const session = db.client.startSession();
  try {
    await session.withTransaction(() => work(session));
  } catch (error) {
    if (error?.code !== 20 && !/Transaction numbers are only allowed/i.test(String(error?.message))) throw error;
    await work(null);
  } finally {
    await session.endSession();
  }
}

async function change(roomId, actor, body) {
  const db = await getDb();
  await withOptionalTransaction(db, async (session) => {
    const options = session ? { session } : {};
    const rooms = db.collection('auctions'), tournaments = db.collection('tournaments'), scores = db.collection('matches');
    const room = await rooms.findOne({ _id: roomId }, { ...options, projection: {
      hostToken: 1, accountId: 1, teams: 1, 'players.id': 1, 'players.name': 1, 'players.soldTo': 1
    } });
    if (!room) throw notFound('This auction link does not exist.');
    if (!permissions(room, actor)) throw forbidden('Only the auction host or site administrator can manage this tournament.');
    let t = await tournaments.findOne({ _id: roomId }, options);
      const actorName = actor.owner ? 'Site administrator' : 'Auction host';
      const audit = (action, data) => t.audit.push({ action, actor: actorName, at: new Date().toISOString(), ...data });
      const teamFor = (id, i) => {
        const team = room.teams.find(item => item.id === id);
        return team ? score.snapshotTeam(room, team) : placeholder(i);
      };
      const createMatch = async match => {
        const teams = match.teamIds.map(teamFor);
        const doc = score.newMatch(roomId, `${match.code} · ${match.stage}`, 10, teams);
        doc.tournamentCode = match.code;
        doc.status = match.teamIds.every(Boolean) && teams.every(team => team.players.length >= 2) ? 'Upcoming' : 'Pending';
        match.matchId = doc._id;
        await scores.insertOne(doc, options);
      };
      const sync = async (match, ids) => {
        if (ids.every((id, i) => id === match.teamIds[i])) return;
        const doc = await scores.findOne({ _id: match.matchId }, options);
        need(!match.confirmed && !['Live', 'Finished'].includes(doc.status),
          `${match.code} has started or been confirmed. Administrator review is required before changing its teams.`);
        const teams = ids.map(teamFor);
        await scores.updateOne({ _id: doc._id }, { $set: { teams, status: ids.every(Boolean) && teams.every(team => team.players.length >= 2) ? 'Upcoming' : 'Pending' }, $inc: { seq: 1 } }, options);
        match.teamIds = ids;
      };
      if (body.action === 'draw') {
        need(!t, 'This tournament already has a confirmed draw.');
        need(room.teams.length === 7 && Array.isArray(body.draw) && body.draw.every(id => room.teams.some(team => team.id === id)), 'Select the seven registered teams.');
        need(['points', 'nrr'].includes(body.rankingMode), 'Choose the ranking rule.');
        await accounts.checkMatchAllowance(room, 12);
        t = { _id: roomId, draw: body.draw, rankingMode: body.rankingMode, status: 'League', rules: { shortenedInnings: 'revised-allocation', knockoutTieBreaker: 'super-over' }, matches: league(body.draw), audit: [], ranking: [] };
        for (const match of t.matches) await createMatch(match);
        t.standings = rankings(t.draw, t.matches, t.rankingMode, t.rules);
        audit('Draw confirmed', { draw: t.draw, rankingMode: t.rankingMode });
        await tournaments.insertOne(t, options);
        return;
      }
      need(!!t, 'Confirm the draw first.');
      if (body.action === 'reset') {
        need(body.confirm === 'RESET TOURNAMENT', 'Type RESET TOURNAMENT to confirm.');
        await scores.updateMany({ roomId, tournamentCode: { $exists: true }, deleted: { $ne: true } },
          { $set: { deleted: true, deletedAt: new Date().toISOString() }, $inc: { seq: 1 } }, options);
        const { _id, ...history } = t;
        await db.collection('tournamentResets').insertOne({ ...history, roomId, resetBy: actorName, resetAt: new Date() }, options);
        await tournaments.deleteOne({ _id: roomId }, options);
        return;
      }
      const match = t.matches.find(item => item.code === body.code);
      if (body.action === 'reorder') {
        need(Array.isArray(body.order), 'Enter the fixture order.');
        const next = league(t.draw, body.order);
        need(t.status === 'League' && !t.matches.some(m => m.confirmed), 'The league order is locked.');
        for (let i = 0; i < next.length; i++) {
          const doc = await scores.findOne({ _id: t.matches[i].matchId }, options);
          need(['Upcoming', 'Pending'].includes(doc.status), 'The league order can only change before scoring begins.');
          await sync(t.matches[i], next[i].teamIds);
          t.matches[i].positions = next[i].positions;
        }
        audit('League sequence changed', { order: body.order });
      } else if (body.action === 'rank') {
        need(t.status === 'League' && t.matches.every(m => m.confirmed), 'Finalize all seven league matches first.');
        const order = body.order ?? t.standings.map(row => row.teamId);
        const byId = new Map(t.standings.map(row => [row.teamId, row]));
        need(Array.isArray(order) && order.length === 7 && new Set(order).size === 7 && order.every(id => byId.has(id)), 'Enter all seven ranked teams.');
        const sameRank = (a, b) => (t.rankingMode === 'nrr' || a.points === b.points) && Math.abs(a.nrr - b.nrr) < 1e-9;
        need(order.every((id, i) => sameRank(byId.get(id), t.standings[i])), 'Only tied teams can change ranking order.');
        const tied = t.standings.some((row, i) => i > 0 && sameRank(row, t.standings[i - 1]));
        need(!tied || String(body.reason || '').trim(), 'Record how the exact ranking tie was resolved.');
        await accounts.checkMatchAllowance(room, 5);
        t.ranking = order;
        for (const [code, stage, ...slots] of knockout) {
          const fixture = { code, stage, slots, placeholders: slots.map(slotName), teamIds: playoffTeams(slots, order, t.matches) };
          await createMatch(fixture);
          t.matches.push(fixture);
        }
        t.status = 'Knockout';
        audit('Rankings confirmed', { order, reason: String(body.reason || '').slice(0, 250) });
      } else {
        need(!!match, 'Choose a tournament match.');
        const raw = await scores.findOne({ _id: match.matchId }, options);
        const squads = new Map(room.teams.map(team => [team.id, score.snapshotTeam(room, team)]));
        const doc = score.resolveManagedMatch(raw, squads);
        if (body.action === 'schedule') {
          need(!match.confirmed && ['Upcoming', 'Pending'].includes(doc.status), 'Only an unstarted match can be rescheduled.');
          need(!body.date || /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(body.date), 'Enter the match date and time.');
          const overs = Number(body.overs);
          need(Number.isInteger(overs) && overs >= 1 && overs <= 50, 'Enter allocated overs from 1 to 50.');
          match.schedule = { date: body.date || '', venue: String(body.venue || '').trim().slice(0, 100), overs };
          await scores.updateOne({ _id: doc._id }, { $set: { overs, tournamentScheduledOvers: overs }, $inc: { seq: 1 } }, options);
          audit('Schedule updated', { code: match.code, schedule: match.schedule });
        } else if (body.action === 'draft' || body.action === 'confirm' || body.action === 'correct') {
          const correction = body.action === 'correct';
          const reason = String(body.reason || '').trim().slice(0, 250);
          need(correction ? !!match.confirmed && !!reason : !match.confirmed, 'Confirmed results require an authorized correction and reason.');
          need(match.teamIds.every(Boolean), 'Both opponents must be confirmed.');
          if (body.action === 'draft') need(doc.status !== 'Live', 'Finish live scoring before entering a manual result.');
          const result = normalizeResult(body.fromScore ? resultFromScore(doc, match) : body.result ?? match.draft, match, doc);
          if (body.action === 'draft') {
            audit('Draft saved', { code: match.code, before: match.draft, result });
            match.draft = result;
            // The stored draft uses legal-ball allocations; keep the editor input shape on read.
            match.draft.innings = result.innings.map(inn => ({ ...inn, overs: inn.allocatedBalls / 6 }));
          } else {
            need(doc.status !== 'Live', 'Finish live scoring before confirming a result.');
            audit(correction ? 'Result corrected' : 'Result confirmed', { code: match.code, before: match.confirmed, result, reason });
            match.confirmed = result;
            delete match.draft;
            const winner = teamFor(result.winner, 0);
            const text = result.winner ? `${winner.name} won${result.tieBreak ? ' the Super Over' : ''}`
              : result.status === 'Completed' ? 'Match tied' : result.status;
            await scores.updateOne({ _id: doc._id }, { $set: { tournamentConfirmed: true, status: 'Finished',
              tournamentResult: result,
              result: { winner: result.winner, text, type: result.status !== 'Completed' ? 'none' : result.winner ? (result.tieBreak ? 'superOver' : 'runs') : 'tie' },
              teams: doc.teams, potm: result.potm ?? null }, $inc: { seq: 1 } }, options);
            t.standings = rankings(t.draw, t.matches, t.rankingMode, t.rules);
            if (t.ranking.length && match.stage === 'League') {
              const previous = new Map(t.ranking.map((id, index) => [id, index]));
              t.ranking = [...t.standings].sort((a,b) => (t.rankingMode === 'nrr' ? 0 : b.points - a.points) ||
                (Math.abs(b.nrr - a.nrr) < 1e-9 ? previous.get(a.teamId) - previous.get(b.teamId) : b.nrr - a.nrr)).map(row => row.teamId);
            }
            for (const fixture of t.matches.filter(item => item.slots)) {
              await sync(fixture, playoffTeams(fixture.slots, t.ranking, t.matches));
            }
            const final = t.matches.find(item => item.code === 'M12');
            if (final?.confirmed?.winner) {
              t.champion = final.confirmed.winner;
              t.runnerUp = final.teamIds.find(id => id !== t.champion);
              t.status = 'Completed';
            }
          }
        } else throw notFound('Unknown tournament action.');
      }
      await tournaments.replaceOne({ _id: roomId }, t, options);
  });
  return read(roomId, actor);
}

module.exports = { read, change };
