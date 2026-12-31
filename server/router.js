'use strict';

// The whole HTTP API in one place, matching the routes and responses of the ASP.NET controllers
// (AccountController, AdminController, AuctionController, RegistrationController).
// It uses only the plain Node request/response objects, so it runs on Vercel and in `node server/dev.js`.

const { readFileSync } = require('node:fs');
const path = require('node:path');
const { config } = require('./db');
const { HttpError } = require('./errors');
const surprise = require('./surprise-access');
const council = require('./council');
const councilReception = require('./council-reception');
const snackify = require('./snackify');
const snackifyStaff = require('./snackify-staff');
const sessions = require('./sessions');
const auctions = require('./auctions');
const accounts = require('./accounts');
const score = require('./score');
const tournaments = require('./tournaments');
const { requireFeature, roomAccess, signature } = require('./features');

const MAX_BODY = 2 * 1024 * 1024;

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  if (body === undefined) { res.end(); return; }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function parseJson(raw) {
  if (!raw || !raw.trim()) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : {};
  } catch { throw new HttpError(400, 'The request could not be read.'); }
}

/** Vercel parses JSON bodies itself; when it did not (or when running locally), read the stream. */
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body)) return parseJson(req.body.toString('utf8'));
    if (typeof req.body === 'string') return parseJson(req.body);
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'The request is too large. Use a smaller photo.');
    chunks.push(chunk);
  }
  return parseJson(Buffer.concat(chunks).toString('utf8'));
}

const header = (req, name) => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

// ---- /api/account ------------------------------------------------------------------------------

async function accountMe(req, res) {
  const whatsapp = config.whatsapp;
  const session = sessions.read(req);
  if (session?.role === sessions.OWNER) return send(res, 200, { signedIn: true, role: 'owner', whatsapp });
  const account = session?.role === sessions.CUSTOMER ? await accounts.get(session.id || '') : null;
  if (!account || account.disabled) return send(res, 200, { signedIn: false, disabled: account?.disabled === true, whatsapp });
  return send(res, 200, { signedIn: true, role: 'customer', whatsapp, account: await accounts.describeOne(account) });
}

async function accountLogin(req, res) {
  const body = await readBody(req);
  const username = String(body.username ?? '').trim().toLowerCase();
  const ip = sessions.clientIp(req);
  const userKey = `${ip}|${username}`;
  if ((await sessions.throttleBlocked(userKey)) || (await sessions.throttleBlocked(ip)))
    return send(res, 429, { error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });

  const account = await accounts.authenticate(username, String(body.password ?? ''));
  if (!account) {
    await sessions.throttleFail(userKey, 5);
    await sessions.throttleFail(ip, 20);
    return send(res, 401, { error: 'Incorrect username or password.' });
  }
  if (account.disabled) return send(res, 403, { error: 'This account is disabled. Please contact admin.' });

  await sessions.throttleReset(userKey);
  sessions.signIn(req, res, sessions.CUSTOMER, account.id, account.displayName);
  return send(res, 200, { signedIn: true });
}

function accountLogout(req, res) {
  sessions.signOut(res);
  return send(res, 200, { signedIn: false });
}

// ---- /api/admin --------------------------------------------------------------------------------

async function adminLogin(req, res) {
  const body = await readBody(req);
  if (!(await accounts.ownerConfigured()))
    return send(res, 503, { error: 'The owner account is not set up. Set ADMIN_USERNAME and ADMIN_PASSWORD on the server.' });

  const ip = sessions.clientIp(req);
  const key = `admin|${ip}`;
  if (await sessions.throttleBlocked(key))
    return send(res, 429, { error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });

  const valid = await accounts.authenticateOwner(body.username, body.password);
  if (!valid) {
    await sessions.throttleFail(key, 5);
    return send(res, 401, { error: 'Incorrect owner username or password.' });
  }
  await sessions.throttleReset(key);
  sessions.signIn(req, res, sessions.OWNER, 'owner', 'Owner');
  await accounts.audit('owner', 'signed in', ip);
  return send(res, 200, { signedIn: true });
}

async function adminRoute(req, res, parts, method, query) {
  const [, first, id, action] = parts; // parts[0] === 'admin'
  if (first === 'login' && method === 'POST') return adminLogin(req, res);
  const isOwner = sessions.read(req)?.role === sessions.OWNER;
  if (first === 'me' && method === 'GET') return send(res, 200, { signedIn: isOwner });

  const known = first === 'audit' || first === 'accounts' || first === 'auctions' || first === 'report' || first === 'surprise' || first === 'council' || first === 'snackify';
  if (!known) return send(res, 404, { error: 'Not found.' });
  if (!isOwner) return send(res, 401, { error: 'Owner sign-in required.' });

  if (first === 'snackify') {
    if (id === 'staff') {
      snackifyMutation(req, method);
      if (parts.length === 3 && method === 'GET') return send(res, 200, await snackifyStaff.list());
      if (parts.length === 3 && method === 'POST') return send(res, 201, await snackifyStaff.create(await readBody(req)));
      if (parts.length === 4 && method === 'PATCH') return send(res, 200, await snackifyStaff.update(action, await readBody(req)));
      if (parts.length === 5 && parts[4] === 'reset' && method === 'POST') return send(res, 200, await snackifyStaff.reset(action));
      return send(res, 404, {error:'Not found.'});
    }
    return snackifyManagement(req,res,parts.slice(2),method,query,true,'owner');
  }

  if(first==='council' && id==='export' && parts.length===3 && method==='GET'){
    const participatedOnly=query.get('scope')==='participated';
    const csv=await council.exportCsv(participatedOnly);
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type','text/csv; charset=utf-8');
    res.setHeader('Content-Disposition','attachment; filename="annual-council-'+(participatedOnly?'participants':'delegates')+'.csv"');
    res.setHeader('X-Content-Type-Options','nosniff');
    return res.end(csv);
  }
  if(first==='council' && id==='reception-access' && parts.length===3){
    snackifyMutation(req,method);
    if(method==='GET')return send(res,200,await councilReception.configured());
    if(method==='POST')return send(res,201,await councilReception.generateCode());
    if(method==='DELETE')return send(res,200,await councilReception.revoke());
  }
  if(first==='council' && id==='presentation-access' && parts.length===3){
    snackifyMutation(req,method);
    if(method==='GET')return send(res,200,await council.presentationConfigured());
    if(method==='POST')return send(res,201,await council.createPresentation());
    if(method==='DELETE')return send(res,200,await council.revokePresentation());
    return send(res,404,{error:'Not found.'});
  }
  if(first==='council' && action==='entry-pass' && parts.length===4 && method==='POST'){
    snackifyMutation(req,method);
    return send(res,200,await council.ensureEntryPass(id));
  }
  if(first==='council' && action==='attendance' && parts.length===4 && method==='PATCH'){
    snackifyMutation(req,method);
    return send(res,200,await council.setAttendance(id,await readBody(req)));
  }
  if(first==='council' && parts.length===3 && method==='DELETE'){
    snackifyMutation(req,method);
    return send(res,200,await council.remove(id));
  }
  if (first === 'council' && method === 'GET') {
    if (parts.length === 2) return send(res, 200, await council.list(query.get('after')));
    if (parts.length === 4 && action === 'photo') {
      const photo = await council.photo(id);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.end(photo);
    }
  }

  if (first === 'surprise' && id === 'portrait' && method === 'POST' && parts.length === 3) {
    const body = await readBody(req);
    await surprise.savePortrait(body.photo, body.photoId);
    return send(res, 200, { saved: true });
  }

  if (first === 'surprise' && method === 'GET' && parts.length <= 3 && (!id || surprise.photos.has(id))) {
    return await surprise.serve(res, id);
  }

  if (first === 'audit' && method === 'GET') return send(res, 200, await accounts.recentAudit(40));
  if (first === 'report' && method === 'GET') return send(res, 200, await accounts.report(query.get('from'), query.get('to')));
  if (first === 'auctions' && id && action === 'reopen' && method === 'POST') {
    const body = await readBody(req);
    return send(res, 200, await accounts.reopenAuction(id, Number.isInteger(body.days) ? body.days : null));
  }
  if (first === 'accounts' && !id) {
    if (method === 'GET') return send(res, 200, await accounts.listForAdmin());
    if (method === 'POST') {
      const body = await readBody(req);
      return send(res, 200, await accounts.create(body.displayName, body.phone, body.username, body.validityDays, body.credits, body.tournaments, body.matches, body.features));
    }
  }
  if (first === 'accounts' && id && !action && method === 'DELETE') {
    await accounts.remove(id);
    return send(res, 200, { deleted: true });
  }
  if (first === 'accounts' && id && action && method === 'POST') {
    const body = await readBody(req);
    if (action === 'renew') return send(res, 200, await accounts.renew(id, body.validityDays ?? null));
    if (action === 'disabled') return send(res, 200, await accounts.setDisabled(id, body.disabled === true));
    if (action === 'password') return send(res, 200, await accounts.resetPassword(id));
    if (action === 'limits') return send(res, 200, await accounts.setLimits(id, body));
  }
  return send(res, 404, { error: 'Not found.' });
}

// Snackify staff endpoints are separate from /api/admin. Only this specific allowlist
// is shared with the owner dashboard, never the CrickSha admin route itself.
function snackifyMutation(req,method) {
  if (['GET','HEAD'].includes(method)) return;
  const origin=header(req,'origin');
  if (header(req,'sec-fetch-site') && !['same-origin','none'].includes(header(req,'sec-fetch-site')))
    throw new HttpError(403,'Open this portal directly to make changes.');
  if (origin) {
    let originHost;
    try { originHost=new URL(origin).host; } catch { throw new HttpError(403,'Invalid request origin.'); }
    if (originHost!==header(req,'host')) throw new HttpError(403,'Invalid request origin.');
  }
}
async function snackifyManagement(req,res,parts,method,query,canEditProducts,actor) {
  snackifyMutation(req,method);
  const [id,action,third]=parts;
  if(id==='summary' && parts.length===1 && method==='GET') return send(res,200,await snackify.summary());
  if(id==='products'){
    if(!canEditProducts) return send(res,403,{error:'Product editing is not enabled for this account.'});
    if(parts.length===1 && method==='GET') return send(res,200,await snackify.catalog(true));
    if(parts.length===1 && method==='POST') return send(res,200,await snackify.saveCatalog(await readBody(req)));
    if(parts.length===3 && third==='photo' && method==='POST') return send(res,200,await snackify.savePhoto(action,await readBody(req)));
  }
  if(id==='orders' && parts.length===1 && method==='GET') return send(res,200,await snackify.listOrders(query.get('status'),query.get('page'),query.get('payment')));
  if(id==='orders' && parts.length===2 && method==='PATCH') return send(res,200,await snackify.updateOrder(action,await readBody(req),actor));
  return send(res,404,{error:'Not found.'});
}
async function snackifyTeamRoute(req,res,parts,method,query) {
  snackifyMutation(req,method);
  if(parts.length===1 && parts[0]==='login' && method==='POST') return send(res,200,await snackifyStaff.login(req,res,await readBody(req)));
  if(parts.length===1 && parts[0]==='logout' && method==='POST') return send(res,200,await snackifyStaff.logout(req,res));
  const doc=await snackifyStaff.session(req);
  if(parts.length===1 && parts[0]==='me' && method==='GET') return send(res,200,doc?{signedIn:true,staff:snackifyStaff.publicStaff(doc)}:{signedIn:false});
  if(!doc) return send(res,401,{error:'Snackify team sign-in required.'});
  if(parts.length===1 && parts[0]==='password' && method==='POST') return send(res,200,await snackifyStaff.changePassword(req,res,doc,await readBody(req)));
  if(doc.mustChangePassword) return send(res,403,{error:'Change your temporary password before continuing.',mustChangePassword:true});
  return snackifyManagement(req,res,parts,method,query,doc.canEditProducts===true,'staff:'+doc._id);
}

// ---- /api/auctions -----------------------------------------------------------------------------

async function auctionRoute(req, res, parts, method, query) {
  const [, id, action] = parts; // parts[0] === 'auctions'
  const token = header(req, 'x-auction-key') || null;

  if (!id && method === 'POST') {
    const role = sessions.read(req);
    if (/^true$/i.test(query.get('demo') || '')) {
      if (role?.role !== sessions.OWNER) return send(res, 403, { error: 'Only the owner can create sample auctions.' });
      return send(res, 200, await auctions.create(true));
    }
    if (role?.role !== sessions.CUSTOMER)
      return send(res, 401, { error: 'Please sign in with your account to create an auction.' });
    return send(res, 200, await accounts.startAuction(role.id, query.get('kind') === 'tournament' ? 'tournament' : 'auction'));
  }
  if (id && action === 'photo' && parts.length === 4 && method === 'GET') {
    const { kind, features } = await roomAccess(id);
    if (kind !== 'tournament') requireFeature(features, 'auction');
    const photo = await auctions.playerPhoto(id, parts[3], query.get('v'));
    res.statusCode = 200;
    res.setHeader('Content-Type', photo.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.end(photo.bytes);
  }
  if (id && ((!action && method === 'GET') || (action === 'commands' && method === 'POST'))) {
    const { kind, features } = await roomAccess(id);
    const featureVersion = signature(features);
    const photoLinks = query.get('photos') === 'urls';
    if (kind !== 'tournament') requireFeature(features, 'auction');
    if (!action) {
      const raw = query.get('since');
      const since = query.get('features') === featureVersion && raw !== null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
      const state = await auctions.read(id, token, since, photoLinks);
      return state === null ? send(res, 204) : send(res, 200, { ...state, features, featureVersion });
    }
    const body = await readBody(req);
    if (body.action === 'registration') requireFeature(features, 'registration');
    return send(res, 200, { ...await auctions.change(id, token, body, photoLinks), features, featureVersion });
  }
  return send(res, 404, { error: 'Not found.' });
}

// ---- /api/register -----------------------------------------------------------------------------

async function registerRoute(req, res, parts, method) {
  const id = parts[1];
  const key = header(req, 'x-registration-key') || '';
  if (!id) return send(res, 404, { error: 'Not found.' });
  requireFeature((await roomAccess(id)).features, 'registration');
  if (method === 'GET') return send(res, 200, await auctions.registrationInfo(id, key));
  if (method === 'POST') {
    if (!(await sessions.allow(`register|${sessions.clientIp(req)}`, 12, 60 * 60 * 1000)))
      return send(res, 429, { error: 'Too many registrations from this connection. Please try again later.' });
    return send(res, 200, await auctions.register(id, key, await readBody(req)));
  }
  return send(res, 404, { error: 'Not found.' });
}

// ---- /api/score --------------------------------------------------------------------------------

// GET  /api/score/:room              matches of an auction (public; the host also gets each scorer key)
// POST /api/score/:room              create a match (host)
// GET  /api/score/:room/:match       live score (public)
// POST /api/score/:room/:match       score the match (scorer key or host)
// DELETE /api/score/:room/:match     delete the match (host)
const scoreTemplate = () => readFileSync(path.join(__dirname, '../public/score.html'), 'utf8');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

async function scorePage(res, query, method) {
  let html = scoreTemplate();
  const roomId = query.get('room'), matchId = query.get('match');
  if (roomId && matchId && !query.has('overlay') && !query.has('themes')) {
    try {
      const { features, conductedBy } = await roomAccess(roomId);
      requireFeature(features, 'scorecard');
      const match = await score.shareDetails(roomId, matchId);
      const matchup = match.teams.join(' vs ');
      const title = match.title || matchup;
      const description = [matchup, conductedBy && `Conducted by ${conductedBy}`].filter(Boolean).join(' · ');
      const canonical = new URL('https://www.cricksha.com/score');
      canonical.searchParams.set('room', roomId);
      canonical.searchParams.set('match', matchId);
      html = html.replace(/<title>.*?<\/title>/, () => `<title>${escapeHtml(title)} · Crick Sha</title>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Crick Sha">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonical.href)}">
  <meta property="og:image" content="https://www.cricksha.com/images/stadium.jpg">
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="twitter:card" content="summary_large_image">`);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      // The score page can still load and show the API's current availability message.
    }
  }
  res.statusCode = 200;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(method === 'HEAD' ? undefined : html);
}

async function scoreRoute(req, res, parts, method, query) {
  const [, roomId, matchId] = parts; // parts[0] === 'score'
  if (!roomId) return send(res, 404, { error: 'Not found.' });
  const { features, conductedBy } = await roomAccess(roomId);
  requireFeature(features, 'scorecard');
  if (query.get('view') === 'youtube') requireFeature(features, 'youtube');
  if (matchId === 'table' && method === 'GET') return send(res, 200, await score.standings(roomId));
  const tokens = [header(req, 'x-scorer-key'), header(req, 'x-auction-key')].filter(Boolean);
  if (!matchId) {
    if (method === 'GET') return send(res, 200, await score.list(roomId, tokens));
    if (method === 'POST') return send(res, 200, await score.create(roomId, tokens, await readBody(req)));
  } else {
    if (method === 'GET') {
      const raw = query.get('since');
      const since = raw !== null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
      const state = await score.read(roomId, matchId, tokens, since);
      return state === null ? send(res, 204) : send(res, 200, { ...state, conductedBy });
    }
    if (method === 'POST') {
      const state = await score.command(roomId, matchId, tokens, await readBody(req));
      return send(res, 200, { ...state, conductedBy });
    }
    if (method === 'DELETE') {
      await score.remove(roomId, matchId, tokens);
      return send(res, 200, { deleted: true });
    }
  }
  return send(res, 404, { error: 'Not found.' });
}

// ---- Entry point -------------------------------------------------------------------------------

async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    const method = (req.method || 'GET').toUpperCase();

    if (['GET', 'HEAD'].includes(method) && (url.pathname === '/score' || parts[0] === 'score-page')) {
      return await scorePage(res, url.searchParams, method);
    }
    if(parts[0]==='council' && parts[1]==='totals' && parts.length===2 && method==='GET')
      return send(res,200,await council.totals());
    if(parts[0]==='council' && parts[1]==='presentation' && parts.length===2 && method==='GET'){
      if(sessions.read(req)?.role!==sessions.OWNER&&!await council.presentationAuthorized(req.headers['x-council-screen-key']))
        return send(res,401,{error:'Presentation access required.'});
      return send(res,200,await council.presentationRoster());
    }
    if(parts[0]==='council' && parts[1]==='reception' && parts.length===3){
      snackifyMutation(req,method);
      if(parts[2]==='me' && method==='GET')return send(res,200,{signedIn:await councilReception.authorized(req),owner:councilReception.owner(req)});
      if(parts[2]==='login' && method==='POST')return send(res,200,await councilReception.login(req,res,await readBody(req)));
      if(parts[2]==='logout' && method==='POST')return send(res,200,councilReception.logout(req,res));
      if(parts[2]==='check-in' && method==='POST'){
        if(!await councilReception.authorized(req))return send(res,401,{error:'Reception sign-in required.'});
        const body=await readBody(req);
        return send(res,200,await council.checkIn(body?.token));
      }
      return send(res,404,{error:'Not found.'});
    }
    if (parts[0] === 'council' && parts.length === 1 && method === 'POST') {
      if (!await sessions.allow(`council|${sessions.clientIp(req)}`, 240, 10 * 60_000)) {
        return send(res, 429, { error: 'Too many registration attempts. Wait a few minutes and try again.' });
      }
      return send(res, 201, await council.register(await readBody(req)));
    }

    if (parts[0] === 'surprise') {
      if (parts.length === 1 && method === 'GET') {
        if (!surprise.enabled()) return send(res, 404, { error: 'This surprise is not available yet.' });
        return await surprise.openPage(req, res);
      }
      if (parts.length === 2 && parts[1] === 'unlock' && method === 'POST') {
        if (!surprise.enabled()) return send(res, 404, { error: 'This surprise is not available yet.' });
        if (!await sessions.allow(`surprise|${sessions.clientIp(req)}`, 8, 5 * 60_000)) {
          return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
        }
        const body = await readBody(req);
        if (!surprise.checkCode(body.code)) return send(res, 401, { error: 'That code didn’t match. Try again.' });
        surprise.grant(req, res);
        return send(res, 200, { unlocked: true });
      }
      if (parts.length === 2 && method === 'GET' && surprise.photos.has(parts[1])) {
        if (!surprise.hasAccess(req)) return send(res, 401, { error: 'Surprise code required.' });
        return await surprise.serve(res, parts[1]);
      }
      return send(res, 404, { error: 'Not found.' });
    }

    if (parts[0] === 'snackify-team') {
      return await snackifyTeamRoute(req,res,parts.slice(1),method,url.searchParams);
    }
    if (parts[0] === 'snackify' && parts[1]==='photo' && parts.length===3 && method==='GET') {
      const picture=await snackify.photo(parts[2]);
      res.statusCode=200;
      res.setHeader('Content-Type',picture.contentType);
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Cache-Control','public, max-age=300');
      return res.end(picture.bytes);
    }

    if (parts[0] === 'snackify' && parts.length === 2) {
      if (parts[1] === 'products' && method === 'GET') return send(res, 200, await snackify.catalog());
      if (parts[1] === 'orders' && method === 'POST') {
        if (!await sessions.allow(`snackify|${sessions.clientIp(req)}`, 30, 10 * 60_000)) {
          return send(res, 429, { error: 'Too many order attempts. Please wait a few minutes.' });
        }
        return send(res, 201, await snackify.createOrder(await readBody(req)));
      }
      return send(res, 404, { error: 'Not found.' });
    }

    if (parts[0] === 'account') {
      if (parts[1] === 'me' && method === 'GET') return await accountMe(req, res);
      if (parts[1] === 'login' && method === 'POST') return await accountLogin(req, res);
      if (parts[1] === 'logout' && method === 'POST') return accountLogout(req, res);
    } else if (parts[0] === 'admin') {
      return await adminRoute(req, res, parts, method, url.searchParams);
    } else if (parts[0] === 'auctions') {
      return await auctionRoute(req, res, parts, method, url.searchParams);
    } else if (parts[0] === 'register') {
      return await registerRoute(req, res, parts, method);
    } else if (parts[0] === 'tournaments' && parts.length === 2 && ['GET', 'POST'].includes(method)) {
      const { features } = await roomAccess(parts[1]);
      requireFeature(features, 'scorecard');
      const actor = { owner: sessions.read(req)?.role === sessions.OWNER, key: header(req, 'x-auction-key') };
      return send(res, 200, method === 'GET' ? await tournaments.read(parts[1], actor) :
        await tournaments.change(parts[1], actor, await readBody(req)));
    } else if (parts[0] === 'score') {
      return await scoreRoute(req, res, parts, method, url.searchParams);
    }
    return send(res, 404, { error: 'Not found.' });
  } catch (error) {
    if (error instanceof HttpError) return send(res, error.status, { error: error.message });
    console.error(error);
    const database = /Mongo|ECONN|ENOTFOUND|server selection|timed out/i.test(String(error?.name) + String(error?.message));
    return send(res, database ? 503 : 500, {
      error: database ? 'The database is not reachable right now. Please try again in a moment.' : 'Something went wrong. Please try again.'
    });
  }
}

module.exports = { handle };
