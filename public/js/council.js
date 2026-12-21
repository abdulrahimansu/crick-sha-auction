import { canvasBlob } from './poster.js';

const $ = id => document.getElementById(id);
const fields = ['name', 'unit', 'sector', 'zone', 'phone'];
const councilEvent = {
  date: 'Friday, 15 January 2027',
  time: '1:00 PM',
  venue: 'Crowne Plaza'
};
let posterUrl;

async function request(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}

function setupFaceCrop(status) {
  const input = $('delegate-photo');
  const fieldset = $('face-crop');
  const preview = $('crop-preview');
  const zoom = $('crop-zoom');
  let image;
  let center = { x: 0.5, y: 0.42 };
  let pointer;
  let selection = 0;

  function draw(canvas) {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const side = Math.min(width, height) / Number(zoom.value);
    const left = Math.max(0, Math.min(width - side, center.x * width - side / 2));
    const top = Math.max(0, Math.min(height - side, center.y * height - side / 2));
    center = { x: (left + side / 2) / width, y: (top + side / 2) / height };
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, left, top, side, side, 0, 0, canvas.width, canvas.height);
  }

  input.addEventListener('change', async () => {
    const version = ++selection;
    const file = input.files[0];
    image = undefined;
    fieldset.hidden = true;
    status.textContent = '';
    if (!file) return;
    if (!file.size || file.size > 10 * 1024 * 1024) {
      status.textContent = 'Choose a photo smaller than 10 MB.';
      return;
    }
    const url = URL.createObjectURL(file);
    const selected = new Image();
    selected.src = url;
    try {
      await selected.decode();
      if (version !== selection) return;
      image = selected;
      center = { x: 0.5, y: 0.42 };
      zoom.value = '1';
      fieldset.hidden = false;
      draw(preview);
    } catch {
      if (version === selection) status.textContent = 'Choose a JPG or PNG photo your browser can open.';
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  function pan(dx, dy) {
    if (!image) return;
    const bounds = preview.getBoundingClientRect();
    const side = Math.min(image.naturalWidth, image.naturalHeight) / Number(zoom.value);
    center.x -= dx * side / (bounds.width * image.naturalWidth);
    center.y -= dy * side / (bounds.height * image.naturalHeight);
    draw(preview);
  }

  zoom.addEventListener('input', () => { if (image) draw(preview); });
  preview.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    preview.setPointerCapture(event.pointerId);
  });
  preview.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    pan(event.clientX - pointer.x, event.clientY - pointer.y);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  });
  preview.addEventListener('lostpointercapture', () => { pointer = undefined; });
  preview.addEventListener('keydown', event => {
    const move = { ArrowLeft: [-9, 0], ArrowRight: [9, 0], ArrowUp: [0, -9], ArrowDown: [0, 9] }[event.key];
    if (!move || !image) return;
    event.preventDefault();
    pan(...move);
  });

  return () => {
    if (!image) throw new Error('Choose a photo and check the face crop first.');
    const canvas = document.createElement('canvas');
    for (const size of [760, 580, 420]) {
      canvas.width = canvas.height = size;
      draw(canvas);
      for (const quality of [0.87, 0.72, 0.55]) {
        const encoded = canvas.toDataURL('image/jpeg', quality);
        if (encoded.length <= 360000) return encoded;
      }
    }
    throw new Error('This photo could not be made small enough. Choose a different photo.');
  };
}

function posterText(context, value, x, y, maxWidth, font, color) {
  context.font = font;
  context.fillStyle = color;
  context.fillText(value, x, y, maxWidth);
}

async function delegatePoster(delegate, source, includePhone = false) {
  const image = new Image();
  image.src = source;
  try { await image.decode(); } catch { throw new Error('The photo could not be loaded for the poster.'); }

  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  const eventTop = includePhone ? 1390 : 1250;
  canvas.height = eventTop + 300;
  const wordmark = $('kcf-wordmark');
  try { await wordmark.decode(); } catch { throw new Error('The KCF wordmark could not be loaded for the poster.'); }
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f6f0e1';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const emerald = ctx.createLinearGradient(0, 0, 1080, 820);
  emerald.addColorStop(0, '#0a291f');
  emerald.addColorStop(1, '#185c46');
  ctx.fillStyle = emerald;
  ctx.fillRect(0, 0, 1080, 792);
  ctx.strokeStyle = '#dec281';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, 1024, canvas.height - 56);

  ctx.save();
  ctx.globalAlpha = 0.16;
  for (const center of [0, 1080]) {
    for (let radius = 100; radius <= 250; radius += 24) {
      ctx.beginPath();
      ctx.arc(center, 218, radius, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  ctx.restore();

  ctx.textAlign = 'center';
  const wordmarkWidth = 330;
  const wordmarkHeight = wordmarkWidth * wordmark.naturalHeight / wordmark.naturalWidth;
  ctx.drawImage(wordmark, (canvas.width - wordmarkWidth) / 2, 68, wordmarkWidth, wordmarkHeight);
  posterText(ctx, 'OMAN NATIONAL COMMITTEE', 540, 227, 880, '650 26px system-ui', '#fcf1cf');
  posterText(ctx, 'Annual Council', 540, 322, 900, '66px Georgia', '#fff9e9');

  const cx = 540, cy = 619, radius = 232;
  ctx.fillStyle = '#f6f0e1';
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 17, 0, 2 * Math.PI);
  ctx.fill();
  ctx.strokeStyle = '#c79c4b';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
  ctx.clip();
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  const sx = (image.naturalWidth - side) / 2;
  const sy = (image.naturalHeight - side) * 0.32;
  ctx.drawImage(image, sx, sy, side, side, cx - radius, cy - radius, radius * 2, radius * 2);
  ctx.restore();

  posterText(ctx, 'DELEGATE', 540, 934, 780, '700 29px system-ui', '#7b5419');
  posterText(ctx, delegate.name, 540, 1009, 876, '700 61px Georgia', '#10392d');
  ctx.strokeStyle = '#c79c4b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(136, 1048);
  ctx.lineTo(944, 1048);
  ctx.stroke();

  const facts = [['UNIT', delegate.unit], ['SECTOR', delegate.sector], ['ZONE', delegate.zone]];
  facts.forEach(([label, value], index) => {
    const x = 248 + index * 292;
    posterText(ctx, label, x, 1135, 250, '700 23px system-ui', '#7b5419');
    posterText(ctx, value, x, 1194, 250, '650 32px system-ui', '#10392d');
  });
  if (includePhone) {
    posterText(ctx, 'PHONE', 540, 1290, 620, '700 23px system-ui', '#7b5419');
    posterText(ctx, delegate.phone, 540, 1346, 760, '650 32px system-ui', '#10392d');
  }
  ctx.fillStyle = '#e8e6d6';
  ctx.fillRect(110, eventTop, 860, 190);
  posterText(ctx, 'DATE', 330, eventTop + 36, 370, '700 21px system-ui', '#7b5419');
  posterText(ctx, councilEvent.date || 'To be confirmed', 330, eventTop + 73, 370, '650 30px system-ui', '#10392d');
  posterText(ctx, 'TIME', 750, eventTop + 36, 370, '700 21px system-ui', '#7b5419');
  posterText(ctx, councilEvent.time || 'To be confirmed', 750, eventTop + 73, 370, '650 30px system-ui', '#10392d');
  posterText(ctx, 'VENUE', 540, eventTop + 125, 760, '700 21px system-ui', '#7b5419');
  posterText(ctx, councilEvent.venue || 'To be confirmed', 540, eventTop + 163, 760, '650 30px system-ui', '#10392d');

  const footer = canvas.height - 81;
  ctx.fillStyle = '#175443';
  ctx.fillRect(28, footer, 1024, 53);
  posterText(ctx, 'KCF OMAN NATIONAL COMMITTEE', 540, footer + 34, 916, '650 18px system-ui', '#fff1cf');
  const result = await canvasBlob(canvas);
  if (!result) throw new Error('The browser could not create the poster.');
  return result;
}

function download(blob, delegate) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeName = delegate.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  link.download = `annual-council-${safeName || 'delegate'}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setupRegistration() {
  $('registration').hidden = false;
  const form = $('delegate-form');
  const submit = form.querySelector('button');
  const status = $('form-status');
  const cropPhoto = setupFaceCrop(status);
  const posterStatus = $('poster-status');
  const phoneOption = $('poster-phone');
  let submissionId;
  let delegate;
  let photo;
  let previewVersion = 0;

  async function showPreview() {
    const version = ++previewVersion;
    try {
      const poster = await delegatePoster(delegate, photo, phoneOption.checked);
      if (version !== previewVersion) return;
      if (posterUrl) URL.revokeObjectURL(posterUrl);
      posterUrl = URL.createObjectURL(poster);
      const preview = $('poster-preview');
      preview.src = posterUrl;
      preview.hidden = false;
      posterStatus.textContent = '';
    } catch (error) {
      if (version === previewVersion) posterStatus.textContent = error.message;
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = 'Saving registration…';
    try {
      const data = new FormData(form);
      photo = cropPhoto();
      delegate = Object.fromEntries(fields.map(field => [field, data.get(field).trim()]));
      submissionId ||= crypto.randomUUID();
      await request('/api/council', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...delegate, photo, id: submissionId })
      });
      $('registration').hidden = true;
      $('confirmation').hidden = false;
      $('confirmed-name').textContent = delegate.name;
      $('confirmed-title').focus();
      await showPreview();
    } catch (error) {
      status.textContent = error.message || 'Registration could not be saved.';
    } finally {
      submit.disabled = false;
    }
  });

  phoneOption.addEventListener('change', showPreview);
  const downloadPoster = $('download-poster');
  downloadPoster.addEventListener('click', async () => {
    downloadPoster.disabled = true;
    try {
      download(await delegatePoster(delegate, photo, phoneOption.checked), delegate);
      posterStatus.textContent = '';
    } catch (error) {
      posterStatus.textContent = error.message;
    } finally {
      downloadPoster.disabled = false;
    }
  });
}

function delegateRow(delegate, status) {
  const row = document.createElement('li');
  row.className = 'delegate';
  const picture = document.createElement('img');
  const source = `/api/admin/council/${encodeURIComponent(delegate._id)}/photo`;
  picture.src = source;
  picture.alt = '';
  picture.loading = 'lazy';
  const details = document.createElement('div');
  const name = document.createElement('h3');
  name.textContent = delegate.name;
  const location = document.createElement('p');
  location.textContent = `Unit ${delegate.unit} · Sector ${delegate.sector} · Zone ${delegate.zone}`;
  const phone = document.createElement('p');
  phone.textContent = delegate.phone;
  details.append(name, location, phone);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Download poster';
  button.setAttribute('aria-label', `Download poster for ${delegate.name}`);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      download(await delegatePoster(delegate, source), delegate);
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  row.append(picture, details, button);
  return row;
}

async function setupOrganizer() {
  $('subtitle').textContent = 'Organizer view';
  $('organizer').hidden = false;
  const status = $('list-status');
  const list = $('delegate-list');
  const previous = $('previous-page');
  const next = $('next-page');
  const history = [''];
  let nextCursor;

  async function load(cursor) {
    const query = new URLSearchParams();
    if (cursor) query.set('after', cursor);
    const { items, next: after } = await request(`/api/admin/council?${query}`);
    list.replaceChildren(...items.map(delegate => delegateRow(delegate, status)));
    nextCursor = after;
    status.textContent = items.length ? '' : 'No delegates registered yet.';
  }

  async function changePage(direction) {
    previous.disabled = next.disabled = true;
    try {
      const cursor = direction === 'next' ? nextCursor : history.at(-2);
      await load(cursor);
      if (direction === 'next') history.push(cursor);
      else history.pop();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      previous.disabled = history.length < 2;
      next.disabled = !nextCursor;
    }
  }

  status.textContent = 'Loading registrations…';
  try {
    await load('');
    $('qr-panel').hidden = false;
    $('pagination').hidden = false;
    previous.disabled = true;
    next.disabled = !nextCursor;
    previous.addEventListener('click', () => changePage('previous'));
    next.addEventListener('click', () => changePage('next'));
  } catch (error) {
    status.textContent = error.message;
  }
}

if (new URLSearchParams(location.search).get('view') === 'delegates') setupOrganizer();
else setupRegistration();
