import { md5 } from './md5.js';

const STORAGE_KEY = 'harbofm_lastfm_v1';
const API_ENDPOINT = 'https://ws.audioscrobbler.com/2.0/';

export class LastFmClient {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange || (() => {});
    this.config = this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          apiKey: parsed.apiKey || '',
          apiSecret: parsed.apiSecret || '',
          sk: parsed.sk || '',
          username: parsed.username || '',
          enabled: parsed.enabled !== false,
        };
      }
    } catch (_) {}
    return { apiKey: '', apiSecret: '', sk: '', username: '', enabled: true };
  }

  save(partial) {
    this.config = { ...this.config, ...partial };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
    } catch (_) {}
    this.onStatusChange(this.getStatus());
  }

  disconnect() {
    this.save({ sk: '', username: '' });
  }

  clearAll() {
    this.config = { apiKey: '', apiSecret: '', sk: '', username: '', enabled: true };
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    this.onStatusChange(this.getStatus());
  }

  isConfigured() {
    return Boolean(this.config.apiKey.trim() && this.config.apiSecret.trim());
  }

  isConnected() {
    return Boolean(this.isConfigured() && this.config.sk && this.config.enabled);
  }

  getStatus() {
    if (!this.isConfigured()) {
      return { state: 'unconfigured', text: 'Not configured' };
    }
    if (!this.config.sk) {
      return { state: 'ready', text: 'Keys saved — tap Connect' };
    }
    if (!this.config.enabled) {
      return { state: 'paused', text: `Paused (@${this.config.username || 'user'})` };
    }
    return { state: 'connected', text: `Scrobbling as @${this.config.username || 'user'}` };
  }

  signParams(params) {
    const keys = Object.keys(params)
      .filter((k) => k !== 'format' && k !== 'callback' && params[k] !== undefined && params[k] !== '')
      .sort();
    let sigStr = '';
    for (const k of keys) {
      sigStr += k + String(params[k]);
    }
    sigStr += this.config.apiSecret.trim();
    return md5(sigStr);
  }

  getAuthUrl() {
    const cb = window.location.origin + window.location.pathname;
    const key = encodeURIComponent(this.config.apiKey.trim());
    return `https://www.last.fm/api/auth/?api_key=${key}&cb=${encodeURIComponent(cb)}`;
  }

  async handleCallbackIfPresent() {
    const url = new URL(window.location.href);
    const token = url.searchParams.get('token');
    if (!token) return null;

    // Clean ?token= from URL immediately
    url.searchParams.delete('token');
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);

    if (!this.isConfigured()) {
      return { ok: false, error: 'Enter your Last.fm API Key & Shared Secret first.' };
    }

    const params = {
      method: 'auth.getSession',
      api_key: this.config.apiKey.trim(),
      token,
    };
    params.api_sig = this.signParams(params);
    params.format = 'json';

    try {
      const qs = new URLSearchParams(params).toString();
      const resp = await fetch(`${API_ENDPOINT}?${qs}`);
      const data = await resp.json();
      if (data.error || !data.session?.key) {
        return { ok: false, error: data.message || 'Last.fm auth failed.' };
      }
      this.save({
        sk: data.session.key,
        username: data.session.name || '',
        enabled: true,
      });
      return { ok: true, username: data.session.name };
    } catch (err) {
      return { ok: false, error: err?.message || 'Network error during Last.fm auth.' };
    }
  }

  async postSigned(params) {
    const payload = {
      ...params,
      api_key: this.config.apiKey.trim(),
      sk: this.config.sk,
    };
    payload.api_sig = this.signParams(payload);
    payload.format = 'json';

    const body = new URLSearchParams(payload);
    const resp = await fetch(API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body,
    });
    return resp.json();
  }

  async updateNowPlaying(track) {
    if (!this.isConnected() || !track) return { skipped: true };
    try {
      const params = {
        method: 'track.updateNowPlaying',
        artist: track.artist,
        track: track.title,
      };
      if (track.album) {
        params.album = track.album;
      }
      if (track.duration && track.duration > 0) {
        params.duration = Math.round(track.duration);
      }
      const data = await this.postSigned(params);
      if (data.error) {
        if (data.error === 9) this.disconnect(); // Invalid session key
        return { ok: false, error: data.message };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message };
    }
  }

  async scrobble(track, startedAtSec) {
    if (!this.isConnected() || !track) return { skipped: true };
    try {
      const params = {
        method: 'track.scrobble',
        'artist[0]': track.artist,
        'track[0]': track.title,
        'timestamp[0]': Math.floor(startedAtSec),
      };
      if (track.album) {
        params['album[0]'] = track.album;
      }
      if (track.duration && track.duration > 0) {
        params['duration[0]'] = Math.round(track.duration);
      }
      const data = await this.postSigned(params);
      if (data.error) {
        if (data.error === 9) this.disconnect();
        return { ok: false, error: data.message };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message };
    }
  }
}
