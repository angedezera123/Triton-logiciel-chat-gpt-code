'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const origin = 'https://reunion-assassins-online.onrender.com';
const firebase = {
  apiKey: 'AIza' + 'x'.repeat(35),
  appId: '1:123:web:abcd',
  authDomain: 'demo-assassins.firebaseapp.com',
  projectId: 'demo-assassins',
};
function tokenFixture(sub, authTime, projectId = firebase.projectId) {
  const claims = { sub, auth_time: authTime, aud: projectId, iss: `https://securetoken.google.com/${projectId}` };
  return `fixture.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`;
}
const keyOne = tokenFixture('player-one', 1002);
const keyTwo = tokenFixture('player-two', 1001);
const unverified = tokenFixture('awaiting-confirmation', 1001);
const revoked = tokenFixture('player-one', 1000);
const foreign = tokenFixture('player-one', 1002, 'other-project');
const nativeFetch = global.fetch;

async function start(t, enabled) {
  const oldConfig = process.env.FIREBASE_WEB_CONFIG;
  const oldOrigin = process.env.PUBLIC_ORIGIN;
  process.env.PUBLIC_ORIGIN = origin;
  if (enabled) process.env.FIREBASE_WEB_CONFIG = JSON.stringify(firebase);
  else delete process.env.FIREBASE_WEB_CONFIG;
  delete require.cache[require.resolve('./firebase-account')];
  delete require.cache[require.resolve('./server')];
  const { createServer } = require('./server');
  const server = createServer();
  t.after(() => {
    if (oldConfig === undefined) delete process.env.FIREBASE_WEB_CONFIG;
    else process.env.FIREBASE_WEB_CONFIG = oldConfig;
    if (oldOrigin === undefined) delete process.env.PUBLIC_ORIGIN;
    else process.env.PUBLIC_ORIGIN = oldOrigin;
    return new Promise((resolve) => server.close(resolve));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return (path, options) => nativeFetch(`http://127.0.0.1:${server.address().port}${path}`, options);
}

function identityToolkit(t) {
  const playerOne = { localId: 'player-one', email: 'one@example.test', emailVerified: true, validSince: '1001' };
  const accounts = new Map([
    [keyOne, playerOne],
    [keyTwo, { localId: 'player-two', email: 'two@example.test', emailVerified: true }],
    [unverified, { localId: 'awaiting-confirmation', emailVerified: false }],
    [revoked, playerOne],
    [foreign, playerOne],
  ]);
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url.origin, 'https://identitytoolkit.googleapis.com');
    assert.equal(url.searchParams.get('key'), firebase.apiKey);
    const body = JSON.parse(options.body);
    const user = accounts.get(body.idToken);
    if (!user) return Response.json({ error: { message: 'INVALID_ID_TOKEN' } }, { status: 400 });
    if (url.pathname === '/v1/accounts:lookup') return Response.json({ users: [user] });
    assert.equal(url.pathname, '/v1/accounts:update');
    assert.deepEqual(Object.keys(body).sort(), ['displayName', 'idToken', 'photoUrl', 'returnSecureToken']);
    Object.assign(user, { displayName: body.displayName, photoUrl: body.photoUrl });
    return Response.json({ localId: user.localId });
  });
}

function getProfile(token) {
  return { headers: { Authorization: `Bearer ${token}` } };
}

function updateProfile(token, body, requestOrigin = origin) {
  return {
    method: 'POST',
    headers: { ...getProfile(token).headers, Origin: requestOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

test('Firebase config and CSP are scoped to the configured project', async (t) => {
  const request = await start(t, true);
  const config = await request('/api/auth/config');
  assert.equal(config.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await config.json(), {
    enabled: true, provider: 'firebase', email: true, google: true, firebase,
    avatarPrefix: `${origin}/icon.svg?avatar=`,
  });
  const page = await request('/');
  assert.match(page.headers.get('content-security-policy'), /frame-src https:\/\/demo-assassins\.firebaseapp\.com /);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'; form-action 'self'; object-src 'none'/);
  assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
});

test('the fallback and guest matchmaking work without Firebase configuration', async (t) => {
  const request = await start(t, false);
  const config = await request('/api/auth/config');
  assert.equal((await config.json()).provider, undefined);
  assert.doesNotMatch((await request('/')).headers.get('content-security-policy'), /googleapis|gstatic|firebaseapp/);
  assert.equal((await request('/account-supabase.js')).status, 200);
  const game = await request('/api/match', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Invité', avatar: 3 }),
  });
  assert.equal(game.status, 200);
  const match = await game.json();
  assert.equal(match.state.phase, 'lobby');
  assert.equal(match.state.players[0].name, 'Invité');
});

test('profiles require a valid session and a verified email', async (t) => {
  const request = await start(t, true);
  identityToolkit(t);
  assert.equal((await request('/api/auth/me')).status, 401);
  assert.equal((await request('/api/auth/me', getProfile('fake.token.unknown'))).status, 401);
  assert.equal((await request('/api/auth/me', getProfile(revoked))).status, 401);
  assert.equal((await request('/api/auth/me', getProfile(foreign))).status, 401);
  assert.equal((await request('/api/auth/me', getProfile(unverified))).status, 403);
  const changes = { name: 'Pseudo', avatar: 5 };
  assert.equal((await request('/api/auth/profile', updateProfile(unverified, changes))).status, 403);
  assert.equal((await request('/api/auth/profile', updateProfile(keyOne, changes, 'https://example.test'))).status, 403);
  assert.equal((await request('/api/auth/profile', updateProfile(keyOne, { ...changes, avatar: 9 }))).status, 400);
});

test('a profile update persists under the verified user ID', async (t) => {
  const request = await start(t, true);
  identityToolkit(t);
  const result = await request('/api/auth/profile', updateProfile(keyOne, {
    id: 'player-two', name: '  La Louve  ', avatar: 5,
  }));
  assert.equal(result.status, 200);
  const expected = { profile: { id: 'player-one', email: 'one@example.test', name: 'La Louve', avatar: 5 } };
  assert.deepEqual(await result.json(), expected);
  assert.deepEqual(await (await request('/api/auth/me', getProfile(keyOne))).json(), expected);
  assert.deepEqual(await (await request('/api/auth/me', getProfile(keyTwo))).json(), {
    profile: { id: 'player-two', email: 'two@example.test', name: '', avatar: 0 },
  });
});
