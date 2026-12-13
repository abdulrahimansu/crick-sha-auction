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
  const dy = ih > h ? (h - ih) * 0.12 : (h - ih) / 2;
  ctx.drawImage(image, x + (w - iw) / 2, y + dy, iw, ih);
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
  const sub = player?.place?.trim() || '';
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
  const rank = (player) => player.icon ? (player.assigned ? 0 : 1) : (player.isCaptain || team?.captain === player.id) ? 2 : 3;
  return [...players].sort((a, b) => rank(a) - rank(b) || b.soldFor - a.soldFor);
}

function fitTruncate(ctx, text, maxWidth, size, weight = 700, min = 12) {
  fit(ctx, text, maxWidth, size, weight, min);
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out.trimEnd() + '…';
}

function drawContain(ctx, image, x, y, w, h) {
  const scale = Math.min(w / image.width, h / image.height);
  const iw = image.width * scale;
  const ih = image.height * scale;
  ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

function squadBackground(ctx, W, H, stadium, teamColor) {
  if (stadium) {
    drawCover(ctx, stadium, 0, 0, W, H);
    const overlay = ctx.createLinearGradient(0, 0, 0, H);
    overlay.addColorStop(0, 'rgba(6, 13, 30, 0.92)');
    overlay.addColorStop(0.28, 'rgba(9, 18, 38, 0.78)');
    overlay.addColorStop(0.72, 'rgba(8, 16, 30, 0.48)');
    overlay.addColorStop(1, 'rgba(6, 18, 14, 0.72)');
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, W, H);
  } else {
    const base = ctx.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, '#071126');
    base.addColorStop(0.42, '#0b1b38');
    base.addColorStop(0.78, '#0c2130');
    base.addColorStop(0.92, '#10301e');
    base.addColorStop(1, '#07180f');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);

    // Subtle stadium floodlight glows on left and right
    const leftLight = ctx.createRadialGradient(40, H * 0.48, 10, 40, H * 0.48, 420);
    leftLight.addColorStop(0, 'rgba(255, 245, 215, 0.18)');
    leftLight.addColorStop(1, 'rgba(255, 245, 215, 0)');
    ctx.fillStyle = leftLight;
    ctx.fillRect(0, 0, W, H);

    const rightLight = ctx.createRadialGradient(W - 40, H * 0.48, 10, W - 40, H * 0.48, 420);
    rightLight.addColorStop(0, 'rgba(255, 245, 215, 0.18)');
    rightLight.addColorStop(1, 'rgba(255, 245, 215, 0)');
    ctx.fillStyle = rightLight;
    ctx.fillRect(0, 0, W, H);

    // Subtle pitch glow at the bottom center
    const pitchGlow = ctx.createRadialGradient(W / 2, H + 40, 40, W / 2, H + 40, W * 0.55);
    pitchGlow.addColorStop(0, 'rgba(66, 155, 82, 0.28)');
    pitchGlow.addColorStop(1, 'rgba(66, 155, 82, 0)');
    ctx.fillStyle = pitchGlow;
    ctx.fillRect(0, 0, W, H);
  }

  // Subtle team accent glow behind header
  const accent = ctx.createRadialGradient(W / 2, 110, 20, W / 2, 110, 520);
  accent.addColorStop(0, rgba(teamColor, 0.22));
  accent.addColorStop(1, rgba(teamColor, 0));
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, W, 320);

  // Subtle edge vignette
  const vignette = ctx.createRadialGradient(W / 2, H / 2, W * 0.32, W / 2, H / 2, W * 0.72);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(2,6,16,0.52)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
}

/** Squad poster for one team: landscape announcement grid with photo, name, and role/place. */
export async function squadPoster(state, team) {
  const s = state.settings;
  const squad = orderSquad(state.players.filter(player => player.soldTo === team.id), team);
  const n = squad.length;

  let rows = [];
  if (n > 0) {
    if (n <= 6) {
      rows = [squad];
    } else if (n <= 14) {
      const topCount = Math.ceil(n / 2);
      rows = [squad.slice(0, topCount), squad.slice(topCount)];
    } else {
      const perRow = Math.ceil(n / 3);
      for (let i = 0; i < n; i += perRow) rows.push(squad.slice(i, i + perRow));
    }
  }

  const W = 1600;
  const H = rows.length >= 3 ? 1160 : 960;
  const [stadium, tournamentLogo, teamLogo, ...photos] = await Promise.all([
    loadImage('/images/stadium.jpg'),
    loadImage(s.logo),
    loadImage(team.logo),
    ...squad.map(player => loadImage(player.photo))
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  squadBackground(ctx, W, H, stadium, team.color);

  // Header: Left team logo, Center tournament + team name + subtitle, Right tournament logo
  if (teamLogo) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 18;
    drawContain(ctx, teamLogo, 64, 34, 132, 132);
    ctx.restore();
  } else {
    teamMark(ctx, team, 80, 52, 96);
  }

  if (tournamentLogo) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 18;
    drawContain(ctx, tournamentLogo, W - 64 - 132, 34, 132, 132);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  const tourneyTitle = (s.name || 'Auction').toUpperCase();
  ctx.fillStyle = '#e8c97a';
  setFont(ctx, 18, 700);
  spacing(ctx, '4px');
  ctx.fillText(tourneyTitle, W / 2, 64);
  spacing(ctx, '0px');

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ffffff';
  const teamTitle = (team.name || 'Team').toUpperCase();
  let titleSize = 74;
  ctx.font = `italic 900 ${titleSize}px ${FONT}`;
  while (ctx.measureText(teamTitle).width > W - 460 && titleSize > 34) {
    titleSize -= 2;
    ctx.font = `italic 900 ${titleSize}px ${FONT}`;
  }
  ctx.fillText(teamTitle, W / 2, 132);
  ctx.restore();

  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  setFont(ctx, 17, 700);
  spacing(ctx, '6px');
  ctx.fillText('SQUAD ANNOUNCEMENT', W / 2, 168);
  spacing(ctx, '0px');

  // Player Card Grid
  const gridTop = 202;
  const gridBottom = H - 104;
  const availH = gridBottom - gridTop;
  const availW = W - 128;

  if (!n) {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    setFont(ctx, 36, 600);
    ctx.fillText('No players acquired yet', W / 2, gridTop + availH / 2);
  } else {
    const rowGap = 22;
    const colGap = 16;
    const maxCols = Math.max(...rows.map(r => r.length));
    let cardH = Math.min(315, Math.floor((availH - (rows.length - 1) * rowGap) / rows.length));
    let cardW = Math.min(Math.floor(cardH * 0.68), Math.floor((availW - (maxCols - 1) * colGap) / maxCols));
    cardH = Math.min(cardH, Math.round(cardW / 0.63));

    const totalGridH = rows.length * cardH + (rows.length - 1) * rowGap;
    const startY = gridTop + Math.floor((availH - totalGridH) / 2);

    let photoIndex = 0;
    rows.forEach((row, rIdx) => {
      const rowW = row.length * cardW + (row.length - 1) * colGap;
      const startX = Math.floor((W - rowW) / 2);
      const cy = startY + rIdx * (cardH + rowGap);

      row.forEach((player, cIdx) => {
        const cx = startX + cIdx * (cardW + colGap);
        const photo = photos[photoIndex++];
        const photoH = Math.round(cardH * 0.78);
        const barH = cardH - photoH;

        // Card drop shadow
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.48)';
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 6;
        ctx.fillStyle = '#09172e';
        ctx.fillRect(cx, cy, cardW, cardH);
        ctx.restore();

        // Photo region
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx, cy, cardW, photoH);
        ctx.clip();
        if (photo) {
          drawCover(ctx, photo, cx, cy, cardW, photoH);
        } else {
          const fallback = ctx.createLinearGradient(cx, cy, cx, cy + photoH);
          fallback.addColorStop(0, '#1e355e');
          fallback.addColorStop(1, '#0d1b33');
          ctx.fillStyle = fallback;
          ctx.fillRect(cx, cy, cardW, photoH);
          ctx.fillStyle = 'rgba(255,255,255,0.82)';
          ctx.textAlign = 'center';
          setFont(ctx, Math.round(cardW * 0.32), 800);
          ctx.fillText(initials(player.name), cx + cardW / 2, cy + photoH / 2 + Math.round(cardW * 0.11));
        }
        ctx.restore();

        // Dark navy nameplate bar
        ctx.fillStyle = '#09172e';
        ctx.fillRect(cx, cy + photoH, cardW, barH);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(cx, cy + photoH, cardW, 1.5);

        const isCaptain = !!(player.isCaptain || team.captain === player.id);
        const roleTag = player.icon ? 'ICON' : isCaptain ? 'CAPTAIN' : '';
        const placeTag = (player.place || '').trim();
        const subText = [roleTag, placeTag].filter(Boolean).join(' · ').toUpperCase();

        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        const maxTextW = cardW - 14;
        const nameSize = Math.max(14, Math.min(20, Math.round(cardW * 0.105)));
        const fittedName = fitTruncate(ctx, player.name || 'Player', maxTextW, nameSize, 750, 12);

        if (subText) {
          ctx.fillText(fittedName, cx + cardW / 2, cy + photoH + Math.round(barH * 0.46));
          ctx.fillStyle = roleTag ? '#e8c97a' : 'rgba(198, 218, 250, 0.82)';
          const subSize = Math.max(10, Math.min(13, Math.round(cardW * 0.068)));
          const fittedSub = fitTruncate(ctx, subText, maxTextW, subSize, 700, 9);
          ctx.fillText(fittedSub, cx + cardW / 2, cy + photoH + Math.round(barH * 0.82));
        } else {
          ctx.fillText(fittedName, cx + cardW / 2, cy + photoH + Math.round(barH * 0.62));
        }

        // Crisp thin light border
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 2;
        ctx.strokeRect(cx + 1, cy + 1, cardW - 2, cardH - 2);
      });
    });
  }

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(64, H - 82, W - 128, 1);

  const when = s.date
    ? new Date(s.date + 'Z').toLocaleString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).toUpperCase()
    : '';
  const venue = (s.place || '').trim();

  ctx.textAlign = 'left';
  if (when && venue) {
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    setFont(ctx, 15, 700);
    spacing(ctx, '2px');
    ctx.fillText(when, 64, H - 52);
    spacing(ctx, '0px');
    ctx.fillStyle = '#ffffff';
    fit(ctx, venue, W * 0.55, 22, 750, 14);
    ctx.fillText(venue, 64, H - 24);
  } else if (when || venue) {
    ctx.fillStyle = '#ffffff';
    fit(ctx, when || venue, W * 0.55, 20, 700, 14);
    ctx.fillText(when || venue, 64, H - 36);
  }

  if (s.presenter) {
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    setFont(ctx, 13, 700);
    spacing(ctx, '2px');
    ctx.fillText('PRESENTED BY', W - 64, H - 52);
    spacing(ctx, '0px');
    ctx.fillStyle = '#ffffff';
    fit(ctx, s.presenter, W * 0.35, 22, 750, 14);
    ctx.fillText(s.presenter, W - 64, H - 24);
  }

  return canvas;
}

export const SPONSOR_THEMES = {
  royal:   { label: 'Royal Blue & Gold',     bg0: '#0a3a8a', bg1: '#07225e', bg2: '#030e2c', badge0: '#0c234d', badge1: '#040e24', rib0: '#a31621', rib1: '#6e0810', rib2: '#3b0206', gold0: '#fff2b2', gold1: '#e5a922', gold2: '#ffe082', glow: 'rgba(120,190,255,0.16)' },
  emerald: { label: 'Emerald Green & Gold',  bg0: '#0a5c36', bg1: '#063b22', bg2: '#021a0f', badge0: '#093822', badge1: '#03170d', rib0: '#b8860b', rib1: '#7d5604', rib2: '#422c02', gold0: '#fff5c2', gold1: '#f0b828', gold2: '#ffe38a', glow: 'rgba(90,230,150,0.16)' },
  crimson: { label: 'Crimson Red & Gold',    bg0: '#7a0f1c', bg1: '#4d0811', bg2: '#1f0206', badge0: '#3d0911', badge1: '#1a0307', rib0: '#162d59', rib1: '#0b1833', rib2: '#050b18', gold0: '#fff2b2', gold1: '#e8a825', gold2: '#ffe082', glow: 'rgba(255,120,120,0.16)' },
  purple:  { label: 'Midnight Purple & Gold',bg0: '#4a1878', bg1: '#2b0d4d', bg2: '#120424', badge0: '#2a0f47', badge1: '#11051f', rib0: '#9e1946', rib1: '#630c2a', rib2: '#330515', gold0: '#fff2b2', gold1: '#e8ae28', gold2: '#ffe082', glow: 'rgba(190,130,255,0.18)' },
  obsidian:{ label: 'Black & Gold',          bg0: '#26262b', bg1: '#141418', bg2: '#070709', badge0: '#1d1d22', badge1: '#0a0a0c', rib0: '#9c6e14', rib1: '#6b490a', rib2: '#382403', gold0: '#fff6cc', gold1: '#f5c038', gold2: '#ffe594', glow: 'rgba(255,215,120,0.16)' }
};

export async function sponsorPoster(state, sponsor = {}) {
  const W = 1080, H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const s = state.settings || {};
  const theme = SPONSOR_THEMES[sponsor.theme] || SPONSOR_THEMES.royal;
  const tourName = (sponsor.tournamentName || s.name || 'Tournament').trim();
  const sponsorName = (sponsor.name || 'RAZZAQ AMBAR').trim();
  const sponsorTitle = (sponsor.title || 'Official Sponsor').trim();
  const dateText = (sponsor.date || '18 Dec 2026').trim();
  const timeText = (sponsor.time || '12 AM').trim();
  const placeText = (sponsor.place || 'Amerath').trim();

  const [logo, stadium, photo] = await Promise.all([
    loadImage(s.logo),
    loadImage('/images/stadium.jpg'),
    loadImage(sponsor.photo)
  ]);

  // 1. Stadium-night background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, theme.bg0);
  bg.addColorStop(0.45, theme.bg1);
  bg.addColorStop(1, theme.bg2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  if (stadium) {
    ctx.save();
    ctx.globalAlpha = 0.28;
    drawCover(ctx, stadium, 0, 0, W, H);
    ctx.restore();
  }

  // Stadium floodlights top-left & top-right
  for (const [fx, fy] of [[95, 55], [W - 95, 55]]) {
    const glow = ctx.createRadialGradient(fx, fy, 10, fx, fy, 340);
    glow.addColorStop(0, 'rgba(255,255,255,0.45)');
    glow.addColorStop(0.35, theme.glow);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H * 0.55);
  }

  // Green turf glow along bottom
  const turf = ctx.createLinearGradient(0, H - 150, 0, H);
  turf.addColorStop(0, 'rgba(18, 90, 32, 0)');
  turf.addColorStop(0.65, 'rgba(34, 125, 42, 0.55)');
  turf.addColorStop(1, 'rgba(16, 70, 22, 0.92)');
  ctx.fillStyle = turf;
  ctx.fillRect(0, H - 150, W, 150);

  // Decorative gold & crimson sweeping arc at bottom-left
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, H - 190);
  ctx.quadraticCurveTo(180, H - 55, 460, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  const arcGrad = ctx.createLinearGradient(0, H - 190, 420, H);
  arcGrad.addColorStop(0, '#f5c542');
  arcGrad.addColorStop(0.5, '#b87a14');
  arcGrad.addColorStop(1, '#7a1118');
  ctx.fillStyle = arcGrad;
  ctx.fill();
  ctx.restore();

  // 2. Top Header: Tournament Logo (left) + Big Tournament Name + Date/Time/Place
  const lx = 52, ly = 36;
  if (logo) {
    drawContain(ctx, logo, lx, ly, 150, 150);
  }
  ctx.save();
  ctx.textAlign = 'left';
  const tx = logo ? lx + 172 : lx;
  const maxTw = W - tx - 48;
  ctx.fillStyle = '#ffe082';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 8;
  fit(ctx, tourName.toUpperCase(), maxTw, 48, 900, 26);
  ctx.fillText(tourName.toUpperCase(), tx, ly + 72);
  ctx.shadowBlur = 0;

  const metaParts = [
    dateText ? `Date: ${dateText}` : '',
    timeText ? `Time: ${timeText}` : '',
    placeText ? `Place: ${placeText}` : ''
  ].filter(Boolean).join('   ·   ');
  if (metaParts) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    fit(ctx, metaParts, maxTw, 22, 600, 14);
    ctx.fillText(metaParts, tx, ly + 116);
  }
  ctx.restore();

  // 3. Sponsor Portrait on the right
  const px = 540, py = 205, pw = 495, ph = 590;
  ctx.save();
  roundRect(ctx, px, py, pw, ph, 28);
  ctx.clip();
  if (photo) {
    drawCover(ctx, photo, px, py, pw, ph);
  } else {
    const phBg = ctx.createLinearGradient(px, py, px, py + ph);
    phBg.addColorStop(0, '#12316b');
    phBg.addColorStop(1, '#081838');
    ctx.fillStyle = phBg;
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    setFont(ctx, 130, 800);
    ctx.textAlign = 'center';
    ctx.fillText((sponsorName[0] || 'S').toUpperCase(), px + pw / 2, py + ph / 2 + 44);
  }
  // Soft bottom fade into poster
  const fade = ctx.createLinearGradient(0, py + ph - 150, 0, py + ph);
  fade.addColorStop(0, 'rgba(3,14,44,0)');
  fade.addColorStop(1, 'rgba(3,14,44,0.88)');
  ctx.fillStyle = fade;
  ctx.fillRect(px, py + ph - 150, pw, 150);
  ctx.restore();

  // Golden border around sponsor portrait
  ctx.save();
  roundRect(ctx, px, py, pw, ph, 28);
  const rim = ctx.createLinearGradient(px, py, px + pw, py + ph);
  rim.addColorStop(0, '#ffe082');
  rim.addColorStop(0.5, '#d49a1a');
  rim.addColorStop(1, '#fff3c4');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();

  // 4. Center-left "OUR OFFICIAL SPONSOR" Ornate Crest Badge (compact)
  const bx = 76, by = 295, bw = 420, bh = 260;
  ctx.save();
  roundRect(ctx, bx, by, bw, bh, 36);
  const badgeBg = ctx.createLinearGradient(bx, by, bx, by + bh);
  badgeBg.addColorStop(0, theme.badge0);
  badgeBg.addColorStop(1, theme.badge1);
  ctx.fillStyle = badgeBg;
  ctx.fill();
  const goldGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
  goldGrad.addColorStop(0, theme.gold0);
  goldGrad.addColorStop(0.45, theme.gold1);
  goldGrad.addColorStop(1, theme.gold2);
  ctx.strokeStyle = goldGrad;
  ctx.lineWidth = 6;
  ctx.stroke();

  // Inner thin gold border
  roundRect(ctx, bx + 11, by + 11, bw - 22, bh - 22, 26);
  ctx.strokeStyle = 'rgba(255,224,130,0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const cx = bx + bw / 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 700 32px Georgia, "Times New Roman", serif';
  ctx.fillText('OUR', cx, by + 68);

  const titleParts = sponsorTitle.toUpperCase().split(/\s+/).filter(Boolean);
  const line1 = titleParts.length > 1 ? titleParts.slice(0, -1).join(' ') : 'OFFICIAL';
  const line2 = titleParts.length > 1 ? titleParts[titleParts.length - 1] : (titleParts[0] || 'SPONSOR');

  const textGold = ctx.createLinearGradient(0, by + 80, 0, by + 220);
  textGold.addColorStop(0, '#fff7cc');
  textGold.addColorStop(0.5, '#f5c542');
  textGold.addColorStop(1, '#c88712');
  ctx.fillStyle = textGold;
  fit(ctx, line1, bw - 56, 52, 900, 26);
  ctx.fillText(line1, cx, by + 136);
  fit(ctx, line2, bw - 56, 58, 900, 28);
  ctx.fillText(line2, cx, by + 200);

  // Small gold star/divider at bottom of crest
  ctx.fillStyle = '#f5c542';
  setFont(ctx, 18, 700);
  ctx.fillText('★  ★  ★', cx, by + 236);
  ctx.restore();

  // 6. Bold Crimson & Gold Sponsor Name Ribbon
  const rx = 44, ry = 638, rw = 740, rh = 114;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(rx + 28, ry);
  ctx.lineTo(rx + rw - 28, ry);
  ctx.lineTo(rx + rw, ry + rh / 2);
  ctx.lineTo(rx + rw - 28, ry + rh);
  ctx.lineTo(rx + 28, ry + rh);
  ctx.lineTo(rx, ry + rh / 2);
  ctx.closePath();

  const ribGrad = ctx.createLinearGradient(rx, ry, rx, ry + rh);
  ribGrad.addColorStop(0, theme.rib0);
  ribGrad.addColorStop(0.5, theme.rib1);
  ribGrad.addColorStop(1, theme.rib2);
  ctx.fillStyle = ribGrad;
  ctx.fill();
  ctx.strokeStyle = '#f5c542';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 10;
  fit(ctx, sponsorName.toUpperCase(), rw - 88, 62, 900, 28);
  ctx.fillText(sponsorName.toUpperCase(), rx + rw / 2, ry + 76);
  ctx.restore();

  // 7. Proud Appreciation Text (bottom-left)
  ctx.save();
  ctx.textAlign = 'center';
  const mx = 390, my = 825;
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 600 28px Georgia, "Times New Roman", serif';
  ctx.fillText('We are proud to have', mx, my);
  ctx.fillText(`${sponsorName} as the`, mx, my + 42);
  ctx.fillStyle = '#f5c542';
  ctx.font = 'italic 800 32px Georgia, "Times New Roman", serif';
  ctx.fillText(`${sponsorTitle} of`, mx, my + 86);
  ctx.fillStyle = '#ffffff';
  fit(ctx, `${tourName}.`, 660, 28, 700, 18);
  ctx.fillText(`${tourName}.`, mx, my + 128);
  ctx.restore();

  // 8. Decorative Cricket Ball accent (bottom-right)
  ctx.save();
  const ballX = W - 155, ballY = H - 125, ballR = 58;
  const ballGrad = ctx.createRadialGradient(ballX - 18, ballY - 18, 8, ballX, ballY, ballR);
  ballGrad.addColorStop(0, '#e53935');
  ballGrad.addColorStop(0.65, '#8e0000');
  ballGrad.addColorStop(1, '#3e0000');
  ctx.beginPath();
  ctx.arc(ballX, ballY, ballR, 0, Math.PI * 2);
  ctx.fillStyle = ballGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,240,220,0.75)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.arc(ballX - 6, ballY, ballR * 0.72, -0.9, 1.3);
  ctx.stroke();
  ctx.restore();

  return canvas;
}

// ---- Team announcement: captain spotlight, staff and best wishes ------------------------------
// Photo/logo paths for each team. A missing file just shows a placeholder, so the layout always renders.
// `crop` (source pixels) lets a photo be framed without editing the image file.
export const TEAM_ANNOUNCEMENTS = {
  'NFC Arimala': {
    logo: '/images/team-nfc-arimala/logo-nfc-arimala.png',
    manager: [
      { name: 'Ashraf', photo: '/images/team-nfc-arimala/ashraf.jpg' },
      { name: 'Ismail', photo: '/images/team-nfc-arimala/ismail.jpg' }
    ],
    coach: [{ name: 'Fayaz', photo: '/images/team-nfc-arimala/fayaz.jpg' }],
    mentor: [{ name: 'Althaf', photo: '/images/team-nfc-arimala/althaf.jpg' }],
    // Per-player framing (source pixels) so faces sit larger in the card. Only the crop changes.
    focus: {
      'Usman': { x: 65, y: 0, w: 170, h: 150 },
      'Rayas': { x: 70, y: 70, w: 200, h: 177 }
    },
    wishes: [
      { name: 'Bilal', photo: '/images/team-nfc-arimala/bilal.jpg' },
      { name: 'Muneer', photo: '/images/team-nfc-arimala/muneer.jpg' },
      { name: 'Nislim', photo: '/images/team-nfc-arimala/nislim.jpg' }
    ]
  }
};

function sourceRect(image, w, h, crop) {
  let sx = crop ? crop.x : 0, sy = crop ? crop.y : 0;
  let sw = crop ? crop.w : image.width, sh = crop ? crop.h : image.height;
  const target = w / h;
  if (sw / sh > target) {
    const nw = sh * target;
    sx += (sw - nw) / 2;
    sw = nw;
  } else {
    const nh = sw / target;
    sy += (sh - nh) * 0.15;
    sh = nh;
  }
  return [sx, sy, sw, sh];
}

function personPhoto(ctx, image, name, x, y, w, h, { circle = false, radius = 28, crop = null, ring = '#ffd54a' } = {}) {
  const shape = () => {
    ctx.beginPath();
    if (circle) ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2);
    else roundRect(ctx, x, y, w, h, radius);
  };
  ctx.save();
  shape();
  ctx.clip();
  if (image) {
    const [sx, sy, sw, sh] = sourceRect(image, w, h, crop);
    ctx.drawImage(image, sx, sy, sw, sh, x, y, w, h);
  } else {
    const fill = ctx.createLinearGradient(x, y, x + w, y + h);
    fill.addColorStop(0, '#7048bf');
    fill.addColorStop(1, '#392158');
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#eee0ff';
    ctx.textAlign = 'center';
    setFont(ctx, Math.round(w * 0.36), 850);
    ctx.fillText(initials(name), x + w / 2, y + h / 2 + w * 0.13);
  }
  ctx.restore();
  ctx.save();
  shape();
  ctx.lineWidth = 6;
  ctx.strokeStyle = ring;
  ctx.stroke();
  ctx.restore();
}

export async function teamAnnouncementPoster(state, team) {
  const cfg = TEAM_ANNOUNCEMENTS[team.name];
  if (!cfg) throw new Error('No announcement layout for this team');
  const s = state.settings || {};
  const W = 1200;
  const squad = orderSquad(state.players.filter(p => p.soldTo === team.id), team);
  const captain = squad.find(p => p.isCaptain || team.captain === p.id) || state.players.find(p => p.id === team.captain) || squad[0];
  const others = squad.filter(p => p.id !== captain?.id);
  const staff = [
    ...cfg.manager.map(person => ({ ...person, role: 'Manager' })),
    ...cfg.coach.map(person => ({ ...person, role: 'Coach' })),
    ...cfg.mentor.map(person => ({ ...person, role: 'Mentor' }))
  ];

  const cols = 5;
  const playerRows = Math.max(1, Math.ceil(others.length / cols));
  const cardW = 208, cardH = 228, gapX = 18, gapY = 18;
  const leaderTop = 258;
  const gridTop = 610;
  const gridH = playerRows * cardH + Math.max(0, playerRows - 1) * gapY;
  const wishesTop = gridTop + gridH + 54;
  const H = wishesTop + 250;

  const [stadium, tournamentLogo, teamLogo, captainPhoto, otherPhotos, staffImages, wishImages] = await Promise.all([
    loadImage('/images/stadium.jpg'),
    loadImage(s.logo),
    loadImage(cfg.logo),
    loadImage(captain?.photo),
    Promise.all(others.map(p => loadImage(p.photo))),
    Promise.all(staff.map(person => loadImage(person.photo))),
    Promise.all(cfg.wishes.map(person => loadImage(person.photo)))
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const CENTER = W / 2;

  // 1. Electric stadium-night background (inspired by sample design)
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#071447');
  bg.addColorStop(0.32, '#1a0b4a');
  bg.addColorStop(0.68, '#07225c');
  bg.addColorStop(1, '#072b1b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  if (stadium) {
    ctx.save();
    ctx.globalAlpha = 0.24;
    drawCover(ctx, stadium, 0, 0, W, H);
    ctx.restore();
  }

  // Stadium floodlight bursts
  for (const [fx, fy, c] of [[110, 90, 'rgba(0,180,255,0.42)'], [W - 110, 90, 'rgba(255,60,140,0.36)'], [CENTER, 300, 'rgba(255,213,74,0.22)']]) {
    const g = ctx.createRadialGradient(fx, fy, 10, fx, fy, 420);
    g.addColorStop(0, c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // Green turf glow along bottom
  const turf = ctx.createLinearGradient(0, H - 180, 0, H);
  turf.addColorStop(0, 'rgba(12, 90, 32, 0)');
  turf.addColorStop(0.65, 'rgba(20, 120, 42, 0.55)');
  turf.addColorStop(1, 'rgba(8, 60, 20, 0.92)');
  ctx.fillStyle = turf;
  ctx.fillRect(0, H - 180, W, 180);

  // Top & bottom gold-red accent bars
  const bar = ctx.createLinearGradient(0, 0, W, 0);
  bar.addColorStop(0, '#00d95f');
  bar.addColorStop(0.5, '#ffd54a');
  bar.addColorStop(1, '#e10600');
  ctx.fillStyle = bar;
  ctx.fillRect(0, 0, W, 12);
  ctx.fillRect(0, H - 12, W, 12);

  // 2. Top Header: Tournament Logo (left) + Tournament Name (center) + NFC Arimala Shield Logo (right)
  if (tournamentLogo) drawContain(ctx, tournamentLogo, 44, 34, 152, 152);
  if (teamLogo) drawContain(ctx, teamLogo, W - 196, 34, 152, 152);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd54a';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 10;
  const tourName = (s.name || 'Tournament').toUpperCase();
  fit(ctx, tourName, W - 430, 44, 900, 22);
  ctx.fillText(tourName, CENTER, 92);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#ffffff';
  setFont(ctx, 22, 800);
  spacing(ctx, '4px');
  ctx.fillText('OFFICIAL SQUAD ANNOUNCEMENT', CENTER, 130);
  spacing(ctx, '0px');

  // Bold Team Name Box (like sample "NM MANGALORE")
  const bx = CENTER - 310, by = 154, bw = 620, bh = 74;
  roundRect(ctx, bx, by, bw, bh, 14);
  ctx.fillStyle = 'rgba(6, 14, 48, 0.92)';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffd54a';
  ctx.stroke();
  ctx.fillStyle = '#ffe659';
  fit(ctx, team.name.toUpperCase(), bw - 48, 48, 900, 24);
  ctx.fillText(team.name.toUpperCase(), CENTER, by + 53);

  // 3. Row 1: Left side = Chammu (bigger Captain card), Right side = Manager (2), Coach (1), Mentor (1)
  const capW = 248, capH = 294, capX = 48, capY = leaderTop;
  ctx.save();
  ctx.shadowColor = 'rgba(255, 213, 74, 0.55)';
  ctx.shadowBlur = 28;
  roundRect(ctx, capX, capY, capW, capH, 18);
  ctx.fillStyle = '#12183a';
  ctx.fill();
  ctx.restore();

  personPhoto(ctx, captainPhoto, captain?.name || 'Captain', capX, capY, capW, capH - 54, { radius: 16, ring: '#ffd54a' });

  // Captain gold badge pill
  roundRect(ctx, capX + capW / 2 - 88, capY + capH - 74, 176, 34, 17);
  ctx.fillStyle = '#ffd54a';
  ctx.fill();
  ctx.fillStyle = '#1a1000';
  ctx.textAlign = 'center';
  setFont(ctx, 19, 900);
  spacing(ctx, '2px');
  ctx.fillText('★ CAPTAIN ★', capX + capW / 2, capY + capH - 50);
  spacing(ctx, '0px');

  // Captain name plate
  roundRect(ctx, capX, capY + capH - 40, capW, 44, 10);
  ctx.fillStyle = 'rgba(7, 15, 42, 0.94)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#ffd54a';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  fit(ctx, (captain?.name || 'Captain').toUpperCase(), capW - 18, 22, 900, 14);
  ctx.fillText((captain?.name || 'Captain').toUpperCase(), capX + capW / 2, capY + capH - 11);

  // Right side of Captain: Manager (Ashraf, Ismail), Coach (Fayaz), Mentor (Althaf)
  const mgmtX = capX + capW + 26;
  const mgmtW = W - mgmtX - 48;
  const mgmtGap = 16;
  const mCardW = Math.floor((mgmtW - mgmtGap * (staff.length - 1)) / staff.length);
  const mCardH = 246;
  const mCardY = capY + 46;

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd54a';
  setFont(ctx, 20, 900);
  spacing(ctx, '4px');
  ctx.fillText('TEAM MANAGEMENT', mgmtX + mgmtW / 2, capY + 26);
  spacing(ctx, '0px');

  staff.forEach((person, i) => {
    const x = mgmtX + i * (mCardW + mgmtGap);
    const photoH = mCardH - 56;
    personPhoto(ctx, staffImages[i], person.name, x, mCardY, mCardW, photoH, { radius: 14, ring: '#ffd54a' });
    roundRect(ctx, x, mCardY + photoH - 2, mCardW, 58, 10);
    ctx.fillStyle = 'rgba(7, 14, 40, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 213, 74, 0.85)';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd54a';
    setFont(ctx, 14, 800);
    spacing(ctx, '1.5px');
    ctx.fillText(person.role.toUpperCase(), x + mCardW / 2, mCardY + photoH + 19);
    spacing(ctx, '0px');
    ctx.fillStyle = '#ffffff';
    fit(ctx, person.name.toUpperCase(), mCardW - 14, 21, 900, 13);
    ctx.fillText(person.name.toUpperCase(), x + mCardW / 2, mCardY + photoH + 45);
  });

  // 4. Remaining Squad Players Grid (5 columns, clean white-bordered cards like sample)
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  setFont(ctx, 24, 900);
  spacing(ctx, '5px');
  ctx.fillText('TEAM SQUAD', CENTER, gridTop - 18);
  spacing(ctx, '0px');

  for (let r = 0; r < playerRows; r++) {
    const rowItems = others.slice(r * cols, (r + 1) * cols);
    const rowW = rowItems.length * cardW + (rowItems.length - 1) * gapX;
    const startX = (W - rowW) / 2;
    const y = gridTop + r * (cardH + gapY);
    rowItems.forEach((p, idx) => {
      const globalIdx = r * cols + idx;
      const x = startX + idx * (cardW + gapX);
      const photoH = cardH - 44;
      personPhoto(ctx, otherPhotos[globalIdx], p.name, x, y, cardW, photoH, { radius: 12, ring: '#ffffff', crop: cfg.focus?.[p.name] || null });
      // Name bar
      roundRect(ctx, x, y + photoH - 2, cardW, 46, 8);
      ctx.fillStyle = 'rgba(7, 14, 40, 0.92)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      const label = fitTruncate(ctx, p.name.toUpperCase(), cardW - 14, 17, 800, 12);
      ctx.fillText(label, x + cardW / 2, y + photoH + 27);
    });
  }

  // 5. Best Wishes (Bilal, Muneer, Nislim)
  ctx.textAlign = 'center';
  ctx.fillStyle = '#7dffb3';
  setFont(ctx, 24, 900);
  spacing(ctx, '5px');
  ctx.fillText('BEST WISHES', CENTER, wishesTop);
  spacing(ctx, '0px');

  const wishGap = 260;
  const wishStartX = CENTER - ((cfg.wishes.length - 1) * wishGap) / 2;
  cfg.wishes.forEach((person, i) => {
    const cx = wishStartX + i * wishGap;
    personPhoto(ctx, wishImages[i], person.name, cx - 60, wishesTop + 20, 120, 120, { circle: true, ring: '#7dffb3' });
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    fit(ctx, person.name.toUpperCase(), 220, 24, 800, 16);
    ctx.fillText(person.name.toUpperCase(), cx, wishesTop + 170);
  });

  // Footer
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  setFont(ctx, 20, 600);
  ctx.fillText(`${s.name || 'Muscat Premier League MPL 2026'}  ·  ${team.name}`, CENTER, H - 30);

  return canvas;
}

export function canvasBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
