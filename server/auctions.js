'use strict';

// Auction rules and storage. This is a line-by-line port of Services/AuctionStore.cs so the Vercel
// (Node.js) deployment behaves exactly like the ASP.NET one, on the same MongoDB documents.

const crypto = require('crypto');
const { collection } = require('./db');
const { need, notFound, forbidden, conflict } = require('./errors');

const COLORS = ['#8b5cf6', '#22c8f6', '#f5aa4d', '#f16c96', '#50d6a1', '#8296ff'];
const guid = () => crypto.randomUUID().replace(/-/g, '');
const isGuid = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
const nowIso = () => new Date().toISOString();
/** Milliseconds for an ISO timestamp (the .NET app wrote 7 fraction digits; JavaScript wants at most 3). */
const ms = (value) => Date.parse(String(value).replace(/(\.\d{3})\d+/, '$1'));
const text = (value) => (value === null || value === undefined ? '' : String(value));

// ---- Defaults ----------------------------------------------------------------------------------

const newSettings = (overrides = {}) => ({
  name: 'Crick Sha Premier League', sport: 'Cricket', presenter: 'Crick Sha Sports Club', date: '',
  place: 'Muscat, Oman', logo: '', currency: 'OMR', teamCount: 4, playerCount: 24, iconCount: 4,
  rosterSize: 6, iconLimit: 1, basePrice: 100, iconBasePrice: null, budget: 5000, increment: 50, ...overrides
});

const SETTING_NUMBERS = ['teamCount', 'playerCount', 'iconCount', 'rosterSize', 'iconLimit', 'budget', 'basePrice', 'iconBasePrice', 'increment'];
const SETTING_TEXT = ['name', 'sport', 'presenter', 'date', 'place', 'logo', 'currency'];

const newPlayer = (fields = {}) => ({
  id: guid(), name: '', club: '', place: '', battingStyle: '', bowlingStyle: '', phone: '', photo: '',
  icon: false, basePrice: null, status: 'Available', soldTo: null, soldFor: 0, assigned: false, wasIcon: false, ...fields
});

const newTeam = (fields = {}) => ({ id: guid(), name: '', color: '#8b5cf6', token: guid(), captain: null, ...fields });

// ---- Storage -----------------------------------------------------------------------------------

const auctions = () => collection('auctions');

async function loadRoom(id, { omitPhotos = false } = {}) {
  if (!isGuid(id)) throw notFound('This auction link does not exist.');
  const options = omitPhotos ? { projection: { 'players.photo': 0 } } : undefined;
  const doc = await (await auctions()).findOne({ _id: id }, options);
  if (!doc) throw notFound('This auction link does not exist.');
  const { _id, ...room } = doc;
  room.teams ||= [];
  room.players ||= [];
  room.bids ||= [];
  room.results ||= [];
  room.registrations ||= [];
  room.revision = Number(room.revision || 0);
  if (!room.registrationToken) {
    // Auctions created before player registration existed get their link the first time they are opened.
    room.registrationToken = guid();
    await (await auctions()).updateOne({ _id: id }, { $set: { registrationToken: room.registrationToken } });
  }
  return room;
}

/** Stamps photoVer hashes on players so read(?photos=urls) can omit players.photo from MongoDB reads. */
function stampPhotoVersions(room) {
  for (const player of (room.players || [])) {
    player.photoVer = player.photo ? photoVersion(player.photo) : '';
  }
  room.photoVerReady = true;
}

/** Writes the auction. With `expected`, it only succeeds if nobody changed the auction since it was loaded. */
async function saveRoom(room, expected) {
  stampPhotoVersions(room);
  const checked = expected !== undefined;
  const result = await (await auctions()).replaceOne(
    checked ? { _id: room.id, revision: expected } : { _id: room.id },
    { _id: room.id, ...room },
    { upsert: !checked });
  if (checked && result.matchedCount === 0)
    throw conflict('The auction changed. Check the updated state and try again.');
}

async function revisionOf(id) {
  if (!isGuid(id)) throw notFound('This auction link does not exist.');
  const doc = await (await auctions()).findOne({ _id: id }, { projection: { revision: 1 } });
  if (!doc) throw notFound('This auction link does not exist.');
  return Number(doc.revision || 0);
}

const isLocked = (room) => !!room.completed || (!!room.expiresAt && Date.now() > ms(room.expiresAt));

// ---- Public operations -------------------------------------------------------------------------

/** kind is 'auction' (bidding) or 'tournament' (teams bring their own players). */
async function create(demo, accountId = null, validityDays = 0, kind = 'auction') {
  const now = Date.now();
  const room = {
    id: guid(), hostToken: guid(), revision: 0, demo: !!demo, kind: kind === 'tournament' ? 'tournament' : 'auction', accountId, createdAt: new Date(now).toISOString(),
    expiresAt: null, completed: false, completedAt: null, registrationToken: guid(), registrationOpen: true,
    registrations: [], settings: newSettings(), teams: [], players: [], activePlayer: null, bids: [], results: []
  };
  if (!demo && validityDays > 0) room.expiresAt = new Date(now + validityDays * 86_400_000).toISOString();
  if (demo) {
    const names = ['Muscat Mavericks', 'Sohar Strikers', 'Seeb Super Kings', 'Nizwa Titans'];
    room.teams.push(...names.map((name, i) => newTeam({ name, color: COLORS[i] })));
    room.players.push(
      newPlayer({ name: 'Arjun Menon', club: 'Muscat XI', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm off spin', icon: true }),
      newPlayer({ name: 'Omar Al Lawati', club: 'Coastal XI', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm fast' }),
      newPlayer({ name: 'Rizwan Ahmed', club: 'Capital XI', battingStyle: 'Left-hand bat', bowlingStyle: 'Does not bowl' }),
      newPlayer({ name: 'Sameer Khan', club: 'Sohar XI', battingStyle: 'Right-hand bat', bowlingStyle: 'Does not bowl' }),
      newPlayer({ name: 'Fahad Al Harthy', club: 'Nizwa XI', battingStyle: 'Left-hand bat', bowlingStyle: 'Left-arm orthodox' }),
      newPlayer({ name: 'Nikhil Thomas', club: 'Seeb XI', battingStyle: 'Right-hand bat', bowlingStyle: 'Right-arm medium' }));
    room.activePlayer = room.players[0].id;
  } else {
    room.settings = newSettings({ name: 'New Tournament', sport: '', presenter: '', place: '', currency: 'OMR' });
  }
  await saveRoom(room);
  return { id: room.id, token: room.hostToken, state: view(room, room.hostToken) };
}

/** Lightweight description of auctions for account dashboards, in the order of the given ids. */
async function summaries(ids) {
  if (!ids.length) return [];
  const docs = await (await auctions()).find({ _id: { $in: ids } }, {
    projection: { 'settings.name': 1, 'settings.sport': 1, demo: 1, kind: 1, completed: 1, createdAt: 1, expiresAt: 1, completedAt: 1, hostToken: 1 }
  }).toArray();
  const byId = new Map(docs.map((doc) => [doc._id, doc]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((doc) => ({
    id: doc._id, name: doc.settings?.name ?? '', sport: doc.settings?.sport ?? '', demo: !!doc.demo, kind: doc.kind === 'tournament' ? 'tournament' : 'auction',
    completed: !!doc.completed, locked: isLocked(doc), createdAt: doc.createdAt ?? null,
    expiresAt: doc.expiresAt ?? null, completedAt: doc.completedAt ?? null, hostToken: doc.hostToken
  }));
}

async function read(id, token, since, photoLinks = false) {
  // Polling clients usually have the latest revision already, so check it without loading the whole auction.
  if (since !== null && since !== undefined && (await revisionOf(id)) === since) return null;
  if (photoLinks) {
    const light = await loadRoom(id, { omitPhotos: true });
    if (light.photoVerReady) return view(light, token, true);
    // One-time backfill for rooms saved before photoVerReady existed so all future reads stay tiny.
    const full = await loadRoom(id);
    stampPhotoVersions(full);
    await (await auctions()).updateOne({ _id: id }, {
      $set: { photoVerReady: true, players: full.players }
    });
    return view(full, token, true);
  }
  return view(await loadRoom(id), token, photoLinks);
}

async function change(id, token, command, photoLinks = false) {
  const room = await loadRoom(id);
  const host = !!token && token === room.hostToken;
  const ownTeam = token ? room.teams.find((team) => team.token === token) : undefined;
  if (!host && (!ownTeam || command.action !== 'bid')) throw forbidden();
  // Once the host has finished the auction the captain can still be chosen, so the final squads can be completed.
  need(!isLocked(room) || (host && room.completed && command.action === 'setCaptain'), room.completed
    ? 'This auction has finished and is read-only. Please contact admin to run a new auction.'
    : 'This auction\'s time window has ended and it is read-only. Please contact admin to run a new auction.');
  need(Number(command.revision) === room.revision, 'The auction changed. Check the updated state and try again.');
  const before = room.revision;
  if (command.action === 'bid')
    placeBid(room, host ? command.teamId : ownTeam.id, command.playerId, command.amount);
  else
    applyHostCommand(room, command);
  room.revision++;
  await saveRoom(room, before);
  return view(room, token, photoLinks);
}

/**
 * Owner action: makes a finished (or timed-out) auction live again, with everything it already holds.
 * When the time window has run out it is extended by `days` (default 3) from now.
 */
async function reopen(id, days) {
  const room = await loadRoom(id);
  need(isLocked(room), 'This auction is already open.');
  const before = room.revision;
  const windowEnded = !!room.expiresAt && Date.now() > ms(room.expiresAt);
  room.completed = false;
  room.completedAt = null;
  if (windowEnded) {
    const extend = Number.isInteger(days) && days >= 1 && days <= 60 ? days : 3;
    room.expiresAt = new Date(Date.now() + extend * 86_400_000).toISOString();
  }
  room.revision++;
  await saveRoom(room, before);
  return { id: room.id, name: room.settings?.name ?? '', expiresAt: room.expiresAt ?? null, accountId: room.accountId ?? null };
}

// ---- Host commands -----------------------------------------------------------------------------

function applyHostCommand(room, command) {
  const settings = room.settings;
  switch (command.action) {
    case 'settings': {
      need(command.settings && typeof command.settings === 'object', 'Settings are required.');
      const next = readSettings(command.settings);
      validateSettings(room, next);
      room.settings = next;
      break;
    }
    case 'team': {
      const draft = command.team;
      need(draft && typeof draft === 'object', 'Enter team details.');
      let team = room.teams.find((item) => item.id === draft.id);
      if (!team) {
        need(room.teams.length < settings.teamCount, 'The configured team limit has been reached.');
        team = newTeam();
        room.teams.push(team);
      }
      team.name = clean(draft.name, 70, true);
      const color = text(draft.color);
      need(/^#[0-9a-fA-F]{6}$/.test(color), 'Choose a valid team color.');
      team.color = color;
      break;
    }
    case 'deleteTeam':
      if (room.kind === 'tournament') {
        // Squads are typed in or imported, so a team can be removed together with its players.
        room.players = room.players.filter((player) => player.soldTo !== command.teamId);
      } else {
        need(!room.players.some((player) => player.soldTo === command.teamId)
          && !room.bids.some((bid) => bid.teamId === command.teamId), 'Teams with auction activity cannot be removed.');
      }
      room.teams = room.teams.filter((team) => team.id !== command.teamId);
      break;
    case 'importSquads':
      importSquads(room, command.teams);
      break;
    case 'player': {
      const draft = command.player;
      need(draft && typeof draft === 'object', 'Enter player details.');
      let player = room.players.find((item) => item.id === draft.id);
      if (!player) {
        need(room.players.length < settings.playerCount, 'The configured player limit has been reached.');
        player = newPlayer();
        room.players.push(player);
      }
      need(player.status !== 'Sold' && player.id !== room.activePlayer,
        'Finish the current lot before editing it. Sold profiles preserve the auction record.');
      need(!draft.icon || room.players.filter((item) => item.icon && item.id !== player.id).length < settings.iconCount,
        'The configured icon player limit has been reached.');
      player.name = clean(draft.name, 80, true);
      player.club = clean(draft.club, 80, false);
      player.place = clean(draft.place, 80, false);
      player.battingStyle = clean(draft.battingStyle, 60, false);
      player.bowlingStyle = clean(draft.bowlingStyle, 60, false);
      player.phone = cleanPhone(room, draft.phone, player.id, false);
      if (Object.hasOwn(draft, 'photo')) player.photo = image(draft.photo);
      player.icon = draft.icon === true;
      break;
    }
    case 'deletePlayer':
      // Host correction tool: a player can be removed even after being sold (the team gets the budget and place back).
      need(room.activePlayer !== command.playerId, 'Close the live lot before removing this player.');
      room.players = room.players.filter((player) => player.id !== command.playerId);
      room.registrations = room.registrations.filter((item) => item.playerId !== command.playerId);
      room.results = room.results.filter((result) => result.playerId !== command.playerId);
      room.bids = room.bids.filter((bid) => bid.playerId !== command.playerId);
      forgetCaptain(room, command.playerId);
      break;
    case 'resetPlayer': {
      // Host correction tool: make a sold, held or unsold player "unbid" again, as if never auctioned.
      need(room.activePlayer !== command.playerId, 'Close the live lot before resetting this player.');
      const resetting = room.players.find((item) => item.id === command.playerId);
      need(!!resetting, 'That player no longer exists.');
      resetting.preassignedCaptain = false;
      resetting.status = 'Available';
      resetting.soldTo = null;
      resetting.soldFor = 0;
      // An icon that was placed in a team goes back to how it was before it was placed.
      if (resetting.assigned) { resetting.icon = !!resetting.wasIcon; resetting.assigned = false; resetting.wasIcon = false; }
      forgetCaptain(room, resetting.id);
      room.results = room.results.filter((result) => result.playerId !== resetting.id);
      room.bids = room.bids.filter((bid) => bid.playerId !== resetting.id);
      break;
    }
    case 'setIcon': {
      // Places an icon player straight into a team before (or during) bidding. It costs the team nothing.
      const team = room.teams.find((item) => item.id === command.teamId);
      need(!!team, 'Select a team.');
      const player = room.players.find((item) => item.id === command.playerId);
      need(!!player, 'Choose a player.');
      need(player.status !== 'Sold', 'This player is already in a team.');
      need(room.activePlayer !== player.id, 'Close the live lot before choosing this player as an icon.');
      const squad = room.players.filter((item) => item.soldTo === team.id);
      need(settings.iconLimit > 0, 'Set "Max icon players per team" in Settings first.');
      need(squad.filter((item) => item.icon).length < settings.iconLimit,
        'This team already has its icon player. Remove it first to choose another.');
      need(squad.length < settings.rosterSize, 'This team\'s roster is full.');
      if (!player.icon)
        need(room.players.filter((item) => item.icon).length < settings.iconCount,
          'The configured icon player limit has been reached. Raise "Icon players in pool" in Settings first.');
      player.wasIcon = !!player.icon;
      player.icon = true;
      player.assigned = true;
      player.status = 'Sold';
      player.soldTo = team.id;
      player.soldFor = 0;
      room.results = room.results.filter((result) => result.playerId !== player.id);
      room.bids = room.bids.filter((bid) => bid.playerId !== player.id);
      break;
    }
    case 'assignCaptain': {
      const team = room.teams.find(item => item.id === command.teamId);
      need(!!team, 'Select a team.');
      need(!team.captain, 'Remove the current captain first.');
      const player = room.players.find(item => item.id === command.playerId);
      need(player?.status === 'Available' && !player.soldTo && !player.icon && room.activePlayer !== player.id,
        'Choose an available non-icon player who is not live.');
      need(room.players.filter(item => item.soldTo === team.id).length < settings.rosterSize,
        "This team's roster is full.");
      player.status = 'Sold';
      player.soldTo = team.id;
      player.soldFor = 0;
      player.preassignedCaptain = true;
      team.captain = player.id;
      break;
    }
    case 'setCaptain': {
      const team = room.teams.find((item) => item.id === command.teamId);
      need(!!team, 'Select a team.');
      const previous = room.players.find(item => item.id === team.captain);
      need(!previous?.preassignedCaptain || previous.id === command.playerId,
        'Return the assigned captain to the player pool before changing captains.');
      if (!command.playerId) { team.captain = null; break; }
      const player = room.players.find((item) => item.id === command.playerId && item.soldTo === team.id);
      need(!!player, 'The captain must be a player in this team.');
      need(!player.icon, 'The icon player is always listed first. Choose another player as captain.');
      team.captain = player.id;
      break;
    }
    case 'registration':
      need(typeof command.open === 'boolean', 'Choose whether registration is open.');
      room.registrationOpen = command.open;
      break;
    case 'shuffle': {
      need(room.players.length > 1, 'Add at least two players before shuffling.');
      // The live lot stays first so the open player does not jump. Everyone else is put in a random order,
      // which is also the order they appear in the queue.
      const live = room.players.find((player) => player.id === room.activePlayer);
      const rest = room.players.filter((player) => player !== live);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      room.players = live ? [live, ...rest] : rest;
      break;
    }
    case 'start': {
      need(room.activePlayer === null || room.activePlayer === undefined, 'Finish or hold the current lot first.');
      const queued = room.players.find((item) => item.id === command.playerId && item.status !== 'Sold');
      need(!!queued, 'Choose an available, held, or unsold player.');
      room.introducingPlayer = command.introduce === true;
      if (!room.introducingPlayer) queued.status = 'Available';
      room.activePlayer = queued.id;
      break;
    }
    case 'startBidding': {
      const player = active(room, command.playerId);
      need(room.introducingPlayer === true, 'Bidding is already open for this player.');
      player.status = 'Available';
      room.introducingPlayer = false;
      break;
    }
    case 'cancelIntroduction':
      active(room, command.playerId);
      need(room.introducingPlayer === true, 'Bidding has already started for this player.');
      room.introducingPlayer = false;
      room.activePlayer = null;
      break;
    case 'hold':
    case 'unsold':
    case 'sold':
      closeLot(room, command.playerId, command.action);
      break;
    case 'finish':
      need(room.activePlayer === null || room.activePlayer === undefined, 'Sell, hold, or close the current lot before finishing the auction.');
      room.completed = true;
      room.completedAt = nowIso();
      break;
    default:
      throw conflict('Unknown auction action.');
  }
}

function biddingBudget(settings, roster) {
  const remainingBudget = settings.budget - roster.reduce((sum, item) => sum + item.soldFor, 0);
  const remainingPlayers = Math.max(0, settings.rosterSize - roster.length);
  const playersAfterWin = Math.max(0, remainingPlayers - 1);
  const reserve = playersAfterWin * settings.basePrice;
  return { remainingBudget, remainingPlayers, playersAfterWin, reserve,
    maxBid: remainingPlayers ? Math.max(0, remainingBudget - reserve) : 0 };
}

function placeBid(room, teamId, playerId, amount) {
  const player = active(room, playerId);
  need(!room.introducingPlayer, 'Wait for the host to start bidding.');
  const team = room.teams.find((item) => item.id === teamId);
  need(!!team, 'Select a team.');
  const top = currentBid(room, player.id);
  const settings = room.settings;
  const opening = player.basePrice ?? (player.icon ? (settings.iconBasePrice ?? settings.basePrice) : settings.basePrice);
  const minimum = top ? top.amount + settings.increment : opening;
  need(top?.teamId !== teamId, 'This team is already leading.');
  need(Number.isSafeInteger(amount) && amount >= minimum && amount <= 1_000_000_000,
    `The minimum bid is ${minimum.toLocaleString('en-US')}.`);
  const roster = room.players.filter((item) => item.soldTo === teamId);
  need(roster.length < settings.rosterSize, 'This team\'s roster is full.');
  need(!player.icon || roster.filter((item) => item.icon).length < settings.iconLimit, 'This team has reached its icon limit.');
  const { maxBid, reserve, playersAfterWin, remainingBudget } = biddingBudget(settings, roster);
  const money = value => `${settings.currency} ${value.toLocaleString('en-US')}`;
  need(amount <= maxBid && remainingBudget >= reserve, reserve
    ? `Bid limit for ${team.name}: ${money(maxBid)}. Keep ${money(reserve)} for ${playersAfterWin} more ${playersAfterWin === 1 ? 'player' : 'players'} at base price.`
    : `This bid exceeds the remaining team budget of ${money(maxBid)}.`);
  room.bids.push({ playerId: player.id, teamId: team.id, amount, at: nowIso() });
}

function forgetCaptain(room, playerId) {
  for (const team of room.teams) if (team.captain === playerId) team.captain = null;
}

function currentBid(room, playerId) {
  const lastResult = [...room.results].reverse().find((result) => result.playerId === playerId);
  const after = lastResult ? ms(lastResult.at) : -Infinity;
  return [...room.bids].reverse().find((bid) => bid.playerId === playerId && (!lastResult || ms(bid.at) > after)) ?? null;
}

function active(room, playerId) {
  need(!!room.activePlayer && room.activePlayer === playerId, 'This lot is no longer active.');
  return room.players.find((player) => player.id === playerId);
}

function closeLot(room, playerId, action) {
  const player = active(room, playerId);
  need(!room.introducingPlayer, 'Start bidding or cancel the introduction first.');
  const bid = currentBid(room, player.id);
  if (action === 'sold') {
    need(!!bid, 'A player needs a valid bid before being sold.');
    player.soldTo = bid.teamId;
    player.soldFor = bid.amount;
  }
  if (action === 'unsold') need(!bid, 'Hold the lot first to clear its active bids.');
  player.status = action === 'sold' ? 'Sold' : action === 'hold' ? 'Held' : 'Unsold';
  room.results.push({ playerId: player.id, status: player.status, teamId: player.soldTo ?? null, amount: player.soldFor, at: nowIso() });
  room.activePlayer = null;
}

/** Builds a Settings object from the request: known fields only, numbers as whole numbers. */
function readSettings(raw) {
  const next = newSettings();
  for (const key of SETTING_TEXT) if (key in raw) next[key] = raw[key] === null ? '' : text(raw[key]);
  for (const key of SETTING_NUMBERS) {
    if (!(key in raw)) continue;
    const input = raw[key];
    if (key === 'iconBasePrice' && (input == null || input === '')) { next[key] = null; continue; }
    const value = Number(input);
    need(Number.isSafeInteger(value), 'Check the numbers in the settings: they must be whole numbers.');
    next[key] = value;
  }
  return next;
}

function validDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const [, y, mo, d, h, mi] = match.map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && h < 24 && mi < 60;
}

function validateSettings(room, settings) {
  settings.name = clean(settings.name, 90, true);
  settings.sport = clean(settings.sport, 55, false);
  settings.presenter = clean(settings.presenter, 80, false);
  settings.place = clean(settings.place, 100, false);
  settings.date = clean(settings.date, 30, false);
  need(settings.date.length === 0 || validDateTime(settings.date), 'Enter a valid event date and time.');
  settings.currency = clean(settings.currency, 8, true);
  settings.logo = image(settings.logo);
  need(settings.teamCount >= room.teams.length && settings.teamCount >= 1 && settings.teamCount <= 64,
    'Team count must be 1–64 and cover the teams already registered.');
  need(settings.playerCount >= room.players.length && settings.playerCount >= 1 && settings.playerCount <= 500,
    'Player count must be 1–500 and cover registered players.');
  need(settings.iconCount >= room.players.filter((player) => player.icon).length && settings.iconCount <= settings.playerCount,
    'Icon count must cover registered icons and fit within the player count.');
  need(settings.rosterSize >= 1 && settings.rosterSize <= 500 && settings.iconLimit >= 0 && settings.iconLimit <= settings.rosterSize,
    'Check the roster size and icon limit.');
  need([settings.basePrice, settings.budget, settings.increment].every((amount) => amount > 0 && amount <= 1_000_000_000),
    'Prices, budget, and increment must be positive whole numbers.');
  need(settings.basePrice <= settings.budget && (settings.iconBasePrice == null || (settings.iconBasePrice >= 0 && settings.iconBasePrice <= settings.budget)), 'Base prices must fit within the team budget.');
  const lead = room.activePlayer ? currentBid(room, room.activePlayer) : null;
  const leadingIcon = room.players.some((player) => player.id === room.activePlayer && player.icon);
  for (const team of room.teams) {
    const roster = room.players.filter((player) => player.soldTo === team.id);
    const leading = lead?.teamId === team.id;
    need(roster.length + (leading ? 1 : 0) <= settings.rosterSize
      && roster.filter((player) => player.icon).length + (leading && leadingIcon ? 1 : 0) <= settings.iconLimit
      && roster.reduce((sum, player) => sum + player.soldFor, 0) + (leading ? lead.amount : 0) <= settings.budget,
    'New limits must cover completed sales and the leading bid.');
    if (leading) {
      const previous = biddingBudget(room.settings, roster).maxBid;
      const next = biddingBudget(settings, roster).maxBid;
      need(next >= Math.min(lead.amount, previous), 'The new settings would reduce the reserve available after the leading bid.');
    }
  }
}

// ---- Views -------------------------------------------------------------------------------------

const photoVersion = source => crypto.createHash('sha256').update(source).digest('hex').slice(0, 24);

async function playerPhoto(roomId, playerId, version) {
  const room = await (await auctions()).findOne({ _id: roomId, 'players.id': playerId },
    { projection: { players: { $elemMatch: { id: playerId } } } });
  const source = room?.players?.[0]?.photo;
  const picture = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(source || '');
  if (!picture || version !== photoVersion(source)) throw notFound('Player photo not found.');
  return { contentType: picture[1], bytes: Buffer.from(picture[2], 'base64') };
}

function view(room, token, photoLinks = false) {
  const host = !!token && token === room.hostToken;
  const teamId = (token && room.teams.find((team) => team.token === token)?.id) || null;
  const lastResult = room.activePlayer ? [...room.results].reverse().find((result) => result.playerId === room.activePlayer) : null;
  return {
    id: room.id, demo: !!room.demo, kind: room.kind === 'tournament' ? 'tournament' : 'auction', revision: room.revision, settings: room.settings,
    players: room.players.map(player => {
      const visible = host ? player : { ...player, phone: '' };
      if (!photoLinks) return visible;
      const ver = player.photoVer || (player.photo ? photoVersion(player.photo) : '');
      if (!ver) return { ...visible, photo: '' };
      const photo = `/api/auctions/${room.id}/photo/${encodeURIComponent(player.id)}?v=${ver}`;
      return { ...visible, photo };
    }),
    activePlayer: room.activePlayer ?? null, introducingPlayer: !!(room.activePlayer && room.introducingPlayer), results: room.results,
    completed: !!room.completed, completedAt: room.completedAt ?? null, expiresAt: room.expiresAt ?? null, locked: isLocked(room),
    registration: host ? {
      open: !!room.registrationOpen, token: room.registrationToken,
      count: room.registrations.length, status: registrationStatus(room)
    } : null,
    role: host ? 'host' : teamId ? 'team' : 'spectator',
    teamId,
    teams: room.teams.map((team) => ({ id: team.id, name: team.name, color: team.color, captain: team.captain ?? null, token: host ? team.token : null,
      biddingBudget: biddingBudget(room.settings, room.players.filter(player => player.soldTo === team.id)) })),
    currentBid: room.activePlayer ? currentBid(room, room.activePlayer) : null,
    bids: room.activePlayer
      ? room.bids.filter((bid) => bid.playerId === room.activePlayer && (!lastResult || ms(bid.at) > ms(lastResult.at))).slice(-12).reverse()
      : []
  };
}

// ---- Player registration -----------------------------------------------------------------------

function registrationStatus(room) {
  if (isLocked(room)) return 'This tournament has finished, so registration is closed.';
  if (!room.registrationOpen) return 'Registration is closed by the organizer.';
  // Registration stays open while bidding is running, so the player pool can still reach its target.
  if (room.players.length >= room.settings.playerCount) return 'Registration is full. All player places have been taken.';
  return null;
}

function checkRegistrationKey(room, key) {
  const digest = (value) => crypto.createHash('sha256').update(text(value)).digest();
  const expected = text(room.registrationToken);
  if (expected.length === 0 || !crypto.timingSafeEqual(digest(expected), digest(key)))
    throw notFound('This registration link is not valid.');
}

async function registrationInfo(id, key) {
  const room = await loadRoom(id);
  checkRegistrationKey(room, key);
  const s = room.settings;
  const closed = registrationStatus(room);
  return {
    name: s.name, sport: s.sport, presenter: s.presenter, place: s.place, date: s.date, logo: s.logo,
    open: closed === null, message: closed, spotsLeft: Math.max(0, s.playerCount - room.players.length)
  };
}

/** A player registers themselves; they appear straight away in the tournament's player pool. */
async function register(id, key, request) {
  // Many players may register at once, so a clash with another registration is simply retried.
  for (let attempt = 0; ; attempt++) {
    const room = await loadRoom(id);
    checkRegistrationKey(room, key);
    const closed = registrationStatus(room);
    need(closed === null, closed ?? '');
    need(request.consent === true, 'Please agree to the use of your details and photo in the auction.');
    const name = clean(request.name, 80, true);
    const phone = cleanPhone(room, request.phone, null, true);
    const photo = image(request.photo);
    need(photo.length > 0, 'Please add your photo. It is required to register.');
    const player = newPlayer({
      name, club: clean(request.club, 80, false), place: clean(request.place, 80, false),
      battingStyle: clean(request.battingStyle, 60, false), bowlingStyle: clean(request.bowlingStyle, 60, false),
      phone, photo
    });
    room.players.push(player);
    room.registrations.push({ playerId: player.id, phone, at: nowIso() });
    const before = room.revision;
    room.revision++;
    try {
      await saveRoom(room, before);
      return { registered: true, name: player.name };
    } catch (error) {
      if (attempt >= 4 || error.status !== 409) throw error;
    }
  }
}

// ---- Validation helpers ------------------------------------------------------------------------

/** Validates a contact number. A number can belong to only one player in a tournament. */
const MAX_TEAMS = 64;
const MAX_PLAYERS = 500;

/**
 * For tournaments where teams bring their own players: adds each team (matched by name, created when new)
 * and places its players straight into the squad with no bidding. The team, player and roster limits are
 * raised so the imported squads fit.
 */
function importSquads(room, input) {
  need(Array.isArray(input) && input.length > 0, 'Add at least one team with players.');
  need(input.length <= MAX_TEAMS, `You can import up to ${MAX_TEAMS} teams at a time.`);
  let total = 0;
  for (const entry of input) {
    need(entry && typeof entry === 'object', 'Check the team list.');
    entry.name = clean(entry.name, 70, true);
    need(Array.isArray(entry.players) && entry.players.length > 0, `${entry.name} has no players.`);
    total += entry.players.length;
  }
  need(total <= MAX_PLAYERS, `You can import up to ${MAX_PLAYERS} players at a time.`);

  const key = (value) => text(value).trim().toLowerCase();
  for (const entry of input) {
    let team = room.teams.find((item) => key(item.name) === key(entry.name));
    if (!team) {
      need(room.teams.length < MAX_TEAMS, `A tournament can have up to ${MAX_TEAMS} teams.`);
      const color = /^#[0-9a-fA-F]{6}$/.test(text(entry.color)) ? entry.color : COLORS[room.teams.length % COLORS.length];
      team = newTeam({ name: entry.name, color });
      room.teams.push(team);
    }
    const names = new Set(room.players.filter((p) => p.soldTo === team.id).map((p) => key(p.name)));
    for (const draft of entry.players) {
      need(draft && typeof draft === 'object', 'Check the player list.');
      const name = clean(draft.name, 80, true);
      if (names.has(key(name))) continue; // already in this squad
      names.add(key(name));
      const player = newPlayer({
        name, club: team.name.slice(0, 80), place: clean(draft.place, 80, false),
        battingStyle: clean(draft.battingStyle, 60, false), bowlingStyle: clean(draft.bowlingStyle, 60, false),
        status: 'Sold', soldTo: team.id, soldFor: 0
      });
      room.players.push(player);
      if (draft.captain === true) team.captain = player.id;
    }
  }

  const settings = room.settings;
  const biggest = Math.max(0, ...room.teams.map((t) => room.players.filter((p) => p.soldTo === t.id).length));
  need(room.players.length <= MAX_PLAYERS && biggest <= MAX_PLAYERS, `A tournament can have up to ${MAX_PLAYERS} players.`);
  settings.teamCount = Math.max(settings.teamCount, room.teams.length);
  settings.playerCount = Math.max(settings.playerCount, room.players.length);
  settings.rosterSize = Math.max(settings.rosterSize, biggest);
}

function cleanPhone(room, value, exceptPlayerId, required) {
  const phone = text(value).trim();
  if (phone.length === 0) {
    need(!required, 'Enter your contact number.');
    return '';
  }
  need(/^\+?[0-9][0-9 \-()]{5,19}$/.test(phone), 'Enter a valid contact number (6–20 digits).');
  const digits = phone.replace(/\D/g, '');
  need(!room.players.some((item) => item.id !== exceptPlayerId && text(item.phone).replace(/\D/g, '') === digits),
    'This contact number is already used by another player.');
  return phone;
}

function clean(value, max, required) {
  const trimmed = text(value).trim();
  need(trimmed.length <= max && (!required || trimmed.length > 0), `Enter a value within ${max} characters.`);
  return trimmed;
}

function image(value) {
  const picture = text(value);
  need(picture.length <= 360_000 && (picture.length === 0 ||
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(picture)),
  'Choose a JPG, PNG, or WebP image within the upload limit.');
  return picture;
}

module.exports = { create, summaries, read, change, reopen, registrationInfo, register, isLocked, loadRoom, playerPhoto };
