import { openTournament } from '/js/tournament.js';
import { generateFixtures } from '/js/fixtures.js';
import { soldPoster, squadPoster, sponsorPoster, teamAnnouncementPoster, TEAM_ANNOUNCEMENTS, SPONSOR_THEMES, topBuyResult, canvasBlob, orderSquad } from '/js/poster.js';
import { buildXlsx, buildPdf, buildListPdf, saveBlob } from '/js/export.js';
import { readFileRows, squadsFromSheet, squadFromText, squadTemplate } from '/js/import.js';

const $ = (id) => document.getElementById(id);
const content = $('content');
const dialog = $('dialog');
const keyName = 'crick-sha-host';
const roomKey = (room) => keyName + ':' + room;
let session;
try { session = JSON.parse(localStorage.getItem(keyName)); } catch { session = null; }
const params = new URLSearchParams(location.search);
const roomId = params.get('room');
const watching = !!roomId && params.has('display');
const fragment = new URLSearchParams(location.hash.slice(1));
const teamKey = fragment.get('team');
const hostKey = fragment.get('host');
if (roomId && hostKey && !watching) {
  session = { id: roomId, token: hostKey };
  localStorage.setItem(keyName, JSON.stringify(session));
  localStorage.setItem(roomKey(roomId), hostKey);
  history.replaceState(null, '', location.pathname + location.search);
}
const id = roomId ?? (params.has('new') ? null : session?.id);
const token = watching ? null : teamKey ?? (id && (!roomId || hostKey || params.has('manage')) ?
  localStorage.getItem(roomKey(id)) || (session?.id === id ? session.token : null) : null);
let state;
let viewerPoster;
let page = params.has('display') ? 'Display' : 'Live Auction';
let filter = '';
let poolStatus = '';
let updatePending = false;
let busy = false;
let editing = false;
let toastTimer;
const sections = [['◉','Live Auction'],['♙','Player Pool'],['◈','Teams'],['▤','Results'],['◔','Score Board'],['★','Sponsors'],['⚙','Settings']];
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const initial = (name) => name.split(/\s+/).slice(0,2).map(part => part[0]).join('').toUpperCase();
const money = (value) => `${esc(state.settings.currency)} ${Number(value).toLocaleString('en')}`;
// Host controls are hidden once an auction is finished or its time window has ended (read-only).
const host = () => state?.role === 'host' && !state.locked;
let account = null;
// Big "stage" view while a lot is live, and the SOLD celebration after a sale.
let stageClosedFor = null;
let introEndsAt = 0;
let introTimer;
let celebrate = null;
let celebrateTimer;
let seenResults = null;
let pendingPoster = null;
let currentPoster = null;
const stageActive = () => !!state && !!state.activePlayer && !state.locked && (page === 'Display' || stageClosedFor !== state.activePlayer);
// Host's chosen bidding team for the current lot (reset when the lot changes).
let bidTeamId = null;
let bidLot = null;
const chosenTeam = () => (bidLot && bidLot === state.activePlayer ? bidTeamId : null);
// Updates the host's team buttons and bid button in place, so the typed amount is kept.
function paintPick() {
  const chosen = chosenTeam();
  document.querySelectorAll('[data-action="pickTeam"]').forEach(button => {
    const on = button.dataset.id === chosen;
    button.classList.toggle('picked', on);
    button.setAttribute('aria-pressed', String(on));
    button.querySelector('[data-team-bid-note]').textContent = on ? 'Selected to bid' : button.dataset.note;
  });
  const submit = $('bid-submit');
  if (!submit) return;
  const team = teamFor(chosen);
  submit.dataset.team = chosen ?? '';
  submit.disabled = !chosen;
  submit.innerHTML = team ? `Place bid <span data-bid-label>${money(bidMin())}</span> for ${esc(team.name)}` : 'Pick the bidding team first';
  updateBidLabels();
}
const celebrating = () => !!celebrate && Date.now() < celebrate.until;
const teamFor = (teamId) => state.teams.find(team => team.id === teamId);
const playerFor = (playerId) => state.players.find(player => player.id === playerId);
const roster = (team) => state.players.filter(player => player.soldTo === team.id);
// Squads read Icon first, then Captain, then the other players.
const squadOf = (team) => orderSquad(roster(team), team);
const roleOf = (p, team) => p.icon ? 'Icon' : (p.isCaptain || team?.captain === p.id) ? 'Captain' : 'Player';
// The captain can still be chosen after the host has finished the auction.
const canCaptain = () => state?.role === 'host' && (!state.locked || state.completed);
const iconCandidates = () => state.players.filter(p => p.status !== 'Sold' && p.id !== state.activePlayer);
const captainCandidates = () => state.players.filter(p => p.status === 'Available' && !p.soldTo && !p.icon && p.id !== state.activePlayer);
function canSetIcon(team) {
  const squad = roster(team), s = state.settings;
  return s.iconLimit > 0 && squad.filter(p => p.icon).length < s.iconLimit && squad.length < s.rosterSize && iconCandidates().length > 0;
}
const rolePill = (p, team) => p.icon ? ' ' + badge('★ ICON','icon') : (p.isCaptain || team?.captain === p.id) ? ' ' + badge('CAPTAIN','Held') : '';
function squadActions(p, team) {
  const parts = [];
  const assignedCaptain = playerFor(team.captain)?.preassignedCaptain;
  if (canCaptain() && !p.icon && (!assignedCaptain || (host() && team.captain === p.id))) parts.push(team.captain === p.id ? btn('Remove captain','clearCaptain','tiny',p.id) : btn('Make captain','makeCaptain','tiny',p.id));
  if (host() && p.assigned) parts.push(btn('Remove icon','resetPlayer','tiny rose',p.id));
  if (host() && state.kind === 'tournament') parts.push(btn('Remove','removePlayer','tiny rose',p.id));
  return parts.length ? `<div class="row-actions">${parts.join('')}</div>` : '';
}
const spent = (team) => roster(team).reduce((sum, player) => sum + player.soldFor, 0);
const base = (p) => p.basePrice ?? (p.icon ? (state.settings.iconBasePrice ?? state.settings.basePrice) : state.settings.basePrice);
const playerStatus = (p) => p.id === state.activePlayer ? 'Live' : p.status;
const badge = (label, style=label) => `<span class="pill ${esc(style)}">${esc(label)}</span>`;
const btn = (label, action, style='', id='', disabled=false) => `<button type="button" class="btn ${style}" data-action="${action}" ${id ? `data-id="${esc(id)}"` : ''} ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;
const panel = (title, body, extra='') => `<section class="panel"><header class="panel-head"><h2>${title}</h2>${extra}</header><div class="panel-body">${body}</div></section>`;
const empty = (text) => `<p class="empty">${esc(text)}</p>`;
const teamMark = (team) => `<span class="team-logo" style="--team:${esc(team.color)}">${esc(initial(team.name))}</span>`;
const avatar = (p, big=false) => p.photo
  ? `<img class="avatar ${big ? 'big' : ''}" alt="" ${big ? '' : 'loading="lazy"'} src="${esc(p.photo)}">`
  : `<span class="avatar ${big ? 'big' : ''}" aria-hidden="true">${esc(initial(p.name))}</span>`;

function toast(message, error=false, pending=false) {
  $('toast').textContent = message;
  $('toast').className = error ? 'on error' : 'on';
  clearTimeout(toastTimer);
  if (!pending) toastTimer = setTimeout(() => $('toast').className = '', 3900);
}

async function request(url, { method='GET', body, secret=token }={}) {
  const headers = {'Accept':'application/json'};
  if (secret) headers['X-Auction-Key'] = secret;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || (result.errors && Object.values(result.errors).flat()[0]) || 'The server could not complete the request.');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function create(demo, kind = 'auction') {
  if (busy) return;
  busy = true;
  try {
    const result = await request('/api/auctions?demo=' + demo + (kind === 'tournament' ? '&kind=tournament' : ''), { method:'POST', secret:null });
    localStorage.setItem(keyName, JSON.stringify({ id: result.id, token: result.token }));
    localStorage.setItem(roomKey(result.id), result.token);
    location.href = `/?room=${result.id}&manage=1${demo ? '' : '&settings=1'}`;
  } catch (error) {
    toast(error.message, true);
    if (!demo) await landing();
  } finally { busy = false; }
}

// Notices a new sale. The host gets the poster; everyone else gets a short SOLD celebration.
function trackSale(next, fromCommand = false) {
  const count = next.results.length;
  if (seenResults !== null && count > seenResults) {
    const latest = next.results[count - 1];
    if (latest.status === 'Sold') {
      if (next.role === 'host') {
        if (fromCommand) pendingPoster = latest;
      } else {
        celebrate = { result: latest, until: Date.now() + 9000 };
        clearTimeout(celebrateTimer);
        celebrateTimer = setTimeout(() => {
          celebrate = null;
          if (dialog.open) updatePending = true; else render();
        }, 9100);
      }
    }
  }
  seenResults = count;
}

function applyState(next) {
  if (state && next.revision < state.revision) return;
  const latestLotChanged = state?.activePlayer !== next.activePlayer || state?.introducingPlayer !== next.introducingPlayer;
  state = next;
  if (!watching) trackSale(next);
  if (!editing && !dialog.open && (!(document.activeElement instanceof HTMLInputElement) || latestLotChanged)) render();
  else updatePending = true;
}

async function refresh() {
  if (!id || busy) return;
  try {
    // The time window can end without a revision change, so re-read in full once it has passed.
    const windowEnded = state?.expiresAt && !state.locked && Date.now() > new Date(state.expiresAt).getTime();
    const since = state && !windowEnded ? '&since=' + state.revision + '&features=' + encodeURIComponent(state.featureVersion ?? '') : '';
    const next = await request('/api/auctions/' + id + '?photos=urls' + since);
    if (next && (!state || next.revision !== state.revision || next.role !== state.role || next.locked !== state.locked || next.featureVersion !== state.featureVersion)) applyState(next);
    else if (updatePending && !editing && !dialog.open && !content.contains(document.activeElement)) {
      updatePending = false;
      render();
    }
  } catch (error) {
    if (error.status === 403) {
      state = null;
      clearAuctionIntro();
      if (dialog.open) dialog.close();
      $('nav').innerHTML = '';
      $('top-actions').innerHTML = '';
      document.body.classList.remove('stage-on');
    }
    if (!state) {
      content.setAttribute('aria-busy', 'false');
      content.innerHTML = panel('Auction unavailable', empty(error.message) + (watching ? '' : btn('Return to workspace','home')));
    }
  }
}

async function command(action, values={}, message='') {
  if (busy) return false;
  busy = true;
  toast('Updating auction…', false, true);
  try {
    const next = await request(`/api/auctions/${id}/commands?photos=urls`, {
      method:'POST', body:{action, revision:state.revision, ...values}
    });
    state = next;
    trackSale(next, true);
    if (dialog.open) dialog.close();
    editing = false;
    updatePending = false;
    render();
    toast(message || 'Auction updated.');
    if (pendingPoster) {
      const sale = pendingPoster;
      pendingPoster = null;
      openSoldPoster(sale);
    }
    return true;
  } catch (error) {
    toast(error.message, true);
    busy = false;
    await refresh();
    return false;
  } finally { busy = false; }
}

const whatsappLink = (me, text) => me?.whatsapp ? `https://wa.me/${encodeURIComponent(me.whatsapp)}?text=${encodeURIComponent(text)}` : '';
const contactAdmin = (me, text) => {
  const href = whatsappLink(me, text);
  return href ? `<a class="btn green" href="${esc(href)}" target="_blank" rel="noopener">Contact admin on WhatsApp</a>` : '<span class="muted small">Please contact the admin.</span>';
};

function auctionNote(auction) {
  if (auction.completed) return `Finished ${auction.completedAt ? new Date(auction.completedAt).toLocaleString() : ''}`.trim();
  if (auction.locked) return `Time window ended ${auction.expiresAt ? new Date(auction.expiresAt).toLocaleString() : ''}`.trim();
  return auction.expiresAt ? `Open until ${new Date(auction.expiresAt).toLocaleString()}` : 'Open';
}

const plural = (n, word) => `${n || 0} ${word}${n === 1 ? '' : 's'}`;
function accountSection(me) {
  const acct = me.account;
  const accessibleRooms = acct.auctions.filter(auction => auction.kind === 'tournament' || acct.features?.auction !== false);
  const rows = accessibleRooms.length
    ? `<div class="queue">${accessibleRooms.map(auction => `<div class="queue-line"><div class="grow"><strong>${esc(auction.name || (auction.kind === 'tournament' ? 'Tournament' : 'Auction'))}</strong><small>${esc(auctionNote(auction))}</small></div>${badge(auction.kind === 'tournament' ? 'Tournament' : 'Auction')}${auction.locked ? badge(auction.completed ? 'Finished' : 'Expired', 'Held') : badge('Live', 'live')}${btn(auction.locked ? 'View' : 'Open', 'openAuction', 'tiny primary', auction.id)}</div>`).join('')}</div>`
    : empty('You have not created an auction or tournament yet.');
  const expired = !acct.canCreate && !acct.canCreateTournament;
  const notice = expired
    ? `<p class="muted">${acct.auctions.length ? 'Creating another auction or tournament is unavailable.' : 'Creating an auction or tournament is unavailable.'} Contact admin to review your features and limits.</p><div class="actions">${contactAdmin(me, `Hello, my account "${acct.username}" has expired. I would like to run a new auction.`)}</div>`
    : `<p class="muted">Your account can create ${plural(acct.credits, 'auction')} and ${plural(acct.tournamentCredits, 'tournament')}. Each stays open for ${acct.validityDays} days, or until you finish it. <strong>New auction</strong> runs live player bidding. <strong>New tournament</strong> is for your own teams, player registration, and scoring when enabled.</p><div class="actions">${btn('New auction','new','primary','',!acct.canCreate)}${btn('New tournament','newTournament','primary','',!acct.canCreateTournament)}</div>`;
  const u = acct.usage || {}, lim = acct.limits || {};
  const matchLeft = lim.matches == null ? 'unlimited' : `${u.matches || 0} of ${lim.matches} used`;
  const usage = `<p class="muted small">Auctions ${u.auctions || 0} of ${lim.auctions ?? 0} used · Tournaments ${u.tournaments || 0} of ${lim.tournaments ?? 0} used · Matches ${matchLeft}</p>`;
  return `<div class="stack">${panel(`Welcome, ${esc(acct.displayName)}`, notice + usage, badge(acct.status, acct.canCreate || acct.canCreateTournament ? 'live' : 'Held'))}${panel('Your auctions and tournaments', rows)}</div>`;
}

async function landing() {
  content.setAttribute('aria-busy','false');
  $('nav').innerHTML = '';
  $('page-name').textContent = 'Workspace';
  $('side-bottom').innerHTML = '';
  let me;
  try { me = await request('/api/account/me', { secret:null }); } catch { me = { signedIn:false }; }
  account = me.account ?? null;
  const signedOut = !me.signedIn;
  $('top-actions').innerHTML = me.signedIn ? btn('Sign out','logout','subtle') : '';
  const hero = `<div class="hero welcome"><div><p class="eyebrow">Live tournament auctions</p><h1>Crick Sha Auction Arena</h1><p>Set up your tournament, invite teams, and run the player auction from one screen.</p></div></div>`;
  let body;
  if (signedOut) {
    body = panel('Sign in to your account', `${me.disabled ? '<p class="muted">This account is disabled. Please contact admin.</p>' : ''}
      <form id="login-form" class="form-grid">
        ${field('Username','username','','text',{required:true,wide:true})}
        ${field('Password','password','','password',{required:true,wide:true})}
        <div class="wide actions"><button class="btn primary">Sign in</button>${contactAdmin(me, 'Hello, I would like an account to run an auction.')}</div>
      </form>`);
  } else if (me.role === 'owner') {
    body = panel('Owner', `<p class="muted">You are signed in as the owner.</p><div class="actions"><a class="btn primary" href="/admin">Open admin panel</a>${btn('Try sample auction','demo')}</div>`);
  } else body = accountSection(me);
  content.innerHTML = hero + `<div class="login">${body}</div>`;
}

async function signOut() {
  try { await request('/api/account/logout', { method:'POST', secret:null }); } catch { /* ignore */ }
  account = null;
  await landing();
}

function openAuction(auctionId) {
  const auction = account?.auctions.find(item => item.id === auctionId);
  if (!auction) return;
  localStorage.setItem(keyName, JSON.stringify({ id: auction.id, token: auction.hostToken }));
  localStorage.setItem(roomKey(auction.id), auction.hostToken);
  location.href = `/?room=${auction.id}&manage=1`;
}

function header() {
  $('page-name').textContent = page;
  const available = (state.kind === 'tournament' ? sections.filter(([,name]) => ['Teams','Score Board','Sponsors','Settings'].includes(name)) : sections).filter(([,name]) => name !== 'Score Board' || state.features?.scorecard !== false);
  const nav = host() ? available : available.filter(([,name]) => (state.role === 'host' ? ['Live Auction','Player Pool','Teams','Results','Score Board','Sponsors'] : ['Live Auction','Teams','Results','Score Board']).includes(name));
  $('nav').innerHTML = nav.map(([symbol,name]) => `<button class="nav-btn ${page === name ? 'active' : ''}" type="button" data-page="${name}" ${page === name ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">${symbol}</span>${name}</button>`).join('');
  $('side-bottom').innerHTML = host() ? btn('My account','home','subtle') : state.role === 'host' ? btn('My account','home','subtle') : esc(teamFor(state.teamId)?.name || 'Spectator view');
  $('top-actions').innerHTML = host()
    ? `${state.demo ? badge('Sample auction') : ''}${btn('Share links','share','subtle')}`
    : state.role === 'host' ? badge(state.completed ? 'Finished' : 'Time ended', 'Held')
    : badge(state.role === 'team' ? teamFor(state.teamId).name : 'Spectator');
}

function hero() {
  const s=state.settings;
  const eventDate = s.date ? new Date(s.date + 'Z').toLocaleString([], {dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}) : '';
  return `<section class="hero"><div><p class="eyebrow">${esc([s.sport, state.kind === 'tournament' ? 'Tournament' : 'Player auction'].filter(Boolean).join(' · '))}</p><div class="hero-brand">${s.logo ? `<img class="hero-logo" alt="Tournament logo" src="${esc(s.logo)}">` : ''}<h1>${esc(s.name)}</h1></div><p>${esc([s.presenter && 'Presented by ' + s.presenter, eventDate, s.place].filter(Boolean).join(' · '))}</p></div></section>`;
}

function auctionBanner() {
  if (state.locked) {
    const text = state.completed
      ? 'This auction is finished and now read-only. You can still view everything and export results.'
      : 'This auction’s time window has ended and it is now read-only. You can still view everything and export results.';
    return `<section class="panel" role="status"><div class="panel-body"><strong>${state.completed ? 'Auction finished' : 'Auction closed'}</strong><p class="muted small">${esc(text)} To run a new auction, please contact the admin.</p></div></section><br>`;
  }
  if (!host()) return '';
  const closes = state.expiresAt ? `<span class="small muted">Auction window closes ${esc(new Date(state.expiresAt).toLocaleString())}.</span>` : '';
  return `<div class="actions" style="margin-bottom:16px">${!state.activePlayer ? btn('Start auction','startAuctionIntro','primary') : ''}${btn('Finish auction','finish','rose','',!!state.activePlayer)}${closes}${state.activePlayer ? '<span class="small muted">Close the live lot to finish.</span>' : ''}</div>`;
}

function introduction() {
  const teams = state.teams.map(team => {
    const captain = playerFor(team.captain);
    return `<article class="auction-intro-team panel">
      ${captain ? avatar(captain, true) : teamMark(team)}
      <h2>${esc(team.name)}</h2>
      <p class="muted">${captain ? `${esc(captain.name)} (C)` : 'Captain to be assigned'}</p>
    </article>`;
  }).join('');
  return `<section class="auction-intro">
    <header><h1>${esc(state.settings.name)}</h1><p class="muted">Auction starts in</p>
      <div id="auction-countdown" class="auction-countdown" role="timer">${Math.max(1, Math.ceil((introEndsAt - Date.now()) / 1000))}</div>
    </header>
    <div class="auction-intro-teams">${teams}</div>
    ${btn('Open Player Pool now', 'finishAuctionIntro', 'subtle')}
  </section>`;
}

function clearAuctionIntro() {
  clearInterval(introTimer);
  introEndsAt = 0;
}

function finishAuctionIntro() {
  clearAuctionIntro();
  navigate('Player Pool');
}

function startAuctionIntro() {
  if (!host() || introEndsAt || state.activePlayer || state.kind === 'tournament') return;
  introEndsAt = Date.now() + 10000;
  render();
  window.scrollTo(0, 0);
  introTimer = setInterval(() => {
    const seconds = Math.ceil((introEndsAt - Date.now()) / 1000);
    if (seconds < 1) { finishAuctionIntro(); return; }
    const display = $('auction-countdown');
    if (display && display.textContent !== String(seconds)) display.textContent = seconds;
  }, 125);
}

function dashboard() {
  const sold = state.players.filter(player => player.status === 'Sold' && !player.preassignedCaptain);
  const stats = [
    ['◈', 'Teams', `${state.teams.length} / ${state.settings.teamCount}`],
    ['♙', 'Player pool', `${state.players.length} / ${state.settings.playerCount}`],
    ['✓', 'Players sold', sold.length],
    ['◇', 'Total spent', money(sold.reduce((sum,p) => sum+p.soldFor,0))]
  ];
  const statHtml = stats.map(([icon,label,value]) => `<div class="stat"><span class="stat-icon" aria-hidden="true">${icon}</span><div><strong>${value}</strong><span class="small muted">${label}</span></div></div>`).join('');
  return hero()+auctionBanner()+`<div class="stat-grid">${statHtml}</div><div class="workspace"><div class="stack">${lotPanel()}${activity()}</div><div class="stack">${panel('Team budgets', budgetRows(),badge(''+state.teams.length+' teams'))}${queue()}</div></div>`;
}

// Amount control + team buttons (host) or one big button (team). Used by the dashboard and the big stage.
function biddingBudget(team) {
  if (team.biddingBudget) return team.biddingBudget;
  const remainingBudget = state.settings.budget - spent(team);
  const remainingPlayers = Math.max(0, state.settings.rosterSize - roster(team).length);
  const playersAfterWin = Math.max(0, remainingPlayers - 1);
  const reserve = playersAfterWin * state.settings.basePrice;
  return { remainingBudget, remainingPlayers, playersAfterWin, reserve,
    maxBid: remainingPlayers ? Math.max(0, remainingBudget - reserve) : 0 };
}

function remainingTeamText(team) {
  const { remainingBudget, remainingPlayers } = biddingBudget(team);
  return `${money(remainingBudget)} left · ${remainingPlayers} ${remainingPlayers === 1 ? 'player' : 'players'} to buy`;
}

function bidLimitText(team) {
  const { maxBid, reserve, playersAfterWin } = biddingBudget(team);
  return reserve ? `Max bid ${money(maxBid)} · ${money(reserve)} reserved for ${playersAfterWin} more ${playersAfterWin === 1 ? 'player' : 'players'}`
    : `Max bid ${money(maxBid)}`;
}

function bidControls(player) {
  const top = state.currentBid;
  const min = bidMin();
  const inc = state.settings.increment;
  const canBid = !state.locked && (host() || state.role === 'team');
  const leading = state.role === 'team' && top?.teamId === state.teamId;
  const end = !host() ? '' : `<div class="actions close-actions">${btn('Mark sold','sold','green',player.id,!top)}${btn('Hold player','hold','gold',player.id)}${btn('Mark unsold','unsold','rose',player.id,!!top)}</div>`;
  if (!canBid) return { form: '', end };
  // One amount control (starts at the next valid bid) plus quick jumps in multiples of the increment.
  const amountBox = `<div class="amount-box"><div class="amount-head"><span>Next bid</span><span class="small muted">${top ? `Minimum ${money(min)} (current ${money(top.amount)} + ${inc.toLocaleString('en')})` : `Opening price ${money(min)}`}</span></div>
    <div class="stepper"><button type="button" class="btn" data-action="amountDown" aria-label="Lower bid by ${inc}">−</button>
    <input id="bid-amount" name="amount" type="number" step="1" min="${min}" max="1000000000" value="${min}" required aria-label="Bid amount">
    <button type="button" class="btn" data-action="amountUp" aria-label="Raise bid by ${inc}">+</button></div>
    <div class="chips"><span class="small muted">Jump by</span>${[1,2,5,10].map(m => btn('+' + (inc*m).toLocaleString('en'), 'amountAdd', 'tiny', String(inc*m))).join('')}${btn('Reset','amountReset','tiny subtle')}</div><p class="small muted" id="bid-limit" role="status"></p></div>`;
  if (host()) {
    // Step 1: pick the bidding team. Step 2: set the amount. Step 3: press the bid button, which names the chosen team.
    const chosen = chosenTeam();
    const teamBids = state.teams.length ? state.teams.map(team => {
      const isLeader = top?.teamId === team.id;
      const { remainingPlayers, maxBid, remainingBudget, reserve } = biddingBudget(team);
      const full = !remainingPlayers;
      const limited = maxBid < min || remainingBudget < reserve;
      const picked = chosen === team.id;
      const note = picked ? 'Selected to bid' : isLeader ? 'Leading' : full ? 'Roster full' : limited ? `Cannot bid · ${bidLimitText(team)}` : bidLimitText(team);
      return `<button type="button" class="team-bid${picked ? ' picked' : ''}${isLeader ? ' leader' : ''}" data-action="pickTeam" data-id="${esc(team.id)}" data-note="${esc(note)}" aria-pressed="${picked}" style="--team:${esc(team.color)}" ${isLeader || full || limited ? 'disabled' : ''}>${teamMark(team)}<span class="grow"><strong>${esc(team.name)}</strong><small>${remainingTeamText(team)}</small><small data-team-bid-note>${note}</small></span></button>`;
    }).join('') : empty('Add teams to start bidding.');
    const submit = `<button class="btn primary big-bid" id="bid-submit" data-team="${esc(chosen ?? '')}" ${chosen ? '' : 'disabled'}>${chosen ? `Place bid <span data-bid-label>${money(min)}</span> for ${esc(teamFor(chosen).name)}` : 'Pick the bidding team first'}</button>`;
    return { form: `<form id="bid-form" class="bid-panel"><div class="bid-teams-title">1. Who is bidding?</div><div class="team-bids">${teamBids}</div>${amountBox}${submit}</form>`, end };
  }
  const own = teamFor(state.teamId);
  const info = own ? `<div class="small muted">${esc(own.name)} · ${remainingTeamText(own)}</div>` : '';
  return { form: `<form id="bid-form" class="bid-panel">${info}${amountBox}<button class="btn primary big-bid" id="bid-submit" data-team="${esc(state.teamId)}" ${leading ? 'disabled' : ''}>${leading ? 'You’re leading' : `${top ? 'Raise to' : 'Bid'} <span data-bid-label>${money(min)}</span>`}</button></form>`, end };
}

function playerIntroduction(player) {
  const details = [['Place', player.place], ['Club', player.club],
    ['Batting style', player.battingStyle], ['Bowling style', player.bowlingStyle]]
    .filter(([, value]) => value);
  return `<section class="lot-introduction">
    <div class="lot-intro-photo">${stagePhoto(player)}</div>
    <div class="lot-intro-details">
      <p class="eyebrow">Introducing player</p>
      <h1>${esc(player.name)}</h1>
      ${player.icon ? badge('★ Icon player','icon') : ''}
      ${details.length ? `<dl>${details.map(([label, value]) =>
        `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : ''}
      <p class="muted">Opening price · ${money(base(player))}</p>
      ${host() && !watching ? `<div class="actions">${btn('Start bidding','startBidding','primary',player.id)}
        ${btn('Back to Player Pool','cancelIntroduction','subtle',player.id)}</div>`
        : '<p role="status" class="muted">Bidding will open shortly.</p>'}
    </div>
  </section>`;
}

function lotPanel() {
  const player = playerFor(state.activePlayer);
  if (!player) return panel('Bidding window', empty('No player is live.') + (host() && state.players.length === 0 ? btn('Add players','addPlayer','primary') : ''),badge('Waiting'));
  if (state.introducingPlayer && !state.locked) return playerIntroduction(player);
  const top = state.currentBid;
  const { form, end } = bidControls(player);
  return panel('Bidding window',
    `<div class="lot">${avatar(player,true)}<div><div class="actions">${player.icon ? badge('★ Icon player','icon') : ''}${badge('Base: '+money(base(player)))}</div>
    <h3>${esc(player.name)}</h3><p class="muted">${esc(playerSub(player))}</p></div></div>
    <div class="bid-box"><div><div class="small muted">${top ? 'Current bid' : 'Opening price'}</div><div class="money">${money(top?.amount ?? base(player))}</div></div>
    <div class="small muted">${top ? 'Leading team' : 'No bids yet'}<br><strong>${esc(teamFor(top?.teamId)?.name ?? '')}</strong></div></div>${form}${end}`,
    `${badge('Live lot','live')}${watching ? '' : btn('Big screen','openStage','tiny subtle')}`);
}

const stagePhoto = (p) => p.photo
  ? `<img class="stage-photo" alt="" src="${esc(p.photo)}">`
  : `<span class="stage-photo" aria-hidden="true">${esc(initial(p.name))}</span>`;

function stageLeader() {
  const leader = state.currentBid ? teamFor(state.currentBid.teamId) : null;
  return leader
    ? `<div class="stage-leader">${teamMark(leader)}<div><small>Leading team</small><strong>${esc(leader.name)}</strong><small>${remainingTeamText(leader)}</small></div></div>`
    : '<div class="stage-wait">Waiting for the first bid…</div>';
}

// While the host has a team selected, the top of the stage previews that bid until it is placed.
function paintDraft() {
  const amount = $('stage-amount');
  if (!amount || !host()) return;
  const stage = amount.closest('.stage');
  const label = $('stage-label');
  const slot = $('stage-leader-slot');
  const team = teamFor(chosenTeam());
  const top = state.currentBid;
  if (!team) {
    stage.classList.remove('drafting');
    stage.style.setProperty('--team', teamFor(top?.teamId)?.color ?? '#8b5cf6');
    label.textContent = top ? 'Current bid' : 'Opening price';
    amount.textContent = money(top?.amount ?? base(playerFor(state.activePlayer)));
    slot.innerHTML = stageLeader();
    return;
  }
  stage.classList.add('drafting');
  stage.style.setProperty('--team', team.color);
  label.textContent = `New bid · not placed yet${top ? ` · current ${money(top.amount)}` : ''}`;
  amount.textContent = money(Number($('bid-amount')?.value) || bidMin());
  slot.innerHTML = `<div class="stage-leader draft">${teamMark(team)}<div><small>Bidding now · press Place bid</small><strong>${esc(team.name)}</strong></div></div>`;
}

// Full-screen view while a lot is live: only the player and the bidding.
function stageView() {
  const player = playerFor(state.activePlayer);
  const top = state.currentBid;
  const leader = top ? teamFor(top.teamId) : null;
  const s = state.settings;
  const { form, end } = bidControls(player);
  const history = state.bids.slice(0, 8).map(bid => {
    const team = teamFor(bid.teamId);
    return `<span class="bid-chip" style="--team:${esc(team?.color ?? '#8b5cf6')}"><i></i>${esc(team?.name ?? '')} · ${money(bid.amount)}</span>`;
  }).join('');
  const canExit = page !== 'Display';
  return `<section class="stage" style="--team:${esc(leader?.color ?? '#8b5cf6')}">
    <header class="stage-top"><div class="stage-brand">${s.logo ? `<img class="stage-logo" alt="" src="${esc(s.logo)}">` : ''}<div><strong>${esc(s.name)}</strong><small>${esc([s.sport,'Player auction'].filter(Boolean).join(' · '))}</small></div></div>
      <div class="actions">${badge('Live lot','live')}${canExit ? btn('Dashboard','exitStage','subtle') : ''}</div></header>
    <div class="stage-main">
      <div class="stage-lot">${stagePhoto(player)}</div>
      <div class="stage-info">
        <div class="actions">${player.icon ? badge('★ Icon player','icon') : ''}${badge('Base: '+money(base(player)))}</div>
        <h1>${esc(player.name)}</h1>
        <p class="stage-sub">${esc(playerSub(player))}</p>
        <div class="stage-label" id="stage-label">${top ? 'Current bid' : 'Opening price'}</div>
        <div class="stage-amount" id="stage-amount">${money(top?.amount ?? base(player))}</div>
        <div id="stage-leader-slot">${stageLeader()}</div>
        ${history ? `<div class="stage-history">${history}</div>` : ''}
      </div>
    </div>
    ${form || end ? `<footer class="stage-controls">${form}${end}</footer>` : ''}
  </section>`;
}

// Shown for a few seconds to everyone but the host when a player is sold.
function celebrationView() {
  const result = celebrate.result;
  const player = playerFor(result.playerId);
  const team = teamFor(result.teamId);
  return `<section class="stage celebrate" style="--team:${esc(team?.color ?? '#a685ff')}">
    <div class="sold-burst">SOLD!</div>
    <div class="celebrate-player">${stagePhoto(player)}<div><h1>${esc(player.name)}</h1><p class="stage-sub">${esc(playerSub(player))}</p></div></div>
    <div class="stage-leader">${team ? teamMark(team) : ''}<div><small>Sold to</small><strong>${esc(team?.name ?? '')}</strong></div></div>
    <div class="stage-amount">${money(result.amount)}</div>
    ${page === 'Display' ? '' : `<div class="actions">${btn('Continue','skipCelebration','primary')}</div>`}
  </section>`;
}

function bidMin() {
  const player = playerFor(state.activePlayer);
  return state.currentBid ? state.currentBid.amount + state.settings.increment : base(player);
}
function updateBidLabels() {
  const input = $('bid-amount');
  if (!input) return;
  const text = `${state.settings.currency} ${(Number(input.value) || 0).toLocaleString('en')}`;
  document.querySelectorAll('[data-bid-label]').forEach(label => label.textContent = text);
  const submit = $('bid-submit');
  const team = teamFor(submit?.dataset.team);
  if (team) {
    const { remainingPlayers, maxBid, remainingBudget, reserve } = biddingBudget(team);
    const unavailable = !remainingPlayers || remainingBudget < reserve || maxBid < bidMin() || Number(input.value) > maxBid;
    const leading = state.currentBid?.teamId === team.id;
    submit.disabled = leading || unavailable;
    const limit = $('bid-limit');
    if (limit) limit.innerHTML = !remainingPlayers ? 'Cannot bid: roster full.'
      : `${unavailable && !leading ? 'Cannot bid: ' : ''}${bidLimitText(team)}`;
  } else {
    const limit = $('bid-limit');
    if (limit) limit.textContent = '';
  }
  paintDraft();
}
function setBid(value) {
  const input = $('bid-amount');
  if (!input) return;
  const min = bidMin();
  input.value = Math.min(1_000_000_000, Math.max(min, Math.round(value ?? min)));
  updateBidLabels();
}
function stepBid(delta) {
  const input = $('bid-amount');
  if (input) setBid((Number(input.value) || bidMin()) + delta);
}

function budgetRows() {
  if (!state.teams.length) return empty('No teams registered.') + (host() ? btn('Add team with players','addSquad','primary') + btn('Add a team','addTeam','subtle') : '');
  const budget = state.settings.budget;
  return `<div class="team-list">${state.teams.map(team => {
    const used = spent(team);
    const reserved = state.currentBid?.teamId === team.id ? state.currentBid.amount : 0;
    return `<div class="team-row" style="--team:${esc(team.color)}"><div class="team-top"><div class="team-title">${teamMark(team)}<strong>${esc(team.name)}</strong></div><span class="small muted">${roster(team).length}/${state.settings.rosterSize}</span></div><div class="progress" role="progressbar" aria-label="Budget spent" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(used/budget*100)}"><span style="width:${used/budget*100}%"></span></div><div class="team-money"><span>Spent ${money(used)}</span><strong>${remainingTeamText(team)}</strong></div>${reserved ? `<span class="small muted">${money(reserved)} committed in current bid</span>` : ''}</div>`;
  }).join('')}</div>`;
}

function queue() {
  const next = state.players.filter(player => player.id !== state.activePlayer && player.status !== 'Sold').slice(0,6);
  return panel('Player queue', next.length ? `<div class="queue">${next.map(player => `<div class="queue-line">${avatar(player)}<div class="grow"><strong>${esc(player.name)}</strong><small>${esc(player.club || player.status)}</small></div>${player.status !== 'Available' ? badge(player.status) : ''}${host() ? btn('Open lot','start','tiny',player.id,!!state.activePlayer) : ''}</div>`).join('')}</div>` : empty('The queue is empty.'), host() ? btn('Manage','pool','tiny') : '');
}

function activity() {
  const bids = state.bids;
  return panel('Bid activity', bids.length ? `<div class="queue">${bids.map(bid => {
    const team = teamFor(bid.teamId);
    return `<div class="queue-line">${teamMark(team)}<div class="grow"><strong>${esc(team.name)}</strong><small>${esc(new Date(bid.at).toLocaleTimeString())}</small></div><strong>${money(bid.amount)}</strong></div>`;
  }).join('')}</div>` : empty('Bids will appear here as teams place them.'));
}

function heading(title, description, action='') {
  return `<div class="heading"><div><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
}

const styles = (p) => [p.battingStyle, p.bowlingStyle].filter(Boolean).join(' · ');
const playerSub = (p) => [p.club, p.place, p.battingStyle, p.bowlingStyle].filter(Boolean).join(' · ');

function playerCards() {
  const list = state.players.filter(p => (!poolStatus || playerStatus(p) === poolStatus) &&
    [p.name,p.club,p.place,p.battingStyle,p.bowlingStyle].join(' ').toLowerCase().includes(filter.toLowerCase()));
  if (!list.length) return empty('No players match this view.');
  return `<section class="panel table-wrap"><table class="player-grid"><colgroup><col class="c-n"><col class="c-player"><col class="c-club"><col class="c-style"><col class="c-phone"><col class="c-status"><col class="c-sold"><col class="c-act"></colgroup><thead><tr><th>#</th><th>Player</th><th>Club / place</th><th>Style</th><th>Phone</th><th>Status</th><th>Sold to</th><th></th></tr></thead><tbody>${list.map((p, i) => {
    const meta = [p.club, p.place].filter(Boolean).join(' · ') || '—';
    const status = playerStatus(p);
    const phone = p.phone ? `<a href="tel:${esc(p.phone.replace(/[^0-9+]/g,''))}">${esc(p.phone)}</a>` : '—';
    const team = p.soldTo ? teamFor(p.soldTo) : null;
    const isCap = !!(p.isCaptain || (team && team.captain === p.id));
    const sold = p.soldTo ? `${esc(team?.name)} · ${p.assigned ? 'Icon' : isCap && !p.soldFor ? 'CAPTAIN' : money(p.soldFor)}` : '—';
    const actions = host() ? `${btn('Edit','editPlayer','tiny',p.id,p.status === 'Sold' || p.id === state.activePlayer)}${btn('Open lot','start','tiny primary',p.id,p.status === 'Sold' || !!state.activePlayer)}${(p.status !== 'Available' || state.results.some(x=>x.playerId===p.id)) && p.id !== state.activePlayer ? btn('Make unbid','resetPlayer','tiny gold',p.id) : ''}${p.id !== state.activePlayer ? btn('Delete','removePlayer','tiny rose',p.id) : ''}` : '';
    return `<tr><td class="muted">${i + 1}</td><td><div class="player-cell">${avatar(p)}<strong title="${esc(p.name)}">${esc(p.name)}</strong>${p.icon ? badge('★','icon') : isCap ? badge('CAPTAIN','Held') : ''}</div></td><td title="${esc(meta)}">${esc(meta)}</td><td class="small" title="${esc(styles(p))}">${esc(styles(p)) || '—'}</td><td class="small">${phone}</td><td>${badge(status, status === 'Live' ? 'live' : status)}</td><td class="small" title="${sold.replace(/<[^>]*>/g,'')}">${sold}</td><td><div class="actions">${actions}</div></td></tr>`;
  }).join('')}</tbody></table></section>`;
}
function registrationPanel() {
  const reg = state.registration;
  if (!host() || !reg || state.features?.registration === false) return '';
  const open = reg.open && !reg.status;
  const note = reg.status ?? 'Players who use the link are added to this list automatically. Registration stays open while bidding runs and closes by itself when the player limit is reached.';
  return `<div style="margin-bottom:16px">${panel('Player registration',
    `<p class="muted small">${esc(note)}</p><div class="actions">${btn('Copy registration link','copyRegister','primary')}${btn(reg.open ? 'Close registration' : 'Open registration','toggleRegistration','subtle')}<span class="small muted">${reg.count} registered through the link</span></div>`,
    badge(open ? 'Open' : 'Closed', open ? 'live' : 'Held'))}</div>`;
}

function players() {
  const icons = state.players.filter(p => p.icon).length;
  return registrationPanel() + heading('Player Pool', `${state.players.length}/${state.settings.playerCount} players · ${icons}/${state.settings.iconCount} icon players`,`<div class="actions">${btn('Player list (PDF)','exportPlayersPdf','subtle','',!state.players.length)}${host() ? `${btn('Shuffle','shuffle','subtle', '', state.players.length < 2)}${btn('Add player','addPlayer','primary')}` : ''}</div>`) +
    `<div class="filters"><input id="player-filter" class="search" type="search" aria-label="Search players" placeholder="Search by name, club or style" value="${esc(filter)}"><label class="control"><select id="pool-status" class="filter-select" aria-label="Player status"><option value="">All statuses</option>${['Available','Live','Held','Unsold','Sold'].map(s=>`<option ${s===poolStatus?'selected':''}>${s}</option>`).join('')}</select></label></div><div id="player-cards">${playerCards()}</div>`;
}

const topBuy = (team) => roster(team).reduce((best, p) => p.soldFor > 0 && (!best || p.soldFor > best.soldFor) ? p : best, null);

function teams() {
  const s = state.settings;
  const sold = state.players.filter(p => p.status === 'Sold' && p.soldTo);
  const tour = state.kind === 'tournament';
  const summary = state.teams.length ? `<section class="panel table-wrap team-summary"><table><thead><tr><th>Team</th><th>Players</th>${tour ? '' : '<th>Icons</th><th>Spent</th><th>Left</th><th>Top buy</th>'}<th></th></tr></thead><tbody>${state.teams.map(team => {
    const squad = roster(team), best = topBuy(team);
    return `<tr><td><div class="team-title">${teamMark(team)}<strong>${esc(team.name)}</strong></div></td><td>${tour ? squad.length : `${squad.length}/${s.rosterSize}`}</td>${tour ? '' : `<td>${squad.filter(p=>p.icon).length}/${s.iconLimit}</td><td>${money(spent(team))}</td><td>${money(s.budget-spent(team))}</td><td>${best ? `${esc(best.name)} · ${money(best.soldFor)}` : '—'}</td>`}<td>${btn('Squad poster','squadPoster','tiny',team.id,!squad.length)}</td></tr>`;
  }).join('')}</tbody></table></section>` : '';
  const hostActions = !host() ? '' : tour
    ? btn('Add team with players','addSquad','primary') + btn('Add team','addTeam','subtle')
    : (state.features?.registration !== false ? btn('Copy player registration link','copyRegister','subtle') : '') + btn('Add team with players','addSquad','subtle') + btn('Add team','addTeam','primary');
  const actions = `<div class="actions">${sold.length ? btn('Download Excel','exportTeamsXlsx','subtle') + btn('Download PDF','exportTeamsPdf','subtle') + btn('Download CSV','exportTeams','subtle') : ''}${hostActions}</div>`;
  return (tour ? registrationPanel() : '') + heading('Teams', tour ? `${state.teams.length} team${state.teams.length === 1 ? '' : 's'} · ${sold.length} players` : `${state.teams.length}/${s.teamCount} registered · ${money(s.budget)} per team · ${sold.length} players sold`, actions) + summary +
    `<div class="squads">${state.teams.map(team => {
      const squad = squadOf(team);
      const used = spent(team);
      return `<article class="panel squad-card" style="--team:${esc(team.color)}">
        <div class="squad-head">${teamMark(team)}<div class="grow"><h2>${esc(team.name)}</h2><p class="muted small">${tour ? `${squad.length} players` : `${squad.length}/${s.rosterSize} players · ${squad.filter(p=>p.icon).length}/${s.iconLimit} icons`}</p></div>${tour ? '' : `<div class="squad-left"><strong>${money(s.budget-used)}</strong><small>left</small></div>`}</div>
        ${tour ? '' : `<div class="progress" role="progressbar" aria-label="Budget spent" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(used/s.budget*100)}"><span style="width:${Math.min(100,used/s.budget*100)}%"></span></div>`}
        <div class="squad">${squad.length ? squad.map(p=>`<div class="squad-row">${avatar(p)}<div class="grow"><strong>${esc(p.name)}${rolePill(p, team)}</strong><small>${esc(styles(p))}</small></div><span class="price">${p.assigned ? 'Icon' : p.soldFor > 0 || (p.status === 'Sold' && p.icon) ? money(p.soldFor) : ''}</span>${squadActions(p, team)}</div>`).join('') : empty('No players acquired yet.')}</div>
        <div class="actions close-actions">${btn('Squad poster','squadPoster','tiny primary',team.id,!squad.length)}${TEAM_ANNOUNCEMENTS[team.name] ? btn('Team announcement','teamPoster','tiny primary',team.id) : ''}${host()?`${tour ? '' : btn('Set icon','setIcon','tiny primary',team.id,!canSetIcon(team))}${btn('Edit','editTeam','tiny',team.id)}${tour ? '' : btn('Copy bidding link','copyTeam','tiny',team.id)}${btn('Remove','removeTeam','tiny',team.id,!tour && !!squad.length)}`:''}</div></article>`;
    }).join('') || empty('No teams registered.')}</div>`;
}

function results() {
  const rows = state.results.map((row, index) => ({ ...row, index })).reverse();
  const hasSale = rows.some(row => row.status === 'Sold');
  return heading('Results','Completed and held lots, newest first.',`<div class="actions">${hasSale ? btn('Top buy poster','topPoster','subtle') : ''}${btn('Export CSV','export','subtle')}</div>`)+
   `<section class="panel table-wrap">${rows.length ? `<table><thead><tr><th>Player</th><th>Status</th><th>Team</th><th>Amount</th><th>Time</th><th></th></tr></thead><tbody>${rows.map(row=>`<tr><td>${esc(playerFor(row.playerId)?.name)}</td><td>${badge(row.status)}</td><td>${esc(teamFor(row.teamId)?.name ?? '—')}</td><td>${row.status === 'Sold' ? money(row.amount) : '—'}</td><td>${esc(new Date(row.at).toLocaleString())}</td><td>${row.status === 'Sold' ? btn('Poster','resultPoster','tiny',String(row.index)) : ''}</td></tr>`).join('')}</tbody></table>`:empty('No lots have been closed.')}</section>`;
}

// ---- Score Board: matches between this auction's teams. Scoring itself happens on /score. ----------
let matchList = null;
let matchJson = '';
const isHostRole = () => state?.role === 'host';
function scoreLink(m, withKey) {
  const url = new URL('/score', location.origin);
  url.searchParams.set('room', id);
  url.searchParams.set('match', m.id);
  if (withKey && m.scorerKey) url.hash = 'scorer=' + m.scorerKey;
  return url.href;
}
let pointsList = null;
async function loadMatches() {
  if (!id || !state || state.features?.scorecard === false) return;
  try {
    const [next, points] = await Promise.all([request('/api/score/' + id), request('/api/score/' + id + '/table')]);
    const json = JSON.stringify([next, points]);
    if (json === matchJson) return;
    matchJson = json;
    matchList = next;
    pointsList = points;
    const typing = content.contains(document.activeElement) && document.activeElement.matches('input,select');
    if (page === 'Score Board' && !dialog.open && !typing) render();
  } catch { /* the list is retried on the next tick */ }
}
function matchCard(m) {
  const scores = m.scores.map(s => `<div class="match-line"><span>${esc(s.team)}${s.superOver ? ' · Super Over ' + s.superOver : ''}</span><strong>${s.runs}/${s.wickets}</strong><small class="muted">${esc(s.overs)} ov</small></div>`).join('');
  const remove = m.managedTournament ? '' : m.fixture
    ? ['Pending', 'Upcoming'].includes(m.status) ? btn('Delete fixture','deleteMatch','tiny rose',m.id) : ''
    : btn('Delete','deleteMatch','tiny rose',m.id);
  const actions = isHostRole()
    ? `${m.status === 'Pending' ? '' : btn(m.status === 'Upcoming' ? 'Start match' : m.status === 'Finished' ? 'Open' : 'Continue scoring','openMatch','tiny primary',m.id)}${m.status === 'Pending' ? '' : btn('Copy scorer link','copyScorer','tiny',m.id)}${btn('Copy live link','copyLive','tiny',m.id)}${state.features?.youtube !== false ? btn('Overlay designs','openThemes','tiny',m.id)+btn('Copy designs link','copyThemes','tiny',m.id) : ''}${remove}`
    : `${btn('Watch live','openMatch','tiny primary',m.id)}${btn('Copy live link','copyLive','tiny',m.id)}`;
  return `<article class="panel match-card"><div class="panel-body">
    <div class="match-versus">${m.teams.map((team, index) => {
      const accent = /^#[0-9a-f]{6}$/i.test(team.color) ? team.color : ['#a78bfa', '#38bdf8'][index];
      return `<strong class="match-side" style="--match-team:${accent}">${esc(team.name)}</strong>`;
    }).join('<span class="match-vs">VS</span>')}</div>
    <div class="match-head"><div class="match-meta">
      ${m.fixtureNumber ? `<strong class="match-number">Match ${m.fixtureNumber}</strong>` : ''}
      <span class="small muted">${esc(m.fixtureNumber ? m.title.replace(/^Match \d+\s*·\s*/, '') : m.title)} · ${m.overs == null ? 'Overs to be set' : m.overs + ' overs'}</span>
    </div>${badge(m.status)}</div>
    ${scores}${m.pendingReason ? `<p class="small muted">${esc(m.pendingReason)}</p>` : ''}${m.result ? `<p class="match-result">${esc(m.result)}</p>` : ''}${m.potm ? `<p class="small">★ Player of the match: <strong>${esc(m.potm)}</strong></p>` : ''}
    <div class="actions close-actions">${actions}</div></div></article>`;
}
// Points table in the style of a league table: P W L (T) NR Pts NRR.
function pointsTable(rows) {
  if (!rows || !rows.length) return '';
  const showTies = rows.some(row => row.T > 0);
  const head = `<tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>L</th>${showTies ? '<th>T</th>' : ''}<th>NR</th><th>Pts</th><th>NRR</th></tr>`;
  const body = rows.map((row, i) => `<tr><td>${i + 1}</td><td><span style="display:flex;gap:8px;align-items:center">${teamMark(row)}<strong>${esc(row.name)}</strong></span></td><td>${row.P}</td><td>${row.W}</td><td>${row.L}</td>${showTies ? `<td>${row.T}</td>` : ''}<td>${row.NR}</td><td><strong>${row.Pts}</strong></td><td>${row.NRR > 0 ? '+' : ''}${row.NRR.toFixed(3)}</td></tr>`).join('');
  return heading('Points table', 'Win 2 points, tie or no result 1 point. Ranked by points, then net run rate.') +
    `<section class="panel table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></section><br>`;
}
let fixturePlan = null;
let fixtureConfig = null;

function fixtureForm() {
  const teams = state.teams;
  if (teams.length < 2) return;
  const format = fixtureConfig?.format ?? 'league';
  const grouping = fixtureConfig?.grouping ?? 'shared';
  const assignments = teams.map((team, i) =>
    `<label class="control">${esc(team.name)}<input name="pool-${esc(team.id)}" maxlength="24" value="${esc(fixtureConfig?.assignments[team.id] ?? (i % 2 ? 'Pool B' : 'Pool A'))}"></label>`).join('');
  openForm('Prepare fixtures', 'fixtures', `
    <label class="control">Format<select name="format"><option value="league" ${format === 'league' ? 'selected' : ''}>League</option><option value="knockout" ${format === 'knockout' ? 'selected' : ''}>Knockout</option></select></label>
    <label class="control">Pools<select name="grouping"><option value="shared" ${grouping === 'shared' ? 'selected' : ''}>One shared pool</option><option value="separate" ${grouping === 'separate' ? 'selected' : ''}>Separate pools</option></select></label>
    <fieldset class="wide" id="fixture-pools" ${grouping === 'shared' ? 'hidden disabled' : ''}>
      <legend>Team pools</legend><div class="form-grid">${assignments}</div>
    </fieldset>`, 'Generate fixtures');
}

function previewFixtures(data) {
  const format = data.get('format');
  const grouping = data.get('grouping');
  const assignments = Object.fromEntries(state.teams.map(team => [team.id, data.get('pool-' + team.id)?.trim()]));
  const pools = new Map();
  for (const team of state.teams) {
    const name = grouping === 'shared' ? 'All teams' : assignments[team.id];
    if (!name) throw new Error('Enter a pool name for each team.');
    const key = name.toLowerCase();
    if (!pools.has(key)) pools.set(key, { name, teams: [] });
    pools.get(key).teams.push({ id: team.id, name: team.name });
  }
  if (grouping === 'separate' && pools.size < 2) throw new Error('Enter at least two different pool names.');
  for (const pool of pools.values()) {
    if (pool.teams.length < 2) throw new Error(`${pool.name} needs at least two teams.`);
  }
  fixtureConfig = { format, grouping, assignments: grouping === 'shared' ? fixtureConfig?.assignments ?? {} : assignments };
  fixturePlan = generateFixtures(format, [...pools.values()]);
  dialog.innerHTML = `<header class="panel-head"><h2>${format === 'league' ? 'League fixtures' : 'Knockout fixtures'}</h2>${btn('Close','close','tiny')}</header>
    <div class="dialog-content stack">
      <div class="actions">${btn('Edit setup','fixtures','subtle')}${btn('Download CSV','downloadFixtures')}</div>
      <form id="fixture-matches-form" class="actions">
        <p class="small muted wide" role="status" data-action-status hidden></p>
        <button class="btn primary">Create matches</button>
      </form>
      <div class="table-wrap"><table><thead><tr><th>Match</th><th>Pool</th><th>Round</th><th>Team A</th><th>Team B</th></tr></thead><tbody>${fixturePlan.map(row =>
        `<tr><td><strong class="match-number">${row.number}</strong></td><td>${esc(row.pool)}</td><td>${esc(row.round)}</td><td>${esc(row.home.name)}</td><td>${esc(row.away.name)}</td></tr>`).join('')}</tbody></table></div>
    </div>`;
}

async function createFixtureMatches() {
  const fixtures = fixturePlan.map(row => ({
    title: `Match ${row.number} · ${row.pool} · ${row.round}`,
    slots: [row.home, row.away].map(side => side.id ? { teamId: side.id } : { winnerOf: side.winnerOf })
  }));
  const result = await request(`/api/score/${id}`, {
    method: 'POST',
    body: { fixtures }
  });
  dialog.close();
  await loadMatches();
  render();
  toast(result.created ? `${result.created} fixture matches created.` : 'These fixture matches are already in Score Board.');
}

function scoreBoard() {
  const eligible = state.teams.filter(team => roster(team).length >= 2);
  const form = isHostRole()
    ? panel('Add match manually', eligible.length >= 2
      ? `<form id="match-form" class="form-grid">
          ${field('Match title (optional)','title','','text',{max:60,wide:true})}
          <label class="control">Team A<select name="teamA">${eligible.map((t,i)=>`<option value="${esc(t.id)}" ${i===0?'selected':''}>${esc(t.name)} (${roster(t).length} players)</option>`).join('')}</select></label>
          <label class="control">Team B<select name="teamB">${eligible.map((t,i)=>`<option value="${esc(t.id)}" ${i===1?'selected':''}>${esc(t.name)} (${roster(t).length} players)</option>`).join('')}</select></label>
          ${field('Overs per innings','overs',4,'number',{required:true,min:1,max:50})}
          <button class="btn primary wide">Create match</button></form>
          <p class="muted small">Players come from each team’s squad. After creating a match, copy its scorer link and send it to whoever will keep score. They do not need a login.</p>`
      : empty('At least two teams with two or more players each are needed to create a match. Teams and squads come from the auction.'))
    : '';
  const rows = matchList === null ? '' : matchList.length ? `<div class="match-list">${matchList.map(matchCard).join('')}</div>` : empty('No matches yet.');
  const listUrl = new URL('/score',location.origin); listUrl.searchParams.set('room',id);
  return heading('Score Board','Live scores, match results and player of the match.',`<div class="actions">${isHostRole() ? btn('Prepare fixtures','fixtures','primary','',state.teams.length < 2) : ''}${btn('Tournament Management','tournament','primary')}<a class="btn subtle" href="${esc(listUrl.href)}" target="_blank" rel="noopener">Public score page</a></div>`)+pointsTable(pointsList)+form+rows;
}

const BOWLING = ['Right-arm fast','Right-arm fast-medium','Right-arm medium','Right-arm off spin','Right-arm leg spin','Left-arm fast','Left-arm medium','Left-arm orthodox','Left-arm wrist spin','Does not bowl'];
function field(label,name,value,type='text', {required=false,min,max,wide=false,list}={}) {
  const limit = type === 'number' ? `${min!=null?`min="${min}"`:''} ${max!=null?`max="${max}"`:''}` : (max != null ? `maxlength="${max}"` : '');
  return `<label class="control ${wide?'wide':''}">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${required?'required':''} ${limit} ${list?`list="${list}"`:''}></label>`;
}
function imageField(label,name,prev) {
  return `<div class="wide"><label class="control">${label}<input name="${name}" type="file" accept="image/*"></label>${prev ? `<label class="small"><input type="checkbox" name="removeImage"> Remove current image</label>` : ''}</div>`;
}

function teamRoles() {
  const teams = state.teams.map(team => {
    const squad = roster(team);
    const icons = squad.filter(player => player.icon);
    const captain = playerFor(team.captain);
    const assignCaptain = !captain && squad.length < state.settings.rosterSize && captainCandidates().length > 0;
    return `<div class="queue-line"><div class="grow"><strong>${esc(team.name)}</strong>
      <small>Icon players · ${icons.length ? icons.map(player => esc(player.name)).join(', ') : 'Unassigned'}</small>
      <small>Captain · ${captain ? esc(captain.name) + ' (C)' : 'Unassigned'}</small></div>
      <div class="actions">
        ${icons.filter(player => player.assigned).map(player => btn('Remove icon','resetPlayer','tiny',player.id)).join('')}
        ${btn('Assign icon','setIcon','tiny',team.id,!canSetIcon(team))}
        ${captain ? btn('Remove captain','clearCaptain','tiny',captain.id) : btn('Assign captain','assignCaptain','tiny',team.id,!assignCaptain)}
      </div></div>`;
  }).join('');
  return panel('Icon players and captains', '<p class="muted small">Assign players directly to a team before bidding. Each assignment uses a roster slot and costs the team nothing.</p>' +
    (teams || empty('Add teams and players before assigning roles.')));
}

function settings() {
  const s = state.settings;
  const numberField = (label,name,min,max) => field(label,name,s[name],'number',{required:true,min,max});
  return heading('Tournament Settings', state.kind === 'tournament' ? 'Set the tournament branding and team limits.' : 'Set the branding, roster limits, and auction rules.')+
    `<form id="settings-form" class="settings-form">
    ${panel('Tournament details',
      field('Tournament name','name',s.name,'text',{required:true})+field('Game or sport','sport',s.sport)+
      field('Presented by','presenter',s.presenter)+field('Venue','place',s.place)+
      field('Event date and time (venue local time)','date',s.date,'datetime-local')+
      field('Currency or points label','currency',s.currency,'text',{required:true})+
      imageField('Tournament logo','logo',s.logo)+(s.logo?`<img class="logo-preview" alt="Current tournament logo" src="${esc(s.logo)}">`:''))}
    ${state.kind === 'tournament'
      ? panel('Teams & players', numberField('Number of teams','teamCount',1,64)+numberField('Max players per team','rosterSize',1,500))
        + ['playerCount','iconCount','iconLimit','budget','basePrice','iconBasePrice','increment'].map(name => `<input type="hidden" name="${name}" value="${esc(s[name])}">`).join('')
      : `${panel('Teams & players', numberField('Number of teams','teamCount',1,64)+
      numberField('Player pool limit','playerCount',1,500)+numberField('Icon players in pool','iconCount',0,500)+
      numberField('Max players per team','rosterSize',1,500)+numberField('Max icon players per team','iconLimit',0,500))}
    ${panel('Auction pricing', numberField('Budget per team','budget',1,1e9)+numberField('Player base price','basePrice',1,1e9)+
      field('Icon player base price (optional)','iconBasePrice',s.iconBasePrice ?? '', 'number', {min:0,max:1e9}) +
      '<p class="small muted">Leave blank to use the regular base price. Enter 0 to open icon bidding at zero.</p>'+numberField('Minimum bid increment','increment',1,1e9))}`}
    <button class="btn primary">Save settings</button></form>${state.kind === 'tournament' ? '' : teamRoles()}`;
}

function renderViewer() {
  $('nav').replaceChildren();
  $('side-bottom').textContent = 'Spectator view';
  $('page-name').textContent = 'Watch auction';
  $('top-actions').innerHTML = badge(state.locked ? 'Auction closed' : 'View only');
  document.body.classList.remove('stage-on');

  const sales = [...state.results].reverse();
  const latestSale = sales.find(row => row.status === 'Sold');
  const squads = state.teams.map(team => {
    const players = squadOf(team);
    const rows = players.map(player => `<div class="squad-row">${avatar(player)}<div class="grow"><strong>${esc(player.name)}</strong><small>${esc(styles(player))}</small></div><span class="price">${player.preassignedCaptain ? 'Captain (C)' : player.assigned ? 'Icon' : money(player.soldFor)}</span></div>`).join('');
    const budget = `${money(spent(team))} spent · ${money(state.settings.budget - spent(team))} remaining`;
    return panel(esc(team.name), `<p class="small muted">${budget}</p>${rows || empty('No players acquired yet.')}`, teamMark(team));
  }).join('');

  const results = sales.map(row => `<div class="queue-line"><div class="grow"><strong>${esc(playerFor(row.playerId)?.name ?? 'Player')}</strong><small>${esc(teamFor(row.teamId)?.name ?? '')}</small></div>${badge(row.status)}<strong>${row.status === 'Sold' ? money(row.amount) : ''}</strong></div>`).join('');
  content.innerHTML = hero() + `<div class="stack">
    <div class="workspace"><div class="stack">${lotPanel()}</div><div class="stack">${activity()}</div></div>
    <h2>Team squads</h2><div class="squads">${squads || empty('No teams registered.')}</div>
    <div class="workspace"><div class="stack">${panel('Auction results', results || empty('No lots have been closed.'))}</div>
    <div class="stack">${panel('Latest sold poster', latestSale ? '<div id="viewer-poster" class="poster-wrap"></div>' : empty('The first sale poster will appear here.'))}</div></div>
  </div>`;
  if (!latestSale) {
    viewerPoster = null;
    return;
  }

  const slot = $('viewer-poster');
  const posterState = state;
  const key = JSON.stringify([latestSale, playerFor(latestSale.playerId), teamFor(latestSale.teamId), state.settings]);
  if (viewerPoster?.key !== key) {
    viewerPoster = {
      key,
      image: soldPoster(posterState, latestSale).then(canvas => canvas.toDataURL('image/png')).catch(() => null),
    };
  }
  viewerPoster.image.then(src => {
    if (!slot.isConnected) return;
    if (!src) {
      slot.textContent = 'Poster unavailable.';
      return;
    }
    const img = document.createElement('img');
    img.className = 'poster-img';
    img.alt = `Sold poster for ${posterState.players.find(player => player.id === latestSale.playerId)?.name ?? 'the latest player'}`;
    img.src = src;
    slot.append(img);
  });
}

// ---- Sponsors: upload sponsor photo + name and generate Official Sponsor posters ----------------
let sponsorDraft = { name: 'RAZZAQ AMBAR', title: 'Official Sponsor', date: '18 Dec 2026', time: '12 AM', place: 'Amerath', theme: 'royal', tournamentName: '', photo: '/images/sponsor-razzaq.png' };
function sponsorStorageKey() { return `cricksha:sponsors:${state?.id || 'default'}`; }
function loadSponsors() {
  try {
    const raw = localStorage.getItem(sponsorStorageKey());
    if (raw) return JSON.parse(raw);
  } catch {}
  return [{ id: 'razzaq-ambar', name: 'RAZZAQ AMBAR', title: 'Official Sponsor', date: '18 Dec 2026', time: '12 AM', place: 'Amerath', theme: 'royal', tournamentName: state?.settings?.name || '', photo: '/images/sponsor-razzaq.png' }];
}
function saveSponsors(list) {
  try { localStorage.setItem(sponsorStorageKey(), JSON.stringify(list)); } catch {}
}
function readSponsorForm() {
  const form = $('sponsor-form');
  if (!form) return sponsorDraft;
  const fd = new FormData(form);
  sponsorDraft = {
    name: String(fd.get('name') || '').trim() || 'RAZZAQ AMBAR',
    title: String(fd.get('title') || '').trim() || 'Official Sponsor',
    date: String(fd.get('date') || '').trim(),
    time: String(fd.get('time') || '').trim(),
    place: String(fd.get('place') || '').trim(),
    theme: String(fd.get('theme') || 'royal'),
    tournamentName: String(fd.get('tournamentName') || '').trim() || state?.settings?.name || '',
    photo: sponsorDraft.photo || ''
  };
  return sponsorDraft;
}
function sponsorsView() {
  const tourName = sponsorDraft.tournamentName || state.settings.name || '';
  const list = loadSponsors();
  const preview = sponsorDraft.photo
    ? `<img src="${esc(sponsorDraft.photo)}" alt="${esc(sponsorDraft.name)}" class="avatar" style="width:96px;height:96px;border-radius:14px;object-fit:cover;object-position:center 15%;">`
    : `<div class="avatar" style="width:96px;height:96px;border-radius:14px;display:grid;place-items:center;font-weight:800;font-size:28px;">${esc((sponsorDraft.name || 'S')[0].toUpperCase())}</div>`;
  const cards = list.length ? `<section class="card-grid" style="margin-top:16px;">${list.map(sp => `
    <article class="panel" style="display:flex;gap:14px;align-items:center;padding:14px;">
      ${sp.photo ? `<img src="${esc(sp.photo)}" alt="${esc(sp.name)}" class="avatar" style="width:68px;height:68px;border-radius:12px;object-fit:cover;object-position:center 15%;">` : `<div class="avatar" style="width:68px;height:68px;border-radius:12px;display:grid;place-items:center;font-weight:800;">${esc((sp.name||'S')[0].toUpperCase())}</div>`}
      <div style="flex:1;min-width:0;">
        <strong>${esc(sp.name)}</strong>
        <div class="small muted">${esc(sp.title || 'Official Sponsor')} · ${esc(sp.tournamentName || state.settings.name)}</div>
        <div class="actions" style="margin-top:8px;">${btn('Generate poster','sponsorPosterItem','tiny primary',sp.id)}${btn('Remove','removeSponsor','tiny',sp.id)}</div>
      </div>
    </article>`).join('')}</section>` : '';
  return heading('Sponsors', 'Upload a sponsor photo and name to generate an Official Sponsor poster with your tournament branding.') +
    `<section class="panel" style="padding:18px;">
      <form id="sponsor-form" class="form-grid" onsubmit="return false;">
        ${field('Sponsor name','name',sponsorDraft.name,'text',{required:true})}
        ${field('Sponsor title','title',sponsorDraft.title,'text')}
        ${field('Tournament name','tournamentName',tourName,'text')}
        ${field('Date','date',sponsorDraft.date,'text')}
        ${field('Time','time',sponsorDraft.time,'text')}
        ${field('Place','place',sponsorDraft.place,'text')}
        <label class="control">Poster theme
          <select name="theme">${Object.entries(SPONSOR_THEMES).map(([key, t]) => `<option value="${key}" ${sponsorDraft.theme === key ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
        </label>
        <label class="control wide">Sponsor photo
          <input id="sponsor-photo-input" type="file" accept="image/*">
        </label>
        <div class="wide" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
          ${preview}
          <div class="actions">
            ${btn('Generate Sponsor Poster','generateSponsorPoster','primary')}
            ${btn('Save to Sponsors List','saveSponsor','subtle')}
          </div>
        </div>
      </form>
    </section>` + cards;
}

function render() {
  if (!state) return;
  updatePending = false;
  content.setAttribute('aria-busy','false');
  if (watching) { renderViewer(); return; }
  if (!host() && (state.role !== 'host' ? ['Player Pool','Sponsors','Settings'] : ['Settings']).includes(page)) page = 'Live Auction';
  // A tournament has no bidding, so it opens on its teams.
  if (state.kind === 'tournament' && ['Live Auction','Display','Player Pool','Results'].includes(page)) page = 'Teams';
  if (page === 'Score Board' && state.features?.scorecard === false) page = 'Teams';
  if (introEndsAt && (!host() || state.activePlayer)) clearAuctionIntro();
  if (introEndsAt) {
    document.body.classList.add('stage-on');
    content.innerHTML = introduction();
    return;
  }
  header();
  if (state.introducingPlayer && state.activePlayer && !state.locked) {
    document.body.classList.add('stage-on');
    content.innerHTML = playerIntroduction(playerFor(state.activePlayer));
    return;
  }
  const celebrationOn = celebrating();
  const staged = celebrationOn || stageActive();
  document.body.classList.toggle('stage-on', staged);
  if (celebrationOn) { content.innerHTML = celebrationView(); return; }
  if (staged) { content.innerHTML = stageView(); updateBidLabels(); return; }
  const views = {'Live Auction':dashboard, Display:dashboard, 'Player Pool':players, Teams:teams, Results:results, 'Score Board':scoreBoard, Sponsors:sponsorsView, Settings:settings};
  content.innerHTML = views[page]();
  updateBidLabels();
}

function openForm(title, action, body, label='Save') {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<form id="modal-form" data-form="${action}"><header class="panel-head"><h2>${esc(title)}</h2>${btn('Close','close','tiny')}</header><div class="dialog-content form-grid">${body}</div><footer class="dialog-foot">${btn('Cancel','close')}<button class="btn primary">${esc(label)}</button></footer></form>`;
  dialog.showModal();
}
function playerForm(player) {
  const p = player || {};
  openForm(player ? 'Edit player' : 'Add player','player',
   `<input type="hidden" name="id" value="${esc(p.id)}">${field('Player name','name',p.name,'text',{required:true})}
    ${field('Club name','club',p.club)}
    ${field('Place','place',p.place,'text',{max:80})}
    ${field('Batting style','battingStyle',p.battingStyle,'text',{list:'batting-styles',max:60})}${field('Bowling style','bowlingStyle',p.bowlingStyle,'text',{list:'bowling-styles',max:60})}
    ${field('Contact number','phone',p.phone,'tel',{max:20})}
    <datalist id="batting-styles"><option value="Right-hand bat"><option value="Left-hand bat"></datalist>
    <datalist id="bowling-styles">${BOWLING.map(style => `<option value="${style}">`).join('')}</datalist>
    <label class="wide"><input type="checkbox" name="icon" ${p.icon?'checked':''}> Icon player</label>${imageField('Player photo','photo',p.photo)}`);
}
function iconForm(team) {
  if (!team) return;
  const list = iconCandidates().sort((a, b) => (b.icon ? 1 : 0) - (a.icon ? 1 : 0) || a.name.localeCompare(b.name));
  if (!list.length) { toast('No unsold players are available to set as an icon.', true); return; }
  const option = (p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.icon ? ' ★' : ''}${p.club || p.place ? ' - ' + esc([p.club, p.place].filter(Boolean).join(', ')) : ''}</option>`;
  openForm(`Set icon player for ${team.name}`, 'icon',
    `<input type="hidden" name="teamId" value="${esc(team.id)}"><label class="control wide">Player<select name="playerId" required><option value="">Choose a player</option>${list.map(option).join('')}</select></label><p class="wide small muted">The icon joins this team at no cost (the team budget is not used) and is listed first in the squad. Players already marked as icons are shown first.</p>`, 'Set icon');
}
function captainForm(team) {
  if (!team) return;
  const list = captainCandidates().sort((a, b) => a.name.localeCompare(b.name));
  openForm(`Assign captain for ${team.name}`, 'captain',
    `<input type="hidden" name="teamId" value="${esc(team.id)}"><label class="control wide">Player
      <select name="playerId" required><option value="">Choose a player</option>${list.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.club || p.place ? ' - ' + esc([p.club, p.place].filter(Boolean).join(', ')) : ''}</option>`).join('')}</select></label>
      <p class="wide small muted">The captain joins this team directly and is excluded from bidding.</p>`, 'Assign captain');
}
function teamForm(team) {
  openForm(team ? 'Edit team' : 'Add team','team',
    `<input type="hidden" name="id" value="${esc(team?.id)}">${field('Team name','name',team?.name,'text',{required:true})}${field('Team color','color',team?.color ?? '#8b5cf6','color')}`);
}
// Rows read from a chosen file are held here until the host presses Import.
let pendingRows = null;
const squadSummary = (teams) => `${teams.length} team${teams.length === 1 ? '' : 's'}, ${teams.reduce((n, t) => n + t.players.length, 0)} players: ${teams.map(t => `${esc(t.name)} (${t.players.length})`).join(', ')}`;
function squadForm() {
  pendingRows = null;
  openForm('Add team with players','squads',
    `<p class="wide small muted">For teams that bring their own players. Players go straight into the team's squad, with no bidding. Upload a file for one or many teams, or type one team's list.</p>
    <div class="wide"><label class="control">Excel or CSV file (Team, Player, Place, Batting style, Bowling style, Captain)<input name="file" type="file" accept=".xlsx,.csv,.txt"></label>
    <div class="actions" style="margin-top:8px">${btn('Download template','squadTemplate','tiny')}</div></div>
    <p id="squad-preview" class="wide small muted" role="status"></p>
    <p class="wide small muted">Or add one team by typing:</p>
    ${field('Team name','name','','text',{max:70})}${field('Team color','color','#8b5cf6','color')}
    <label class="control wide">Players, one per line: Name, Place, Batting style, Bowling style. Put (C) after the captain's name.<textarea name="list" rows="7" placeholder="Rohit Sharma (C), Karkala, Right-hand bat, Right-arm fast&#10;Amit Kumar, Mangalore, Left-hand bat"></textarea></label>`, 'Import players');
}
function showSquadPreview(form) {
  const preview = $('squad-preview');
  if (!preview) return;
  preview.style.color = '';
  if (!pendingRows) { preview.textContent = ''; return; }
  try {
    preview.innerHTML = `Ready to import ${squadSummary(squadsFromSheet(pendingRows, form.elements.name.value.trim()))}.`;
  } catch (error) {
    preview.style.color = '#ffadd1';
    preview.textContent = error.message;
  }
}
dialog.addEventListener('change', async (event) => {
  const input = event.target;
  const form = input.form;
  if (form?.dataset.form === 'fixtures' && input.name === 'grouping') {
    const pools = $('fixture-pools');
    pools.hidden = pools.disabled = input.value === 'shared';
    return;
  }
  if (form?.dataset.form !== 'squads') return;
  if (input.name === 'name') { showSquadPreview(form); return; }
  if (input.name !== 'file') return;
  pendingRows = null;
  if (!input.files?.[0]) { showSquadPreview(form); return; }
  $('squad-preview').textContent = 'Reading the file…';
  try {
    pendingRows = await readFileRows(input.files[0]);
    showSquadPreview(form);
  } catch (error) {
    input.value = '';
    showSquadPreview(form);
    $('squad-preview').style.color = '#ffadd1';
    $('squad-preview').textContent = error.message;
  }
});
function link(kind, team) {
  if (kind==='register') {
    const reg = new URL('/register',location.origin);
    reg.searchParams.set('room',id);
    reg.hash='key='+state.registration.token;
    return reg.href;
  }
  const url = new URL('/',location.origin);
  url.searchParams.set('room',id);
  if (kind==='display') url.searchParams.set('display','1');
  if (kind==='team') url.hash='team='+team.token;
  if (kind==='host') { url.searchParams.set('manage','1');url.hash='host='+token; }
  return url.href;
}
function sharing() {
  const rows = [...(state.registration && state.features?.registration !== false ? [['Player registration link (send to players)','copyRegister']] : []),['Spectator display','copyDisplay'],['Host recovery link (private)','copyHost'],...state.teams.map(team=>[team.name+' bidding link','copyTeam',team.id])];
  dialog.innerHTML = `<header class="panel-head"><h2>Share auction links</h2>${btn('Close','close','tiny')}</header><div class="dialog-content"><p class="muted small">Send each bidding link only to its team. Keep the host recovery link private.</p><div class="copy-list">${rows.map(([label,action,teamId])=>`<div class="copy-row"><span>${esc(label)}</span>${btn('Copy link',action,'tiny',teamId)}</div>`).join('')}</div></div>`;
  dialog.showModal();
}
async function copy(value, button) {
  if (button?.disabled) return;
  const label = button ? (button.dataset.copyLabel ??= button.textContent) : '';
  if (button) {
    clearTimeout(Number(button.dataset.copyTimer));
    button.disabled = true;
    button.textContent = 'Copying…';
  }
  try {
    await navigator.clipboard.writeText(value);
    toast('Link copied.');
    if (button) {
      button.textContent = 'Link copied';
      button.dataset.copyTimer = setTimeout(() => { button.textContent = label; }, 2300);
    }
  } catch {
    if (dialog.open) dialog.close();
    dialog.innerHTML = `<header class="panel-head"><h2>Copy auction link</h2>${btn('Close','close','tiny')}</header><div class="dialog-content"><label class="control">Select and copy the link<input id="copy-value" readonly value="${esc(value)}"></label></div>`;
    dialog.showModal();
    $('copy-value').select();
    if (button) button.textContent = label;
  } finally {
    if (button) button.disabled = false;
  }
}
const csvCell = (value) => {
  const text = String(value ?? '');
  return '"' + (/^[=+\-@\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"';
};
function downloadCsv(rows, filename) {
  const blob = new Blob(['\uFEFF',rows.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const file = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href=file;
  anchor.download=filename;
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(file),1000);
}
function exportCsv() {
  downloadCsv([['Player','Status','Team','Amount','Currency','Time (UTC)'],...state.results.map(row=>[
    playerFor(row.playerId)?.name,row.status,teamFor(row.teamId)?.name,row.amount,state.settings.currency,row.at
  ])],'auction-results.csv');
}
function exportTeams() {
  const rows = [['Team','Role','Player','Club','Place','Batting style','Bowling style','Price','Currency']];
  for (const team of state.teams)
    for (const p of squadOf(team))
      rows.push([team.name,roleOf(p,team),p.name,p.club,p.place,p.battingStyle,p.bowlingStyle,p.soldFor,state.settings.currency]);
  downloadCsv(rows,'team-wise-players.csv');
}

// ---- Team-wise exports (Excel and PDF) ----
// Squads are listed Icon first, then Captain, then the other players.
const teamExportData = () => state.teams.map(team => ({ team, squad: squadOf(team) }));
const exportName = () => (String(state.settings.name || 'auction').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'auction');
const plainMoney = (value) => `${state.settings.currency} ${Number(value).toLocaleString('en')}`;
const topBuyOf = (squad) => squad.reduce((best, p) => p.soldFor > 0 && (!best || p.soldFor > best.soldFor) ? p : best, null);

function exportTeamsXlsx() {
  const s = state.settings;
  const groups = teamExportData();
  const sheets = [];
  sheets.push({
    name: 'Summary', widths: [28, 10, 10, 16, 16, 34, 24], freeze: 4,
    rows: [
      [{ v: `${s.name} - team-wise summary`, s: 'title' }],
      [`Currency: ${s.currency}`],
      [],
      ['Team', 'Players', 'Icons', 'Spent', 'Left', 'Top buy', 'Captain'].map(v => ({ v, s: 'head' })),
      ...groups.map(({ team, squad }) => {
        const best = topBuyOf(squad);
        const captain = squad.find(p => p.id === team.captain);
        const used = squad.reduce((sum, p) => sum + p.soldFor, 0);
        return [team.name, squad.length, squad.filter(p => p.icon).length, { v: used, s: 'money' }, { v: s.budget - used, s: 'money' }, best ? `${best.name} - ${plainMoney(best.soldFor)}` : '', captain ? captain.name : ''];
      })
    ]
  });
  const header = ['Team', '#', 'Role', 'Player', 'Club', 'Place', 'Batting style', 'Bowling style', 'Price'].map(v => ({ v, s: 'head' }));
  sheets.push({
    name: 'All players', widths: [24, 5, 10, 28, 22, 20, 18, 18, 14], freeze: 1,
    rows: [header, ...groups.flatMap(({ team, squad }) => squad.map((p, i) => [team.name, i + 1, roleOf(p, team), p.name, p.club, p.place, p.battingStyle, p.bowlingStyle, { v: p.soldFor, s: 'money' }]))]
  });
  for (const { team, squad } of groups) {
    const used = squad.reduce((sum, p) => sum + p.soldFor, 0);
    sheets.push({
      name: team.name, widths: [5, 10, 28, 22, 20, 18, 18, 14], freeze: 4,
      rows: [
        [{ v: team.name, s: 'title' }],
        [`${squad.length}/${s.rosterSize} players - spent ${plainMoney(used)} - left ${plainMoney(s.budget - used)}`],
        [],
        ['#', 'Role', 'Player', 'Club', 'Place', 'Batting style', 'Bowling style', 'Price'].map(v => ({ v, s: 'head' })),
        ...squad.map((p, i) => [i + 1, roleOf(p, team), p.name, p.club, p.place, p.battingStyle, p.bowlingStyle, { v: p.soldFor, s: 'money' }]),
        ...(squad.length ? [[], [{ v: 'Total', s: 'bold' }, '', '', '', '', '', '', { v: used, s: 'money' }]] : [])
      ]
    });
  }
  saveBlob(buildXlsx(sheets), `${exportName()}-team-wise-players.xlsx`);
  toast('Excel file downloaded.');
}

async function exportTeamsPdf() {
  const s = state.settings;
  toast('Preparing PDF…');
  try {
    const blob = await buildPdf({
      title: s.name,
      subtitle: `Team-wise player list · ${state.teams.length} teams · ${state.players.filter(p => p.status === 'Sold').length} players placed or sold`,
      teams: teamExportData().map(({ team, squad }) => {
        const used = squad.reduce((sum, p) => sum + p.soldFor, 0);
        return {
          name: team.name, color: team.color,
          summary: `${squad.length}/${s.rosterSize} players · spent ${plainMoney(used)} · left ${plainMoney(s.budget - used)}`,
          rows: squad.map((p, i) => {
            const role = roleOf(p, team);
            return [i + 1, p.name + (role === 'Player' ? '' : `  (${role.toUpperCase()})`), [p.club, p.place].filter(Boolean).join(' · '), styles(p), p.assigned ? 'ICON' : (p.isCaptain || team.captain === p.id) && !p.soldFor ? 'CAPTAIN' : plainMoney(p.soldFor)];
          })
        };
      })
    });
    saveBlob(blob, `${exportName()}-team-wise-players.pdf`);
    toast('PDF downloaded.');
  } catch (error) {
    toast(error.message || 'Could not create the PDF.', true);
  }
}

// The registered player list (photo, name, place, club) to send to the franchises.
async function exportPlayersPdf() {
  const s = state.settings;
  if (!state.players.length) return;
  toast('Preparing player list…');
  try {
    const blob = await buildListPdf({
      title: s.name,
      subtitle: `Player list · ${state.players.length} players`,
      players: state.players.map(p => ({ name: p.name, place: p.place, club: p.club, photo: p.photo, icon: !!p.icon }))
    });
    saveBlob(blob, `${exportName()}-player-list.pdf`);
    toast('Player list PDF downloaded.');
  } catch (error) {
    toast(error.message || 'Could not create the PDF.', true);
  }
}

// ---- Posters (shareable images, e.g. for a WhatsApp group) ----
async function openPoster(title, build, filename) {
  toast('Preparing poster…');
  let canvas;
  try { canvas = await build(); }
  catch (error) { toast('Could not create the poster: ' + error.message, true); return; }
  currentPoster = { canvas, filename };
  toast.className = '';
  const canShare = !!navigator.canShare;
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<header class="panel-head"><h2>${esc(title)}</h2>${btn('Close','close','tiny')}</header>
    <div class="dialog-content poster-wrap"><img class="poster-img" alt="${esc(title)}" src="${canvas.toDataURL('image/png')}">
    <div class="actions">${canShare ? btn('Share to WhatsApp…','posterShare','primary') : ''}${btn('Copy image','posterCopy',canShare ? 'subtle' : 'primary')}${btn('Download','posterDownload','subtle')}</div>
    <p class="small muted">${canShare ? 'Share opens your phone’s share sheet: choose WhatsApp, then the group.' : 'On a computer: copy the image or download it, then paste or attach it in WhatsApp.'}</p></div>`;
  dialog.showModal();
}
const safeName = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'') || 'poster';
function openSoldPoster(result, title = 'SOLD!') {
  const player = playerFor(result.playerId);
  return openPoster(title === 'SOLD!' ? 'Sold poster' : 'Top buy poster', () => soldPoster(state, result, { title }), `sold-${safeName(player?.name)}.png`);
}
async function posterBlob() {
  const blob = await canvasBlob(currentPoster.canvas);
  if (!blob) throw new Error('The image could not be created.');
  return blob;
}
// Photos up to 5 MB are accepted and shrunk in the browser to a JPEG under the stored size limit (see register.js).
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_PHOTO_CHARS = 360000;
async function imageValue(data, name, previous='') {
  const file = data.get(name);
  if (!(file instanceof File) || !file.size) return data.has('removeImage') ? '' : previous;
  if (file.size > MAX_PHOTO_BYTES) throw new Error('That photo is larger than 5 MB. Please choose a smaller photo.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This photo could not be read. Please choose a JPG or PNG photo. On iPhone: Settings > Camera > Formats > Most Compatible.');
  }
  try {
    let longest = 800;
    for (let attempt = 0; attempt < 10; attempt++) {
      const scale = Math.min(1, longest/Math.max(bitmap.width,bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(bitmap.width*scale));
      canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      for (const quality of [0.85, 0.7, 0.55]) {
        const encoded = canvas.toDataURL('image/jpeg', quality);
        if (encoded.length <= MAX_PHOTO_CHARS) return encoded;
      }
      longest = Math.round(longest*0.8);
    }
    throw new Error('This photo could not be made small enough. Please choose a different photo.');
  } finally { bitmap.close(); }
}
function confirmAction(action, target, title, info) {
  openForm(title,'confirm',`<p class="wide">${esc(info)}</p><p class="wide small" role="status" data-action-status hidden></p><input type="hidden" name="action" value="${action}"><input type="hidden" name="target" value="${esc(target)}"><input type="hidden" name="revision" value="${state.revision}">`,'Confirm');
}
const handlers = {
  tournament: () => { if (!dialog.open) openTournament(dialog, id, request); },
  startAuctionIntro,
  finishAuctionIntro,
  fixtures: fixtureForm,
  downloadFixtures: () => {
    if (!fixturePlan) return;
    downloadCsv([['Match','Pool','Round','Team A','Team B'], ...fixturePlan.map(row =>
      [row.number,row.pool,row.round,row.home.name,row.away.name])], `${exportName()}-fixtures.csv`);
    toast('Fixture list downloaded.');
  },
  home:()=>location.href='/?new=1',
  new:()=>create(false),
  newTournament:()=>create(false,'tournament'),
  demo:()=>create(true),
  logout:signOut,
  amountUp:()=>stepBid(state.settings.increment),
  amountDown:()=>stepBid(-state.settings.increment),
  amountAdd:target=>stepBid(Number(target)),
  amountReset:()=>setBid(null),
  pickTeam:id=>{ bidLot = state.activePlayer; bidTeamId = id; paintPick(); },
  openAuction:target=>openAuction(target),
  finish:()=>confirmAction('finish','','Finish auction','Finishing locks bidding and edits for everyone. You can still view and download the results, but this account will expire and you will need admin approval to run another auction. Finish the auction now?'),
  share:sharing,
  close:()=>dialog.close(),
  pool:()=>navigate('Player Pool'),
  addPlayer:()=>playerForm(),
  editPlayer: target=>playerForm(playerFor(target)),
  addTeam:()=>teamForm(),
  addSquad:()=>squadForm(),
  squadTemplate:()=>{ saveBlob(buildXlsx([squadTemplate()]),'squad-template.xlsx'); toast('Template downloaded.'); },
  setIcon: target=>iconForm(teamFor(target)),
  makeCaptain: target=>{ const p = playerFor(target); if (p) command('setCaptain',{teamId:p.soldTo,playerId:p.id},'Captain set.'); },
  assignCaptain: target=>captainForm(teamFor(target)),
  clearCaptain: target=>{
    const p = playerFor(target);
    if (!p) return;
    if (p.preassignedCaptain) confirmAction('resetPlayer',target,'Remove assigned captain',`Return ${p.name} to the player pool and free the team’s captain slot?`);
    else command('setCaptain',{teamId:p.soldTo,playerId:''},'Captain removed.');
  },
  editTeam: target=>teamForm(teamFor(target)),
  copyTeam:(target, button)=>copy(link('team',teamFor(target)), button),
  copyDisplay:(target, button)=>copy(link('display'), button),
  copyRegister:(target, button)=>copy(link('register'), button),
  toggleRegistration:()=>command('registration',{open:!state.registration.open},state.registration.open ? 'Registration closed.' : 'Registration opened.'),
  shuffle:()=>{ if (confirm('Shuffle the player list into a random order? The queue follows this order.')) command('shuffle',{},'Players shuffled.'); },
  copyHost:(target, button)=>copy(link('host'), button),
  openMatch:target=>{ const m = matchList?.find(x => x.id === target); if (m) window.open(scoreLink(m, isHostRole()), '_blank', 'noopener'); },
  copyScorer:(target, button)=>{ const m = matchList?.find(x => x.id === target); if (m) copy(scoreLink(m, true), button); },
  copyLive:(target, button)=>{ const m = matchList?.find(x => x.id === target); if (m) copy(scoreLink(m, false), button); },
  openThemes:target=>{ const m = matchList?.find(x => x.id === target); if (m) window.open(scoreLink(m, false) + '&themes=1', '_blank', 'noopener'); },
  copyThemes:(target, button)=>{ const m = matchList?.find(x => x.id === target); if (m) copy(scoreLink(m, false) + '&themes=1', button); },
  deleteMatch:async target=>{
    const m = matchList?.find(x => x.id === target);
    if (!m) return;
    const message = m.fixture ? `Delete fixture "${m.title}" from the match list?` : `Delete "${m.title}"? Its score and scorer link will be removed.`;
    if (!confirm(message)) return;
    try {
      await request(`/api/score/${id}/${target}`, { method:'DELETE' });
      toast(m.fixture ? 'Fixture deleted.' : 'Match deleted.');
      await loadMatches();
    } catch (error) { toast(error.message, true); }
  },
  start:async target=>{
    if (await command('start',{playerId:target,introduce:true})) window.scrollTo(0,0);
  },
  startBidding:target=>command('startBidding',{playerId:target},'Bidding is open.'),
  cancelIntroduction:async target=>{
    if (await command('cancelIntroduction',{playerId:target})) navigate('Player Pool');
  },
  sold:target=>confirmAction('sold',target,'Mark player sold',`Award ${playerFor(target).name} to ${teamFor(state.currentBid.teamId).name} for ${state.currentBid.amount.toLocaleString()} ${state.settings.currency}?`),
  hold:target=>confirmAction('hold',target,'Hold player','Return this player to the queue? A reopened lot starts with fresh bidding.'),
  unsold:target=>confirmAction('unsold',target,'Mark player unsold','Close this lot without a sale? You can reopen it later.'),
  removePlayer:target=>{
    const p = playerFor(target);
    if (state.kind === 'tournament') { confirmAction('deletePlayer',target,'Remove player',`Remove ${p.name} from ${teamFor(p.soldTo)?.name || 'the team'}?`); return; }
    const sale = p.status === 'Sold' ? ` ${p.name} was sold to ${teamFor(p.soldTo)?.name} for ${money(p.soldFor)}. Deleting removes that sale and gives the team its budget and place back.` : '';
    confirmAction('deletePlayer',target,'Delete player',`Delete ${p.name} from the pool? This cannot be undone.${sale}`);
  },
  resetPlayer:target=>{
    const p = playerFor(target);
    const sale = p.status === 'Sold' ? ` The sale to ${teamFor(p.soldTo)?.name} for ${money(p.soldFor)} will be cancelled and the team gets its budget and place back.` : '';
    confirmAction('resetPlayer',target,'Make player unbid',`Return ${p.name} to the pool as an available, unbid player?${sale} Bids and the result for this player are cleared.`);
  },
  removeTeam:target=>confirmAction('deleteTeam',target,'Remove team',state.kind === 'tournament' ? `Remove ${teamFor(target).name} and all ${roster(teamFor(target)).length} of its players?` : `Remove ${teamFor(target).name} and revoke its bidding link?`),
  export:exportCsv,
  exportTeams,
  exportTeamsXlsx,
  exportTeamsPdf,
  exportPlayersPdf,
  openStage:()=>{ stageClosedFor = null; render(); window.scrollTo(0,0); },
  exitStage:()=>{ stageClosedFor = state.activePlayer; render(); window.scrollTo(0,0); },
  skipCelebration:()=>{ celebrate = null; clearTimeout(celebrateTimer); render(); },
  resultPoster:target=>{ const row = state.results[Number(target)]; if (row) openSoldPoster(row); },
  topPoster:()=>{ const top = topBuyResult(state); if (top) openSoldPoster(top, 'HIGHEST BID'); else toast('No player has been sold yet.', true); },
  squadPoster:target=>{ const team = teamFor(target); if (team) openPoster(team.name + ' squad', () => squadPoster(state, team), `squad-${safeName(team.name)}.png`); },
  teamPoster:target=>{ const team = teamFor(target); if (team) openPoster(team.name + ' team announcement', () => teamAnnouncementPoster(state, team), `team-announcement-${safeName(team.name)}.png`); },
  generateSponsorPoster:()=>{
    const sp = readSponsorForm();
    openPoster(`${sp.name} · ${sp.title}`, () => sponsorPoster(state, sp), `sponsor-${safeName(sp.name)}.png`);
  },
  saveSponsor:()=>{
    const sp = readSponsorForm();
    const list = loadSponsors();
    const id = 'sp-' + Date.now();
    list.unshift({ ...sp, id });
    saveSponsors(list);
    toast(`Saved ${sp.name} to Sponsors.`);
    render();
  },
  sponsorPosterItem:target=>{
    const sp = loadSponsors().find(item => item.id === target);
    if (sp) openPoster(`${sp.name} · ${sp.title || 'Official Sponsor'}`, () => sponsorPoster(state, sp), `sponsor-${safeName(sp.name)}.png`);
  },
  removeSponsor:target=>{
    const list = loadSponsors().filter(item => item.id !== target);
    saveSponsors(list);
    render();
  },
  posterDownload:async()=>{
    try {
      const url = URL.createObjectURL(await posterBlob());
      const a = document.createElement('a'); a.href = url; a.download = currentPoster.filename; a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch (error) { toast(error.message,true); }
  },
  posterCopy:async()=>{
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await posterBlob() })]);
      toast('Image copied. Paste it into WhatsApp.');
    } catch { toast('Copy is not supported here. Use Download instead.', true); }
  },
  posterShare:async()=>{
    try {
      const file = new File([await posterBlob()], currentPoster.filename, { type:'image/png' });
      if (navigator.canShare?.({ files:[file] })) await navigator.share({ files:[file], title: state.settings.name });
      else toast('Sharing is not supported here. Use Download instead.', true);
    } catch (error) { if (error.name !== 'AbortError') toast(error.message,true); }
  }
};
function navigate(view) {
  page = view;
  editing = false;
  render();
  if (view === 'Score Board') loadMatches();
  window.scrollTo(0,0);
}
document.addEventListener('click',event=>{
  const target=event.target.closest('button');
  if (!target || target.disabled || busy) return;
  if (target.dataset.page) navigate(target.dataset.page);
  if (target.dataset.action) handlers[target.dataset.action]?.(target.dataset.id, target);
});
content.addEventListener('keydown',event=>{
  // Enter in the amount box must not bid for whichever team button happens to come first.
  if (event.key==='Enter' && event.target.id==='bid-amount' && host()) event.preventDefault();
});
content.addEventListener('input',event=>{
  if (event.target.id==='bid-amount') updateBidLabels();
  if (event.target.closest('#settings-form')) editing = true;
  if (event.target.id==='player-filter') {
    filter=event.target.value;
    $('player-cards').innerHTML=playerCards();
  }
});
content.addEventListener('change',event=>{
  if (event.target.closest('#settings-form')) editing = true;
  if (event.target.id==='pool-status') {
    poolStatus=event.target.value;
    $('player-cards').innerHTML=playerCards();
  }
  if (event.target.id==='sponsor-photo-input') {
    const file = event.target.files?.[0];
    if (!file) return;
    readSponsorForm();
    const reader = new FileReader();
    reader.onload = () => { sponsorDraft.photo = String(reader.result || ''); render(); };
    reader.readAsDataURL(file);
  }
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  // Read the id attribute: forms with a field named "id" (team and player forms) shadow form.id with that input.
  const formId=form.getAttribute('id');
  if (!['bid-form','settings-form','modal-form','login-form','match-form','fixture-matches-form'].includes(formId)) return;
  event.preventDefault();
  if (busy || form.dataset.sending) return;
  form.dataset.sending = 'true';
  const data=new FormData(form);
  const submit = event.submitter ?? form.querySelector('button[type=submit], button:not([type])');
  const label = submit?.innerHTML;
  const status = form.querySelector('[data-action-status]');
  if (submit) {
    submit.disabled = true;
    submit.textContent = formId === 'bid-form' ? 'Placing bid…' : 'Working…';
  }
  let confirmationFailed = false;
  if (status) {
    status.hidden = false;
    status.textContent = data.get('action') === 'resetPlayer' ? 'Returning player to the unbid pool…' : 'Applying change…';
  }
  try {
    if (formId==='login-form') {
      await request('/api/account/login', { method:'POST', secret:null, body:{ username:data.get('username'), password:data.get('password') } });
      await landing();
    } else if (formId==='fixture-matches-form') {
      await createFixtureMatches();
    } else if (formId==='match-form') {
      if (data.get('teamA') === data.get('teamB')) throw new Error('Choose two different teams.');
      const created = await request(`/api/score/${id}`, { method:'POST', body:{ title:data.get('title'), teamA:data.get('teamA'), teamB:data.get('teamB'), overs:Number(data.get('overs')) } });
      toast('Match created. Copy its scorer link to share.');
      await loadMatches();
      if (created?.id && matchList?.some(m => m.id === created.id)) form.reset();
    } else if (formId==='bid-form') {
      const teamId = event.submitter?.dataset.team;
      if (!teamId) throw new Error('Pick the bidding team first.');
      const team = teamFor(teamId);
      if (team && Number(data.get('amount')) > biddingBudget(team).maxBid) throw new Error(`Cannot bid: ${bidLimitText(team)}`);
      const previousTeam = bidTeamId;
      bidTeamId = null;
      try {
        await command('bid',{amount:Number(data.get('amount')),teamId,playerId:state.activePlayer},'Bid recorded.');
      } catch (error) {
        bidTeamId = previousTeam;
        paintPick();
        throw error;
      }
    } else if (formId==='settings-form') {
      const draft=Object.fromEntries(data);
      delete draft.removeImage;
      for (const field of ['teamCount','playerCount','iconCount','rosterSize','iconLimit','budget','basePrice','iconBasePrice','increment']) draft[field]=field === 'iconBasePrice' && draft[field] === '' ? null : Number(draft[field]);
      draft.logo=await imageValue(data,'logo',state.settings.logo);
      await command('settings',{settings:draft},'Tournament settings saved.');
    } else {
      const type=form.dataset.form;
      const values=Object.fromEntries(data);
      if (type==='fixtures') {
        previewFixtures(data);
      } else if (type==='player') {
        if (data.get('photo')?.size || data.has('removeImage')) values.photo = await imageValue(data, 'photo');
        else delete values.photo;
        delete values.basePrice;
        values.icon=data.has('icon');
        delete values.removeImage;
        await command('player',{player:values},'Player profile saved.');
      } else if (type==='team') {
        await command('team',{team:values},'Team saved.');
      } else if (type==='squads') {
        const teams = pendingRows ? squadsFromSheet(pendingRows, values.name.trim()) : squadFromText(values.list, values.name.trim());
        if (!pendingRows) teams[0].color = values.color;
        await command('importSquads',{teams},`Imported ${teams.reduce((n, t) => n + t.players.length, 0)} players.`);
        pendingRows = null;
      } else if (type==='icon') {
        await command('setIcon',{teamId:values.teamId,playerId:values.playerId},'Icon player set.');
      } else if (type==='captain') {
        await command('assignCaptain',{teamId:values.teamId,playerId:values.playerId},'Captain assigned without bidding.');
      } else if (type==='confirm') {
        const revision = Number(values.revision);
        if (revision !== state.revision) {
          dialog.close();
          toast('The auction changed. Review the current lot and confirm again.',true);
        } else {
          const message = values.action === 'resetPlayer' ? 'Player returned to the unbid pool.' : 'Auction updated.';
          confirmationFailed = !(await command(values.action,{playerId:values.target,teamId:values.target,revision},message));
          if (confirmationFailed && status) status.textContent = $('toast').textContent;
        }
      }
    }
  } catch (error) {
    toast(error.message,true);
    if (formId === 'fixture-matches-form' && status) {
      status.textContent = error.message;
      confirmationFailed = true;
    }
  }
  finally {
    delete form.dataset.sending;
    if (submit?.isConnected) {
      submit.disabled = false;
      submit.innerHTML = label;
      if (formId === 'bid-form') updateBidLabels();
    }
    if (status?.isConnected) status.hidden = !confirmationFailed;
  }
});
dialog.addEventListener('close',()=>{ if(updatePending && !editing && !busy) render(); });
if (params.has('settings') && token && !teamKey) page='Settings';
if (id) {
  await refresh();
  setInterval(refresh,1800);
  setInterval(()=>{ if (page === 'Score Board' && !document.hidden) loadMatches(); },3000);
} else landing();
