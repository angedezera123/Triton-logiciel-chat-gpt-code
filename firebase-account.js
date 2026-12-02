'use strict';

const origin = (process.env.PUBLIC_ORIGIN || 'https://reunion-assassins-online.onrender.com').replace(/\/$/, '');
const avatarPrefix = `${origin}/icon.svg?avatar=`;
const firebase = readConfig(process.env.FIREBASE_WEB_CONFIG);
const limits = new Map();

function readConfig(value) {
  if (!value) return null;
  let config;
  try {
    config = JSON.parse(value);
  } catch {
    throw new Error('FIREBASE_WEB_CONFIG doit contenir la configuration Web Firebase au format JSON.');
  }
  const { apiKey, appId, authDomain, projectId } = config || {};
  if (!/^AIza[\w-]{30,}$/.test(apiKey) || !/^1:\d+:web:[a-f\d]+$/i.test(appId) ||
      !/^[a-z][a-z\d-]{4,28}[a-z\d]$/.test(projectId) || authDomain !== `${projectId}.firebaseapp.com`) {
    throw new Error('FIREBASE_WEB_CONFIG ne contient pas une configuration Web Firebase valide.');
  }
  return { apiKey, appId, authDomain, projectId };
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function firebaseRequest(action, data) {
  const endpoint = new URL(`https://identitytoolkit.googleapis.com/v1/accounts:${action}`);
  endpoint.searchParams.set('key', firebase.apiKey);
  let response;
  let result;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(8000),
    });
    result = await response.json();
  } catch {
    fail(503, 'Le service de connexion est momentanément indisponible.');
  }
  if (response.ok) return result;
  const code = result.error?.message;
  if (['INVALID_ID_TOKEN', 'TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_USER_TOKEN', 'PROJECT_NUMBER_MISMATCH', 'ID_TOKEN_REVOKED'].includes(code)) {
    fail(401, 'Ta session a expiré. Reconnecte-toi.');
  }
  if (response.status === 429 || code === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
    fail(429, 'Trop de tentatives. Réessaie plus tard.');
  }
  fail(503, 'Le service de connexion est momentanément indisponible.');
}

function rateLimit(req) {
  // Render appends the incoming address to the forwarding chain.
  const address = req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;
  const window = Math.floor(Date.now() / 60000);
  const existing = limits.get(address);
  if (existing?.window === window) {
    if (++existing.count > 40) fail(429, 'Trop de demandes. Réessaie dans une minute.');
    return;
  }
  if (limits.size >= 4096) {
    for (const [ip, entry] of limits) {
      if (entry.window !== window) limits.delete(ip);
    }
    if (limits.size >= 4096) fail(429, 'Trop de demandes. Réessaie dans une minute.');
  }
  limits.set(address, { window, count: 1 });
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name.length >= 2 && name.length <= 20 && !/[\u0000-\u001f\u007f]/.test(name) ? name : '';
}

function profile(user) {
  const photo = typeof user.photoUrl === 'string' ? user.photoUrl : '';
  const avatar = photo.startsWith(avatarPrefix) ? photo.slice(avatarPrefix.length) : '';
  const hasGameProfile = /^[0-8]$/.test(avatar);
  return {
    id: user.localId,
    email: user.email || '',
    name: hasGameProfile ? cleanName(user.displayName) : '',
    avatar: hasGameProfile ? Number(avatar) : 0,
  };
}

function verifyAccount(idToken, user) {
  if (!user?.localId || user.disabled) fail(401, 'Ta session a expiré. Reconnecte-toi.');

  // The lookup call authenticates the token before its claims are read here.
  let claims;
  try {
    claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    fail(401, 'Ta session a expiré. Reconnecte-toi.');
  }
  const validSince = Number(user.validSince ?? 0);
  if (claims?.sub !== user.localId || claims.aud !== firebase.projectId ||
      claims.iss !== `https://securetoken.google.com/${firebase.projectId}` ||
      !Number.isSafeInteger(claims.auth_time) || !Number.isSafeInteger(validSince) || claims.auth_time < validSince) {
    fail(401, 'Ta session a expiré. Reconnecte-toi.');
  }
  if (user.emailVerified !== true) fail(403, 'Confirme ton adresse e-mail pour accéder à ton profil.');
}

function contentSecurityPolicy() {
  const script = firebase ? ' https://www.gstatic.com https://apis.google.com' : '';
  const authOrigin = firebase ? `https://${firebase.authDomain}` : '';
  const connect = firebase ? ` https://identitytoolkit.googleapis.com https://securetoken.googleapis.com ${authOrigin}` : '';
  const frames = firebase ? `; frame-src ${authOrigin} https://accounts.google.com` : '';
  return `default-src 'self'; script-src 'self'${script}; style-src 'self'; img-src 'self' data:; connect-src 'self'${connect}${frames}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'`;
}

async function handle(req, res, url, readBody, json) {
  if (!firebase || !url.pathname.startsWith('/api/auth/')) return false;
  const route = url.pathname.slice('/api/auth/'.length);
  if (req.method === 'GET' && route === 'config') {
    json(res, 200, { enabled: true, provider: 'firebase', email: true, google: true, firebase, avatarPrefix });
    return true;
  }
  const reading = req.method === 'GET' && route === 'me';
  const writing = req.method === 'POST' && route === 'profile';
  if (!reading && !writing) fail(404, 'Page introuvable.');
  if (writing && (req.headers.origin !== origin || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))) {
    fail(403, 'Requête non autorisée.');
  }

  rateLimit(req);
  const idToken = req.headers.authorization?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i)?.[1];
  if (!idToken || idToken.length > 8192) fail(401, 'Connecte-toi pour accéder à ton profil.');
  const { users } = await firebaseRequest('lookup', { idToken });
  const user = users?.[0];
  verifyAccount(idToken, user);
  if (reading) {
    json(res, 200, { profile: profile(user) });
    return true;
  }

  const { name: requestedName, avatar } = await readBody(req);
  const name = cleanName(requestedName);
  if (!name) fail(400, 'Choisis un pseudo de 2 à 20 caractères.');
  if (!Number.isInteger(avatar) || avatar < 0 || avatar > 8) fail(400, 'Choisis un avatar valide.');
  await firebaseRequest('update', { idToken, displayName: name, photoUrl: `${avatarPrefix}${avatar}`, returnSecureToken: false });
  json(res, 200, { profile: { ...profile(user), name, avatar } });
  return true;
}

module.exports = { handle, contentSecurityPolicy };
