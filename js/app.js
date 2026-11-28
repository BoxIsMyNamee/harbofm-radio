import { RadioEngine } from './engine.js?v=9';
import { LastFmClient } from './lastfm.js?v=9';

const PREFS_KEY = 'harbofm_prefs_v1';

const els = {
  audio: document.getElementById('radio-audio'),
  onAirLamp: document.getElementById('on-air-lamp'),
  lampText: document.getElementById('lamp-text'),
  freqReadout: document.getElementById('freq-readout'),
  btnAirplay: document.getElementById('btn-airplay'),
  stationSwitcher: document.getElementById('station-switcher'),

  segmentBadge: document.getElementById('segment-badge'),
  stationName: document.getElementById('station-name'),
  stationTagline: document.getElementById('station-tagline'),
  nowTitle: document.getElementById('now-title'),
  nowArtist: document.getElementById('now-artist'),
  btnAppleMusic: document.getElementById('btn-apple-music'),
  lfmPill: document.getElementById('lfm-pill'),
  reqPill: document.getElementById('req-pill'),

  transcriptPanel: document.getElementById('transcript-panel'),
  transcriptSpeaker: document.getElementById('transcript-speaker'),
  transcriptTag: document.getElementById('transcript-tag'),
  transcriptBody: document.getElementById('transcript-body'),

  progressTrack: document.getElementById('progress-track'),
  progressFill: document.getElementById('progress-fill'),
  progressThumb: document.getElementById('progress-thumb'),
  timeCurrent: document.getElementById('time-current'),
  timeDuration: document.getElementById('time-duration'),
  audioStatus: document.getElementById('audio-status'),

  btnBack10: document.getElementById('btn-back10'),
  btnPlay: document.getElementById('btn-play'),
  btnPlayLabel: document.getElementById('btn-play-label'),
  iconPlay: document.getElementById('icon-play'),
  iconPause: document.getElementById('icon-pause'),
  btnFwd10: document.getElementById('btn-fwd10'),
  btnSkip: document.getElementById('btn-skip'),

  tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
  tabPanels: {
    tuner: document.getElementById('panel-tuner'),
    request: document.getElementById('panel-request'),
    settings: document.getElementById('panel-settings'),
  },
  requestCountBadge: document.getElementById('request-count-badge'),

  upNextRow: document.getElementById('up-next-row'),
  upNextHint: document.getElementById('up-next-hint'),
  historyList: document.getElementById('history-list'),

  queuedBox: document.getElementById('queued-box'),
  queuedList: document.getElementById('queued-list'),
  btnClearRequests: document.getElementById('btn-clear-requests'),
  requestSearch: document.getElementById('request-search'),
  crateList: document.getElementById('crate-list'),

  segBtns: Array.from(document.querySelectorAll('.seg-btn')),
  toggleTranscripts: document.getElementById('toggle-transcripts'),

  lfmStatusBadge: document.getElementById('lfm-status-badge'),
  lfmApiKey: document.getElementById('lfm-api-key'),
  lfmApiSecret: document.getElementById('lfm-api-secret'),
  btnLfmConnect: document.getElementById('btn-lfm-connect'),
  btnLfmDisconnect: document.getElementById('btn-lfm-disconnect'),
  btnLfmClear: document.getElementById('btn-lfm-clear'),
  lfmEnabledRow: document.getElementById('lfm-enabled-row'),
  toggleLfmEnabled: document.getElementById('toggle-lfm-enabled'),
  btnCopySync: document.getElementById('btn-copy-sync'),
  toast: document.getElementById('toast'),
};

let prefs = loadPrefs();
let registry = null;
let currentStation = null;
let currentManifest = null;
let engine = null;
let currentSegment = null;
let playedSegments = [];
let forwardSegments = [];
let pendingSeekOffset = null;
let isTunedIn = false;
let isSeeking = false;
let toastTimer = null;

// Scrobble tracking for active music track
let scrobbleState = {
  trackId: null,
  startedAtSec: 0,
  accumulatedSec: 0,
  lastTimeUpdate: 0,
  scrobbled: false,
  nowPlayingSent: false,
};

const lastfm = new LastFmClient(renderLastFmSettings);

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        djFrequency: ['light', 'radio', 'heavy'].includes(p.djFrequency) ? p.djFrequency : 'radio',
        showTranscripts: Boolean(p.showTranscripts),
        naturalFlow: Boolean(p.naturalFlow),
        stationId: p.stationId || '',
      };
    }
  } catch (_) {}
  return { djFrequency: 'radio', showTranscripts: false, naturalFlow: false, stationId: '' };
}

function savePrefs(partial) {
  prefs = { ...prefs, ...partial };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch (_) {}
}

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2800);
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatClock(date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}


// --- Sync Link (#hash) ---
function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64) {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function checkImportSyncHash() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#sync=')) return;
  try {
    const encoded = hash.slice('#sync='.length);
    const data = JSON.parse(fromBase64Url(encoded));
    if (data.djFrequency) savePrefs({ djFrequency: data.djFrequency });
    if (typeof data.showTranscripts === 'boolean') savePrefs({ showTranscripts: data.showTranscripts });
    if (data.lfm && typeof data.lfm === 'object') {
      lastfm.save({
        apiKey: data.lfm.apiKey || '',
        apiSecret: data.lfm.apiSecret || '',
        sk: data.lfm.sk || '',
        username: data.lfm.username || '',
        enabled: data.lfm.enabled !== false,
      });
    }
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    showToast('Settings & Last.fm synced to this device');
  } catch (err) {
    console.warn('Sync link decode failed:', err);
  }
}

async function copySyncLink() {
  const payload = {
    djFrequency: prefs.djFrequency,
    showTranscripts: prefs.showTranscripts,
    lfm: lastfm.config,
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  const url = `${window.location.origin}${window.location.pathname}#sync=${encoded}`;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
    } else {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast('Private sync link copied — open it on your other device');
  } catch (_) {
    showToast('Could not copy automatically — check clipboard permissions');
  }
}

// --- Media Session (iPhone & Mac Safari Lock Screen / Control Center) ---
function setupMediaSessionHandlers() {
  if (!('mediaSession' in navigator)) return;
  const safeSet = (action, handler) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch (_) {}
  };

  safeSet('play', () => {
    if (!isTunedIn) {
      startBroadcast();
    } else {
      els.audio.play().catch(() => {});
    }
  });
  safeSet('pause', () => {
    els.audio.pause();
  });
  safeSet('nexttrack', () => {
    skipSegment();
  });
  safeSet('seekbackward', (details) => {
    seekRelative(-(details?.seekOffset || 10));
  });
  safeSet('seekforward', (details) => {
    seekRelative(details?.seekOffset || 10);
  });
  safeSet('seekto', (details) => {
    if (typeof details?.seekTime === 'number' && Number.isFinite(els.audio.duration)) {
      els.audio.currentTime = Math.max(0, Math.min(els.audio.duration, details.seekTime));
      updateMediaSessionPosition();
    }
  });
}

function updateMediaSessionMetadata(seg) {
  if (!('mediaSession' in navigator) || !currentStation || !seg) return;
  const absArt = new URL(currentStation.artwork, window.location.href).href;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: seg.title,
      artist: seg.type === 'track' ? seg.artist : currentStation.name,
      album: seg.type === 'track' ? currentStation.name : currentStation.tagline || currentStation.name,
      artwork: [
        { src: absArt, sizes: '512x512', type: 'image/png' },
      ],
    });
  } catch (_) {}
}

function updateMediaSessionPosition() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  const dur = els.audio.duration;
  const pos = els.audio.currentTime;
  if (!Number.isFinite(dur) || dur <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: dur,
      playbackRate: els.audio.playbackRate || 1,
      position: Math.max(0, Math.min(dur, pos || 0)),
    });
  } catch (_) {}
}

// --- Playback Core (Single Persistent <audio> Element) ---
function resetScrobbleState(seg) {
  scrobbleState = {
    trackId: seg?.type === 'track' ? seg.id : null,
    startedAtSec: Math.floor(Date.now() / 1000),
    accumulatedSec: 0,
    lastTimeUpdate: 0,
    scrobbled: false,
    nowPlayingSent: false,
  };
  renderLfmPill();
}

function playSegment(seg, seekOffset = null) {
  if (!seg) return;
  currentSegment = seg;
  pendingSeekOffset = seekOffset;
  resetScrobbleState(seg);

  els.audio.src = seg.file;
  const playPromise = els.audio.play();

  renderNowPlaying();
  renderHistory();
  renderRequests();
  updateMediaSessionMetadata(seg);

  if (seg.type === 'track' && lastfm.isConnected()) {
    scrobbleState.nowPlayingSent = true;
    renderLfmPill('Now Playing');
    lastfm.updateNowPlaying(seg.track).then((res) => {
      if (res && res.ok === false) {
        renderLfmPill('Last.fm err');
      }
    });
  }

  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch((err) => {
      console.warn('Audio play interrupted:', err);
      els.audioStatus.textContent = 'Tap Play to resume';
      updatePlayButtonUI(false);
    });
  }
}

function getNextBroadcastSegment() {
  if (forwardSegments.length > 0) {
    return forwardSegments.pop();
  }
  return engine ? engine.nextSegment() : null;
}

function startBroadcast() {
  if (!engine) return;
  isTunedIn = true;
  playedSegments = [];
  forwardSegments = [];
  const seg = getNextBroadcastSegment();
  if (seg) {
    playSegment(seg);
  }
}

function advanceToNextSegment(seekOffset = null) {
  if (!engine) return;
  if (currentSegment) {
    playedSegments.push(currentSegment);
    if (playedSegments.length > 30) playedSegments.shift();
  }
  const seg = getNextBroadcastSegment();
  if (seg) {
    playSegment(seg, seekOffset);
  }
}

function skipSegment() {
  if (!engine) return;
  if (!isTunedIn) {
    startBroadcast();
    return;
  }
  advanceToNextSegment();
}

function seekRelative(deltaSec) {
  if (!isTunedIn || !currentSegment) return;
  const dur = Number.isFinite(els.audio.duration) ? els.audio.duration : currentSegment.duration || 0;
  const cur = els.audio.currentTime || 0;
  const target = cur + deltaSec;

  if (target < 0) {
    if (playedSegments.length > 0) {
      const prevSeg = playedSegments.pop();
      forwardSegments.push(currentSegment);
      const prevDur = prevSeg.duration || 0;
      const prevTarget = Math.max(0, prevDur + target);
      playSegment(prevSeg, prevTarget);
    } else {
      els.audio.currentTime = 0;
      scrobbleState.lastTimeUpdate = 0;
      updateProgressUI();
      updateMediaSessionPosition();
    }
    return;
  }

  if (dur > 0 && target >= dur) {
    const overflow = target - dur;
    advanceToNextSegment(overflow);
    return;
  }

  els.audio.currentTime = Math.max(0, Math.min(dur - 0.25, target));
  scrobbleState.lastTimeUpdate = els.audio.currentTime;
  updateProgressUI();
  updateMediaSessionPosition();
}

function updatePlayButtonUI(playing) {
  els.iconPlay.hidden = playing;
  els.iconPause.hidden = !playing;
  els.btnPlay.classList.toggle('playing', playing);
  els.btnPlayLabel.textContent = playing ? 'Pause' : isTunedIn ? 'Resume' : 'Tune In';

  if (!playing) {
    els.onAirLamp.dataset.state = 'standby';
    els.lampText.textContent = isTunedIn ? 'PAUSED' : 'STANDBY';
  } else if (currentSegment?.type === 'dj') {
    els.onAirLamp.dataset.state = 'dj';
    els.lampText.textContent = 'ON MIC';
  } else {
    els.onAirLamp.dataset.state = 'live';
    els.lampText.textContent = 'ON AIR';
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }
}

function renderLfmPill(label = '') {
  if (!lastfm.isConnected() || currentSegment?.type !== 'track') {
    els.lfmPill.hidden = true;
    els.lfmPill.classList.remove('scrobbled');
    return;
  }
  els.lfmPill.hidden = false;
  if (scrobbleState.scrobbled) {
    els.lfmPill.textContent = 'Last.fm · Scrobbled';
    els.lfmPill.classList.add('scrobbled');
  } else {
    els.lfmPill.textContent = label ? `Last.fm · ${label}` : 'Last.fm · Live';
    els.lfmPill.classList.remove('scrobbled');
  }
}

function renderTranscriptPanel() {
  const isDj = currentSegment?.type === 'dj';
  const text = currentSegment?.transcript?.trim();
  if (!prefs.showTranscripts || !isDj || !text) {
    els.transcriptPanel.hidden = true;
    return;
  }
  els.transcriptPanel.hidden = false;
  els.transcriptSpeaker.textContent = currentSegment.title || 'ON MIC';
  const kindLabels = {
    welcome: 'WELCOME',
    songIntro: 'TRACK INTRO',
    songOutro: 'TRACK OUTRO',
    genericIntro: 'DJ BREAK',
    genericOutro: 'DJ BREAK',
    ident: 'STATION IDENT',
    timeLine: currentSegment.timeOfDay ? `${currentSegment.timeOfDay.toUpperCase()} LINE` : 'DJ LINE',
  };
  els.transcriptTag.textContent = kindLabels[currentSegment.kind] || 'LIVE TRANSCRIPT';
  els.transcriptBody.textContent = text;
}

function renderNowPlaying() {
  if (!currentSegment) {
    els.nowTitle.textContent = 'Ready to Tune In';
    els.nowArtist.textContent = `Tap Tune In to start ${currentStation?.name || 'broadcast'}`;
    els.segmentBadge.hidden = true;
    els.btnAppleMusic.hidden = true;
    els.reqPill.hidden = true;
    els.lfmPill.hidden = true;
    els.transcriptPanel.hidden = true;
    return;
  }

  els.nowTitle.textContent = currentSegment.title;
  els.nowArtist.textContent =
    currentSegment.type === 'track'
      ? currentSegment.artist
      : currentStation?.tagline || currentStation?.name || '';

  if (currentSegment.type === 'dj') {
    els.segmentBadge.hidden = false;
    els.segmentBadge.textContent = currentSegment.kind === 'ident' ? 'IDENT' : 'ON MIC';
    els.btnAppleMusic.hidden = true;
  } else {
    els.segmentBadge.hidden = true;
    const amUrl =
      currentSegment.track?.appleMusicUrl ||
      `https://music.apple.com/us/search?term=${encodeURIComponent(`${currentSegment.artist} ${currentSegment.title}`)}`;
    els.btnAppleMusic.href = amUrl;
    els.btnAppleMusic.hidden = false;
  }

  els.reqPill.hidden = !currentSegment.isRequested;
  renderLfmPill();
  renderTranscriptPanel();
  updatePlayButtonUI(!els.audio.paused);
}

function updateProgressUI() {
  const cur = els.audio.currentTime || 0;
  const dur = Number.isFinite(els.audio.duration) ? els.audio.duration : currentSegment?.duration || 0;
  const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;

  els.progressFill.style.width = `${pct}%`;
  els.progressThumb.style.left = `${pct}%`;
  els.progressTrack.setAttribute('aria-valuenow', String(Math.round(pct)));
  els.timeCurrent.textContent = formatTime(cur);
  els.timeDuration.textContent = formatTime(dur);
}

// --- History & Request Early ---
function renderHistory() {
  if (!engine) return;
  const nextTrack = engine.peekNextTrack();
  if (engine.requestQueue.length > 0 && nextTrack) {
    els.upNextRow.hidden = false;
    els.upNextHint.textContent = `Up next: ${nextTrack.artist} — ${nextTrack.title}`;
  } else {
    els.upNextRow.hidden = true;
    els.upNextHint.textContent = '';
  }

  if (engine.history.length === 0) {
    els.historyList.innerHTML = '<li class="empty-note">Played tracks will show up here.</li>';
    return;
  }

  els.historyList.innerHTML = engine.history
    .map(
      (item) => `
      <li class="history-item">
        <div class="history-meta">
          <div class="history-title">${escapeHtml(item.title)}</div>
          <div class="history-artist">${escapeHtml(item.artist)}${item.isRequested ? ' · Requested' : ''}</div>
        </div>
        <span class="history-time">${formatClock(item.playedAt)}</span>
      </li>`
    )
    .join('');
}

function renderRequests() {
  if (!engine) return;
  const reqs = engine.getRequests();
  const count = reqs.length;

  els.requestCountBadge.hidden = count === 0;
  els.requestCountBadge.textContent = String(count);

  if (count === 0) {
    els.queuedBox.hidden = true;
    els.queuedList.innerHTML = '';
  } else {
    els.queuedBox.hidden = false;
    els.queuedList.innerHTML = reqs
      .map(
        (t, idx) => `
        <li class="queued-item">
          <span class="queued-item-text">
            <span class="queued-num">#${idx + 1}</span>
            <strong>${escapeHtml(t.title)}</strong> — ${escapeHtml(t.artist)}
          </span>
          <button type="button" class="remove-req-btn" data-remove-idx="${idx}" aria-label="Remove request">×</button>
        </li>`
      )
      .join('');
  }

  renderCrate();
}

function normalizeSearch(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\$/g, 's')
    .toLowerCase();
}

function renderCrate() {
  if (!currentManifest || !engine) {
    els.crateList.innerHTML = '<li class="empty-note">Loading songs...</li>';
    return;
  }
  const q = normalizeSearch(els.requestSearch.value).trim();
  const queuedIds = new Set(engine.requestQueue);

  const filtered = currentManifest.tracks.filter((t) => {
    if (!q) return true;
    const hay = normalizeSearch(`${t.title} ${t.artist}`);
    return hay.includes(q);
  });

  if (filtered.length === 0) {
    els.crateList.innerHTML = '<li class="empty-note">No matching tracks found.</li>';
    return;
  }

  els.crateList.innerHTML = filtered
    .map((t) => {
      const isQueued = queuedIds.has(t.id);
      return `
        <li class="crate-item">
          <div class="crate-meta">
            <div class="crate-title">${escapeHtml(t.title)}</div>
            <div class="crate-artist">${escapeHtml(t.artist)}</div>
          </div>
          <button type="button" class="crate-add-btn ${isQueued ? 'queued' : ''}" data-track-id="${escapeHtml(t.id)}">
            ${isQueued ? '+ Again' : '+ Request'}
          </button>
        </li>`;
    })
    .join('');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// --- Settings UI ---
function renderPrefsUI() {
  els.segBtns.forEach((btn) => {
    const active = btn.dataset.freq === prefs.djFrequency;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });

  els.toggleTranscripts.checked = prefs.showTranscripts;
  renderTranscriptPanel();
}

function renderLastFmSettings() {
  const st = lastfm.getStatus();
  els.lfmStatusBadge.textContent = st.text;
  els.lfmStatusBadge.classList.toggle('connected', st.state === 'connected');

  if (document.activeElement !== els.lfmApiKey) {
    els.lfmApiKey.value = lastfm.config.apiKey;
  }
  if (document.activeElement !== els.lfmApiSecret) {
    els.lfmApiSecret.value = lastfm.config.apiSecret;
  }

  const hasSession = Boolean(lastfm.config.sk);
  const hasKeys = lastfm.isConfigured();

  els.btnLfmConnect.textContent = hasSession ? 'Reconnect Last.fm' : 'Save & Connect Last.fm';
  els.btnLfmDisconnect.hidden = !hasSession;
  els.btnLfmClear.hidden = !hasKeys && !hasSession;
  els.lfmEnabledRow.hidden = !hasSession;
  els.toggleLfmEnabled.checked = lastfm.config.enabled;

  renderLfmPill();
}

// --- Multi-Station Loader ---
function renderStationSwitcher() {
  if (!registry || registry.stations.length < 2) {
    els.stationSwitcher.hidden = true;
    return;
  }
  els.stationSwitcher.hidden = false;
  els.stationSwitcher.innerHTML = registry.stations
    .map(
      (s) => `
      <button type="button" class="station-preset-btn ${s.id === currentStation?.id ? 'active' : ''}" data-station-id="${escapeHtml(s.id)}">
        <span>${escapeHtml(s.name)}</span>
        <span class="preset-freq">${escapeHtml(s.frequency || '')}</span>
      </button>`
    )
    .join('');
}

async function loadStation(stationId, autoPlay = false) {
  const station = registry.stations.find((s) => s.id === stationId) || registry.stations[0];
  if (!station) return;

  currentStation = station;
  savePrefs({ stationId: station.id });

  document.title = `${station.name} — HarboFM Radio`;
  els.stationName.textContent = station.name;
  els.stationTagline.textContent = station.tagline || '';
  els.freqReadout.textContent = station.frequency || 'FM';
  renderStationSwitcher();

  els.audioStatus.textContent = 'Tuning...';
  const resp = await fetch(station.manifest, { cache: 'no-cache' });
  currentManifest = await resp.json();

  engine = new RadioEngine(currentManifest, {
    djFrequency: prefs.djFrequency,
    naturalFlow: prefs.naturalFlow,
  });
  currentSegment = null;
  isTunedIn = false;
  els.audio.pause();
  els.audio.removeAttribute('src');
  els.audioStatus.textContent = '';

  renderNowPlaying();
  renderHistory();
  renderRequests();
  updateProgressUI();

  if (autoPlay) {
    startBroadcast();
  }
}

// --- Audio Events ---
els.audio.addEventListener('playing', () => {
  els.audioStatus.textContent = '';
  updatePlayButtonUI(true);
  updateMediaSessionPosition();
});

els.audio.addEventListener('pause', () => {
  updatePlayButtonUI(false);
});

els.audio.addEventListener('waiting', () => {
  if (isTunedIn) els.audioStatus.textContent = 'Buffering...';
});

els.audio.addEventListener('loadedmetadata', () => {
  if (pendingSeekOffset !== null && Number.isFinite(els.audio.duration) && els.audio.duration > 0) {
    const clamped = Math.max(0, Math.min(els.audio.duration - 0.25, pendingSeekOffset));
    els.audio.currentTime = clamped;
    scrobbleState.lastTimeUpdate = clamped;
    pendingSeekOffset = null;
  }
  updateProgressUI();
  updateMediaSessionPosition();
});

els.audio.addEventListener('timeupdate', () => {
  if (!isSeeking) updateProgressUI();

  // Last.fm Scrobble check (music tracks only, at 50% or 4 minutes)
  if (
    currentSegment?.type === 'track' &&
    lastfm.isConnected() &&
    !scrobbleState.scrobbled &&
    !els.audio.paused
  ) {
    const cur = els.audio.currentTime || 0;
    const dur = Number.isFinite(els.audio.duration) ? els.audio.duration : currentSegment.duration || 0;
    const delta = cur - scrobbleState.lastTimeUpdate;
    if (delta > 0 && delta < 3.5) {
      scrobbleState.accumulatedSec += delta;
    }
    scrobbleState.lastTimeUpdate = cur;

    const threshold = Math.min(dur * 0.5, 240);
    if (dur >= 30 && scrobbleState.accumulatedSec >= threshold) {
      scrobbleState.scrobbled = true;
      renderLfmPill('Scrobbled');
      lastfm.scrobble(currentSegment.track, scrobbleState.startedAtSec);
    }
  }
});

els.audio.addEventListener('ended', () => {
  if (isTunedIn) {
    advanceToNextSegment();
  }
});

els.audio.addEventListener('error', () => {
  if (!isTunedIn) return;
  els.audioStatus.textContent = 'Signal drop — advancing...';
  setTimeout(() => {
    if (isTunedIn && els.audio.error) {
      advanceToNextSegment();
    }
  }, 900);
});

// --- UI Event Listeners ---
els.btnPlay.addEventListener('click', () => {
  if (!isTunedIn) {
    startBroadcast();
    return;
  }
  if (els.audio.paused) {
    els.audio.play().catch(() => {});
  } else {
    els.audio.pause();
  }
});

els.btnBack10.addEventListener('click', () => seekRelative(-10));
els.btnFwd10.addEventListener('click', () => seekRelative(10));
els.btnSkip.addEventListener('click', () => skipSegment());

// Tap & drag progress bar seeking
function seekFromClientX(clientX) {
  if (!isTunedIn || !Number.isFinite(els.audio.duration) || els.audio.duration <= 0) return;
  const rect = els.progressTrack.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  els.audio.currentTime = ratio * els.audio.duration;
  scrobbleState.lastTimeUpdate = els.audio.currentTime;
  updateProgressUI();
  updateMediaSessionPosition();
}

els.progressTrack.addEventListener('pointerdown', (e) => {
  if (!isTunedIn) return;
  isSeeking = true;
  els.progressTrack.setPointerCapture?.(e.pointerId);
  seekFromClientX(e.clientX);
});

els.progressTrack.addEventListener('pointermove', (e) => {
  if (isSeeking) seekFromClientX(e.clientX);
});

els.progressTrack.addEventListener('pointerup', () => {
  isSeeking = false;
});

els.progressTrack.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    seekRelative(-5);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    seekRelative(5);
  }
});

// Tabs
els.tabBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    els.tabBtns.forEach((b) => {
      const active = b.dataset.tab === target;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    Object.entries(els.tabPanels).forEach(([key, panel]) => {
      const active = key === target;
      panel.hidden = !active;
      panel.classList.toggle('active', active);
    });
    if (target === 'request') {
      renderCrate();
    }
  });
});

// Station switcher
els.stationSwitcher.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-station-id]');
  if (!btn) return;
  const id = btn.dataset.stationId;
  if (id && id !== currentStation?.id) {
    loadStation(id, isTunedIn);
  }
});

// Request Early
els.requestSearch.addEventListener('input', renderCrate);
els.requestSearch.addEventListener('search', renderCrate);
els.requestSearch.addEventListener('keyup', renderCrate);

els.crateList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-track-id]');
  if (!btn || !engine) return;
  const trackId = btn.dataset.trackId;
  if (engine.addRequest(trackId)) {
    const t = engine.trackMap.get(trackId);
    renderRequests();
    renderHistory();
    showToast(`Queued "${t.title}" with DJ intro`);
  }
});

els.queuedList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-remove-idx]');
  if (!btn || !engine) return;
  engine.removeRequest(Number(btn.dataset.removeIdx));
  renderRequests();
  renderHistory();
});

els.btnClearRequests.addEventListener('click', () => {
  if (!engine) return;
  engine.clearRequests();
  renderRequests();
  renderHistory();
});

// Settings
els.segBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const freq = btn.dataset.freq;
    savePrefs({ djFrequency: freq });
    engine?.setDjFrequency(freq);
    renderPrefsUI();
  });
});

els.toggleTranscripts.addEventListener('change', () => {
  savePrefs({ showTranscripts: els.toggleTranscripts.checked });
  renderPrefsUI();
});

els.btnLfmConnect.addEventListener('click', () => {
  const apiKey = els.lfmApiKey.value.trim();
  const apiSecret = els.lfmApiSecret.value.trim();
  if (!apiKey || !apiSecret) {
    showToast('Enter both your Last.fm API Key and Shared Secret');
    return;
  }
  lastfm.save({ apiKey, apiSecret });
  window.location.href = lastfm.getAuthUrl();
});

els.btnLfmDisconnect.addEventListener('click', () => {
  lastfm.disconnect();
  showToast('Disconnected from Last.fm');
});

els.btnLfmClear.addEventListener('click', () => {
  lastfm.clearAll();
  els.lfmApiKey.value = '';
  els.lfmApiSecret.value = '';
  showToast('Cleared Last.fm credentials from this device');
});

els.toggleLfmEnabled.addEventListener('change', () => {
  lastfm.save({ enabled: els.toggleLfmEnabled.checked });
});

els.btnCopySync.addEventListener('click', copySyncLink);

function setupAirPlay() {
  if (!els.btnAirplay) return;
  const audio = els.audio;
  let webkitAvailability = 'unknown';

  const ensureAudioPrimed = () => {
    if (!audio.getAttribute('src') && currentManifest) {
      const sample =
        currentManifest.dj?.welcomes?.[0]?.file ||
        currentManifest.tracks?.[0]?.file;
      if (sample) {
        audio.src = sample;
        audio.load();
      }
    }
  };

  if (typeof audio.webkitShowPlaybackTargetPicker === 'function') {
    els.btnAirplay.hidden = false;

    audio.addEventListener('webkitplaybacktargetavailabilitychanged', (e) => {
      webkitAvailability = e.availability || 'unknown';
      els.btnAirplay.hidden = false;
    });

    const syncWireless = () => {
      els.btnAirplay.classList.toggle('active', Boolean(audio.webkitCurrentPlaybackTargetIsWireless));
    };
    audio.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', syncWireless);
    syncWireless();

    els.btnAirplay.addEventListener('click', () => {
      ensureAudioPrimed();
      try {
        audio.webkitShowPlaybackTargetPicker();
        if (webkitAvailability === 'not-available') {
          showToast('No AirPlay devices found on this network');
        }
      } catch (err) {
        console.warn('AirPlay picker failed:', err);
        showToast('AirPlay picker unavailable — tap Tune In first');
      }
    });
    return;
  }

  if (audio.remote && typeof audio.remote.prompt === 'function') {
    els.btnAirplay.hidden = false;
    els.btnAirplay.addEventListener('click', () => {
      ensureAudioPrimed();
      audio.remote.prompt().catch((err) => {
        if (err?.name === 'NotFoundError') {
          showToast('No AirPlay or Cast devices found');
        } else if (err?.name !== 'AbortError') {
          showToast('Use macOS Control Center / Safari to switch AirPlay output');
        }
      });
    });
  }
}

// --- Boot ---
async function init() {
  checkImportSyncHash();
  setupMediaSessionHandlers();
  setupAirPlay();
  renderPrefsUI();
  renderLastFmSettings();

  const authRes = await lastfm.handleCallbackIfPresent();
  if (authRes) {
    if (authRes.ok) {
      showToast(`Connected to Last.fm as @${authRes.username}`);
    } else {
      showToast(authRes.error || 'Last.fm connection failed');
    }
    renderLastFmSettings();
  }

  try {
    const res = await fetch('stations.json', { cache: 'no-cache' });
    registry = await res.json();
    const initialId =
      registry.stations.find((s) => s.id === prefs.stationId)?.id ||
      registry.defaultStation ||
      registry.stations[0]?.id;
    await loadStation(initialId, false);
  } catch (err) {
    console.error('Failed to load stations.json:', err);
    els.nowTitle.textContent = 'Station Offline';
    els.nowArtist.textContent = 'Could not load station registry';
  }
}

init();
