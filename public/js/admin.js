const $ = (id) => document.getElementById(id);
const content = $('content');
const dialog = $('dialog');
let accounts = [];
let audit = [];
let toastTimer;
let busy = false;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const when = (value) => value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
const btn = (label, action, style = '', id = '') =>
  `<button type="button" class="btn ${style}" data-action="${action}" ${id ? `data-id="${esc(id)}"` : ''}>${esc(label)}</button>`;
const pill = (status) => `<span class="pill ${esc(status.replace(/\s+/g, ''))}">${esc(status)}</span>`;
const panel = (title, body, extra = '') =>
  `<section class="panel"><header class="panel-head"><h2>${title}</h2>${extra}</header><div class="panel-body">${body}</div></section>`;

function toast(message, error = false) {
  $('toast').textContent = message;
  $('toast').className = error ? 'on error' : 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').className = '', 4200);
}

async function request(url, { method = 'GET', body } = {}) {
  const headers = { 'Accept': 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || (result.errors && Object.values(result.errors).flat()[0]) || 'The request failed.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function showLogin(note = '') {
  $('top-actions').innerHTML = btn('Back to app', 'app', 'subtle');
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = `<div class="login">${panel('Owner sign-in',
    `${note ? `<p class="muted">${esc(note)}</p>` : ''}
    <form id="login-form" class="form-grid">
      <label class="control wide">Owner username<input name="username" autocomplete="username" required></label>
      <label class="control wide">Owner password<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="wide"><button class="btn primary">Sign in</button></div>
    </form>`)}</div>`;
}

function auctionLines(account) {
  if (!account.auctions.length) return '<span class="muted small">No auction yet</span>';
  return `<div class="auction-lines">${account.auctions.map(auction => {
    const state = auction.completed ? 'Finished' : auction.locked ? 'Time ended' : 'Live';
    const link = `/?room=${encodeURIComponent(auction.id)}&manage=1#host=${encodeURIComponent(auction.hostToken)}`;
    const reopen = auction.locked ? ` ${btn('Reopen', 'reopenAuction', 'tiny green', auction.id)}` : '';
    return `<div class="small"><a href="${link}" target="_blank" rel="noopener">${esc(auction.name || 'Auction')}</a> · ${esc(state)}${auction.expiresAt && !auction.locked ? ` · closes ${esc(when(auction.expiresAt))}` : ''}${reopen}</div>`;
  }).join('')}</div>`;
}

function accountRows() {
  if (!accounts.length) return '<p class="empty">No customer accounts yet. Create the first one.</p>';
  return `<div class="table-wrap"><table><thead><tr><th>Customer</th><th>Status</th><th>Auctions</th><th>Left</th><th></th></tr></thead><tbody>${accounts.map(account => `<tr>
    <td class="wrap"><div class="account-name"><strong>${esc(account.displayName)}</strong><small>@${esc(account.username)}${account.phone ? ' · ' + esc(account.phone) : ''}</small></div></td>
    <td>${pill(account.status)}</td>
    <td class="wrap">${auctionLines(account)}</td>
    <td>${account.credits}<div class="small muted">${account.validityDays}-day window</div></td>
    <td><div class="row-actions">
      ${btn('Renew (+1 auction)', 'renew', 'tiny green', account.id)}
      ${btn(account.disabled ? 'Enable' : 'Disable', account.disabled ? 'enable' : 'disable', 'tiny', account.id)}
      ${btn('Reset password', 'reset', 'tiny', account.id)}
      ${account.auctions.length ? '' : btn('Delete', 'delete', 'tiny rose', account.id)}
    </div></td></tr>`).join('')}</tbody></table></div>`;
}

function showDashboard() {
  $('top-actions').innerHTML = `${btn('Sample auction', 'demo', 'subtle')}${btn('Back to app', 'app', 'subtle')}${btn('Sign out', 'logout', 'subtle')}`;
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = `<div class="heading"><div><h1>Customer accounts</h1><p>Each account runs one auction. When it finishes or its time window ends, the account expires until you renew it.</p></div></div>
  <div class="admin-grid">
    <div class="stack">
      ${panel('New customer account', `<form id="create-form" class="form-grid">
        <label class="control wide">Customer name<input name="displayName" maxlength="80" required></label>
        <label class="control wide">WhatsApp / phone<input name="phone" maxlength="30" placeholder="e.g. 96890000000"></label>
        <label class="control wide">Username (optional)<input name="username" maxlength="30" placeholder="Leave blank to generate"></label>
        <label class="control">Auction window (days)<input name="validityDays" type="number" min="1" max="60" value="3" required></label>
        <label class="control">Auctions allowed<input name="credits" type="number" min="1" max="20" value="1" required></label>
        <div class="wide"><button class="btn primary">Create account</button></div>
      </form>`)}
      ${panel('Recent activity', audit.length ? `<ul class="audit">${audit.map(line => `<li>${esc(line)}</li>`).join('')}</ul>` : '<p class="empty">No activity yet.</p>')}
    </div>
    ${panel('Accounts', accountRows(), `<span class="pill">${accounts.length} total</span>`)}
  </div>`;
}

async function load() {
  const me = await request('/api/admin/me');
  if (!me.signedIn) { showLogin(); return; }
  try {
    [accounts, audit] = await Promise.all([request('/api/admin/accounts'), request('/api/admin/audit')]);
    showDashboard();
  } catch (error) {
    if (error.status === 401) showLogin('Your session ended. Please sign in again.');
    else { content.setAttribute('aria-busy', 'false'); toast(error.message, true); }
  }
}

function credentials(title, result, isNew) {
  const origin = location.origin;
  const account = result.account;
  const text = `Hello ${account.displayName},\nYour Crick Sha Auction Arena account is ready.\n\nLogin: ${origin}\nUsername: ${account.username}\nPassword: ${result.password}\n\nThis account can run ${account.credits} auction${account.credits === 1 ? '' : 's'}. Each auction stays open for ${account.validityDays} days or until you press "Finish auction". To run another, please contact admin.`;
  const digits = (account.phone || '').replace(/\D/g, '');
  const whatsapp = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : '';
  dialog.innerHTML = `<header class="panel-head"><h2>${esc(title)}</h2>${btn('Close', 'close', 'tiny')}</header>
    <div class="dialog-content"><div class="cred-box">
      <div class="small muted">${isNew ? 'Shown only once. Send these to the customer now.' : 'The new password is shown only once.'}</div>
      <div>Login: <code>${esc(origin)}</code></div>
      <div>Username: <code>${esc(account.username)}</code></div>
      <div>Password: <code>${esc(result.password)}</code></div>
    </div></div>
    <footer class="dialog-foot">${whatsapp ? `<a class="btn green" href="${whatsapp}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ''}<button type="button" class="btn" data-action="copyText" data-text="${esc(text)}">Copy message</button>${btn('Done', 'close', 'primary')}</footer>`;
  dialog.showModal();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Message copied.');
  } catch {
    toast('Copy was blocked. Select the details in the dialog and copy them manually.', true);
  }
}

async function act(task, success) {
  if (busy) return;
  busy = true;
  try {
    const result = await task();
    if (success) toast(success);
    [accounts, audit] = await Promise.all([request('/api/admin/accounts'), request('/api/admin/audit')]);
    showDashboard();
    return result;
  } catch (error) {
    toast(error.message, true);
    if (error.status === 401) showLogin('Your session ended. Please sign in again.');
  } finally { busy = false; }
}

const find = (id) => accounts.find(account => account.id === id);

const handlers = {
  app: () => location.href = '/',
  close: () => dialog.close(),
  logout: async () => { await request('/api/account/logout', { method: 'POST' }); showLogin('You have signed out.'); },
  demo: async () => {
    try {
      const result = await request('/api/auctions?demo=true', { method: 'POST' });
      localStorage.setItem('crick-sha-host', JSON.stringify({ id: result.id, token: result.token }));
      localStorage.setItem('crick-sha-host:' + result.id, result.token);
      window.open(`/?room=${result.id}&manage=1`, '_blank', 'noopener');
    } catch (error) { toast(error.message, true); }
  },
  renew: (id) => {
    const account = find(id);
    if (account && confirm(`Approve a new auction for ${account.displayName}?`))
      act(() => request(`/api/admin/accounts/${id}/renew`, { method: 'POST', body: {} }), 'Renewed. The customer can create one more auction.');
  },
  reopenAuction: (id) => {
    const auction = accounts.flatMap(account => account.auctions).find(item => item.id === id);
    if (auction && confirm(`Reopen "${auction.name || 'this auction'}"? Bidding and player registration will work again.${auction.completed ? '' : ' Its time window will be extended.'}`))
      act(() => request(`/api/admin/auctions/${encodeURIComponent(id)}/reopen`, { method: 'POST', body: {} }), 'Auction reopened.');
  },
  disable: (id) => {
    const account = find(id);
    if (account && confirm(`Disable ${account.displayName}? They will not be able to sign in.`))
      act(() => request(`/api/admin/accounts/${id}/disabled`, { method: 'POST', body: { disabled: true } }), 'Account disabled.');
  },
  enable: (id) => act(() => request(`/api/admin/accounts/${id}/disabled`, { method: 'POST', body: { disabled: false } }), 'Account enabled.'),
  reset: async (id) => {
    const account = find(id);
    if (!account || !confirm(`Reset the password for ${account.displayName}?`)) return;
    const result = await act(() => request(`/api/admin/accounts/${id}/password`, { method: 'POST' }));
    if (result) credentials('Password reset', result, false);
  },
  delete: (id) => {
    const account = find(id);
    if (account && confirm(`Delete ${account.displayName}? This cannot be undone.`))
      act(() => request(`/api/admin/accounts/${id}`, { method: 'DELETE' }), 'Account deleted.');
  }
};

document.addEventListener('click', (event) => {
  const target = event.target.closest('button');
  if (!target || target.disabled) return;
  if (target.dataset.action === 'copyText') copyText(target.dataset.text);
  else handlers[target.dataset.action]?.(target.dataset.id);
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!['login-form', 'create-form'].includes(form.id)) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (form.id === 'login-form') {
    try {
      await request('/api/admin/login', { method: 'POST', body: { username: data.username, password: data.password } });
      await load();
    } catch (error) { toast(error.message, true); }
  } else {
    const result = await act(() => request('/api/admin/accounts', {
      method: 'POST',
      body: {
        displayName: data.displayName, phone: data.phone, username: data.username,
        validityDays: Number(data.validityDays), credits: Number(data.credits)
      }
    }));
    if (result) credentials('Account created', result, true);
  }
});

try { await load(); }
catch (error) {
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = `<div class="login">${panel('Admin unavailable', `<p class="empty">${esc(error.message)}</p>`)}</div>`;
}
