(() => {
  'use strict';
  // Spotify Client IDs are public by design: sign-in uses PKCE, so no secret ever ships to the browser.
  const CLIENT_ID = 'fb53afd3398547bfbddc7505f157910c';
  const SCOPES = [
    'streaming', 'user-read-email', 'user-read-private',
    'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
    'user-library-read', 'playlist-read-private', 'playlist-read-collaborative',
    'user-top-read', 'user-read-recently-played'
  ].join(' ');
  const API = 'https://api.spotify.com/v1';
  const AUTH_URL = 'https://accounts.spotify.com/authorize';
  const TOKEN_URL = 'https://accounts.spotify.com/api/token';
  const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
  const K_AUTH = 'sreon-spotify-auth', K_VERIFIER = 'sreon-sp-verifier', K_STATE = 'sreon-sp-state', K_PERSIST = 'sreon-sp-persist', K_VOLUME = 'sreon-sp-volume';

  const $ = (selector, root = document) => root.querySelector(selector);
  const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    play: 'M8 5v14l11-7z', pause: 'M6 5h4v14H6zm8 0h4v14h-4z',
    prev: 'M6 6h2v12H6zm3.5 6 8.5 6V6z', next: 'M16 6h2v12h-2zM6 18l8.5-6L6 6z',
    shuffle: 'M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
    repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
    home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
    search: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
    heart: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
    volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0014 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02z',
    back: 'M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z'
  };

  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20');
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', ICONS[name]); path.setAttribute('fill', 'currentColor');
    svg.append(path);
    return svg;
  }
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
      else el.setAttribute(key, value === true ? '' : value);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  const fmtTime = (ms) => { const total = Math.max(0, Math.floor((ms || 0) / 1000)); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; };
  const idOf = (uri) => (uri || '').split(':')[2] || '';
  function pickImage(images, minWidth = 160) {
    const list = (images || []).filter((image) => image && image.url);
    if (!list.length) return '';
    const sorted = [...list].sort((a, b) => (a.width || 0) - (b.width || 0));
    return (sorted.find((image) => (image.width || 0) >= minWidth) || sorted[sorted.length - 1]).url;
  }

  /* ---------- sign-in (Authorization Code + PKCE) ---------- */
  let auth = null;
  let refreshing = null;
  class SpotifyError extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code; } }
  function loadAuth() {
    for (const store of [sessionStorage, localStorage]) {
      try { const raw = store.getItem(K_AUTH); if (raw) { const parsed = JSON.parse(raw); if (parsed && parsed.access) return parsed; } } catch {}
    }
    return null;
  }
  function saveAuth(next) {
    auth = next;
    try {
      sessionStorage.removeItem(K_AUTH); localStorage.removeItem(K_AUTH);
      (next.persist ? localStorage : sessionStorage).setItem(K_AUTH, JSON.stringify(next));
    } catch {}
  }
  function clearAuth() { auth = null; try { sessionStorage.removeItem(K_AUTH); localStorage.removeItem(K_AUTH); } catch {} }
  const b64url = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function randomString(length) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => chars[byte % chars.length]).join('');
  }
  async function login() {
    try {
      const verifier = randomString(96), state = randomString(24);
      const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      sessionStorage.setItem(K_VERIFIER, verifier); sessionStorage.setItem(K_STATE, state);
      sessionStorage.setItem(K_PERSIST, $('#sp-persist').checked ? '1' : '0');
      const url = new URL(AUTH_URL);
      url.search = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, scope: SCOPES, redirect_uri: redirectUri(), state, code_challenge_method: 'S256', code_challenge: challenge }).toString();
      location.assign(url.href);
    } catch { loginMessage('Your browser could not start the Spotify sign-in. Use a current browser on https or 127.0.0.1.'); }
  }
  async function tokenRequest(fields) {
    let response;
    try {
      response = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }), credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch { throw new SpotifyError('Could not reach Spotify. Check your connection and try again.', 0, 'network'); }
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) throw new SpotifyError(data.error_description || 'Spotify rejected the sign-in.', response.status, data.error);
    return data;
  }
  function storeTokens(data, previous) {
    saveAuth({ access: data.access_token, refresh: data.refresh_token || previous?.refresh, expires: Date.now() + (data.expires_in || 3600) * 1000, persist: previous ? previous.persist : sessionStorage.getItem(K_PERSIST) === '1' });
  }
  async function handleRedirect() {
    const params = new URLSearchParams(location.search);
    if (!params.has('code') && !params.has('error')) return null;
    const expectedState = sessionStorage.getItem(K_STATE), verifier = sessionStorage.getItem(K_VERIFIER);
    window.history.replaceState(null, '', location.pathname);
    if (params.get('error')) { sessionStorage.removeItem(K_STATE); sessionStorage.removeItem(K_VERIFIER); return params.get('error') === 'access_denied' ? 'Sign-in was cancelled. Nothing was connected.' : `Spotify could not sign you in (${params.get('error')}).`; }
    if (!expectedState || !verifier || params.get('state') !== expectedState) return 'That sign-in could not be verified. Please try again.';
    try {
      const data = await tokenRequest({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: redirectUri(), code_verifier: verifier });
      storeTokens(data, null);
      return null;
    } catch (error) {
      return error.code === 'invalid_grant' || /redirect/i.test(error.message) ? `${error.message} Check that the redirect address below is saved in your Spotify app.` : error.message;
    } finally { sessionStorage.removeItem(K_STATE); sessionStorage.removeItem(K_VERIFIER); }
  }
  function signedOut(message) {
    try { player?.disconnect(); } catch {}
    player = null; deviceId = null; sdkRequested = false; playerState = null;
    clearAuth(); showLogin(message);
  }
  async function ensureToken() {
    if (!auth) throw new SpotifyError('Not signed in', 401);
    if (Date.now() < auth.expires - 60000) return auth.access;
    if (!refreshing) {
      refreshing = (async () => {
        try {
          if (!auth.refresh) throw new SpotifyError('expired', 400, 'invalid_grant');
          storeTokens(await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refresh }), auth);
        } catch (error) {
          if (error.code === 'invalid_grant') { signedOut('Your Spotify sign-in expired. Please sign in again.'); throw error; }
          throw error;
        } finally { refreshing = null; }
      })();
    }
    await refreshing;
    return auth.access;
  }
  async function api(path, { method = 'GET', body, params, retry = true } = {}) {
    const token = await ensureToken();
    const url = new URL(path.startsWith('http') ? path : API + path);
    for (const [key, value] of Object.entries(params || {})) if (value != null) url.searchParams.set(key, value);
    let response;
    try {
      response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch { throw new SpotifyError('Could not reach Spotify. Check your connection.', 0); }
    if (response.status === 401 && retry) { auth.expires = 0; return api(path, { method, body, params, retry: false }); }
    if (response.status === 429) throw new SpotifyError('Spotify asked this app to slow down. Wait a moment and try again.', 429);
    if (!response.ok) {
      let message = '';
      try { message = (await response.json()).error?.message || ''; } catch {}
      if (response.status === 403) message = message || 'Spotify did not allow that. Your account may need to be added as a user of the Spotify app, or it needs Premium.';
      throw new SpotifyError(message || `Spotify returned an error (${response.status}).`, response.status);
    }
    const text = response.status === 204 || response.status === 202 ? '' : await response.text();
    return text ? JSON.parse(text) : null;
  }

  /* ---------- screen chrome ---------- */
  function loginMessage(text) { $('#sp-login-msg').textContent = text || ''; }
  function notice(text, { sticky = false } = {}) {
    const box = $('#sp-notice');
    box.textContent = text; box.hidden = !text;
    clearTimeout(notice.timer);
    if (text && !sticky) notice.timer = setTimeout(() => { box.hidden = true; }, 9000);
  }
  function showLogin(message) {
    $('#sp-app').hidden = true; $('#sp-login').hidden = false; loginMessage(message || '');
  }
  const main = () => $('#sp-main');
  let stack = [], current = null;
  function show(page) {
    const area = $('#sp-content');
    area.replaceChildren(page); main().scrollTop = 0;
  }
  function loadingBlock(label = 'Loading…') { return h('p', { class: 'sp-muted', text: label }); }
  function errorBlock(error) { return h('p', { class: 'sp-error', role: 'alert', text: error?.message || 'Something went wrong.' }); }
  function navigate(view, arg) {
    if (current) stack.push(current);
    current = { view, arg }; render();
  }
  function goBack() { if (stack.length) { current = stack.pop(); render(); } }
  function reset(view, arg) { stack = []; current = { view, arg }; render(); }
  function render() {
    $('#sp-back').hidden = stack.length === 0;
    for (const button of document.querySelectorAll('.sp-nav [data-view]')) button.setAttribute('aria-current', String(button.dataset.view === current.view));
    const views = { home: viewHome, search: viewSearch, liked: viewLiked, album: viewAlbum, playlist: viewPlaylist, artist: viewArtist };
    (views[current.view] || viewHome)(current.arg);
    syncRows();
  }

  /* ---------- reusable pieces ---------- */
  function art(url, label = '') {
    return url ? h('img', { src: url, alt: label, loading: 'lazy', width: 64, height: 64, referrerpolicy: 'no-referrer' }) : h('span', { class: 'sp-art-fallback', 'aria-hidden': 'true', text: '♪' });
  }
  function card({ image, title, subtitle, round, onOpen, label }) {
    return h('button', { class: `sp-card${round ? ' is-round' : ''}`, type: 'button', 'aria-label': label || title, onclick: onOpen },
      h('span', { class: 'sp-card-art' }, art(image)), h('strong', { text: title }), h('small', { text: subtitle || '' }));
  }
  function shelf(title, cards, hint) {
    const section = h('section', { class: 'sp-shelf' }, h('h3', { text: title }));
    if (!cards.length) section.append(h('p', { class: 'sp-muted', text: hint || 'Nothing here yet.' }));
    else section.append(h('div', { class: 'sp-cards' }, cards));
    return section;
  }
  function artistLinks(artists) {
    const wrap = h('span', { class: 'sp-artists' });
    (artists || []).forEach((artist, index) => {
      if (index) wrap.append(', ');
      const id = artist.id || idOf(artist.uri);
      wrap.append(id ? h('button', { class: 'sp-link', type: 'button', text: artist.name, onclick: () => navigate('artist', id) }) : h('span', { text: artist.name }));
    });
    return wrap;
  }
  function windowUris(uris, index) {
    return index < 100 ? { uris: uris.slice(0, 100), offset: { position: index } } : { uris: uris.slice(index, index + 100), offset: { position: 0 } };
  }
  function trackList(tracks, { context, art: showArt = true, album: showAlbum = true, fallbackImage } = {}) {
    const list = h('div', { class: 'sp-tracks', role: 'list' });
    const uris = tracks.map((track) => track.uri);
    tracks.forEach((track, index) => {
      const playIt = () => context ? playBody({ context_uri: context, offset: { position: index } }, track) : playBody(windowUris(uris, index), track);
      const image = pickImage(track.album?.images, 64) || fallbackImage;
      const row = h('div', { class: 'sp-row', role: 'listitem', 'data-uri': track.uri, 'data-linked': track.linked_from?.uri || '', ondblclick: playIt },
        h('button', { class: 'sp-row-lead', type: 'button', 'aria-label': `Play ${track.name}`, onclick: playIt }, h('span', { class: 'sp-num', text: String(index + 1) }), icon('play')),
        h('div', { class: 'sp-row-main' }, showArt ? h('span', { class: 'sp-thumb' }, art(image)) : null,
          h('div', { class: 'sp-row-text' }, h('strong', { text: track.name }), artistLinks(track.artists))),
        showAlbum && track.album ? h('span', { class: 'sp-row-album' }, h('button', { class: 'sp-link', type: 'button', text: track.album.name, onclick: () => navigate('album', track.album.id || idOf(track.album.uri)) })) : h('span'),
        h('span', { class: 'sp-dur', text: fmtTime(track.duration_ms) }));
      list.append(row);
    });
    return list;
  }
  function pageHeader({ image, kind, title, meta, round, actions }) {
    return h('header', { class: 'sp-hero' },
      h('span', { class: `sp-hero-art${round ? ' is-round' : ''}` }, art(image)),
      h('div', { class: 'sp-hero-text' }, h('small', { text: kind }), h('h2', { text: title }), meta ? h('p', { class: 'sp-muted', text: meta }) : null, actions ? h('div', { class: 'sp-hero-actions' }, actions) : null));
  }
  const playAllButton = (body, label) => h('button', { class: 'sp-play-all', type: 'button', onclick: () => playBody(body) }, icon('play'), label || 'Play');

  /* ---------- views ---------- */
  function section(builder) {
    const holder = h('div');
    builder(holder).catch((error) => { holder.replaceChildren(errorBlock(error)); });
    return holder;
  }
  function viewHome() {
    const page = h('div', { class: 'sp-page' }, h('h2', { class: 'sp-title', text: greeting() }));
    show(page);
    page.append(
      section(async (holder) => {
        const data = await api('/me/player/recently-played', { params: { limit: 20 } });
        const seen = new Set(), tracks = [];
        for (const item of data?.items || []) if (item.track && !seen.has(item.track.id)) { seen.add(item.track.id); tracks.push(item.track); }
        holder.replaceChildren(shelf('Recently played', tracks.slice(0, 10).map((track, index) => card({ image: pickImage(track.album?.images), title: track.name, subtitle: track.artists.map((a) => a.name).join(', '), onOpen: () => playBody(windowUris(tracks.map((t) => t.uri), index), track) })), 'Play something and it will show up here.'));
      }),
      section(async (holder) => {
        const data = await api('/me/top/tracks', { params: { limit: 10, time_range: 'short_term' } });
        const tracks = data?.items || [];
        holder.replaceChildren(shelf('Your top songs lately', tracks.map((track, index) => card({ image: pickImage(track.album?.images), title: track.name, subtitle: track.artists.map((a) => a.name).join(', '), onOpen: () => playBody(windowUris(tracks.map((t) => t.uri), index), track) })), 'Spotify has not seen enough listening yet.'));
      }),
      section(async (holder) => {
        const data = await api('/me/top/artists', { params: { limit: 10, time_range: 'medium_term' } });
        holder.replaceChildren(shelf('Your top artists', (data?.items || []).map((artist) => card({ image: pickImage(artist.images), title: artist.name, subtitle: 'Artist', round: true, onOpen: () => navigate('artist', artist.id) })), 'Spotify has not seen enough listening yet.'));
      })
    );
  }
  function greeting() {
    const hour = new Date().getHours();
    const word = hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    return profile?.display_name ? `${word}, ${profile.display_name}` : word;
  }

  let lastQuery = '', searchTimer = 0;
  function viewSearch() {
    const input = h('input', { id: 'sp-query', type: 'search', placeholder: 'What do you want to play?', 'aria-label': 'Search Spotify', autocomplete: 'off', maxlength: '200', spellcheck: 'false', value: lastQuery });
    const results = h('div', { class: 'sp-results' });
    const page = h('div', { class: 'sp-page' }, h('div', { class: 'sp-searchbar' }, icon('search'), input), results);
    show(page);
    const run = async (query) => {
      lastQuery = query;
      if (!query) { results.replaceChildren(h('p', { class: 'sp-muted', text: 'Search millions of songs, artists, albums and playlists.' })); return; }
      results.replaceChildren(loadingBlock('Searching…'));
      try {
        const data = await api('/search', { params: { q: query, type: 'track,artist,album,playlist', limit: 10 } });
        if (input.value.trim() !== query) return;
        const tracks = (data?.tracks?.items || []).filter(Boolean);
        const artists = (data?.artists?.items || []).filter(Boolean), albums = (data?.albums?.items || []).filter(Boolean), playlists = (data?.playlists?.items || []).filter(Boolean);
        results.replaceChildren();
        if (!tracks.length && !artists.length && !albums.length && !playlists.length) { results.append(h('p', { class: 'sp-muted', text: `No results for “${query}”.` })); return; }
        if (tracks.length) results.append(songsSection(query, tracks, data.tracks.next));
        if (artists.length) results.append(shelf('Artists', artists.map((artist) => card({ image: pickImage(artist.images), title: artist.name, subtitle: 'Artist', round: true, onOpen: () => navigate('artist', artist.id) }))));
        if (albums.length) results.append(shelf('Albums', albums.map((album) => card({ image: pickImage(album.images), title: album.name, subtitle: `${(album.release_date || '').slice(0, 4)} · ${album.artists.map((a) => a.name).join(', ')}`, onOpen: () => navigate('album', album.id) }))));
        if (playlists.length) results.append(shelf('Playlists', playlists.map((playlist) => card({ image: pickImage(playlist.images), title: playlist.name, subtitle: `By ${playlist.owner?.display_name || 'Spotify'}`, onOpen: () => navigate('playlist', playlist.id) }))));
      } catch (error) { results.replaceChildren(errorBlock(error)); }
    };
    input.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => run(input.value.trim()), 350); });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { clearTimeout(searchTimer); run(input.value.trim()); } });
    run(lastQuery);
    if (!lastQuery) input.focus();
  }
  function songsSection(query, firstTracks, hasMore) {
    const all = [...firstTracks];
    const box = h('section', { class: 'sp-shelf' }, h('h3', { text: 'Songs' }));
    const listHost = h('div'), moreHost = h('div', { class: 'sp-more' });
    box.append(listHost, moreHost);
    const draw = () => { listHost.replaceChildren(trackList(all)); syncRows(); };
    const drawMore = (more) => {
      moreHost.replaceChildren();
      if (!more) return;
      const button = h('button', { class: 'sp-pill', type: 'button', text: 'Show more songs' });
      button.addEventListener('click', async () => {
        button.disabled = true; button.textContent = 'Loading…';
        try {
          const data = await api('/search', { params: { q: query, type: 'track', limit: 10, offset: all.length } });
          all.push(...(data?.tracks?.items || []).filter(Boolean)); draw(); drawMore(Boolean(data?.tracks?.next));
        } catch (error) { button.disabled = false; button.textContent = 'Show more songs'; notice(error.message); }
      });
      moreHost.append(button);
    };
    draw(); drawMore(Boolean(hasMore));
    return box;
  }

  function viewLiked() {
    const page = h('div', { class: 'sp-page' }), host = h('div'), moreHost = h('div', { class: 'sp-more' });
    page.append(pageHeader({ kind: 'Playlist', title: 'Liked Songs', meta: 'Songs you saved in Spotify' }), host, moreHost);
    show(page); host.append(loadingBlock());
    const tracks = [];
    const load = async () => {
      try {
        const data = await api('/me/tracks', { params: { limit: 50, offset: tracks.length } });
        tracks.push(...(data?.items || []).map((item) => item.track).filter(Boolean));
        host.replaceChildren(tracks.length ? trackList(tracks) : h('p', { class: 'sp-muted', text: 'Songs you like in Spotify will appear here.' })); syncRows();
        moreHost.replaceChildren();
        if (data?.next) moreHost.append(h('button', { class: 'sp-pill', type: 'button', text: 'Show more songs', onclick: load }));
      } catch (error) { host.replaceChildren(errorBlock(error)); }
    };
    load();
  }

  function viewAlbum(id) {
    const page = h('div', { class: 'sp-page' }, loadingBlock());
    show(page);
    (async () => {
      try {
        const album = await api(`/albums/${encodeURIComponent(id)}`);
        const image = pickImage(album.images, 300);
        const tracks = (album.tracks?.items || []).filter(Boolean);
        page.replaceChildren(
          pageHeader({ image, kind: album.album_type === 'single' ? 'Single' : 'Album', title: album.name, meta: `${album.artists.map((a) => a.name).join(', ')} · ${(album.release_date || '').slice(0, 4)} · ${album.total_tracks || tracks.length} songs`, actions: [playAllButton({ context_uri: album.uri })] }),
          trackList(tracks.map((track) => ({ ...track, album: undefined })), { context: album.uri, album: false, fallbackImage: pickImage(album.images, 64) }));
        syncRows();
      } catch (error) { page.replaceChildren(errorBlock(error)); }
    })();
  }

  function viewPlaylist(id) {
    const page = h('div', { class: 'sp-page' }, loadingBlock());
    show(page);
    (async () => {
      try {
        const meta = await api(`/playlists/${encodeURIComponent(id)}`, { params: { fields: 'id,uri,name,description,images,owner(display_name)' } });
        let data;
        try { data = await api(`/playlists/${encodeURIComponent(id)}/items`, { params: { limit: 50 } }); }
        catch (error) { if (error.status === 404 || error.status === 400) data = await api(`/playlists/${encodeURIComponent(id)}/tracks`, { params: { limit: 50 } }); else throw error; }
        const tracks = (data?.items || []).map((entry) => entry.item || entry.track).filter((track) => track && track.uri && track.type !== 'episode');
        page.replaceChildren(
          pageHeader({ image: pickImage(meta.images, 300), kind: 'Playlist', title: meta.name, meta: `By ${meta.owner?.display_name || 'Spotify'}${tracks.length ? ` · ${tracks.length}${data?.next ? '+' : ''} songs` : ''}`, actions: [playAllButton({ context_uri: meta.uri })] }),
          tracks.length ? trackList(tracks, { context: meta.uri }) : h('p', { class: 'sp-muted', text: 'This playlist has no songs this app can show.' }));
        syncRows();
      } catch (error) {
        page.replaceChildren(errorBlock(error.status === 403 || error.status === 404 ? new Error('Spotify does not let this app open that playlist. Playlists made by Spotify itself are often blocked for apps like this one.') : error));
      }
    })();
  }

  function viewArtist(id) {
    const page = h('div', { class: 'sp-page' }, loadingBlock());
    show(page);
    (async () => {
      try {
        const artist = await api(`/artists/${encodeURIComponent(id)}`);
        const head = pageHeader({ image: pickImage(artist.images, 300), kind: 'Artist', title: artist.name, round: true, actions: [playAllButton({ context_uri: artist.uri }, 'Play')] });
        page.replaceChildren(head,
          section(async (holder) => {
            const data = await api('/search', { params: { q: `artist:"${artist.name.replace(/"/g, '')}"`, type: 'track', limit: 10 } });
            const tracks = (data?.tracks?.items || []).filter((track) => track && track.artists.some((a) => a.id === artist.id));
            holder.replaceChildren(h('section', { class: 'sp-shelf' }, h('h3', { text: 'Songs' }), tracks.length ? trackList(tracks) : h('p', { class: 'sp-muted', text: 'No songs to show.' })));
            syncRows();
          }),
          section(async (holder) => {
            const data = await api(`/artists/${encodeURIComponent(id)}/albums`, { params: { include_groups: 'album,single', limit: 10 } });
            holder.replaceChildren(shelf('Albums & singles', (data?.items || []).map((album) => card({ image: pickImage(album.images), title: album.name, subtitle: (album.release_date || '').slice(0, 4), onOpen: () => navigate('album', album.id) }))));
          }));
      } catch (error) { page.replaceChildren(errorBlock(error)); }
    })();
  }

  /* ---------- playback ---------- */
  let player = null, deviceId = null, sdkRequested = false, playerState = null, premiumOk = true, profile = null, seeking = false;
  function loadSdk() {
    if (sdkRequested) return;
    sdkRequested = true;
    setPlayerStatus('Starting player…');
    window.onSpotifyWebPlaybackSDKReady = initPlayer;
    const script = h('script', { src: SDK_URL, async: true });
    script.addEventListener('error', () => { setPlayerStatus('Player unavailable'); notice('The Spotify player could not load. You can still browse; songs open in Spotify.', { sticky: true }); });
    document.head.append(script);
  }
  function initPlayer() {
    const stored = Number(localStorage.getItem(K_VOLUME));
    const volume = Number.isFinite(stored) && stored > 0 ? Math.min(1, stored) : 0.7;
    $('#sp-volume').value = String(Math.round(volume * 100));
    player = new window.Spotify.Player({ name: 'Sreon Music', volume, getOAuthToken: (callback) => { ensureToken().then(callback).catch(() => {}); } });
    player.addListener('ready', ({ device_id: id }) => { deviceId = id; setPlayerStatus('Player ready'); });
    player.addListener('not_ready', () => { deviceId = null; setPlayerStatus('Player offline'); });
    player.addListener('player_state_changed', onPlayerState);
    player.addListener('initialization_error', ({ message }) => { setPlayerStatus('Not supported here'); notice(`This browser cannot play Spotify audio (${message}). Songs will open in Spotify instead.`, { sticky: true }); premiumOk = false; });
    player.addListener('authentication_error', () => { signedOut('Spotify rejected the sign-in. Please sign in again.'); });
    player.addListener('account_error', () => { premiumOk = false; setPlayerStatus('Needs Premium'); notice('Spotify only lets Premium accounts play music inside a web page. You can still browse; songs open in Spotify.', { sticky: true }); });
    player.addListener('playback_error', ({ message }) => notice(message || 'Playback hit a problem.'));
    player.connect();
  }
  function setPlayerStatus(text) { const el = $('#sp-player-status'); if (el) el.textContent = text; }
  function openInSpotify(track) {
    const id = track?.id || idOf(track?.uri);
    if (id) window.open(`https://open.spotify.com/track/${encodeURIComponent(id)}`, '_blank', 'noopener,noreferrer');
  }
  async function playBody(body, track) {
    if (!premiumOk) { if (track) openInSpotify(track); else notice('Playing needs Spotify Premium and a supported browser.'); return; }
    if (!player || !deviceId) { notice('The player is still starting. Try again in a second.'); return; }
    try { player.activateElement?.(); } catch {}
    try { await api('/me/player/play', { method: 'PUT', params: { device_id: deviceId }, body }); }
    catch (error) {
      if (error.status === 404) {
        try { await api('/me/player', { method: 'PUT', body: { device_ids: [deviceId], play: false } }); await api('/me/player/play', { method: 'PUT', params: { device_id: deviceId }, body }); return; } catch (retry) { error = retry; }
      }
      if (error.status === 403) { premiumOk = false; notice('Spotify only lets Premium accounts play music inside a web page. You can still browse; songs open in Spotify.', { sticky: true }); if (track) openInSpotify(track); return; }
      notice(error.message);
    }
  }
  function onPlayerState(state) {
    playerState = state ? { state, at: performance.now() } : null;
    const track = state?.track_window?.current_track;
    $('#sp-now-title').replaceChildren(track ? track.name : 'Nothing playing');
    const artists = $('#sp-now-artist'); artists.replaceChildren();
    if (track) artists.append(artistLinks(track.artists.map((artist) => ({ name: artist.name, uri: artist.uri }))));
    else artists.append('Pick a song to start');
    const cover = $('#sp-now-art'); cover.replaceChildren(art(pickImage(track?.album?.images, 64), track ? `Cover of ${track.album.name}` : ''));
    const link = $('#sp-now-link'); link.hidden = !track;
    if (track) link.href = `https://open.spotify.com/track/${encodeURIComponent(idOf(track.uri))}`;
    const paused = !state || state.paused;
    const toggle = $('#sp-toggle'); toggle.replaceChildren(icon(paused ? 'play' : 'pause')); toggle.setAttribute('aria-label', paused ? 'Play' : 'Pause');
    $('#sp-shuffle').setAttribute('aria-pressed', String(Boolean(state?.shuffle)));
    const repeat = state?.repeat_mode || 0;
    $('#sp-repeat').setAttribute('aria-pressed', String(repeat > 0)); $('#sp-repeat').dataset.mode = String(repeat);
    $('#sp-duration').textContent = fmtTime(state?.duration);
    $('#sp-seek').max = String(state?.duration || 0); $('#sp-seek').disabled = !state;
    if (!seeking) { $('#sp-seek').value = String(state?.position || 0); $('#sp-elapsed').textContent = fmtTime(state?.position); }
    syncRows();
    if (track && 'mediaSession' in navigator) {
      try { navigator.mediaSession.metadata = new MediaMetadata({ title: track.name, artist: track.artists.map((a) => a.name).join(', '), album: track.album.name, artwork: (track.album.images || []).map((image) => ({ src: image.url, sizes: `${image.width || 64}x${image.height || 64}` })) }); } catch {}
    }
  }
  function syncRows() {
    const track = playerState?.state?.track_window?.current_track;
    const uri = track?.uri, paused = playerState?.state?.paused;
    for (const row of document.querySelectorAll('.sp-row')) {
      const active = Boolean(uri) && (row.dataset.uri === uri || (row.dataset.linked && row.dataset.linked === uri));
      row.classList.toggle('is-current', active);
      row.classList.toggle('is-playing', active && !paused);
    }
  }
  setInterval(() => {
    if (!playerState || seeking) return;
    const { state, at } = playerState;
    const position = Math.min(state.duration || 0, state.position + (state.paused ? 0 : performance.now() - at));
    $('#sp-seek').value = String(Math.floor(position)); $('#sp-elapsed').textContent = fmtTime(position);
  }, 500);

  /* ---------- app shell ---------- */
  async function loadProfile() {
    try {
      profile = await api('/me');
      $('#sp-user').textContent = profile.display_name || profile.id || 'Signed in';
    } catch (error) { $('#sp-user').textContent = 'Signed in'; }
  }
  async function loadPlaylists() {
    const host = $('#sp-playlists'); host.replaceChildren();
    try {
      let url = '/me/playlists?limit=50', pages = 0;
      while (url && pages < 4) {
        const data = await api(url);
        for (const playlist of data?.items || []) if (playlist) host.append(h('li', {}, h('button', { class: 'sp-side-item', type: 'button', onclick: () => navigate('playlist', playlist.id) }, h('span', { class: 'sp-thumb' }, art(pickImage(playlist.images, 64))), h('span', { class: 'sp-side-text' }, h('strong', { text: playlist.name }), h('small', { text: playlist.owner?.display_name || 'Playlist' })))));
        url = data?.next; pages++;
      }
      if (!host.children.length) host.append(h('li', { class: 'sp-muted', text: 'No playlists yet.' }));
    } catch { host.append(h('li', { class: 'sp-muted', text: 'Playlists are unavailable right now.' })); }
  }
  async function enterApp() {
    $('#sp-login').hidden = true; $('#sp-app').hidden = false;
    loadSdk();
    await loadProfile();
    if (!auth) return;
    reset('home');
    loadPlaylists();
  }
  let booted = false;
  async function boot() {
    if (booted) return;
    booted = true;
    const problem = await handleRedirect();
    auth = auth || loadAuth();
    if (auth) enterApp(); else showLogin(problem);
  }

  function wire() {
    $('#sp-redirect').textContent = redirectUri();
    $('#sp-copy-redirect').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      try { await navigator.clipboard.writeText(redirectUri()); button.textContent = 'Copied'; } catch { button.textContent = 'Select the address to copy'; }
      setTimeout(() => { button.textContent = 'Copy'; }, 2000);
    });
    $('#sp-signin').addEventListener('click', login);
    $('#sp-signout').addEventListener('click', () => signedOut('You have signed out of Spotify on this page.'));
    $('#sp-back').addEventListener('click', goBack);
    for (const button of document.querySelectorAll('.sp-nav [data-view]')) button.addEventListener('click', () => reset(button.dataset.view));
    $('#sp-toggle').addEventListener('click', () => { if (player) { try { player.activateElement?.(); } catch {} player.togglePlay(); } else notice('The player is still starting.'); });
    $('#sp-prev').addEventListener('click', () => player?.previousTrack());
    $('#sp-next').addEventListener('click', () => player?.nextTrack());
    $('#sp-shuffle').addEventListener('click', async () => { try { await api('/me/player/shuffle', { method: 'PUT', params: { state: !playerState?.state?.shuffle, device_id: deviceId } }); } catch (error) { notice(error.message); } });
    $('#sp-repeat').addEventListener('click', async () => { const next = ['context', 'track', 'off'][playerState?.state?.repeat_mode || 0]; try { await api('/me/player/repeat', { method: 'PUT', params: { state: next, device_id: deviceId } }); } catch (error) { notice(error.message); } });
    const seek = $('#sp-seek');
    seek.addEventListener('input', () => { seeking = true; $('#sp-elapsed').textContent = fmtTime(Number(seek.value)); });
    seek.addEventListener('change', () => { player?.seek(Number(seek.value)); seeking = false; });
    $('#sp-volume').addEventListener('input', (event) => { const value = Number(event.target.value) / 100; player?.setVolume(value); try { localStorage.setItem(K_VOLUME, String(value)); } catch {} });
    if ('mediaSession' in navigator) {
      const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch {} };
      set('play', () => player?.resume()); set('pause', () => player?.pause()); set('previoustrack', () => player?.previousTrack()); set('nexttrack', () => player?.nextTrack());
    }
    $('#music-tab').addEventListener('click', boot);
    if (/[?&](code|error)=/.test(location.search)) $('#music-tab').click();
  }
  if ($('#music-panel')) wire();
})();
