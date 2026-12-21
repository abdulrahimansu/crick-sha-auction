import { canvasBlob } from './poster.js';

const $ = id => document.getElementById(id);
const fields = ['name', 'unit', 'sector', 'zone', 'phone'];
let posterUrl;

async function request(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}

async function photoData(file) {
  if (!file?.size || file.size > 10 * 1024 * 1024) throw new Error('Choose a photo smaller than 10 MB.');
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    try { await image.decode(); } catch { throw new Error('Choose a JPG or PNG photo your browser can open.'); }
    const canvas = document.createElement('canvas');
    for (const size of [900, 700, 500]) {
      const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.7, 0.55]) {
        const encoded = canvas.toDataURL('image/jpeg', quality);
        if (encoded.length <= 360000) return encoded;
      }
    }
    throw new Error('This photo could not be made small enough. Choose a different photo.');
  } finally {
    URL.revokeObjectURL(url);
  }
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
  canvas.height = includePhone ? 1460 : 1370;
  const ctx = canvas.getContext('2d');
  const backdrop = ctx.createLinearGradient(0, 0, 1080, canvas.height);
  backdrop.addColorStop(0, '#112e29');
  backdrop.addColorStop(1, '#20745d');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#e5c98c';
  ctx.lineWidth = 2;
  ctx.strokeRect(37, 37, 1006, canvas.height - 74);
  ctx.textAlign = 'center';
  posterText(ctx, 'Annual Council', 540, 127, 930, '76px Georgia', '#fff6e5');
  posterText(ctx, 'DELEGATE', 540, 182, 630, '600 26px system-ui', '#efce8d');
  ctx.fillStyle = '#102b26';
  ctx.fillRect(230, 217, 620, 640);
  const scale = Math.min(620 / image.naturalWidth, 640 / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  ctx.drawImage(image, 540 - width / 2, 217 + (640 - height) / 2, width, height);
  ctx.strokeStyle = '#e5c98c';
  ctx.strokeRect(230, 217, 620, 640);
  posterText(ctx, delegate.name, 540, 969, 900, '650 60px system-ui', '#fff6e5');
  const facts = [['Unit', delegate.unit], ['Sector', delegate.sector], ['Zone', delegate.zone]];
  if (includePhone) facts.push(['Phone', delegate.phone]);
  ctx.textAlign = 'left';
  facts.forEach(([label, value], index) => {
    const y = 1050 + index * 86;
    ctx.fillStyle = '#ddc99f';
    ctx.fillRect(132, y - 37, 816, 1);
    posterText(ctx, label, 136, y + 9, 145, '600 26px system-ui', '#efce8d');
    posterText(ctx, value, 306, y + 9, 626, '500 32px system-ui', '#fff6e5');
  });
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
      photo = await photoData(data.get('photo'));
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
