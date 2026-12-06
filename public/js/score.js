// Score Board page: a public live score for everyone, and a ball-by-ball scoring pad for anyone holding the scorer link.
const $ = (id) => document.getElementById(id);
const content = $('content');
const dialog = $('dialog');
const params = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
const roomId = params.get('room');
const matchId = params.get('match');
// Overlay mode (?overlay=1): only the score strip, on a transparent background, for a video streaming tool such as OBS.
const overlay = params.get('overlay') === '1' && !!matchId;
if (overlay) document.body.classList.add('overlay');
const scorerStore = 'crick-sha-scorer:' + matchId;
let scorerKey = fragment.get('scorer') || '';
if (scorerKey) { try { localStorage.setItem(scorerStore, scorerKey); } catch { /* private mode */ } }
else { try { scorerKey = localStorage.getItem(scorerStore) || ''; } catch { scorerKey = ''; } }
let hostKey = '';
try { hostKey = localStorage.getItem('crick-sha-host:' + roomId) || ''; } catch { hostKey = ''; }

let match = null;      // full view of the open match
let list = null;       // match list when no match is open
let listJson = '';
let padMode = null;    // null | 'wide' | 'noball' | 'bye' | 'legbye' (extras pad)
let draft = {};        // form selections that survive a redraw
let wk = null;         // wicket dialog state
let busy = false;
let toastTimer;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const fixed = (value) => Number(value || 0).toFixed(2);
const initial = (name) => String(name).split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();

function toast(message, error = false) {
  $('toast').textContent = message;
  $('toast').className = error ? 'on error' : 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').className = '', 4200);
}

async function request(url, { method = 'GET', body } = {}) {
  const headers = { 'Accept': 'application/json' };
  if (scorerKey) headers['X-Scorer-Key'] = scorerKey;
  if (hostKey) headers['X-Auction-Key'] = hostKey;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The score board could not complete the request.');
  return result;
}

const matchUrl = (withKey) => {
  const url = new URL('/score', location.origin);
  url.searchParams.set('room', roomId);
  url.searchParams.set('match', matchId);
  if (withKey && scorerKey) url.hash = 'scorer=' + scorerKey;
  return url.href;
};

// ---- Small view helpers --------------------------------------------------------------------------

const teamDot = (team) => `<span class="sb-dot" style="--team:${esc(team.color || '#8b5cf6')}"></span>`;
const statusPill = (status) => `<span class="sb-pill ${esc(String(status).toLowerCase())}">${status === 'Live' ? '● ' : ''}${esc(status)}</span>`;
const panel = (title, body, extra = '') => `<section class="panel"><header class="panel-head"><h2>${title}</h2>${extra}</header><div class="panel-body">${body}</div></section>`;
const button = (label, act, { v = '', v2 = '', cls = '', disabled = false } = {}) =>
  `<button type="button" class="btn ${cls}" data-act="${act}" ${v !== '' ? `data-v="${esc(v)}"` : ''} ${v2 !== '' ? `data-v2="${esc(v2)}"` : ''} ${disabled ? 'disabled' : ''}>${label}</button>`;
const chip = (label) => {
  const kind = label === 'W' ? 'wicket' : label === '4' || label === '6' ? 'boundary' : /^(Wd|Nb|B|Lb)/i.test(label) ? 'extra' : '';
  return `<span class="sb-chip ${kind}">${esc(label)}</span>`;
};
const current = () => match.innings[match.innings.length - 1] || null;
const teamById = (teamId) => match.teams.find(team => team.id === teamId);
const otherTeam = (teamId) => match.teams.find(team => team.id !== teamId);
const options = (players, selected, blank = '') =>
  (blank ? `<option value="">${esc(blank)}</option>` : '') + players.map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
const pick = (name, label, players, fallbackIndex, blank = '') => {
  const value = draft[name] && players.some(p => p.id === draft[name]) ? draft[name] : (blank ? '' : players[fallbackIndex]?.id);
  return `<label class="control">${label}<select name="${name}" ${blank ? '' : 'required'}>${options(players, value, blank)}</select></label>`;
};

// ---- Video overlay -------------------------------------------------------------------------------

// Broadcast-style score strip for a live stream (OBS Browser source): batters left, score centre, bowler and this over right.
function overlayView() {
  if (!match) return '';
  const inn = current();
  const bar = (inner) => `<div class="ov-bar">${inner}</div>`;
  const liveTag = match.status === 'Live' ? '<span class="ov-live"><i></i>LIVE</span>' : `<span class="ov-live off">${esc(match.status)}</span>`;
  if (!inn) {
    return bar(`<div class="ov-side"></div><div class="ov-center"><div class="ov-tag">${liveTag}</div><strong>${esc(match.teams[0].name)}<em>v</em>${esc(match.teams[1].name)}</strong><small>${esc(match.title)}</small></div><div class="ov-side"></div>`);
  }
  if (match.status === 'Finished' && match.result) {
    return bar(`<div class="ov-side"></div><div class="ov-center"><div class="ov-tag"><span class="ov-live off">Result</span></div><strong>${esc(match.result.text)}</strong><small>${esc(match.title)}</small></div><div class="ov-side"></div>`);
  }
  const batters = inn.batting.filter(b => b.striker || b.nonStriker);
  const bowler = inn.bowling.find(b => b.current);
  const chasing = match.innings.length > 1 && !inn.done && match.status === 'Live';
  const sub = chasing
    ? `${esc(inn.team)} need <b>${inn.need}</b> from <b>${inn.ballsLeft}</b> balls · RRR <b>${fixed(inn.requiredRate)}</b>`
    : `CRR <b>${fixed(inn.runRate)}</b>${inn.target ? ` · Target <b>${inn.target}</b>` : ''}`;
  const kindOf = (label) => label === 'W' ? 'w' : (label === '4' || label === '6') ? 'b' : /^(Wd|Nb|B|Lb)/i.test(label) ? 'x' : '';
  return bar(`
    <div class="ov-side ov-bat">
      ${batters.map(b => `<div class="ov-row ${b.striker ? 'on' : ''}"><span class="ov-name">${esc(b.name)}</span><span class="ov-figs"><b>${b.runs}</b><small>(${b.balls})</small></span></div>`).join('')}
    </div>
    <div class="ov-center" style="--team:${esc(inn.color || '#8b5cf6')}">
      <div class="ov-tag">${liveTag}<span>${inn.index === 0 ? '1st' : '2nd'} innings</span></div>
      <div class="ov-line"><span class="ov-team">${esc(inn.team)}</span><span class="ov-score">${inn.runs}<i>/</i>${inn.wickets}</span><span class="ov-overs">${esc(inn.overs)} <small>ov</small></span></div>
      <div class="ov-sub">${sub}</div>
    </div>
    <div class="ov-side ov-bowl">
      ${bowler ? `<div class="ov-row"><span class="ov-name">${esc(bowler.name)}</span><span class="ov-figs"><b>${bowler.runs}-${bowler.wickets}</b><small>${esc(bowler.overs)} ov</small></span></div>` : ''}
      <div class="ov-over">${inn.thisOver.map(label => `<span class="ov-ball ${kindOf(label)}">${esc(label)}</span>`).join('')}</div>
    </div>`);
}

// ---- Match list ----------------------------------------------------------------------------------

function listView() {
  if (!roomId) return panel('Score Board', '<p class="empty">Open this page from a match link shared by the auction host.</p>');
  if (!list) return '';
  const cards = list.map(m => {
    const url = new URL('/score', location.origin);
    url.searchParams.set('room', roomId);
    url.searchParams.set('match', m.id);
    if (m.scorerKey) url.hash = 'scorer=' + m.scorerKey;
    const scores = m.scores.map(s => `<div class="sb-mini-line">${teamDot(s)}<span>${esc(s.team)}</span><strong>${s.runs}/${s.wickets}</strong><small>${esc(s.overs)} ov</small></div>`).join('')
      || `<div class="sb-mini-line muted">${m.teams.map(t => esc(t.name)).join(' v ')}</div>`;
    return `<a class="sb-match-card" href="${esc(url.href)}">
      <div class="sb-card-top"><strong>${esc(m.title)}</strong>${statusPill(m.status)}</div>
      <div class="sb-versus">${esc(m.teams[0].name)} <em>v</em> ${esc(m.teams[1].name)} <small>${m.overs} overs</small></div>
      ${scores}
      ${m.result ? `<p class="sb-result-line">${esc(m.result)}</p>` : ''}
      ${m.potm ? `<p class="sb-potm-line">★ Player of the match: ${esc(m.potm)}</p>` : ''}
    </a>`;
  }).join('');
  return standingsView() + `<div class="heading"><h1>Matches</h1><p>Tap a match to follow the live score.</p></div>` +
    (cards ? `<div class="sb-match-list">${cards}</div>` : panel('No matches yet', '<p class="empty">The host has not created a match yet.</p>'));
}

// ---- Match: scoreboard ---------------------------------------------------------------------------

function hero() {
  const inn = current();
  if (!inn) {
    return `<section class="sb-hero"><div class="sb-vs">${match.teams.map(t => `<div>${teamDot(t)}<strong>${esc(t.name)}</strong></div>`).join('<em>v</em>')}</div>
      <p class="sb-sub">${match.overs} overs a side${match.status === 'Upcoming' ? ' · match has not started' : ''}</p></section>`;
  }
  const first = match.innings[0];
  const second = match.innings.length > 1 ? inn : null;
  let chase = '';
  if (second && !second.done && match.status === 'Live') {
    chase = `<p class="sb-chase">${esc(second.team)} need <b>${second.need}</b> run${second.need === 1 ? '' : 's'} from <b>${second.ballsLeft}</b> ball${second.ballsLeft === 1 ? '' : 's'} · RRR <b>${fixed(second.requiredRate)}</b></p>`;
  } else if (match.awaitingSecondInnings) {
    chase = `<p class="sb-chase">${esc(otherTeam(first.teamId).name)} need <b>${match.target}</b> to win</p>`;
  }
  const stats = `<span>CRR <b>${fixed(inn.runRate)}</b></span>${inn.target ? `<span>Target <b>${inn.target}</b></span>` : ''}<span>Extras <b>${inn.extras.total}</b></span>`;
  return `<section class="sb-hero">
    <p class="sb-eyebrow">${esc(match.title)} · ${esc(match.teams[0].name)} v ${esc(match.teams[1].name)}</p>
    <div class="sb-main-score">${teamDot(inn)}<span class="sb-team">${esc(inn.team)}</span><span class="sb-runs-big">${inn.runs}<small>/${inn.wickets}</small></span><span class="sb-overs">${esc(inn.overs)} <small>/ ${inn.maxOvers} ov</small></span></div>
    <div class="sb-stats">${stats}</div>
    ${second ? `<p class="sb-sub">${esc(first.team)} ${first.runs}/${first.wickets} (${esc(first.overs)} ov)</p>` : ''}
    ${chase}
    ${match.toss ? `<p class="sb-sub">${esc(match.toss.team)} won the toss and chose to ${match.toss.choice === 'bat' ? 'bat' : 'bowl'} first</p>` : ''}
  </section>`;
}

function atCrease(inn) {
  if (match.status !== 'Live' || inn.done) return '';
  const batters = inn.batting.filter(b => b.striker || b.nonStriker);
  const bowler = inn.bowling.find(b => b.current);
  const batRows = batters.map(b => `<tr class="${b.striker ? 'on-strike' : ''}"><td>${esc(b.name)}${b.striker ? ' <span class="sb-star">*</span>' : ''}</td><td><b>${b.runs}</b></td><td>${b.balls}</td><td>${b.fours}</td><td>${b.sixes}</td><td>${fixed(b.strikeRate)}</td></tr>`).join('');
  const bowlRow = bowler ? `<tr><td>${esc(bowler.name)}</td><td>${esc(bowler.overs)}</td><td>${bowler.runs}</td><td><b>${bowler.wickets}</b></td><td>${fixed(bowler.economy)}</td></tr>` : '';
  return `<section class="panel"><div class="panel-body sb-crease">
    ${inn.freeHit ? '<div class="sb-banner">FREE HIT</div>' : ''}
    ${batRows ? `<div class="table-wrap"><table class="sb-table"><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>${batRows}</tbody></table></div>` : ''}
    ${bowlRow ? `<div class="table-wrap"><table class="sb-table"><thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr></thead><tbody>${bowlRow}</tbody></table></div>` : ''}
    ${inn.thisOver.length ? `<div class="sb-over"><span class="small muted">This over</span>${inn.thisOver.map(chip).join('')}</div>` : ''}
  </div></section>`;
}

function scorecard(inn, open) {
  const bat = inn.batting.map(b => `<tr><td>${esc(b.name)}${b.striker ? ' *' : ''}<small class="muted">${esc(b.out || (match.status === 'Live' && !inn.done ? (b.striker || b.nonStriker ? 'batting' : 'not out') : 'not out'))}</small></td><td><b>${b.runs}</b></td><td>${b.balls}</td><td>${b.fours}</td><td>${b.sixes}</td><td>${fixed(b.strikeRate)}</td></tr>`).join('');
  const bowl = inn.bowling.map(b => `<tr><td>${esc(b.name)}</td><td>${esc(b.overs)}</td><td>${b.runs}</td><td><b>${b.wickets}</b></td><td>${fixed(b.economy)}</td></tr>`).join('');
  const e = inn.extras;
  return `<details class="sb-card" ${open ? 'open' : ''}><summary><span>${teamDot(inn)}${esc(inn.team)}</span><strong>${inn.runs}/${inn.wickets} <small>(${esc(inn.overs)} ov)</small></strong></summary>
    <div class="table-wrap"><table class="sb-table"><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>${bat || '<tr><td colspan="6">No batters yet</td></tr>'}</tbody></table></div>
    <p class="sb-extras">Extras <b>${e.total}</b> (b ${e.b}, lb ${e.lb}, wd ${e.wd}, nb ${e.nb})</p>
    ${inn.yetToBat.length ? `<p class="small muted">Yet to bat: ${inn.yetToBat.map(p => esc(p.name)).join(', ')}</p>` : ''}
    <div class="table-wrap"><table class="sb-table"><thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr></thead><tbody>${bowl || '<tr><td colspan="5">No bowlers yet</td></tr>'}</tbody></table></div>
    ${inn.fow.length ? `<p class="small muted">Fall of wickets: ${inn.fow.map(f => `${f.n}-${f.runs} (${esc(f.name)}, ${esc(f.over)} ov)`).join(', ')}</p>` : ''}
    <p class="small muted">Run rate ${fixed(inn.runRate)}</p></details>`;
}

// ---- Match: result and player of the match -------------------------------------------------------

function potmPanel() {
  const chosen = match.potm?.id;
  if (!match.canScore) return match.potm ? `<div class="sb-potm">★ Player of the match<strong>${esc(match.potm.name)}</strong></div>` : '';
  const group = (team) => `<div class="sb-potm-team"><h3>${teamDot(team)}${esc(team.name)}</h3><div class="sb-potm-list">${team.players.map(p =>
    `<button type="button" class="sb-player ${p.id === chosen ? 'chosen' : ''}" data-act="potm" data-v="${esc(p.id)}" aria-pressed="${p.id === chosen}">${esc(p.name)}</button>`).join('')}</div></div>`;
  return panel('Player of the match', `<p class="small muted">${match.potm ? 'Tap the chosen player again to clear.' : 'Tap a player to award the match.'}</p>${match.teams.map(group).join('')}`);
}

function resultBanner() {
  if (match.status !== 'Finished' || !match.result) return '';
  return `<div class="sb-result"><span>RESULT</span><strong>${esc(match.result.text)}</strong></div>`;
}

// ---- Match: scorer controls ----------------------------------------------------------------------

function startForm() {
  const t0 = match.teams[0], t1 = match.teams[1];
  const toss = draft.toss && match.teams.some(t => t.id === draft.toss) ? draft.toss : t0.id;
  const choice = draft.choice === 'bowl' ? 'bowl' : 'bat';
  const batting = choice === 'bat' ? teamById(toss) : otherTeam(toss);
  const bowling = otherTeam(batting.id);
  return panel('Start the match', `<form id="start-form" class="sb-form" data-draft>
    <label class="control">Toss won by<select name="toss" data-rerender>${options(match.teams, toss)}</select></label>
    <label class="control">Chose to<select name="choice" data-rerender><option value="bat" ${choice === 'bat' ? 'selected' : ''}>Bat first</option><option value="bowl" ${choice === 'bowl' ? 'selected' : ''}>Bowl first</option></select></label>
    <p class="small muted wide">${esc(batting.name)} bat first.</p>
    ${pick('striker', `Opening batter on strike (${esc(batting.name)})`, batting.players, 0)}
    ${pick('nonStriker', 'Opening batter at the other end', batting.players, 1)}
    ${pick('bowler', `Opening bowler (${esc(bowling.name)})`, bowling.players, 0)}
    <button class="btn primary wide">Start match</button></form>`) +
    (match.canScore ? `<div class="actions">${button('Abandon match', 'abandon', { cls: 'subtle' })}</div>` : '');
}

function secondInningsForm() {
  const first = match.innings[0];
  const batting = otherTeam(first.teamId), bowling = teamById(first.teamId);
  return panel('Start the second innings', `<p class="muted">${esc(batting.name)} need <b>${match.target}</b> runs from ${match.overs * 6} balls.</p>
    <form id="second-form" class="sb-form" data-draft>
    ${pick('striker', `Opening batter on strike (${esc(batting.name)})`, batting.players, 0)}
    ${pick('nonStriker', 'Opening batter at the other end', batting.players, 1)}
    ${pick('bowler', `Opening bowler (${esc(bowling.name)})`, bowling.players, 0)}
    <button class="btn primary wide">Start second innings</button></form>`,
    button('Undo last ball', 'undo', { cls: 'tiny' }));
}

function needBatter(inn) {
  const end = inn.needBatter === 'nonStriker' ? 'non-striker’s' : 'striker’s';
  return panel('Wicket! New batter', `<p class="muted">Who comes in at the ${end} end?</p>
    <div class="sb-pick">${inn.yetToBat.map(p => button(esc(p.name), 'batter', { v: p.id, cls: 'primary' })).join('')}</div>
    <div class="actions">${button('Undo last ball', 'undo', { cls: 'tiny', disabled: !inn.canUndo })}</div>`);
}

function needBowler(inn) {
  const bowlers = otherTeam(inn.teamId).players;
  return panel('Over complete. Next bowler', `<p class="muted">Pick who bowls the next over. The same bowler cannot bowl two overs in a row.</p>
    <div class="sb-pick">${bowlers.map(p => button(esc(p.name), 'bowler', { v: p.id, cls: 'primary' })).join('')}</div>
    <div class="actions">${button('Undo last ball', 'undo', { cls: 'tiny', disabled: !inn.canUndo })}</div>`);
}

const EXTRA_INFO = {
  wide: { title: 'Wide', ask: 'Extra runs run besides the wide penalty', min: 0, max: 4, label: (n) => n ? `+${n}` : 'Wide only' },
  noball: { title: 'No ball', ask: 'Runs scored off the bat', min: 0, max: 6, label: (n) => `${n}` },
  bye: { title: 'Byes', ask: 'Byes run', min: 1, max: 4, label: (n) => `${n}` },
  legbye: { title: 'Leg byes', ask: 'Leg byes run', min: 1, max: 4, label: (n) => `${n}` }
};

function pad(inn) {
  const bowler = inn.bowling.find(b => b.current);
  const striker = inn.batting.find(b => b.striker);
  const who = `<p class="sb-who"><b>${esc(striker?.name || '')}</b> on strike${bowler ? ` · <b>${esc(bowler.name)}</b> bowling` : ''}</p>`;
  if (padMode) {
    const info = EXTRA_INFO[padMode];
    const keys = [];
    for (let n = info.min; n <= info.max; n++) keys.push(button(info.label(n), 'extraRuns', { v: n, v2: padMode, cls: 'sb-key' }));
    return panel(info.title, `${who}<p class="muted">${info.ask}?</p><div class="sb-keys">${keys.join('')}</div>
      <div class="actions">${button('Cancel', 'cancelPad', { cls: 'subtle' })}</div>`);
  }
  const runs = [0, 1, 2, 3, 4, 5, 6].map(n => button(String(n), 'run', { v: n, cls: `sb-key r${n}` })).join('');
  return panel('Score the ball', `${who}
    <div class="sb-keys main">${runs}${button('W', 'wicket', { cls: 'sb-key wicket' })}</div>
    <div class="sb-keys extras">
      ${button('Wide', 'extra', { v: 'wide', cls: 'sb-key extra' })}${button('No ball', 'extra', { v: 'noball', cls: 'sb-key extra' })}
      ${button('Bye', 'extra', { v: 'bye', cls: 'sb-key extra' })}${button('Leg bye', 'extra', { v: 'legbye', cls: 'sb-key extra' })}</div>
    <div class="actions sb-util">${button('↶ Undo', 'undo', { cls: 'subtle', disabled: !inn.canUndo })}${button('⇄ Swap strike', 'swap', { cls: 'subtle' })}${button('End innings', 'endInnings', { cls: 'subtle' })}${button('Abandon', 'abandon', { cls: 'subtle rose' })}</div>`);
}

function scorerArea() {
  if (!match.canScore) return '';
  const inn = current();
  if (match.status === 'Upcoming') return startForm();
  if (match.status === 'Finished') return '';
  if (match.awaitingSecondInnings) return secondInningsForm();
  if (!inn || inn.done) return '';
  if (inn.needBatter) return needBatter(inn);
  if (inn.needBowler) return needBowler(inn);
  return pad(inn);
}

function sharePanel() {
  const rows = [button('Copy live score link', 'copyWatch', { cls: 'tiny' })];
  if (scorerKey) rows.push(button('Copy scorer link', 'copyScorer', { cls: 'tiny' }));
  return `<div class="actions sb-share">${rows.join('')}${button('All matches', 'back', { cls: 'tiny subtle' })}</div>`;
}

function matchView() {
  if (!match) return '';
  const inn = current();
  const commentary = inn && inn.recent.length ? panel('Commentary', `<ul class="sb-comm">${inn.recent.map(line => `<li>${esc(line)}</li>`).join('')}</ul>`) : '';
  const cards = match.innings.map((item, i) => scorecard(item, match.status === 'Finished' || i === match.innings.length - 1)).join('');
  return `${hero()}${resultBanner()}
    <div class="sb-mode">${statusPill(match.status)}<span class="small muted">${match.canScore ? 'Scorer mode: you can enter the score' : 'Watching live'}</span></div>
    ${inn && match.status === 'Live' ? atCrease(inn) : ''}
    ${scorerArea()}
    ${match.status === 'Finished' ? potmPanel() : ''}
    ${commentary}
    ${cards ? `<div class="sb-cards">${cards}</div>` : ''}
    ${sharePanel()}`;
}

// ---- Wicket dialog -------------------------------------------------------------------------------

const KIND_LABEL = { bowled: 'Bowled', caught: 'Caught', lbw: 'LBW', runout: 'Run out', stumped: 'Stumped', hitwicket: 'Hit wicket' };
function kindsFor(type) {
  const inn = current();
  if (inn.freeHit || type === 'noball' || type === 'bye' || type === 'legbye') return ['runout'];
  if (type === 'wide') return ['stumped', 'runout', 'hitwicket'];
  return ['bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket'];
}
function runLimits(type) {
  return type === 'wide' ? [0, 4] : type === 'bye' || type === 'legbye' ? [1, 4] : [0, 6];
}
function normaliseWicket() {
  const kinds = kindsFor(wk.type);
  if (!kinds.includes(wk.kind)) wk.kind = kinds[0];
  const [min, max] = runLimits(wk.type);
  wk.runs = Math.min(max, Math.max(min, Number(wk.runs) || 0));
  if (wk.kind !== 'runout') wk.runs = min;
}

function wicketDialog() {
  const inn = current();
  normaliseWicket();
  const fielding = otherTeam(inn.teamId).players;
  const striker = inn.batting.find(b => b.striker), nonStriker = inn.batting.find(b => b.nonStriker);
  const types = [['run', 'Normal ball'], ['wide', 'Wide'], ['noball', 'No ball'], ['bye', 'Bye'], ['legbye', 'Leg bye']];
  const kinds = kindsFor(wk.type);
  const [min, max] = runLimits(wk.type);
  const runOptions = []; for (let n = min; n <= max; n++) runOptions.push(`<option value="${n}" ${n === wk.runs ? 'selected' : ''}>${n}</option>`);
  const fielderLabel = wk.kind === 'caught' ? 'Caught by' : wk.kind === 'stumped' ? 'Stumped by' : 'Fielder involved';
  dialog.innerHTML = `<form id="wicket-form"><header class="panel-head"><h2>Wicket</h2>${button('Close', 'closeDialog', { cls: 'tiny' })}</header>
    <div class="dialog-content sb-wicket">
      ${inn.freeHit ? '<p class="sb-banner">Free hit: only a run out is possible.</p>' : ''}
      <label class="control">Type of ball<select name="type">${types.map(([v, l]) => `<option value="${v}" ${v === wk.type ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div><span class="small muted">How out</span><div class="sb-kinds">${kinds.map(k => `<label class="sb-kind"><input type="radio" name="kind" value="${k}" ${k === wk.kind ? 'checked' : ''}><span>${KIND_LABEL[k]}</span></label>`).join('')}</div></div>
      ${wk.kind === 'runout' ? `<label class="control">Who is out<select name="out"><option value="striker" ${wk.out === 'striker' ? 'selected' : ''}>${esc(striker?.name || 'Striker')} (striker)</option><option value="nonStriker" ${wk.out === 'nonStriker' ? 'selected' : ''}>${esc(nonStriker?.name || 'Non-striker')} (non-striker)</option></select></label>
        <label class="control">Runs completed before the run out<select name="runs">${runOptions.join('')}</select></label>` : ''}
      ${['caught', 'stumped', 'runout'].includes(wk.kind) ? `<label class="control">${fielderLabel} (optional)<select name="fielder">${options(fielding, wk.fielder, 'Not recorded')}</select></label>` : ''}
    </div>
    <footer class="dialog-foot">${button('Cancel', 'closeDialog')}<button class="btn primary">Record wicket</button></footer></form>`;
  if (!dialog.open) dialog.showModal();
}

// ---- Rendering and data --------------------------------------------------------------------------

function render() {
  content.setAttribute('aria-busy', 'false');
  if (overlay) {
    content.innerHTML = overlayView();
    if (match) document.title = `${match.headline} · Score overlay`;
    return;
  }
  content.innerHTML = matchId ? matchView() : listView();
  if (match) document.title = `${match.headline} · ${match.teams[0].name} v ${match.teams[1].name} · Score Board`;
}

async function loadMatch(full = false) {
  const since = match && !full ? '?since=' + match.seq : '';
  const next = await request(`/api/score/${roomId}/${matchId}${since}`);
  if (next && (!match || next.seq !== match.seq || next.canScore !== match.canScore)) {
    match = next;
    if (padMode && (match.status !== 'Live' || current()?.done)) padMode = null;
    render();
  }
}

let standings = null;
async function loadList() {
  const [next, table] = await Promise.all([request(`/api/score/${roomId}`), request(`/api/score/${roomId}/table`)]);
  const json = JSON.stringify([next, table]);
  if (json !== listJson) { listJson = json; list = next; standings = table; render(); }
}

function standingsView() {
  if (!standings || !standings.length) return '';
  const showTies = standings.some(row => row.T > 0);
  const head = `<tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>L</th>${showTies ? '<th>T</th>' : ''}<th>NR</th><th>Pts</th><th>NRR</th></tr>`;
  const body = standings.map((row, i) => `<tr><td>${i + 1}</td><td><span style="display:flex;gap:8px;align-items:center">${teamDot(row)}<strong>${esc(row.name)}</strong></span></td><td>${row.P}</td><td>${row.W}</td><td>${row.L}</td>${showTies ? `<td>${row.T}</td>` : ''}<td>${row.NR}</td><td><strong>${row.Pts}</strong></td><td>${row.NRR > 0 ? '+' : ''}${row.NRR.toFixed(3)}</td></tr>`).join('');
  return `<div class="heading"><h1>Points table</h1><p>Win 2 points, tie or no result 1 point. Ranked by points, then net run rate.</p></div>` +
    `<section class="panel table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></section><br>`;
}

async function poll() {
  if (busy || document.hidden || !roomId) return;
  try { await (matchId ? loadMatch() : loadList()); }
  catch (error) {
    if (!match && !list) {
      content.setAttribute('aria-busy', 'false');
      content.innerHTML = panel('Score Board unavailable', `<p class="empty">${esc(error.message)}</p>`);
    }
  }
}

async function act(cmd, message = '') {
  if (busy || !match) return false;
  busy = true;
  try {
    match = await request(`/api/score/${roomId}/${matchId}`, { method: 'POST', body: { seq: match.seq, ...cmd } });
    padMode = null;
    if (dialog.open) dialog.close();
    render();
    if (message) toast(message);
    return true;
  } catch (error) {
    toast(error.message, true);
    try { await loadMatch(true); } catch { /* shown on next poll */ }
    return false;
  } finally { busy = false; }
}

async function copy(value, label) {
  try { await navigator.clipboard.writeText(value); toast(label + ' copied.'); }
  catch {
    dialog.innerHTML = `<header class="panel-head"><h2>Copy link</h2>${button('Close', 'closeDialog', { cls: 'tiny' })}</header><div class="dialog-content"><label class="control">Select and copy the link<input id="copy-value" readonly value="${esc(value)}"></label></div>`;
    dialog.showModal();
    $('copy-value').select();
  }
}

const ACTIONS = {
  run: (v) => act({ action: 'ball', type: 'run', runs: Number(v) }),
  extra: (v) => { padMode = v; render(); },
  extraRuns: (v, v2) => act({ action: 'ball', type: v2, runs: Number(v) }),
  cancelPad: () => { padMode = null; render(); },
  wicket: () => { wk = { type: 'run', kind: 'bowled', runs: 0, out: 'striker', fielder: '' }; wicketDialog(); },
  undo: () => act({ action: 'undo' }),
  swap: () => act({ action: 'swap' }),
  endInnings: () => { if (confirm('End this innings now? Use this only if the batting side cannot continue.')) act({ action: 'endInnings' }); },
  abandon: () => {
    const text = prompt('Abandon the match. Add a reason for the result line (optional):', 'Match abandoned');
    if (text !== null) act({ action: 'abandon', text });
  },
  batter: (v) => act({ action: 'batter', playerId: v }),
  bowler: (v) => act({ action: 'bowler', playerId: v }),
  potm: (v) => act({ action: 'potm', playerId: match.potm?.id === v ? '' : v }, match.potm?.id === v ? 'Player of the match cleared.' : 'Player of the match saved.'),
  copyWatch: () => copy(matchUrl(false), 'Live score link'),
  copyScorer: () => copy(matchUrl(true), 'Scorer link'),
  back: () => { location.href = '/score?room=' + encodeURIComponent(roomId); },
  closeDialog: () => dialog.close()
};

document.addEventListener('click', (event) => {
  const target = event.target.closest('button[data-act]');
  if (!target || target.disabled) return;
  ACTIONS[target.dataset.act]?.(target.dataset.v, target.dataset.v2);
});

document.addEventListener('change', (event) => {
  const form = event.target.closest('form');
  if (!form) return;
  if (form.id === 'wicket-form' && wk) {
    const data = new FormData(form);
    for (const key of ['type', 'kind', 'out', 'fielder', 'runs']) if (data.has(key)) wk[key] = data.get(key);
    if (event.target.name === 'type') wk.runs = 0;
    wicketDialog();
    return;
  }
  if (form.hasAttribute('data-draft') && event.target.name) {
    draft[event.target.name] = event.target.value;
    if (event.target.hasAttribute('data-rerender')) { delete draft.striker; delete draft.nonStriker; delete draft.bowler; render(); }
  }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!['start-form', 'second-form', 'wicket-form'].includes(form.id)) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (form.id === 'wicket-form') {
    normaliseWicket();
    const wicket = { kind: wk.kind, out: wk.kind === 'runout' ? wk.out : 'striker', fielder: wk.fielder || '' };
    await act({ action: 'ball', type: wk.type, runs: wk.runs, wicket }, 'Wicket recorded.');
    return;
  }
  if (data.striker === data.nonStriker) { toast('Choose two different opening batters.', true); return; }
  if (form.id === 'start-form') {
    const ok = await act({ action: 'start', tossWinner: data.toss, choice: data.choice, striker: data.striker, nonStriker: data.nonStriker, bowler: data.bowler }, 'Match started.');
    if (ok) draft = {};
  } else {
    const ok = await act({ action: 'startInnings', striker: data.striker, nonStriker: data.nonStriker, bowler: data.bowler }, 'Second innings started.');
    if (ok) draft = {};
  }
});

if (!roomId) {
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = listView();
} else {
  await poll();
  setInterval(poll, matchId ? 2000 : 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
}
