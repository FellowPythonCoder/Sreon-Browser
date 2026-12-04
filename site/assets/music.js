(() => {
  const $ = (s) => document.querySelector(s);
  const audio = $('#music-audio');
  if (!audio) return;
  const APP = 'Sreon';
  let api = 'https://api.audius.co/v1';
  let tracks = [];
  let queue = [];
  let currentIndex = -1;
  let activeGenre = '';
  let requestId = 0;
  let liked = new Set();
  try { liked = new Set(JSON.parse(localStorage.getItem('sreon-music-liked') || '[]')); } catch {}
  const esc = (v) => String(v ?? '');
  const fmt = (n) => {
    if (!Number.isFinite(n) || n < 0) return '0:00';
    return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
  };
  async function apiFetch(path) {
    const url = `${api}${path}${path.includes('?') ? '&' : '?'}app_name=${APP}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Music service returned ${response.status}`);
    return response.json();
  }
  async function discoverApi() {
    try {
      const response = await fetch('https://api.audius.co');
      if (response.ok) {
        const data = await response.json();
        const nodes = data.data || data;
        if (Array.isArray(nodes) && nodes.length) api = `${nodes[0].replace(/\/$/, '')}/v1`;
      }
    } catch {}
  }
  function trackArtwork(track) {
    const art = track.artwork || {};
    return art['480x480'] || art['150x150'] || art['1000x1000'] || '';
  }
  function render(list, title) {
    tracks = list;
    $('#music-results-title').textContent = title;
    $('#music-status').textContent = `${list.length} tracks · Free streaming`;
    $('#music-empty').hidden = list.length > 0;
    const grid = $('#music-grid');
    grid.replaceChildren();
    list.forEach((track, index) => {
      const card = document.createElement('article');
      card.className = 'music-card';
      const art = document.createElement('div'); art.className = 'music-art';
      const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
      img.src = trackArtwork(track) || '/site/assets/mark.png';
      art.append(img);
      const play = document.createElement('button'); play.type = 'button'; play.className = 'music-card-play'; play.textContent = '▶'; play.setAttribute('aria-label', `Play ${track.title || 'track'}`);
      play.addEventListener('click', () => playTrack(index, list));
      art.append(play);
      const meta = document.createElement('div'); meta.className = 'music-card-meta';
      const name = document.createElement('strong'); name.textContent = track.title || 'Untitled';
      const artist = document.createElement('span'); artist.textContent = track.user?.name || 'Independent artist';
      meta.append(name, artist);
      const foot = document.createElement('div'); foot.className = 'music-card-foot';
      const stats = document.createElement('span'); stats.textContent = `${Number(track.play_count || 0).toLocaleString()} plays`;
      const like = document.createElement('button'); like.type = 'button'; like.className = 'music-like'; like.textContent = liked.has(String(track.id)) ? '♥' : '♡'; like.setAttribute('aria-label', 'Save track'); like.setAttribute('aria-pressed', String(liked.has(String(track.id))));
      like.addEventListener('click', () => {
        const id = String(track.id);
        liked.has(id) ? liked.delete(id) : liked.add(id);
        try { localStorage.setItem('sreon-music-liked', JSON.stringify([...liked])); } catch {}
        like.textContent = liked.has(id) ? '♥' : '♡';
        like.setAttribute('aria-pressed', String(liked.has(id)));
      });
      foot.append(stats, like);
      card.append(art, meta, foot); grid.append(card);
    });
  }
  function setNow(track) {
    $('#now-title').textContent = track.title || 'Untitled';
    $('#now-artist').textContent = track.user?.name || 'Independent artist';
    const art = $('#now-art'); art.src = trackArtwork(track) || '/site/assets/mark.png'; art.hidden = false;
    $('#music-play').disabled = false;
  }
  async function playTrack(index, list = tracks) {
    if (!list[index]) return;
    queue = list.slice(); currentIndex = index;
    const track = queue[currentIndex];
    setNow(track);
    $('#music-status').textContent = `Loading “${track.title || 'track'}”…`;
    $('#music-play').textContent = 'Ⅱ';
    audio.pause();
    audio.src = `${api}/tracks/${encodeURIComponent(track.id)}/stream?app_name=${APP}`;
    audio.load();
    try {
      await audio.play();
      $('#music-status').textContent = `Now playing · ${queue.length} tracks in this list`;
    } catch (error) {
      $('#music-play').textContent = '▶';
      $('#music-status').textContent = 'Could not start this track. Try another one or refresh.';
    }
  }
  function move(delta) {
    if (!queue.length) return;
    const next = (currentIndex + delta + queue.length) % queue.length;
    playTrack(next, queue);
  }
  async function loadTrending() {
    const id = ++requestId;
    $('#music-status').textContent = 'Finding music…';
    try {
      const path = activeGenre
        ? `/tracks/search?query=${encodeURIComponent(activeGenre)}&limit=30&sort_method=popular`
        : '/tracks/trending?time=week&limit=30';
      const result = await apiFetch(path);
      if (id !== requestId) return;
      const list = (result.data || []).filter(t => t.is_streamable !== false);
      render(list, activeGenre ? `${activeGenre} discoveries` : 'Trending on Audius');
    } catch (error) {
      if (id !== requestId) return;
      $('#music-status').textContent = 'Music service is temporarily unavailable. Check your connection and try again.';
      $('#music-empty').hidden = false;
      $('#music-empty').textContent = 'Could not load music right now.';
    }
  }
  async function search(query) {
    const id = ++requestId;
    $('#music-status').textContent = 'Searching the music catalog…';
    try {
      const result = await apiFetch(`/tracks/search?query=${encodeURIComponent(query)}&limit=30&sort_method=relevant`);
      if (id !== requestId) return;
      const list = (result.data || []).filter(t => t.is_streamable !== false);
      render(list, `Results for “${query}”`);
    } catch {
      if (id === requestId) $('#music-status').textContent = 'Search failed. Please try again.';
    }
  }
  $('#music-search').addEventListener('submit', (event) => {
    event.preventDefault();
    const query = $('#music-query').value.trim();
    if (query) { activeGenre = ''; document.querySelectorAll('.music-filter').forEach(b => b.classList.toggle('active', !b.dataset.genre)); search(query); }
  });
  document.querySelectorAll('.music-filter').forEach(button => button.addEventListener('click', () => {
    activeGenre = button.dataset.genre || '';
    document.querySelectorAll('.music-filter').forEach(b => b.classList.toggle('active', b === button));
    $('#music-query').value = '';
    loadTrending();
  }));
  $('#music-refresh').addEventListener('click', loadTrending);
  $('#music-play').addEventListener('click', async () => {
    if (!audio.src) return;
    if (audio.paused) { try { await audio.play(); } catch {} }
    else audio.pause();
  });
  $('#music-prev').addEventListener('click', () => move(-1));
  $('#music-next').addEventListener('click', () => move(1));
  audio.addEventListener('play', () => { $('#music-play').textContent = 'Ⅱ'; $('#music-play').setAttribute('aria-label', 'Pause'); });
  audio.addEventListener('pause', () => { $('#music-play').textContent = '▶'; $('#music-play').setAttribute('aria-label', 'Play'); });
  audio.addEventListener('ended', () => move(1));
  audio.addEventListener('loadedmetadata', () => { $('#music-duration').textContent = fmt(audio.duration); });
  audio.addEventListener('timeupdate', () => {
    $('#music-current-time').textContent = fmt(audio.currentTime);
    $('#music-seek').value = audio.duration ? String(audio.currentTime / audio.duration * 1000) : '0';
  });
  $('#music-seek').addEventListener('input', (event) => { if (audio.duration) audio.currentTime = Number(event.target.value) / 1000 * audio.duration; });
  $('#music-volume').addEventListener('input', (event) => { audio.volume = Number(event.target.value); });
  audio.volume = .8;
  $('#games-mode').addEventListener('click', () => switchMode('games'));
  $('#music-mode').addEventListener('click', () => switchMode('music'));
  function switchMode(mode) {
    const music = mode === 'music';
    if (music && (window.Arcade)) window.Arcade.stop();
    $('#games-mode').setAttribute('aria-selected', String(!music));
    $('#music-mode').setAttribute('aria-selected', String(music));
    $('#games-view').hidden = music;
    $('#music-view').hidden = !music;
    if (music && !tracks.length) loadTrending();
  }
  discoverApi().then(loadTrending);
})();