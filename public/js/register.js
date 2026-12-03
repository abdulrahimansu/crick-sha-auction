const $ = (id) => document.getElementById(id);
const content = $('content');
const params = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
const room = params.get('room');
const key = fragment.get('key');
let info = null;
let sending = false;
let toastTimer;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));

function toast(message, error = false) {
  $('toast').textContent = message;
  $('toast').className = error ? 'on error' : 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').className = '', 4500);
}

async function request(url, { method = 'GET', body } = {}) {
  const headers = { 'Accept': 'application/json', 'X-Registration-Key': key || '' };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || (result.errors && Object.values(result.errors).flat()[0]) || 'The registration could not be completed.');
  return result;
}

function hero() {
  const eventDate = info.date ? new Date(info.date + 'Z').toLocaleString([], { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) : '';
  const line = [info.presenter && 'Presented by ' + info.presenter, eventDate, info.place].filter(Boolean).join(' · ');
  return `<section class="hero"><div><p class="eyebrow">${esc([info.sport, 'Player registration'].filter(Boolean).join(' · '))}</p>
    <div class="hero-brand">${info.logo ? `<img class="hero-logo" alt="Tournament logo" src="${esc(info.logo)}">` : ''}<h1>${esc(info.name)}</h1></div>
    <p>${esc(line)}</p></div></section>`;
}

const panel = (title, body) => `<section class="panel"><header class="panel-head"><h2>${title}</h2></header><div class="panel-body">${body}</div></section>`;

function showClosed(message) {
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = (info ? hero() : '') + `<div class="register-card">${panel('Registration unavailable', `<p class="empty">${esc(message)}</p>`)}</div>`;
}

const BOWLING = ['Right-arm fast', 'Right-arm fast-medium', 'Right-arm medium', 'Right-arm off spin', 'Right-arm leg spin', 'Left-arm fast', 'Left-arm medium', 'Left-arm orthodox', 'Left-arm wrist spin', 'Does not bowl'];

function showForm() {
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = hero() + `<div class="register-card">${panel('Register as a player',
    `<form id="register-form" class="form-grid">
      <label class="control wide">Full name<input name="name" maxlength="80" autocomplete="name" required></label>
      <label class="control wide">Club name<input name="club" maxlength="80" autocomplete="organization"></label>
      <label class="control wide">Place<input name="place" maxlength="80"></label>
      <label class="control">Batting style<input name="battingStyle" maxlength="60" list="batting-styles" placeholder="e.g. Right-hand bat"></label>
      <label class="control">Bowling style<input name="bowlingStyle" maxlength="60" list="bowling-styles" placeholder="e.g. Right-arm fast"></label>
      <datalist id="batting-styles"><option value="Right-hand bat"><option value="Left-hand bat"></datalist>
      <datalist id="bowling-styles">${BOWLING.map(style => `<option value="${style}">`).join('')}</datalist>
      <label class="control wide">Contact number<input name="phone" type="tel" maxlength="20" autocomplete="tel" required></label>
      <label class="control wide">Photo (optional, JPG, PNG or WebP)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <label class="wide small"><input type="checkbox" name="consent" required> I agree that my name, photo and playing details may be shown to teams and viewers during the auction.</label>
      <div class="wide"><button class="btn primary">Register</button>${info.spotsLeft ? `<span class="small muted"> ${info.spotsLeft} place${info.spotsLeft === 1 ? '' : 's'} left</span>` : ''}</div>
    </form>`)}</div>`;
}

function showDone(name) {
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = hero() + `<div class="register-card">${panel('You are registered',
    `<p><strong>${esc(name)}</strong>, your registration for ${esc(info.name)} has been received. The organizers will contact you on the phone number you gave.</p>
     <button type="button" class="btn" id="another">Register another player</button>`)}</div>`;
  $('another').addEventListener('click', load);
}

async function imageValue(file) {
  if (!(file instanceof File) || !file.size) return '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12_000_000)
    throw new Error('Choose a JPG, PNG, or WebP image under 12 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/webp', .8);
    if (encoded.length > 360000) throw new Error('The image could not fit within the upload limit. Try a smaller photo.');
    return encoded;
  } finally { bitmap.close(); }
}

document.addEventListener('submit', async (event) => {
  if (event.target.id !== 'register-form') return;
  event.preventDefault();
  if (sending) return;
  sending = true;
  const form = event.target;
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const data = new FormData(form);
    const photo = await imageValue(data.get('photo'));
    const result = await request(`/api/register/${encodeURIComponent(room)}`, {
      method: 'POST',
      body: {
        name: data.get('name'), phone: data.get('phone'), club: data.get('club'), place: data.get('place'),
        battingStyle: data.get('battingStyle'), bowlingStyle: data.get('bowlingStyle'),
        photo, consent: data.has('consent')
      }
    });
    showDone(result.name);
  } catch (error) {
    toast(error.message, true);
    button.disabled = false;
  } finally { sending = false; }
});

async function load() {
  if (!room || !key) { showClosed('This registration link is incomplete. Please ask the organizer for the full link.'); return; }
  try {
    info = await request(`/api/register/${encodeURIComponent(room)}`);
    if (info.open) showForm(); else showClosed(info.message || 'Registration is closed.');
  } catch (error) { showClosed(error.message); }
}

await load();
