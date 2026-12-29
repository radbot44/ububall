const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const encode = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function decode(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Invalid token.');
  const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4)), c => c.charCodeAt(0));
  if (encode(bytes) !== text) throw new Error('Invalid token.');
  return bytes;
}
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const canonicalSecret = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const pkceHash = /^[A-Za-z0-9_-]{43}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const MOBILE_ORIGIN = 'https://localhost';

let cachedSecret, cachedKey;
function signingKey(secret) {
  if (typeof secret !== 'string' || !canonicalSecret.test(secret)) throw new Error('Session secret is not configured.');
  if (secret !== cachedSecret) {
    const bytes = decode(secret);
    if (bytes.length !== 32) throw new Error('Invalid session secret.');
    const promise = crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    promise.catch(() => { if (cachedSecret === secret) cachedSecret = undefined; });
    cachedKey = promise;
    cachedSecret = secret;
  }
  return cachedKey;
}
export async function seal(value, secret) {
  const payload = encode(encoder.encode(JSON.stringify(value)));
  return payload + '.' + encode(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(secret), encoder.encode(payload))));
}
async function unseal(token, secret, purpose) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  try {
    const pieces = token.split('.');
    if (pieces.length !== 2 || !await crypto.subtle.verify('HMAC', await signingKey(secret), decode(pieces[1]), encoder.encode(pieces[0]))) return null;
    const value = JSON.parse(decoder.decode(decode(pieces[0])));
    if (!value || typeof value !== 'object' || value.purpose !== purpose) return null;
    const persistentDiscord = (value.purpose === 'session' || value.purpose === 'mobile') && !value.guest;
    if (!persistentDiscord && (!Number.isSafeInteger(value.expires) || value.expires <= Date.now() / 1000)) return null;
    return value;
  } catch { return null; }
}
function cookie(request, name) {
  const matches = (request.headers.get('Cookie') || '').split(';').map(s => s.trim()).filter(s => s.startsWith(name + '='));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : '';
}
function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}
async function sha256Base64Url(text) {
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
}
const indefinite = 34560000;
const setCookie = (name, value, seconds) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
const sessionName = '__Host-ubu-session', stateName = '__Host-ubu-oauth';
export const refreshCookie = request => {
  const token = cookie(request, sessionName);
  return token ? setCookie(sessionName, token, indefinite) : null;
};
const activityName = '__Secure-ubu-activity';
const discordId = /^[1-9][0-9]{0,19}$/;
const activityId = /^[A-Za-z0-9_-]{1,200}$/;
export const validInstance = value => typeof value === 'string' && activityId.test(value);
const activityCookie = (env, value, seconds) =>
  `${activityName}=${value}; Domain=${new URL(activityOrigin(env)).hostname}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${seconds}`;
export async function revocationKey(owner, env) {
  if (!discordId.test(owner || '')) throw new Error('Invalid Discord account.');
  return encode(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env.SESSION_SECRET), encoder.encode('revoked:' + owner))));
}
export function configured(env) {
  if (!env?.ORIGIN || !discordId.test(env.DISCORD_CLIENT_ID || '') ||
      typeof env.DISCORD_CLIENT_SECRET !== 'string' || !env.DISCORD_CLIENT_SECRET || env.DISCORD_CLIENT_SECRET.includes('<') ||
      typeof env.SESSION_SECRET !== 'string' || !canonicalSecret.test(env.SESSION_SECRET)) return false;
  try { origin(env); return true; } catch { return false; }
}
export function origin(env) {
  const url = new URL(env.ORIGIN);
  if (url.origin !== env.ORIGIN || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('Invalid configured origin.');
  return url.origin;
}
export function webOrigin(request, env) {
  const requested = new URL(request.url).origin;
  if (requested === origin(env)) return requested;
  return requested.startsWith('https://') && requested === env.LEGACY_ORIGIN ? requested : null;
}
export function activityOrigin(env) {
  return discordId.test(env.DISCORD_CLIENT_ID || '') && env.DISCORD_ACTIVITY_BOT_TOKEN
    ? `https://${env.DISCORD_CLIENT_ID}.discordsays.com` : null;
}
export function requestOrigin(env, value, request) {
  if (value?.mobile) return MOBILE_ORIGIN;
  return value?.instance ? activityOrigin(env) : request ? webOrigin(request, env) : origin(env);
}
export function isMobileOrigin(request) {
  return request.headers.get('Origin') === MOBILE_ORIGIN;
}
export function corsHeaders(request) {
  if (!isMobileOrigin(request)) return {};
  return { 'Access-Control-Allow-Origin': MOBILE_ORIGIN, 'Vary': 'Origin' };
}
const GUEST = /^g_[A-Za-z0-9_-]{43}$/;
function validDiscordOrGuest(value) {
  if (!value || !pkceHash.test(value.csrf || '')) return false;
  if (value.issued !== undefined && !Number.isSafeInteger(value.issued)) return false;
  const discord = value.guest === undefined && discordId.test(value.owner) && (value.alias === undefined || GUEST.test(value.alias));
  const guest = value.guest === true && GUEST.test(value.owner) && value.alias === undefined;
  return discord || guest;
}
// Guest IDs can never match a Discord ID, so they can never reach a mint collection.
export async function session(request, env) {
  const source = request.headers.get('Origin');
  const mobileToken = bearer(request);
  if (mobileToken || source === MOBILE_ORIGIN) {
    if (source && source !== MOBILE_ORIGIN) return null;
    const value = await unseal(mobileToken, env.SESSION_SECRET, 'mobile');
    return validDiscordOrGuest(value) ? { ...value, mobile: true } : null;
  }
  const embedded = activityOrigin(env);
  const activity = embedded && (source === embedded || (!source &&
    (new URL(request.url).origin === embedded || cookie(request, activityName))));
  const value = await unseal(cookie(request, activity ? activityName : sessionName), env.SESSION_SECRET, activity ? 'activity' : 'session');
  if (!value || !pkceHash.test(value.csrf)) return null;
  if (activity) return discordId.test(value.owner) && validInstance(value.instance) && (value.issued === undefined || Number.isSafeInteger(value.issued)) ? value : null;
  return validDiscordOrGuest(value) ? value : null;
}
export async function guest(env, options = {}) {
  const mobile = Boolean(options?.mobile);
  const value = { purpose: mobile ? 'mobile' : 'session', owner: 'g_' + random(), guest: true, csrf: random(), expires: Math.floor(Date.now() / 1000) + 604800 };
  const sealed = await seal(value, env.SESSION_SECRET);
  return mobile ? { value: { ...value, mobile: true }, token: sealed, cookie: null } : { value, cookie: setCookie(sessionName, sealed, 604800) };
}
export function mutationAllowed(request, env, value) {
  const expected = requestOrigin(env, value, request);
  return Boolean(expected && request.headers.get('Origin') === expected && request.headers.get('X-Ubu-CSRF') === value.csrf);
}
export function logoutCookie(env, value) {
  if (value?.mobile) return null;
  return value?.instance ? activityCookie(env, '', 0) : setCookie(sessionName, '', 0);
}
export async function issueSocketTicket(sessionValue, matchId, env, arcade = false) {
  if (!sessionValue || sessionValue.instance || !uuidPattern.test(matchId || '')) throw new Error('Invalid socket ticket request.');
  // The short ticket bounds the upgrade. An Arcade notification socket
  // already admitted stays valid only as long as the original session.
  return seal({
    purpose: arcade ? 'arcade-socket' : 'socket',
    ...(arcade ? { sessionExpires: sessionValue.expires } : {}),
    match: matchId,
    owner: sessionValue.owner,
    ...(Number.isSafeInteger(sessionValue.issued) ? { issued: sessionValue.issued } : {}),
    ...(sessionValue.guest ? { guest: true } : {}),
    ...(sessionValue.alias ? { alias: sessionValue.alias } : {}),
    ...(sessionValue.name ? { name: sessionValue.name } : {}),
    ...(sessionValue.mobile ? { mobile: true } : {}),
    csrf: sessionValue.csrf,
    expires: Math.floor(Date.now() / 1000) + 30
  }, env.SESSION_SECRET);
}
export async function verifySocketTicket(ticket, matchId, env, arcade = false) {
  if (!ticket || !uuidPattern.test(matchId || '')) return null;
  const value = await unseal(ticket, env.SESSION_SECRET, arcade ? 'arcade-socket' : 'socket');
  if (!value || value.match !== matchId || !validDiscordOrGuest(value)) return null;
  if (arcade && (!Number.isSafeInteger(value.sessionExpires) || value.sessionExpires * 1000 <= Date.now())) return null;
  return value.mobile ? { ...value, mobile: true } : value;
}

const discordApi = 'https://discord.com/api/v10';
async function exchange(env, code, redirect, fetchDiscord) {
  const params = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET,
    grant_type: 'authorization_code', code });
  if (redirect) params.set('redirect_uri', redirect);
  const response = await fetchDiscord(discordApi + '/oauth2/token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000), body: params });
  if (!response.ok) throw new Error('Discord code exchange failed.');
  const token = await response.json();
  if (typeof token.access_token !== 'string' || token.token_type?.toLowerCase() !== 'bearer') throw new Error('Invalid Discord token.');
  const identity = await fetchDiscord(discordApi + '/users/@me', {
    headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10000) });
  if (!identity.ok) throw new Error('Discord identity unavailable.');
  const user = await identity.json();
  if (typeof user.id !== 'string' || !discordId.test(user.id)) throw new Error('Invalid Discord account.');
  const name = [user.global_name, user.username].find(n => typeof n === 'string' && n.trim())?.trim().slice(0, 32);
  const avatar = typeof user.avatar === 'string' && /^(a_)?[0-9a-f]{32}$/.test(user.avatar) ? user.avatar : null;
  return { owner: user.id, name, avatar, accessToken: token.access_token };
}

export async function activityParticipants(env, instance, fetchDiscord = fetch) {
  if (!activityOrigin(env) || !validInstance(instance)) return null;
  const response = await fetchDiscord(`${discordApi}/applications/${env.DISCORD_CLIENT_ID}/activity-instances/${instance}`, {
    headers: { Authorization: `Bot ${env.DISCORD_ACTIVITY_BOT_TOKEN}` }, signal: AbortSignal.timeout(10000)
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error('Discord could not verify the Activity. Try again shortly.');
  const data = await response.json();
  if (data.application_id !== env.DISCORD_CLIENT_ID || data.instance_id !== instance) return null;
  if (!Array.isArray(data.users) || data.users.some(owner => typeof owner !== 'string' || !discordId.test(owner))) throw new Error('Invalid Activity participants.');
  return data.users;
}
export async function activityMember(env, instance, owner, fetchDiscord = fetch) {
  return (await activityParticipants(env, instance, fetchDiscord))?.includes(owner) ?? false;
}
export async function refreshProfile(sessionValue, env, fetchDiscord = fetch) {
  if (!sessionValue || sessionValue.guest || !discordId.test(sessionValue.owner)) throw new Error('Invalid session.');
  const now = Date.now();
  const throttled = Number.isSafeInteger(sessionValue.refreshed) && now - sessionValue.refreshed < 60000;
  let name = sessionValue.name, avatar = sessionValue.avatar, refreshed = sessionValue.refreshed;
  if (env.DISCORD_ACTIVITY_BOT_TOKEN && !throttled) {
    refreshed = now;
    try {
      const response = await fetchDiscord(`${discordApi}/users/${sessionValue.owner}`, {
        headers: { Authorization: `Bot ${env.DISCORD_ACTIVITY_BOT_TOKEN}` }, signal: AbortSignal.timeout(5000)
      });
      if (response.ok) {
        const user = await response.json();
        if (user?.id === sessionValue.owner) {
          const fresh = [user.global_name, user.username].find(n => typeof n === 'string' && n.trim())?.trim().slice(0, 32);
          if (fresh) name = fresh;
          if (sessionValue.instance) avatar = typeof user.avatar === 'string' && /^(a_)?[0-9a-f]{32}$/.test(user.avatar) ? user.avatar : null;
        }
      }
    } catch {}
  }
  const purpose = sessionValue.mobile ? 'mobile' : (sessionValue.instance ? 'activity' : 'session');
  const sessionToken = await seal({
    purpose,
    owner: sessionValue.owner,
    ...(name ? { name } : {}),
    ...(Number.isSafeInteger(sessionValue.issued) ? { issued: sessionValue.issued } : {}),
    csrf: sessionValue.csrf,
    ...(sessionValue.alias ? { alias: sessionValue.alias } : {}),
    ...(refreshed !== undefined ? { refreshed } : {}),
    ...(sessionValue.instance ? { instance: sessionValue.instance, avatar, launch: sessionValue.launch, expires: sessionValue.expires } : {})
  }, env.SESSION_SECRET);
  if (sessionValue.mobile) {
    return { session: { owner: sessionValue.owner, name: name ?? null, csrf: sessionValue.csrf, token: sessionToken }, cookie: null };
  }
  const maxAge = sessionValue.instance ? Math.max(0, (Number.isSafeInteger(sessionValue.expires) ? sessionValue.expires : Math.floor(now / 1000) + 86400) - Math.floor(now / 1000)) : indefinite;
  const cookieHeader = sessionValue.instance ? activityCookie(env, sessionToken, maxAge) : setCookie(sessionName, sessionToken, indefinite);
  return { session: { owner: sessionValue.owner, name: name ?? null, csrf: sessionValue.csrf }, cookie: cookieHeader };
}

export async function activityLogin(request, env, data, fetchDiscord = fetch) {
  const embedded = activityOrigin(env);
  const json = (value, status, cookieHeader) => Response.json(value, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(cookieHeader ? { 'Set-Cookie': cookieHeader } : {})
  } });
  if (!embedded || request.headers.get('Origin') !== embedded) return json({ error: 'Invalid Activity origin.' }, 403);
  const { code, instance } = data || {};
  if (typeof code !== 'string' || !code || code.length > 1024 || !validInstance(instance)) {
    return json({ error: 'Invalid Activity sign-in request.' }, 400);
  }
  try {
    const { owner, name, avatar, accessToken } = await exchange(env, code, null, fetchDiscord);
    if (!await activityMember(env, instance, owner, fetchDiscord)) return json({ error: 'Join this Activity in Discord first.' }, 403);
    const seconds = 86400;
    const token = await seal({ purpose: 'activity', owner, name, avatar, instance, launch: crypto.randomUUID(), issued: Date.now(), csrf: random(),
      expires: Math.floor(Date.now() / 1000) + seconds }, env.SESSION_SECRET);
    // Discord's RPC authenticate needs the access token once. The refresh token is discarded.
    return json({ access_token: accessToken }, 200, activityCookie(env, token, seconds));
  } catch { return json({ error: 'Could not sign in to the Discord Activity. Try again.' }, 502); }
}

export function safeReturnPath(raw, env, base = origin(env)) {
  if (!raw || typeof raw !== 'string' || raw.length > 512 || /[\x00-\x1F\x7F]/.test(raw)) return '/';
  if (raw.startsWith('//') || raw.startsWith('/\\') || raw.startsWith('\\')) return '/';
  try {
    const parsed = new URL(raw, base);
    if (parsed.origin !== base) return '/';
    const target = parsed.pathname + parsed.search + parsed.hash;
    if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return '/';
    if (target.startsWith('/auth/') || target.startsWith('/api/')) return '/';
    return target;
  } catch {
    return '/';
  }
}

export async function login(request, env) {
  const reqUrl = new URL(request.url);
  const site = webOrigin(request, env);
  if (!site) return new Response('Invalid site origin.', { status: 400 });
  const returnTo = safeReturnPath(reqUrl.searchParams.get('return') || reqUrl.searchParams.get('return_to'), env, site);
  const mobile = reqUrl.searchParams.get('platform') === 'android';
  const challenge = reqUrl.searchParams.get('challenge') || '';
  if (mobile && !pkceHash.test(challenge)) {
    return new Response('Invalid mobile login challenge.', { status: 400, headers: {
      'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'
    } });
  }
  const nonce = random();
  const token = await seal({
    purpose: 'oauth', nonce, returnTo, site, ...(mobile ? { mobile: true, challenge } : {}),
    expires: Math.floor(Date.now() / 1000) + 600
  }, env.SESSION_SECRET);
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, response_type: 'code', scope: 'identify',
    redirect_uri: site + '/auth/callback', state: nonce }).toString();
  return new Response(null, { status: 302, headers: { Location: url.href, 'Set-Cookie': setCookie(stateName, token, 600), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
export async function callback(request, env, fetchDiscord = fetch) {
  const url = new URL(request.url);
  const site = webOrigin(request, env);
  const state = await unseal(cookie(request, stateName), env.SESSION_SECRET, 'oauth');
  const failed = () => new Response('Discord login failed. Please try again.', { status: 400,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Set-Cookie': setCookie(stateName, '', 0), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  const code = url.searchParams.get('code');
  if (!site || !state || (state.site ?? env.LEGACY_ORIGIN ?? origin(env)) !== site || state.nonce !== url.searchParams.get('state') || !code || code.length > 1024 || url.searchParams.has('error')) return failed();
  try {
    const { owner, name } = await exchange(env, code, site + '/auth/callback', fetchDiscord);
    const returnTo = safeReturnPath(state.returnTo, env, site);
    if (state.mobile) {
      if (!pkceHash.test(state.challenge || '')) return failed();
      const handoff = await seal({
        purpose: 'mobile-handoff', owner, ...(name ? { name } : {}), issued: Date.now(), challenge: state.challenge, returnTo,
        expires: Math.floor(Date.now() / 1000) + 60
      }, env.SESSION_SECRET);
      const headers = new Headers({
        Location: `${site}/auth-complete.html?mobile=1#ticket=${handoff}`,
        'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'
      });
      headers.append('Set-Cookie', setCookie(stateName, '', 0));
      return new Response(null, { status: 302, headers });
    }
    // A guest signing in keeps their match seats: the Discord session names the guest ID it replaced.
    const previous = await session(request, env);
    // The display name is shown in the header; the ID never is.
    const sessionToken = await seal({ purpose: 'session', owner, ...(name ? { name } : {}), issued: Date.now(), csrf: random(),
      ...(previous?.guest ? { alias: previous.owner } : {}) }, env.SESSION_SECRET);
    const headers = new Headers({ Location: site + returnTo, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    headers.append('Set-Cookie', setCookie(stateName, '', 0));
    headers.append('Set-Cookie', setCookie(sessionName, sessionToken, indefinite));
    return new Response(null, { status: 302, headers });
  } catch { return failed(); }
}
export async function mobileExchange(request, env, data) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...corsHeaders(request) };
  if (!isMobileOrigin(request)) return Response.json({ error: 'Invalid mobile origin.' }, { status: 403, headers });
  const { ticket, verifier } = data || {};
  if (typeof ticket !== 'string' || !ticket || ticket.length > 1024 || typeof verifier !== 'string' || !pkceHash.test(verifier)) {
    return Response.json({ error: 'Invalid mobile sign-in request.' }, { status: 400, headers });
  }
  const handoff = await unseal(ticket, env.SESSION_SECRET, 'mobile-handoff');
  if (!handoff || !discordId.test(handoff.owner) || !pkceHash.test(handoff.challenge) ||
      (handoff.issued !== undefined && !Number.isSafeInteger(handoff.issued))) {
    return Response.json({ error: 'Mobile sign-in expired. Please try again.' }, { status: 401, headers });
  }
  const computed = await sha256Base64Url(verifier);
  if (computed !== handoff.challenge) {
    return Response.json({ error: 'Invalid mobile sign-in verifier.' }, { status: 403, headers });
  }
  const previous = await session(request, env);
  const csrf = random();
  const token = await seal({
    purpose: 'mobile',
    owner: handoff.owner,
    ...(handoff.name ? { name: handoff.name } : {}),
    issued: Number.isSafeInteger(handoff.issued) ? handoff.issued : Date.now(),
    csrf,
    ...(previous?.guest ? { alias: previous.owner } : {})
  }, env.SESSION_SECRET);
  return Response.json({
    owner: handoff.owner,
    name: handoff.name ?? null,
    csrf,
    token,
    returnTo: safeReturnPath(handoff.returnTo, env)
  }, { status: 200, headers });
}
