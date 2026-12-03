'use strict';

// End-to-end check of the API against a running server (node server/dev.js) and its MongoDB.
//   BASE=http://localhost:3055 OWNER_USER=owner OWNER_PASS=... node scripts/smoke-test.js
// It creates a throw-away customer account (and deletes it again at the end).

const BASE = process.env.BASE || 'http://localhost:3000';
const OWNER_USER = process.env.OWNER_USER || 'owner';
const OWNER_PASS = process.env.OWNER_PASS || '';

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`);
};

function jar() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const res = await fetch(BASE + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
    return { status: res.status, json };
  };
}

(async () => {
  const owner = jar();
  const customer = jar();
  const anon = jar();

  let r = await owner('POST', '/api/admin/login', { username: OWNER_USER, password: 'wrong-password' });
  check('owner login rejects a wrong password', r.status === 401, JSON.stringify(r));
  r = await owner('POST', '/api/admin/login', { username: OWNER_USER, password: OWNER_PASS });
  check('owner login accepts the right password', r.status === 200 && r.json?.signedIn === true, JSON.stringify(r));
  r = await owner('GET', '/api/admin/me');
  check('owner session is recognised', r.json?.signedIn === true, JSON.stringify(r));
  r = await anon('GET', '/api/admin/accounts');
  check('accounts list needs owner sign-in', r.status === 401, JSON.stringify(r));

  r = await owner('GET', '/api/admin/accounts');
  check('owner can list accounts', r.status === 200 && Array.isArray(r.json), JSON.stringify(r).slice(0, 200));
  check('owner record is not listed as a customer', !r.json?.some((a) => a.username === OWNER_USER.toLowerCase()));

  const username = 'smoke' + Date.now().toString().slice(-6);
  r = await owner('POST', '/api/admin/accounts', { displayName: 'Smoke Test', phone: '+96890000000', username, validityDays: 2, credits: 1 });
  check('owner can create a customer', r.status === 200 && r.json?.password, JSON.stringify(r).slice(0, 200));
  const password = r.json?.password;
  const accountId = r.json?.account?.id;

  r = await owner('POST', '/api/admin/accounts', { displayName: 'Clash', username: OWNER_USER });
  check('customer cannot take the owner username', r.status === 409, JSON.stringify(r));
  r = await owner('POST', '/api/admin/accounts', { displayName: 'Dup', username });
  check('duplicate username is refused', r.status === 409, JSON.stringify(r));

  r = await customer('POST', '/api/account/login', { username, password: 'nope' });
  check('customer login rejects a wrong password', r.status === 401, JSON.stringify(r));
  r = await customer('POST', '/api/account/login', { username, password });
  check('customer login works', r.status === 200 && r.json?.signedIn === true, JSON.stringify(r));
  r = await customer('GET', '/api/account/me');
  check('customer session returns the account', r.json?.role === 'customer' && r.json?.account?.credits === 1, JSON.stringify(r).slice(0, 200));
  r = await customer('GET', '/api/admin/accounts');
  check('customer cannot use the admin API', r.status === 401, JSON.stringify(r));
  r = await customer('POST', '/api/admin/login', { username, password });
  check('customer credentials do not open the admin panel', r.status === 401, JSON.stringify(r));

  r = await customer('POST', '/api/auctions');
  check('customer can start an auction', r.status === 200 && r.json?.id && r.json?.token, JSON.stringify(r).slice(0, 200));
  const auctionId = r.json?.id;
  const hostToken = r.json?.token;
  r = await customer('POST', '/api/auctions');
  check('second auction is refused (no credits)', r.status === 409, JSON.stringify(r));

  r = await anon('GET', `/api/auctions/${auctionId}`, undefined, { 'x-auction-key': hostToken });
  check('host can read the auction', r.status === 200 && r.json?.role === 'host', JSON.stringify(r).slice(0, 200));
  const revision = r.json?.revision;
  r = await anon('POST', `/api/auctions/${auctionId}/commands`, { action: 'team', revision, team: { name: 'Smoke XI', color: '#8b5cf6' } }, { 'x-auction-key': hostToken });
  check('host can add a team', r.status === 200 && r.json?.teams?.length === 1, JSON.stringify(r).slice(0, 200));
  r = await anon('POST', `/api/auctions/${auctionId}/commands`, { action: 'team', revision: 999, team: { name: 'Stale', color: '#8b5cf6' } }, { 'x-auction-key': hostToken });
  check('stale revision is refused', r.status === 409, JSON.stringify(r));
  r = await anon('POST', `/api/auctions/${auctionId}/commands`, { action: 'finish', revision: 1 });
  check('commands without a key are forbidden', r.status === 403, JSON.stringify(r));

  r = await anon('GET', `/api/auctions/${auctionId}`, undefined, { 'x-auction-key': hostToken });
  const registrationToken = r.json?.registration?.token;
  r = await anon('GET', `/api/register/${auctionId}`, undefined, { 'x-registration-key': registrationToken });
  check('registration page info loads', r.status === 200 && r.json?.open === true, JSON.stringify(r));
  r = await anon('POST', `/api/register/${auctionId}`, { name: 'Smoke Player', phone: '+96891112222', consent: true }, { 'x-registration-key': registrationToken });
  check('a player can register', r.status === 200 && r.json?.registered === true, JSON.stringify(r));
  r = await anon('POST', `/api/register/${auctionId}`, { name: 'Same Phone', phone: '+96891112222', consent: true }, { 'x-registration-key': registrationToken });
  check('the same phone cannot register twice', r.status === 409, JSON.stringify(r));
  r = await anon('GET', `/api/register/${auctionId}`, undefined, { 'x-registration-key': 'wrong' });
  check('wrong registration key is refused', r.status === 404, JSON.stringify(r));

  // Registration keeps working while bidding runs; finishing locks it; the owner can reopen the auction.
  const host = (command) => anon('POST', `/api/auctions/${auctionId}/commands`, command, { 'x-auction-key': hostToken });
  const rev = async () => (await anon('GET', `/api/auctions/${auctionId}`, undefined, { 'x-auction-key': hostToken })).json;
  let state = await rev();
  r = await host({ action: 'player', revision: state.revision, player: { name: 'Lot Player' } });
  check('host can add a player', r.status === 200, JSON.stringify(r).slice(0, 200));
  const lotId = r.json?.players?.find((p) => p.name === 'Lot Player')?.id;
  r = await host({ action: 'start', revision: r.json?.revision, playerId: lotId });
  check('host can open a lot', r.status === 200 && r.json?.activePlayer === lotId, JSON.stringify(r).slice(0, 200));
  r = await anon('GET', `/api/register/${auctionId}`, undefined, { 'x-registration-key': registrationToken });
  check('registration is still open while a lot is live', r.json?.open === true, JSON.stringify(r));
  r = await anon('POST', `/api/register/${auctionId}`, { name: 'Late Player', phone: '+96893334444', consent: true }, { 'x-registration-key': registrationToken });
  check('a player can register while bidding is running', r.status === 200 && r.json?.registered === true, JSON.stringify(r));
  state = await rev();
  r = await owner('POST', `/api/admin/auctions/${auctionId}/reopen`, {});
  check('an open auction cannot be reopened', r.status === 409, JSON.stringify(r));
  r = await host({ action: 'hold', revision: state.revision, playerId: lotId });
  r = await host({ action: 'finish', revision: r.json?.revision });
  check('host can finish the auction', r.status === 200 && r.json?.completed === true, JSON.stringify(r).slice(0, 200));
  r = await anon('POST', `/api/register/${auctionId}`, { name: 'Too Late', phone: '+96895556666', consent: true }, { 'x-registration-key': registrationToken });
  check('registration is closed once the auction is finished', r.status === 409, JSON.stringify(r));
  r = await customer('POST', `/api/admin/auctions/${auctionId}/reopen`, {});
  check('a customer cannot reopen an auction', r.status === 401, JSON.stringify(r));
  r = await owner('POST', `/api/admin/auctions/${auctionId}/reopen`, {});
  check('owner can reopen a finished auction', r.status === 200 && r.json?.reopened === true, JSON.stringify(r));
  state = await rev();
  check('the reopened auction is live again and keeps its data', state.completed === false && state.locked === false && state.players.length === 3, JSON.stringify({ c: state.completed, l: state.locked, n: state.players?.length }));
  r = await host({ action: 'start', revision: state.revision, playerId: lotId });
  check('bidding works again after reopening', r.status === 200 && r.json?.activePlayer === lotId, JSON.stringify(r).slice(0, 200));
  r = await anon('POST', `/api/register/${auctionId}`, { name: 'Back Again', phone: '+96897778888', consent: true }, { 'x-registration-key': registrationToken });
  check('registration works again after reopening', r.status === 200, JSON.stringify(r));

  r = await owner('POST', `/api/admin/accounts/${accountId}/renew`, {});
  check('owner can renew an account', r.status === 200 && r.json?.credits === 1, JSON.stringify(r).slice(0, 200));
  r = await owner('POST', `/api/admin/accounts/${accountId}/disabled`, { disabled: true });
  check('owner can disable an account', r.status === 200 && r.json?.disabled === true, JSON.stringify(r).slice(0, 200));
  r = await customer('GET', '/api/account/me');
  check('disabled customer is signed out', r.json?.signedIn === false, JSON.stringify(r));
  r = await owner('POST', `/api/admin/accounts/${accountId}/disabled`, { disabled: false });
  r = await owner('POST', `/api/admin/accounts/${accountId}/password`, {});
  const newPassword = r.json?.password;
  check('owner can reset a password', r.status === 200 && newPassword && newPassword !== password, JSON.stringify(r).slice(0, 200));
  r = await anon('POST', '/api/account/login', { username, password });
  check('old password stops working after reset', r.status === 401, JSON.stringify(r));
  r = await anon('POST', '/api/account/login', { username, password: newPassword });
  check('new password works after reset', r.status === 200, JSON.stringify(r));
  r = await owner('DELETE', `/api/admin/accounts/${accountId}`);
  check('account with an auction cannot be deleted', r.status === 409, JSON.stringify(r));

  r = await owner('GET', '/api/admin/audit');
  check('audit log has entries', r.status === 200 && r.json?.length > 0, JSON.stringify(r).slice(0, 200));

  r = await anon('GET', '/api/auctions/not-an-id');
  check('unknown auction is a 404', r.status === 404, JSON.stringify(r));
  r = await anon('GET', '/api/nope');
  check('unknown route is a 404', r.status === 404, JSON.stringify(r));

  r = await owner('POST', '/api/account/logout');
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((error) => { console.error('Smoke test crashed:', error); process.exit(2); });
