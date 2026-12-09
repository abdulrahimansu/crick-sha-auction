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

/** A shareable squad announcement with a photo card for each player. */
export async function squadPoster(state, team) {
  const squad = orderSquad(state.players.filter(player => player.soldTo === team.id), team);
  const margin = 48;
  const gap = 12;
  const top = 235;
  const rows = Math.max(1, Math.ceil(squad.length / 7));
  const columns = Math.max(3, Math.ceil(squad.length / rows));
  const cardWidth = Math.floor((WIDTH - 2 * margin - (columns - 1) * gap) / columns);
  const photoHeight = Math.round(cardWidth * 1.2);
  const cardHeight = photoHeight + 58;
  const height = top + rows * cardHeight + (rows - 1) * gap + 102;
  const [logo, ...photos] = await Promise.all([
    loadImage(state.settings.logo),
    ...squad.map(player => loadImage(player.photo)),
  ]);

  const canvas = newCanvas(height);
  const ctx = canvas.getContext('2d');
  background(ctx, height, team.color);
  teamMark(ctx, team, margin, 75, 90);
  if (logo) {
    const scale = Math.min(90 / logo.width, 90 / logo.height);
    ctx.drawImage(logo, WIDTH - margin - 45 - logo.width * scale / 2, 120 - logo.height * scale / 2, logo.width * scale, logo.height * scale);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f5d899';
  const tournament = (state.settings.name || 'Tournament').toUpperCase();
  fit(ctx, tournament, 700, 30, 800, 16);
  ctx.fillText(tournament, WIDTH / 2, 67, 700);
  ctx.fillStyle = '#fff';
  const teamName = team.name.toUpperCase();
  fit(ctx, teamName, 700, 76, 900, 28);
  ctx.fillText(teamName, WIDTH / 2, 137, 700);
  ctx.fillStyle = '#cbd5e1';
  setFont(ctx, 22, 750);
  spacing(ctx, '4px');
  ctx.fillText('orderSquad(state.players.filter(player => player.soldTo === team.id), team) ANNOUNCEMENT', WIDTH / 2, 175);
  spacing(ctx, '0px');
  ctx.fillStyle = rgba(team.color, 0.7);
  ctx.fillRect(margin, 204, WIDTH - 2 * margin, 2);

  if (!squad.length) {
    ctx.fillStyle = '#cbd5e1';
    setFont(ctx, 28, 700);
    ctx.fillText('No players acquired yet', WIDTH / 2, top + 60);
  }
  squad.forEach((player, index) => {
    const row = Math.floor(index / columns);
    const rowCount = Math.min(columns, squad.length - row * columns);
    const rowWidth = rowCount * cardWidth + (rowCount - 1) * gap;
    const x = Math.round((WIDTH - rowWidth) / 2) + index % columns * (cardWidth + gap);
    const y = top + row * (cardHeight + gap);
    const captain = team.captain === player.id;
    const image = photos[index];

    ctx.save();
    roundRect(ctx, x, y, cardWidth, cardHeight, 12);
    ctx.clip();
    ctx.fillStyle = '#111d34';
    ctx.fillRect(x, y, cardWidth, cardHeight);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, cardWidth, photoHeight);
    ctx.clip();
    if (image) drawCover(ctx, image, x, y, cardWidth, photoHeight);
    else {
      ctx.fillStyle = rgba(team.color, 0.45);
      ctx.fillRect(x, y, cardWidth, photoHeight);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      setFont(ctx, cardWidth * 0.32, 850);
      ctx.fillText(initials(player.name), x + cardWidth / 2, y + photoHeight * 0.58);
    }
    ctx.restore();

    if (captain) {
      roundRect(ctx, x + 8, y + 8, 42, 30, 7);
      ctx.fillStyle = '#f5d899';
      ctx.fill();
      ctx.fillStyle = '#131b2e';
      ctx.textAlign = 'center';
      setFont(ctx, 18, 900);
      ctx.fillText('(C)', x + 29, y + 29);
    }
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    const name = player.name;
    const nameWidth = cardWidth - 18;
    fit(ctx, name, nameWidth, 23, 800, 14);
    ctx.fillText(name, x + cardWidth / 2, y + photoHeight + 36, nameWidth);
    ctx.restore();

    roundRect(ctx, x, y, cardWidth, cardHeight, 12);
    ctx.strokeStyle = captain ? '#f5d899' : 'rgba(203,213,225,.5)';
    ctx.lineWidth = captain ? 3 : 1.5;
    ctx.stroke();
  });

  footer(ctx, state, height);
  return canvas;
}

export function canvasBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
