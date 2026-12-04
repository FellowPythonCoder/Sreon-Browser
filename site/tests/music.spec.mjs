import { test, expect } from '@playwright/test';

const CLIENT_ID = 'fb53afd3398547bfbddc7505f157910c';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,PUT,POST,OPTIONS' };
const track = (n) => ({ id: `t${n}`, uri: `spotify:track:t${n}`, name: `Song ${n}`, duration_ms: 200000, artists: [{ id: 'a1', name: 'Artist One', uri: 'spotify:artist:a1' }], album: { id: 'al1', uri: 'spotify:album:al1', name: 'Album One', images: [] } });

test('Music tab offers PKCE sign-in with the exact redirect address to register', async ({ page }) => {
  await page.goto('/site/notes/');
  await page.getByRole('tab', { name: /Music/ }).click();
  await expect(page.locator('#sp-redirect')).toHaveText(/\/site\/notes\/$/);
  const request = page.waitForRequest((r) => r.url().startsWith('https://accounts.spotify.com/authorize'));
  await page.route('https://accounts.spotify.com/authorize**', (route) => route.fulfill({ contentType: 'text/html', body: 'ok' }));
  await page.locator('#sp-signin').click();
  const url = new URL((await request).url());
  expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('code_challenge')).toHaveLength(43);
  expect(url.search).not.toContain('client_secret');
});

test('returning from Spotify signs in, searches and starts playback on the in-page player', async ({ page }) => {
  const plays = [];
  await page.route('https://sdk.scdn.co/spotify-player.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `window.Spotify={Player:class{constructor(){this.l={};window.__p=this}addListener(e,f){this.l[e]=f}connect(){setTimeout(()=>this.l.ready({device_id:'dev1'}),10)}disconnect(){}activateElement(){}setVolume(){}}};setTimeout(()=>window.onSpotifyWebPlaybackSDKReady(),5);` }));
  await page.route('https://accounts.spotify.com/api/token', (r) => r.request().method() === 'OPTIONS' ? r.fulfill({ status: 204, headers: cors }) : r.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 }) }));
  await page.route('https://api.spotify.com/**', (r) => {
    const req = r.request(); const u = new URL(req.url()); const send = (body) => r.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (u.pathname === '/v1/me/player/play') { plays.push({ query: u.search, body: JSON.parse(req.postData()) }); return r.fulfill({ status: 204, headers: cors }); }
    if (u.pathname === '/v1/search') return send({ tracks: { items: [track(1), track(2)], next: null }, artists: { items: [] }, albums: { items: [] }, playlists: { items: [] } });
    if (u.pathname === '/v1/me') return send({ id: 'me', display_name: 'Tester' });
    if (u.pathname === '/v1/me/playlists') return send({ items: [], next: null });
    return send({ items: [] });
  });
  await page.goto('/site/notes/');
  await page.evaluate(() => { sessionStorage.setItem('sreon-sp-verifier', 'V'.repeat(64)); sessionStorage.setItem('sreon-sp-state', 'S1'); });
  await page.goto('/site/notes/?code=C1&state=S1');
  await expect(page.locator('#sp-app')).toBeVisible();
  expect(page.url()).not.toContain('code=');
  await expect(page.locator('#sp-player-status')).toHaveText('Player ready');
  await page.locator('.sp-nav [data-view=search]').click();
  await page.locator('#sp-query').fill('anything');
  await page.getByRole('button', { name: 'Play Song 2' }).click();
  await expect.poll(() => plays.length).toBe(1);
  expect(plays[0].query).toContain('device_id=dev1');
  expect(plays[0].body.uris).toEqual(['spotify:track:t1', 'spotify:track:t2']);
  expect(plays[0].body.offset.position).toBe(1);
});

test('a tampered or cancelled sign-in never stores tokens', async ({ page }) => {
  await page.goto('/site/notes/');
  await page.evaluate(() => { sessionStorage.setItem('sreon-sp-verifier', 'v'); sessionStorage.setItem('sreon-sp-state', 'good'); });
  await page.goto('/site/notes/?code=evil&state=bad');
  await expect(page.locator('#sp-login-msg')).toContainText('could not be verified');
  expect(await page.evaluate(() => sessionStorage.getItem('sreon-spotify-auth'))).toBeNull();
  await page.goto('/site/notes/?error=access_denied&state=x');
  await expect(page.locator('#sp-login-msg')).toContainText('cancelled');
});
