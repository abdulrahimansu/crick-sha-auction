// Score overlays for live streams (OBS Browser source). Every design is a "theme": a layout plus a colour palette
// (the palettes live in css/score.css as .ov-t-<id>). Pass ?overlay=1&theme=<id> on the match link to pick one.

export const THEMES = [
  { id: 'midnight', name: 'Midnight', layout: 'bar', note: 'Dark and gold, full width at the bottom' },
  { id: 'neon', name: 'Neon', layout: 'bar', note: 'Cyan and pink on dark purple' },
  { id: 'sunset', name: 'Sunset', layout: 'bar', note: 'Warm orange and crimson' },
  { id: 'emerald', name: 'Emerald', layout: 'bar', note: 'Deep green with gold highlights' },
  { id: 'frosted', name: 'Frosted glass', layout: 'bar', note: 'See-through bar that blurs the video behind it' },
  { id: 'topbar', name: 'Top bar', layout: 'bar', note: 'Same as Midnight, but along the top of the screen' },
  { id: 'tvlight', name: 'TV strip', layout: 'strip', note: 'White and purple broadcast strip with both team names' },
  { id: 'tvdark', name: 'TV strip dark', layout: 'strip', note: 'Dark navy and orange broadcast strip' },
  { id: 'card', name: 'Corner card', layout: 'card', note: 'Compact score card in the top-left corner' },
  { id: 'pill', name: 'Mini pill', layout: 'pill', note: 'Slim one-line score at the bottom-left' },
  { id: 'worldcup', name: 'World Cup', layout: 'icc', note: 'Three parts like big ICC broadcasts: batters left, score in the middle, bowler right' },
  { id: 'ipl', name: 'Angled IPL style', layout: 'ipl', note: 'Slanted score box with a ticker line under it, floating above the bottom edge' },
  { id: 'slim', name: 'Slim ticker', layout: 'slim', note: 'A thin single line that covers as little of the play as possible' }
];

export const themeById = (id) => THEMES.find((theme) => theme.id === id) || THEMES[0];

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));
const fixed = (value) => Number(value || 0).toFixed(2);
const abbr = (name) => {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words.slice(0, 3).map((word) => word[0]).join('') : String(name).slice(0, 3)).toUpperCase();
};
const kindOf = (label) => label === 'W' ? 'w' : (label === '4' || label === '6') ? 'b' : /^(Wd|Nb|B|Lb)/i.test(label) ? 'x' : '';
const chips = (inn) => inn.thisOver.map((label) => `<span class="ov-ball ${kindOf(label)}">${esc(label)}</span>`).join('');

/** One shape for every layout: what is on screen (idle, live or finished) and the numbers to show. */
function model(m) {
  const inn = m.innings[m.innings.length - 1];
  const live = m.status === 'Live' ? '<span class="ov-live"><i></i>LIVE</span>' : `<span class="ov-live off">${esc(m.status)}</span>`;
  if (!inn) return { mode: 'idle', tag: live, a: m.teams[0].name, b: m.teams[1].name, title: m.title, text: `${m.teams[0].name} v ${m.teams[1].name}` };
  if (m.status === 'Finished' && m.result) {
    return { mode: 'result', tag: '<span class="ov-live off">Result</span>', title: m.title, text: m.result.text, a: m.teams[0].name, b: m.teams[1].name };
  }
  const chasing = m.innings.length > 1 && !inn.done && m.status === 'Live';
  const sub = chasing
    ? `${esc(inn.team)} need <b>${inn.need}</b> from <b>${inn.ballsLeft}</b> balls · RRR <b>${fixed(inn.requiredRate)}</b>`
    : `CRR <b>${fixed(inn.runRate)}</b>${inn.target ? ` · Target <b>${inn.target}</b>` : ''}`;
  const bowlTeam = m.teams.find((team) => team.id !== inn.teamId) || m.teams[1];
  return {
    mode: 'live', tag: live, inn, sub, title: m.title,
    batters: inn.batting.filter((b) => b.striker || b.nonStriker),
    bowler: inn.bowling.find((b) => b.current),
    label: inn.index === 0 ? '1st innings' : '2nd innings',
    battingTeam: inn.team, bowlingTeam: bowlTeam.name,
    text: `${inn.team} ${inn.runs}/${inn.wickets} (${inn.overs} ov)`
  };
}

// ---- Layouts --------------------------------------------------------------------------------------

function bar(t, d) {
  const cls = `ov-bar ov-t-${t.id}`;
  if (d.mode === 'idle') return `<div class="${cls}"><div class="ov-side"></div><div class="ov-center"><div class="ov-tag">${d.tag}</div><strong>${esc(d.a)}<em>v</em>${esc(d.b)}</strong><small>${esc(d.title)}</small></div><div class="ov-side"></div></div>`;
  if (d.mode === 'result') return `<div class="${cls}"><div class="ov-side"></div><div class="ov-center"><div class="ov-tag">${d.tag}</div><strong>${esc(d.text)}</strong><small>${esc(d.title)}</small></div><div class="ov-side"></div></div>`;
  const { inn, bowler } = d;
  return `<div class="${cls}">
    <div class="ov-side ov-bat">${d.batters.map((b) => `<div class="ov-row ${b.striker ? 'on' : ''}"><span class="ov-name">${esc(b.name)}</span><span class="ov-figs"><b>${b.runs}</b><small>(${b.balls})</small></span></div>`).join('')}</div>
    <div class="ov-center" style="--team:${esc(inn.color || '#8b5cf6')}">
      <div class="ov-tag">${d.tag}<span>${d.label}</span></div>
      <div class="ov-line"><span class="ov-team">${esc(inn.team)}</span><span class="ov-score">${inn.runs}<i>/</i>${inn.wickets}</span><span class="ov-overs">${esc(inn.overs)} <small>ov</small></span></div>
      <div class="ov-sub">${d.sub}</div>
    </div>
    <div class="ov-side ov-bowl">
      ${bowler ? `<div class="ov-row"><span class="ov-name">${esc(bowler.name)}</span><span class="ov-figs"><b>${bowler.runs}-${bowler.wickets}</b><small>${esc(bowler.overs)} ov</small></span></div>` : ''}
      <div class="ov-over">${chips(inn)}</div>
    </div></div>`;
}

function strip(t, d) {
  const cls = `ov-strip ov-t-${t.id}`;
  if (d.mode !== 'live') {
    const text = d.mode === 'idle' ? `${esc(d.a)}<em>v</em>${esc(d.b)}` : esc(d.text);
    return `<div class="${cls} msg"><div class="st-team">${esc(d.a)}</div><div class="st-center wide"><div class="st-msg">${text}</div><small>${d.mode === 'idle' ? esc(d.title) : 'Result'}</small></div><div class="st-team">${esc(d.b)}</div></div>`;
  }
  const { inn, bowler } = d;
  const row = (b) => `<div class="st-row ${b.striker ? 'on' : ''}"><span class="st-name">${esc(b.name)}</span><b>${b.runs}</b><small>${b.balls}</small></div>`;
  return `<div class="${cls}" style="--team:${esc(inn.color || '#8b5cf6')}">
    <div class="st-team">${esc(d.battingTeam)}</div>
    <div class="st-block">${d.batters.map(row).join('')}</div>
    <div class="st-center"><div class="st-score"><span class="st-ab">${esc(abbr(d.battingTeam))}</span><b>${inn.runs}-${inn.wickets}</b><span class="st-ov">${esc(inn.overs)} (${inn.maxOvers})</span></div><small>${d.label}${inn.target ? ` · Target ${inn.target}` : ''}</small></div>
    <div class="st-block">${bowler ? `<div class="st-row"><span class="st-name">${esc(bowler.name)}</span><b>${bowler.wickets}-${bowler.runs}</b><small>${esc(bowler.overs)}</small></div>` : ''}<div class="ov-over left">${chips(inn)}</div></div>
    <div class="st-team">${esc(d.bowlingTeam)}</div></div>`;
}

function card(t, d) {
  const cls = `ov-card ov-t-${t.id}`;
  if (d.mode !== 'live') return `<div class="${cls}"><div class="cd-head">${d.tag}<span>${esc(d.title)}</span></div><div class="cd-msg">${d.mode === 'idle' ? `${esc(d.a)}<em>v</em>${esc(d.b)}` : esc(d.text)}</div></div>`;
  const { inn, bowler } = d;
  return `<div class="${cls}" style="--team:${esc(inn.color || '#8b5cf6')}">
    <div class="cd-head">${d.tag}<span>${d.label}</span></div>
    <div class="cd-main"><span class="cd-team">${esc(inn.team)}</span><span class="cd-score">${inn.runs}<i>/</i>${inn.wickets}</span><span class="cd-ov">${esc(inn.overs)} ov</span></div>
    <div class="cd-sub">${d.sub}</div>
    <div class="cd-rows">${d.batters.map((b) => `<div class="cd-row ${b.striker ? 'on' : ''}"><span>${esc(b.name)}</span><span><b>${b.runs}</b> <small>(${b.balls})</small></span></div>`).join('')}
      ${bowler ? `<div class="cd-row bowl"><span>${esc(bowler.name)}</span><span><b>${bowler.wickets}-${bowler.runs}</b> <small>${esc(bowler.overs)} ov</small></span></div>` : ''}</div>
    <div class="cd-over">${chips(inn)}</div></div>`;
}

function pill(t, d) {
  const cls = `ov-pill ov-t-${t.id}`;
  if (d.mode !== 'live') return `<div class="${cls}"><span class="pl-badge" style="--team:#5b2fc9">${d.mode === 'idle' ? 'MATCH' : 'RESULT'}</span><span class="pl-info">${d.mode === 'idle' ? `${esc(d.a)} v ${esc(d.b)}` : esc(d.text)}</span></div>`;
  const { inn } = d;
  return `<div class="${cls}" style="--team:${esc(inn.color || '#8b5cf6')}">
    <span class="pl-badge">${esc(abbr(inn.team))}</span><span class="pl-score">${inn.runs}/${inn.wickets}</span><span class="pl-ov">${esc(inn.overs)} ov</span>
    <span class="pl-info">${d.sub}</span><span class="ov-over">${chips(inn)}</span></div>`;
}

// Three parts: batters (strike arrow), score box in the middle with the match situation, bowler and this over.
function icc(t, d) {
  const cls = `ov-icc ov-t-${t.id}`;
  if (d.mode !== 'live') return `<div class="${cls} msg"><div class="ic-msg">${d.mode === 'idle' ? `${esc(d.a)} <em>v</em> ${esc(d.b)}` : esc(d.text)}</div><small>${esc(d.title)}</small></div>`;
  const { inn, bowler } = d;
  const bat = (b) => `<div class="ic-bat ${b.striker ? 'on' : ''}"><span class="ic-arrow"></span><span class="ic-name">${esc(b.name)}</span><b>${b.runs}</b><small>${b.balls}</small></div>`;
  return `<div class="${cls}">
    <div class="ic-side">${d.batters.map(bat).join('')}</div>
    <div class="ic-mid">
      <div class="ic-top"><span class="ic-team">${esc(abbr(inn.team))}</span><span class="ic-score">${inn.runs}-${inn.wickets}</span><span class="ic-overs">${esc(inn.overs)} ov</span></div>
      <div class="ic-sub">${d.sub}</div>
    </div>
    <div class="ic-side ic-r">
      ${bowler ? `<div class="ic-bowl"><span class="ic-name">${esc(bowler.name)}</span><b>${bowler.wickets}-${bowler.runs}</b><small>${esc(bowler.overs)} ov</small></div>` : ''}
      <div class="ov-over">${chips(inn)}</div>
    </div></div>`;
}

// Slanted score box floating above the bottom edge, with a ticker line underneath.
function ipl(t, d) {
  const cls = `ov-ipl ov-t-${t.id}`;
  if (d.mode !== 'live') {
    const text = d.mode === 'idle' ? `${esc(d.a)} v ${esc(d.b)}` : esc(d.text);
    return `<div class="${cls}"><div class="ip-main"><div class="ip-box"><span class="ip-team">${d.mode === 'idle' ? 'Upcoming' : 'Result'}</span><span class="ip-score sm">${text}</span></div></div><div class="ip-ticker"><span>${esc(d.title)}</span></div></div>`;
  }
  const { inn, bowler } = d;
  return `<div class="${cls}">
    <div class="ip-main">
      <div class="ip-box"><span class="ip-team">${esc(inn.team)}</span><span class="ip-score">${inn.runs}/${inn.wickets}</span><span class="ip-ov">${esc(inn.overs)} ov</span></div>
      <div class="ip-bats">${d.batters.map((b) => `<span class="${b.striker ? 'on' : ''}">${esc(b.name)} <b>${b.runs}</b> (${b.balls})</span>`).join('')}</div>
      ${bowler ? `<div class="ip-bats ip-bowl"><span>${esc(bowler.name)} <b>${bowler.wickets}-${bowler.runs}</b> (${esc(bowler.overs)})</span></div>` : ''}
    </div>
    <div class="ip-ticker"><span>${d.sub}</span><span class="ov-over">${chips(inn)}</span></div>
  </div>`;
}

// One line of text, 40px high: team, score, batters, bowler and the situation.
function slim(t, d) {
  const cls = `ov-slim ov-t-${t.id}`;
  if (d.mode !== 'live') return `<div class="${cls}"><span class="sl-team">${d.mode === 'idle' ? 'MATCH' : 'RESULT'}</span><span class="sl-info">${d.mode === 'idle' ? `${esc(d.a)} v ${esc(d.b)}` : esc(d.text)}</span></div>`;
  const { inn, bowler } = d;
  const bats = d.batters.map((b) => `${esc(b.name)} ${b.runs}(${b.balls})${b.striker ? '*' : ''}`).join('  ·  ');
  return `<div class="${cls}"><span class="sl-team">${esc(abbr(inn.team))}</span><b>${inn.runs}/${inn.wickets}</b><span class="sl-ov">${esc(inn.overs)} ov</span><span class="sl-info">${bats}</span><span class="sl-info">${bowler ? `${esc(bowler.name)} ${bowler.wickets}-${bowler.runs}` : ''}</span><span class="sl-info sl-sub">${d.sub}</span></div>`;
}

const LAYOUTS = { bar, strip, card, pill, icc, ipl, slim };

/** The overlay for a match (as returned by the score API) in the chosen theme. */
export function overlayHtml(m, themeId) {
  if (!m) return '';
  const theme = themeById(themeId);
  return LAYOUTS[theme.layout](theme, model(m));
}

/** A made-up second innings chase, so every design can be previewed before a real match is live. */
export function sampleMatch(base) {
  const teams = base?.teams?.length === 2 ? base.teams
    : [{ id: 'a', name: 'Team A', color: '#8b5cf6', players: [] }, { id: 'b', name: 'Team B', color: '#22c8f6', players: [] }];
  const names = (team, fallback) => (team.players?.length >= 4 ? team.players.map((p) => p.name) : fallback);
  const bat = names(teams[1], ['R. Sharma', 'V. Kohli', 'S. Gill', 'H. Pandya']);
  const bowl = names(teams[0], ['J. Bumrah', 'M. Shami', 'R. Jadeja', 'K. Yadav']);
  const overs = base?.overs || 5;
  const innings = [
    { index: 0, team: teams[0].name, teamId: teams[0].id, color: teams[0].color, runs: 78, wickets: 4, overs: `${overs}.0`, maxOvers: overs, done: true, runRate: 78 / overs, batting: [], bowling: [], thisOver: [] },
    {
      index: 1, team: teams[1].name, teamId: teams[1].id, color: teams[1].color, runs: 47, wickets: 2, overs: '3.4', maxOvers: overs, done: false,
      runRate: 12.82, target: 79, need: 32, ballsLeft: overs * 6 - 22, requiredRate: (32 / Math.max(1, overs * 6 - 22)) * 6,
      batting: [{ name: bat[0], runs: 24, balls: 11, striker: true }, { name: bat[1], runs: 9, balls: 7, nonStriker: true }],
      bowling: [{ name: bowl[3] || bowl[0], runs: 11, wickets: 1, overs: '0.4', current: true }],
      thisOver: ['1', '4', 'Wd', 'W']
    }
  ];
  return { status: 'Live', title: base?.title || 'Sample match', teams, innings, result: null };
}
