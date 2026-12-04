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
      <label class="control wide">Photo (required, up to 5 MB, JPG or PNG)<input name="photo" type="file" accept="image/*" required></label>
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

// Photos up to 5 MB are accepted. They are shrunk in the browser to a JPEG that fits the stored size limit.
// JPEG is used because every browser (including iPhone Safari) can encode it; WebP is not.
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_PHOTO_CHARS = 360000;

async function imageValue(file) {
  if (!(file instanceof File) || !file.size) return '';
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
      const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.85, 0.7, 0.55]) {
        const encoded = canvas.toDataURL('image/jpeg', quality);
        if (encoded.length <= MAX_PHOTO_CHARS) return encoded;
      }
      longest = Math.round(longest * 0.8);
    }
    throw new Error('This photo could not be made small enough. Please choose a different photo.');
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
    if (!photo) throw new Error('Please add your photo. It is required to register.');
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
