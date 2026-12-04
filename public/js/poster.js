// Shareable posters drawn on a canvas: a "SOLD" poster for one player, a team squad poster,
// and a "highest bid" poster. Everything is drawn in the browser from the auction state.

const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const WIDTH = 1080;

const moneyText = (state, value) => `${state.settings.currency} ${Number(value).toLocaleString('en')}`;
const initials = (name) => (name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();

function rgba(hex, alpha) {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#a685ff';
  const n = parseInt(value.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function loadImage(src) {
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function setFont(ctx, size, weight = 700) {
  ctx.font = `${weight} ${size}px ${FONT}`;
}

// Shrinks the font until the text fits the width; returns the size used.
function fit(ctx, text, maxWidth, size, weight = 800, min = 22) {
  let current = size;
  setFont(ctx, current, weight);
  while (ctx.measureText(text).width > maxWidth && current > min) {
    current -= 2;
    setFont(ctx, current, weight);
  }
  return current;
}

function spacing(ctx, value) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = value;
}

function drawCover(ctx, image, x, y, w, h) {
  const scale = Math.max(w / image.width, h / image.height);
  const iw = image.width * scale;
  const ih = image.height * scale;
  ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

function newCanvas(height) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = height;
  return canvas;
}

function background(ctx, height, color) {
  const base = ctx.createLinearGradient(0, 0, 0, height);
  base.addColorStop(0, '#171329');
  base.addColorStop(1, '#0b0b14');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, WIDTH, height);
  const glow = ctx.createRadialGradient(WIDTH / 2, 420, 40, WIDTH / 2, 420, 760);
  glow.addColorStop(0, rgba(color, 0.55));
  glow.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = rgba(color, 0.08);
  for (let x = -height; x < WIDTH; x += 70) {
    ctx.save();
    ctx.translate(x, 0);
    ctx.rotate(Math.PI / 5.2);
    ctx.fillRect(0, 0, 18, height * 1.6);
    ctx.restore();
  }
  ctx.fillStyle = rgba(color, 1);
  ctx.fillRect(0, 0, WIDTH, 14);
  ctx.fillRect(0, height - 14, WIDTH, 14);
}

function header(ctx, state, logo) {
  const s = state.settings;
  let x = 60;
  if (logo) {
    ctx.save();
    roundRect(ctx, 60, 52, 92, 92, 20);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,.08)';
    ctx.fillRect(60, 52, 92, 92);
    const scale = Math.min(92 / logo.width, 92 / logo.height);
    ctx.drawImage(logo, 60 + (92 - logo.width * scale) / 2, 52 + (92 - logo.height * scale) / 2, logo.width * scale, logo.height * scale);
    ctx.restore();
    x = 176;
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  fit(ctx, (s.name || 'Auction').toUpperCase(), WIDTH - x - 60, 46, 850);
  spacing(ctx, '2px');
  ctx.fillText((s.name || 'Auction').toUpperCase(), x, 98);
  spacing(ctx, '0px');
  ctx.fillStyle = 'rgba(255,255,255,.62)';
  setFont(ctx, 28, 600);
  ctx.fillText([s.sport, 'Player Auction'].filter(Boolean).join(' · '), x, 138);
}

function footer(ctx, state, height) {
  const s = state.settings;
  const when = s.date ? new Date(s.date + 'Z').toLocaleString([], { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) : '';
  const line = [s.presenter && 'Presented by ' + s.presenter, when, s.place].filter(Boolean).join('  ·  ');
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,.55)';
  fit(ctx, line || 'Crick Sha Auction Arena', WIDTH - 120, 26, 600, 16);
  ctx.fillText(line || 'Crick Sha Auction Arena', WIDTH / 2, height - 44);
}

function photoFrame(ctx, image, name, x, y, w, h, color) {
  ctx.save();
  ctx.shadowColor = rgba(color, 0.7);
  ctx.shadowBlur = 60;
  roundRect(ctx, x, y, w, h, 48);
  ctx.fillStyle = '#241f3c';
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, x, y, w, h, 48);
  ctx.clip();
  if (image) drawCover(ctx, image, x, y, w, h);
  else {
    const fill = ctx.createLinearGradient(x, y, x + w, y + h);
    fill.addColorStop(0, '#7048bf');
    fill.addColorStop(1, '#392158');
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#eee0ff';
    ctx.textAlign = 'center';
    setFont(ctx, 190, 850);
    ctx.fillText(initials(name), x + w / 2, y + h / 2 + 66);
  }
  ctx.restore();
  roundRect(ctx, x, y, w, h, 48);
  ctx.lineWidth = 10;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function teamMark(ctx, team, x, y, size) {
  roundRect(ctx, x, y, size, size, size * 0.24);
  ctx.fillStyle = team?.color || '#a685ff';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  setFont(ctx, size * 0.46, 850);
  ctx.fillText(initials(team?.name), x + size / 2, y + size * 0.65);
}

/** Poster for one player who was sold. `title` is the big word at the top. */
export async function soldPoster(state, result, { title = 'SOLD!' } = {}) {
  const height = 1440;
  const player = state.players.find(item => item.id === result.playerId);
  const team = state.teams.find(item => item.id === result.teamId);
  const color = team?.color || '#a685ff';
  const [photo, logo] = await Promise.all([loadImage(player?.photo), loadImage(state.settings.logo)]);
  const canvas = newCanvas(height);
  const ctx = canvas.getContext('2d');
  background(ctx, height, color);
  header(ctx, state, logo);

  ctx.textAlign = 'center';
  ctx.save();
  ctx.shadowColor = 'rgba(255, 196, 80, .55)';
  ctx.shadowBlur = 40;
  const gold = ctx.createLinearGradient(0, 210, 0, 340);
  gold.addColorStop(0, '#fff0b8');
  gold.addColorStop(1, '#ffb43c');
  ctx.fillStyle = gold;
  fit(ctx, title, WIDTH - 140, 160, 900, 70);
  spacing(ctx, '6px');
  ctx.fillText(title, WIDTH / 2, 335);
  spacing(ctx, '0px');
  ctx.restore();

  photoFrame(ctx, photo, player?.name, 280, 372, 520, 520, color);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  const name = player?.name || 'Player';
  fit(ctx, name, WIDTH - 120, 88, 850, 40);
  ctx.fillText(name, WIDTH / 2, 984);
  const sub = [player?.icon && '★ ICON PLAYER', player?.club, player?.place, player?.battingStyle, player?.bowlingStyle].filter(Boolean).join('  ·  ');
  if (sub) {
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    fit(ctx, sub, WIDTH - 140, 36, 600, 20);
    ctx.fillText(sub, WIDTH / 2, 1038);
  }

  roundRect(ctx, 60, 1074, 960, 124, 30);
  ctx.fillStyle = rgba(color, 0.22);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = rgba(color, 0.9);
  ctx.stroke();
  teamMark(ctx, team, 92, 1096, 80);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,.7)';
  setFont(ctx, 24, 700);
  spacing(ctx, '4px');
  ctx.fillText('SOLD TO', 200, 1130);
  spacing(ctx, '0px');
  ctx.fillStyle = '#ffffff';
  const teamName = team?.name || 'Team';
  fit(ctx, teamName, 790, 60, 850, 30);
  ctx.fillText(teamName, 200, 1178);

  ctx.textAlign = 'center';
  ctx.save();
  ctx.shadowColor = 'rgba(80, 227, 170, .45)';
  ctx.shadowBlur = 36;
  ctx.fillStyle = '#50e3aa';
  const price = moneyText(state, result.amount);
  fit(ctx, price, WIDTH - 120, 128, 900, 60);
  ctx.fillText(price, WIDTH / 2, 1334);
  ctx.restore();

  footer(ctx, state, height);
  return canvas;
}

/** The single most expensive sale so far, or null when nothing has been sold. */
export function topBuyResult(state) {
  const sold = state.players.filter(player => player.status === 'Sold' && player.soldTo);
  if (!sold.length) return null;
  const top = sold.reduce((best, player) => player.soldFor > best.soldFor ? player : best);
  return { playerId: top.id, teamId: top.soldTo, amount: top.soldFor };
}

/** Squad order: icon player(s) first, then the captain, then everyone else by price. */
export function orderSquad(players, team) {
  const rank = (player) => player.icon ? (player.assigned ? 0 : 1) : team?.captain === player.id ? 2 : 3;
  return [...players].sort((a, b) => rank(a) - rank(b) || b.soldFor - a.soldFor);
}

/** Squad poster for one team: its players, what each cost, and the budget left. */
export async function squadPoster(state, team) {
  const s = state.settings;
  const squad = orderSquad(state.players.filter(player => player.soldTo === team.id), team);
  const spent = squad.reduce((sum, player) => sum + player.soldFor, 0);
  const rowHeight = 116;
  const listTop = 640;
  const height = Math.max(1100, listTop + Math.max(squad.length, 1) * rowHeight + 150);
  const [logo, ...photos] = await Promise.all([loadImage(s.logo), ...squad.map(player => loadImage(player.photo))]);
  const canvas = newCanvas(height);
  const ctx = canvas.getContext('2d');
  background(ctx, height, team.color);
  header(ctx, state, logo);

  teamMark(ctx, team, WIDTH / 2 - 90, 200, 180);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  fit(ctx, team.name, WIDTH - 120, 92, 900, 40);
  ctx.fillText(team.name, WIDTH / 2, 470);
  ctx.fillStyle = 'rgba(255,255,255,.65)';
  setFont(ctx, 30, 700);
  spacing(ctx, '6px');
  ctx.fillText('OFFICIAL SQUAD', WIDTH / 2, 520);
  spacing(ctx, '0px');

  const stats = [
    ['PLAYERS', `${squad.length} / ${s.rosterSize}`],
    ['SPENT', moneyText(state, spent)],
    ['BUDGET LEFT', moneyText(state, s.budget - spent)]
  ];
  stats.forEach(([label, value], index) => {
    const x = 60 + index * 330;
    roundRect(ctx, x, 548, 300, 66, 18);
    ctx.fillStyle = rgba(team.color, 0.2);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    setFont(ctx, 17, 700);
    ctx.fillText(label, x + 150, 570);
    ctx.fillStyle = '#ffffff';
    fit(ctx, value, 270, 28, 850, 16);
    ctx.fillText(value, x + 150, 602);
  });

  if (!squad.length) {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    setFont(ctx, 40, 600);
    ctx.fillText('No players acquired yet', WIDTH / 2, listTop + 80);
  }
  squad.forEach((player, index) => {
    const y = listTop + index * rowHeight;
    roundRect(ctx, 60, y, 960, rowHeight - 14, 24);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.fill();
    // photo
    ctx.save();
    roundRect(ctx, 76, y + 8, 82, 82, 18);
    ctx.clip();
    if (photos[index]) drawCover(ctx, photos[index], 76, y + 8, 82, 82);
    else {
      ctx.fillStyle = '#4a3480';
      ctx.fillRect(76, y + 8, 82, 82);
      ctx.fillStyle = '#eee0ff';
      ctx.textAlign = 'center';
      setFont(ctx, 34, 850);
      ctx.fillText(initials(player.name), 117, y + 62);
    }
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    const label = (player.icon ? '★ ' : '') + player.name + (team.captain === player.id ? '  (C)' : '');
    fit(ctx, label, 540, 38, 800, 22);
    ctx.fillText(label, 176, y + 46);
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    const role = player.icon ? 'ICON' : team.captain === player.id ? 'CAPTAIN' : '';
    const detail = [role, player.club, player.place, player.battingStyle, player.bowlingStyle].filter(Boolean).join('  ·  ');
    fit(ctx, detail, 540, 26, 600, 16);
    ctx.fillText(detail, 176, y + 82);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#50e3aa';
    const price = player.assigned ? 'ICON' : moneyText(state, player.soldFor);
    fit(ctx, price, 250, 40, 850, 20);
    ctx.fillText(price, 996, y + 64);
  });

  footer(ctx, state, height);
  return canvas;
}

export function canvasBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
