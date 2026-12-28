import { buildXlsx, saveBlob } from '/js/export.js';

const $ = (id) => document.getElementById(id);
const content = $('content');
const dialog = $('dialog');
let accounts = [];
let audit = [];
let toastTimer;
let busy = false;
let view = 'accounts';
let report = null;

const RATE_KEY = 'crick-sha-report-rates';
const rates = { auction: 0, tournament: 0, match: 0, currency: 'OMR' };
try { Object.assign(rates, JSON.parse(localStorage.getItem(RATE_KEY) || '{}')); } catch { /* use defaults */ }
const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const reportRange = (() => { const now = new Date(); return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) }; })();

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
    return `<div class="small"><a href="${link}" target="_blank" rel="noopener">${esc(auction.name || kindLabel(auction))}</a> · ${esc(kindLabel(auction))} · ${esc(state)}${auction.expiresAt && !auction.locked ? ` · closes ${esc(when(auction.expiresAt))}` : ''}${reopen}</div>`;
  }).join('')}</div>`;
}

const kindLabel = (auction) => auction.kind === 'tournament' ? 'Tournament' : 'Auction';
const cap = (value) => value === null || value === undefined ? 'unlimited' : value;

const featureLabels = {
  auction: 'Auction',
  scorecard: 'Score Card',
  youtube: 'YouTube Score',
  registration: 'Player Registration'
};

function featureFields(features) {
  return `<fieldset class="wide feature-options"><legend>Enabled features</legend>
    ${Object.entries(featureLabels).map(([key, label]) =>
      `<label><input type="checkbox" name="feature-${key}" ${features?.[key] !== false ? 'checked' : ''}> ${label}</label>`).join('')}
    <p class="small muted">YouTube Score uses live match scores, so enable Score Card as well to use the overlays.</p>
  </fieldset>`;
}

function usageCell(account) {
  const u = account.usage, l = account.limits;
  return `<div class="usage"><div><strong>${u.auctions}</strong> / ${l.auctions} <span class="muted small">auctions</span></div>
    <div><strong>${u.tournaments}</strong> / ${l.tournaments} <span class="muted small">tournaments</span></div>
    <div><strong>${u.matches}</strong> / ${cap(l.matches)} <span class="muted small">matches</span></div>
    <div class="small muted">${account.validityDays}-day window</div><div class="small muted">${Object.keys(featureLabels).filter(key => account.features?.[key] !== false).map(key => featureLabels[key]).join(', ') || 'No features enabled'}</div></div>`;
}

function accountRows() {
  if (!accounts.length) return '<p class="empty">No customer accounts yet. Create the first one.</p>';
  return `<div class="table-wrap"><table><thead><tr><th>Customer</th><th>Status</th><th>Used / allowed</th><th>Auctions and tournaments</th><th></th></tr></thead><tbody>${accounts.map(account => `<tr>
    <td class="wrap"><div class="account-name"><strong>${esc(account.displayName)}</strong><small>@${esc(account.username)}${account.phone ? ' · ' + esc(account.phone) : ''}</small></div></td>
    <td>${pill(account.status)}</td>
    <td class="wrap">${usageCell(account)}</td>
    <td class="wrap">${auctionLines(account)}</td>
    <td><div class="row-actions">
      ${btn('Edit features &amp; limits', 'limits', 'tiny green', account.id)}
      ${btn(account.disabled ? 'Enable' : 'Disable', account.disabled ? 'enable' : 'disable', 'tiny', account.id)}
      ${btn('Reset password', 'reset', 'tiny', account.id)}
      ${account.auctions.length ? '' : btn('Delete', 'delete', 'tiny rose', account.id)}
    </div></td></tr>`).join('')}</tbody></table></div>`;
}
const topButtons = () => `<a class="btn subtle" href="/snackify-admin" id="snackify-menu">Snackify <span id="snackify-unread" aria-live="polite"></span></a><a class="btn" href="/snackify-admin?tab=staff" id="snackify-staff-menu">Snackify Staff Accounts</a><a class="btn subtle" href="/api/admin/surprise">Surprise preview</a><a class="btn subtle" href="/annual-council?view=delegates">Annual Council</a><a class="btn subtle" href="/annual-council?view=reception">Council Reception</a><a class="btn subtle" href="/annual-council?view=dashboard">Council Dashboard</a>${btn(view === 'report' ? 'Customers' : 'Usage report', view === 'report' ? 'customers' : 'report', 'subtle')}${btn('Sample auction', 'demo', 'subtle')}${btn('Back to app', 'app', 'subtle')}${btn('Sign out', 'logout', 'subtle')}`;

function showDashboard() {
  if (view === 'report') { showReport(); return; }
  $('top-actions').innerHTML = topButtons();
  refreshSnackifyBadge();
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = `<div class="heading"><div><h1>Customer accounts</h1><p>Each account has its own limit of auctions, tournaments and matches. Open <strong>Usage report</strong> to see what to charge.</p></div></div>
  <div class="admin-grid">
    <div class="stack">
      ${panel('New customer account', `<form id="create-form" class="form-grid">
        <label class="control wide">Customer name<input name="displayName" maxlength="80" required></label>
        <label class="control wide">WhatsApp / phone<input name="phone" maxlength="30" placeholder="e.g. 96890000000"></label>
        <label class="control wide">Username (optional)<input name="username" maxlength="30" placeholder="Leave blank to generate"></label>
        <label class="control wide">Time window (days)<input name="validityDays" type="number" min="1" max="60" value="3" required></label>
        <label class="control">Auctions allowed<input name="credits" type="number" min="0" max="20" value="1" required></label>
        <label class="control">Tournaments allowed<input name="tournaments" type="number" min="0" max="100" value="0" required></label>
        <label class="control wide">Matches allowed in total<input name="matches" type="number" min="0" max="100000" placeholder="Blank = unlimited"></label>
        ${featureFields()}
        <div class="wide"><button class="btn primary">Create account</button></div>
      </form>`)}
      ${panel('Recent activity', audit.length ? `<ul class="audit">${audit.map(line => `<li>${esc(line)}</li>`).join('')}</ul>` : '<p class="empty">No activity yet.</p>')}
    </div>
    ${panel('Accounts', accountRows(), `<span class="pill">${accounts.length} total</span>`)}
  </div>`;
}

// ---- Usage report: what each organisation created, and the amount to ask for.
const count = (value) => Number(value) || 0;
const money = (value) => (Math.round(value * 1000) / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 });
const amountOf = (period) => count(period.auctions) * count(rates.auction) + count(period.tournaments) * count(rates.tournament) + count(period.matches) * count(rates.match);

function reportTotals() {
  const sum = { auctions: 0, tournaments: 0, matches: 0, amount: 0 };
  for (const row of report.rows) {
    sum.auctions += row.period.auctions; sum.tournaments += row.period.tournaments; sum.matches += row.period.matches;
    sum.amount += amountOf(row.period);
  }
  return sum;
}

function periodText() {
  if (!report) return '';
  if (!report.from && !report.to) return 'All time';
  return `${report.from || 'start'} to ${report.to || 'today'}`;
}

function paintReport() {
  const box = $('report-table');
  if (!box || !report) return;
  const ranged = !!(report.from || report.to);
  const note = (row, key) => ranged ? `<div class="small muted">${row.total[key]} in total</div>` : '';
  const sum = reportTotals();
  const body = report.rows.map(row => `<tr>
    <td class="wrap"><strong>${esc(row.name)}</strong><div class="small muted">@${esc(row.username)}${row.phone ? ' · ' + esc(row.phone) : ''}</div></td>
    <td class="num">${row.period.auctions}${note(row, 'auctions')}</td>
    <td class="num">${row.period.tournaments}${note(row, 'tournaments')}</td>
    <td class="num">${row.period.matches}${note(row, 'matches')}</td>
    <td class="num"><strong>${esc(rates.currency)} ${money(amountOf(row.period))}</strong></td></tr>`).join('');
  box.innerHTML = report.rows.length
    ? `<div class="report-meta"><strong>Period:</strong> ${esc(periodText())} · <strong>Prepared:</strong> ${esc(when(report.generatedAt))}</div>
      <div class="table-wrap"><table class="report-table"><thead><tr><th>Customer</th><th class="num">Auctions</th><th class="num">Tournaments</th><th class="num">Matches</th><th class="num">Amount due</th></tr></thead><tbody>${body}</tbody>
      <tfoot><tr><th>Total</th><th class="num">${sum.auctions}</th><th class="num">${sum.tournaments}</th><th class="num">${sum.matches}</th><th class="num">${esc(rates.currency)} ${money(sum.amount)}</th></tr></tfoot></table></div>`
    : '<p class="empty">No customer accounts yet.</p>';
}

function showReport() {
  $('top-actions').innerHTML = topButtons();
  refreshSnackifyBadge();
  content.setAttribute('aria-busy', 'false');
  content.innerHTML = `<div class="heading"><div><h1>Usage report</h1><p>How many auctions, tournaments and matches each customer created. Enter your prices to get the amount to ask for.</p></div></div>
  <div class="stack">
    <div class="no-print">${panel('Period and prices', `<form id="report-form" class="form-grid report-controls">
      <label class="control">From<input name="from" type="date" value="${esc(reportRange.from)}"></label>
      <label class="control">To<input name="to" type="date" value="${esc(reportRange.to)}"></label>
      <label class="control">Price per auction<input data-rate="auction" type="number" min="0" step="any" value="${esc(rates.auction)}"></label>
      <label class="control">Price per tournament<input data-rate="tournament" type="number" min="0" step="any" value="${esc(rates.tournament)}"></label>
      <label class="control">Price per match<input data-rate="match" type="number" min="0" step="any" value="${esc(rates.match)}"></label>
      <label class="control">Currency<input data-rate="currency" maxlength="8" value="${esc(rates.currency)}"></label>
      <div class="wide actions"><button class="btn primary">Show report</button><button type="button" class="btn" data-action="reportAll">All time</button></div>
    </form>`)}</div>
    ${panel('Report', '<div id="report-table"></div>', `<span class="no-print row-actions">${btn('Excel', 'reportXlsx', 'tiny')}${btn('CSV', 'reportCsv', 'tiny')}${btn('Print', 'reportPrint', 'tiny')}</span>`)}
  </div>`;
  paintReport();
}

async function loadReport(from, to) {
  try {
    const query = new URLSearchParams();
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    report = await request(`/api/admin/report?${query}`);
    paintReport();
  } catch (error) {
    toast(error.message, true);
    if (error.status === 401) showLogin('Your session ended. Please sign in again.');
  }
}

function reportTable() {
  const head = ['Customer', 'Username', 'Phone', 'Auctions', 'Tournaments', 'Matches', 'Amount due', 'Auctions total', 'Tournaments total', 'Matches total', 'Auction limit', 'Tournament limit', 'Match limit'];
  const rows = report.rows.map(row => [row.name, row.username, row.phone || '', row.period.auctions, row.period.tournaments, row.period.matches,
    amountOf(row.period), row.total.auctions, row.total.tournaments, row.total.matches, row.limits.auctions, row.limits.tournaments, cap(row.limits.matches)]);
  const sum = reportTotals();
  return { head, rows, totals: ['Total', '', '', sum.auctions, sum.tournaments, sum.matches, sum.amount] };
}

const reportFile = () => `usage-report-${report.from || 'all'}${report.to ? '-to-' + report.to : ''}`;

function downloadReportCsv() {
  const { head, rows, totals } = reportTable();
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [[`Usage report (${periodText()}) - amounts in ${rates.currency}`], head, ...rows, totals].map(line => line.map(cell).join(','));
  saveBlob(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${reportFile()}.csv`);
}

function downloadReportXlsx() {
  const { head, rows, totals } = reportTable();
  saveBlob(buildXlsx([{
    name: 'Usage report', widths: [26, 16, 16, 10, 12, 10, 14, 14, 16, 14, 14, 16, 12], freeze: 3,
    rows: [
      [{ v: `Usage report - ${periodText()} (amounts in ${rates.currency})`, s: 'title' }],
      [`Prices: auction ${rates.auction}, tournament ${rates.tournament}, match ${rates.match}`],
      head.map(v => ({ v, s: 'head' })),
      ...rows,
      totals.map((v, i) => ({ v, s: 'bold' }))
    ]
  }]), `${reportFile()}.xlsx`);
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
  const text = `Hello ${account.displayName},\nYour Crick Sha Auction Arena account is ready.\n\nLogin: ${origin}\nUsername: ${account.username}\nPassword: ${result.password}\n\nThis account can run ${account.credits} auction${account.credits === 1 ? '' : 's'} and ${account.tournamentCredits || 0} tournament${account.tournamentCredits === 1 ? '' : 's'}${account.limits?.matches == null ? '' : `, with up to ${account.limits.matches} matches`}. Each stays open for ${account.validityDays} days or until you finish it. To run more, please contact admin.`;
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
  customers: () => { view = 'accounts'; showDashboard(); },
  report: async () => { view = 'report'; showReport(); await loadReport(reportRange.from, reportRange.to); },
  reportAll: async () => {
    reportRange.from = ''; reportRange.to = '';
    document.querySelectorAll('#report-form input[type=date]').forEach(input => { input.value = ''; });
    await loadReport('', '');
  },
  reportCsv: () => report && downloadReportCsv(),
  reportXlsx: () => report && downloadReportXlsx(),
  reportPrint: () => report && window.print(),
  limits: (id) => {
    const account = find(id);
    if (!account) return;
    const u = account.usage, l = account.limits;
    dialog.innerHTML = `<header class="panel-head"><h2>Features and limits for ${esc(account.displayName)}</h2>${btn('Close', 'close', 'tiny')}</header>
      <div class="dialog-content"><form id="limits-form" class="form-grid" data-id="${esc(account.id)}">
        <p class="wide muted small">Enter the total each account is allowed, including what it has already used. Used so far: ${u.auctions} auctions, ${u.tournaments} tournaments, ${u.matches} matches.</p>
        <label class="control">Auctions allowed (used ${u.auctions})<input name="auctions" type="number" min="0" max="100" value="${esc(l.auctions)}" required></label>
        <label class="control">Tournaments allowed (used ${u.tournaments})<input name="tournaments" type="number" min="0" max="100" value="${esc(l.tournaments)}" required></label>
        <label class="control wide">Matches allowed in total (used ${u.matches})<input name="matches" type="number" min="0" max="100000" value="${esc(l.matches ?? '')}" placeholder="Blank = unlimited"></label>
        ${featureFields(account.features)}
      </form></div>
      <footer class="dialog-foot">${btn('Cancel', 'close')}<button class="btn primary" form="limits-form">Save changes</button></footer>`;
    dialog.showModal();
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

document.addEventListener('input', (event) => {
  const key = event.target.dataset?.rate;
  if (!key) return;
  rates[key] = key === 'currency' ? event.target.value : Math.max(0, Number(event.target.value) || 0);
  try { localStorage.setItem(RATE_KEY, JSON.stringify(rates)); } catch { /* storage unavailable */ }
  paintReport();
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!['login-form', 'create-form', 'limits-form', 'report-form'].includes(form.id)) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const features = Object.fromEntries(Object.keys(featureLabels).map(key => [key, data['feature-' + key] === 'on']));
  if (form.id === 'report-form') {
    reportRange.from = data.from || ''; reportRange.to = data.to || '';
    await loadReport(reportRange.from, reportRange.to);
  } else if (form.id === 'limits-form') {
    const done = await act(() => request(`/api/admin/accounts/${form.dataset.id}/limits`, {
      method: 'POST',
      body: { auctions: Number(data.auctions), tournaments: Number(data.tournaments), matches: data.matches === '' ? null : Number(data.matches), features }
    }), 'Features and limits saved.');
    if (done) dialog.close();
  } else if (form.id === 'login-form') {
    try {
      await request('/api/admin/login', { method: 'POST', body: { username: data.username, password: data.password } });
      await load();
    } catch (error) { toast(error.message, true); }
  } else {
    const result = await act(() => request('/api/admin/accounts', {
      method: 'POST',
      body: {
        displayName: data.displayName, phone: data.phone, username: data.username,
        validityDays: Number(data.validityDays), credits: Number(data.credits), tournaments: Number(data.tournaments),
        matches: data.matches === '' ? null : Number(data.matches), features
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

// A new-order count on the signed-in owner's menu. Failures do not affect existing admin features.
async function refreshSnackifyBadge() {
  const badge = $('snackify-unread');
  if (!badge) return;
  try {
    const result = await request('/api/admin/snackify/summary');
    if (badge.isConnected) {
      badge.textContent = result.unread ? `(${result.unread} new)` : '';
      badge.title = result.unread ? `${result.unread} unread Snackify orders` : 'No unread orders';
    }
  } catch { /* Snackify may be temporarily unavailable */ }
}
setInterval(refreshSnackifyBadge, 30_000);
