class ShuffleBag {
  constructor(items = []) {
    this.all = [...items];
    this.bag = [];
    this.lastId = null;
  }

  refill(excludeIds = new Set()) {
    const pool = this.all.filter((item) => !excludeIds.has(this.getId(item)));
    const source = pool.length > 0 ? pool : [...this.all];
    for (let i = source.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [source[i], source[j]] = [source[j], source[i]];
    }
    if (source.length > 1 && this.lastId && this.getId(source[source.length - 1]) === this.lastId) {
      [source[0], source[source.length - 1]] = [source[source.length - 1], source[0]];
    }
    this.bag = source;
  }

  getId(item) {
    return typeof item === 'string' ? item : item?.id ?? item;
  }

  next(excludeIds = new Set()) {
    if (this.all.length === 0) return null;
    if (this.bag.length === 0) {
      this.refill(excludeIds);
    }
    // Try to avoid excluded ids if present at top
    if (excludeIds.size > 0 && this.bag.length > 1) {
      const idx = this.bag.findIndex((item) => !excludeIds.has(this.getId(item)));
      if (idx !== -1) {
        const [picked] = this.bag.splice(idx, 1);
        this.lastId = this.getId(picked);
        return picked;
      }
    }
    const picked = this.bag.pop();
    this.lastId = this.getId(picked);
    return picked;
  }

  markPlayed(id) {
    this.lastId = id;
    const idx = this.bag.findIndex((item) => this.getId(item) === id);
    if (idx !== -1) this.bag.splice(idx, 1);
  }
}

export function getLocalTimeSlot(date = new Date()) {
  const h = date.getHours();
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  return 'evening';
}

export function getLocalTimeLabel(date = new Date()) {
  const slot = getLocalTimeSlot(date);
  return slot.charAt(0).toUpperCase() + slot.slice(1);
}

export class RadioEngine {
  constructor(manifest, options = {}) {
    this.manifest = manifest;
    this.djFrequency = options.djFrequency || 'radio'; // 'light' | 'radio' | 'heavy'
    this.skipRecent = options.skipRecent !== false;
    this.trackMap = new Map(manifest.tracks.map((t) => [t.id, t]));

    this.trackBag = new ShuffleBag(manifest.tracks);
    this.welcomeBag = new ShuffleBag(manifest.dj.welcomes || []);
    this.genericIntroBag = new ShuffleBag(manifest.dj.genericIntros || []);
    this.genericOutroBag = new ShuffleBag(manifest.dj.genericOutros || []);
    this.identBag = new ShuffleBag(manifest.dj.idents || []);

    // Per-slot shuffle bags for time-of-day DJ lines
    const lines = manifest.dj.timeLines || [];
    this.timeLineBags = {
      morning: new ShuffleBag(lines.filter((l) => l.timeOfDay === 'morning')),
      afternoon: new ShuffleBag(lines.filter((l) => l.timeOfDay === 'afternoon')),
      evening: new ShuffleBag(lines.filter((l) => l.timeOfDay === 'evening')),
      day: new ShuffleBag(lines.filter((l) => l.timeOfDay === 'day')),
      any: new ShuffleBag(lines.filter((l) => l.timeOfDay === 'any')),
    };

    // Per-track intro/outro bags
    this.songIntroBags = new Map();
    this.songOutroBags = new Map();
    for (const track of manifest.tracks) {
      if (track.intros?.length) {
        this.songIntroBags.set(
          track.id,
          new ShuffleBag(track.intros.map((id) => manifest.dj.songIntros[id]).filter(Boolean))
        );
      }
      if (track.outros?.length) {
        this.songOutroBags.set(
          track.id,
          new ShuffleBag(track.outros.map((id) => manifest.dj.songOutros[id]).filter(Boolean))
        );
      }
    }

    this.requestQueue = []; // array of trackIds
    this.pendingSegments = []; // upcoming audio segments ready to play
    this.recentTrackIds = Array.isArray(options.initialRecentIds)
      ? options.initialRecentIds.filter((id) => this.trackMap.has(id))
      : [];
    this.history = Array.isArray(options.initialHistory) ? [...options.initialHistory] : [];
    this.hasWelcomed = false;
    this.lastTrack = null;
    this.lastWasRequested = false;
    this.tracksSinceIdent = 0;
    this.tracksSinceTimeLine = 0;
  }

  setDjFrequency(freq) {
    if (['light', 'radio', 'heavy'].includes(freq)) {
      this.djFrequency = freq;
    }
  }

  setSkipRecent(enabled) {
    this.skipRecent = Boolean(enabled);
  }

  clearHistory() {
    this.recentTrackIds = [];
    this.history = [];
  }

  addRequest(trackId) {
    if (!this.trackMap.has(trackId)) return false;
    this.requestQueue.push(trackId);
    return true;
  }

  removeRequest(index) {
    if (index >= 0 && index < this.requestQueue.length) {
      this.requestQueue.splice(index, 1);
    }
  }

  clearRequests() {
    this.requestQueue = [];
  }

  getRequests() {
    return this.requestQueue.map((id) => this.trackMap.get(id)).filter(Boolean);
  }

  makeDjSegment(clip, kind) {
    return {
      type: 'dj',
      kind, // 'welcome' | 'songIntro' | 'songOutro' | 'genericIntro' | 'genericOutro' | 'ident' | 'timeLine'
      id: clip.id,
      file: clip.file,
      duration: clip.duration,
      title: clip.label || 'Stockyard FM',
      artist: this.manifest.name,
      transcript: clip.transcript || '',
      timeOfDay: clip.timeOfDay || null,
    };
  }

  makeTrackSegment(track, isRequested = false) {
    return {
      type: 'track',
      kind: 'music',
      id: track.id,
      file: track.file,
      duration: track.duration,
      title: track.title,
      artist: track.artist,
      track,
      isRequested,
      transcript: '',
    };
  }

  pickTimeLine() {
    const now = new Date();
    const hour = now.getHours();
    const slot = getLocalTimeSlot(now);
    const isDaytime = hour >= 6 && hour < 18;

    // Prioritize exact local time slot, then 'day' during daytime, then 'any'
    const candidates = [];
    if (this.timeLineBags[slot]?.all.length) candidates.push({ bag: this.timeLineBags[slot], weight: 6 });
    if (isDaytime && this.timeLineBags.day?.all.length) candidates.push({ bag: this.timeLineBags.day, weight: 3 });
    if (this.timeLineBags.any?.all.length) candidates.push({ bag: this.timeLineBags.any, weight: 2 });

    if (candidates.length === 0) return null;
    const total = candidates.reduce((s, c) => s + c.weight, 0);
    let r = Math.random() * total;
    for (const c of candidates) {
      r -= c.weight;
      if (r <= 0) return c.bag.next();
    }
    return candidates[0].bag.next();
  }

  pickNextTrack() {
    if (this.requestQueue.length > 0) {
      const reqId = this.requestQueue.shift();
      const track = this.trackMap.get(reqId);
      if (track) {
        this.trackBag.markPlayed(track.id);
        return { track, isRequested: true };
      }
    }
    const maxExclude = Math.max(1, this.manifest.tracks.length - 1);
    const excludeList = this.skipRecent
      ? this.recentTrackIds.slice(-maxExclude)
      : this.recentTrackIds.slice(-6);
    const exclude = new Set(excludeList);
    const track = this.trackBag.next(exclude);
    return { track, isRequested: false };
  }

  planNextBlock() {
    const segments = [];
    const { track: nextTrack, isRequested } = this.pickNextTrack();
    if (!nextTrack) return segments;

    const nextIntroBag = this.songIntroBags.get(nextTrack.id);

    const isHeavy = this.djFrequency === 'heavy';

    // 1. First tune-in welcome (Harrison & Victoria)
    if (!this.hasWelcomed) {
      this.hasWelcomed = true;
      const welcome = this.welcomeBag.next();
      if (welcome) {
        segments.push(this.makeDjSegment(welcome, 'welcome'));
      }
      if (nextIntroBag && (isHeavy || isRequested || (this.djFrequency === 'radio' && Math.random() < 0.6))) {
        const intro = nextIntroBag.next();
        if (intro) segments.push(this.makeDjSegment(intro, 'songIntro'));
      }
      segments.push(this.makeTrackSegment(nextTrack, isRequested));
      return segments;
    }

    // 2. Between-track transition based on DJ Frequency
    const prevTrack = this.lastTrack;
    const prevOutroBag = prevTrack ? this.songOutroBags.get(prevTrack.id) : null;
    const mustOutro = (isHeavy || this.lastWasRequested) && Boolean(prevOutroBag);

    const cfg = {
      light: {
        breakChance: 0.30,
        outroChance: 0.25,
        midChance: 0.20,
        introChance: 0.35,
        maxClips: 1,
      },
      radio: {
        breakChance: 0.78,
        outroChance: 0.55,
        midChance: 0.42,
        introChance: 0.68,
        maxClips: 3,
      },
      heavy: {
        breakChance: 1.0,
        outroChance: 1.0,
        midChance: 0.72,
        introChance: 1.0,
        maxClips: 3,
      },
    }[this.djFrequency] || {
      breakChance: 0.78,
      outroChance: 0.55,
      midChance: 0.42,
      introChance: 0.68,
      maxClips: 3,
    };

    const mustIntro = (isHeavy || isRequested) && Boolean(nextIntroBag);
    const doBreak = mustOutro || mustIntro || Math.random() < cfg.breakChance;

    if (doBreak) {
      const djClips = [];

      // (a) Outro for previous track (always play song-specific outro after a Requested track)
      if (mustOutro || (prevTrack && Math.random() < cfg.outroChance)) {
        if (prevOutroBag && (mustOutro || Math.random() < 0.90)) {
          const clip = prevOutroBag.next();
          if (clip) djClips.push(this.makeDjSegment(clip, 'songOutro'));
        } else if (!mustOutro) {
          const clip = this.genericOutroBag.next();
          if (clip) djClips.push(this.makeDjSegment(clip, 'genericOutro'));
        }
      }

      // (b) Station Ident or Time-of-day DJ Line
      const wantMid =
        djClips.length < cfg.maxClips &&
        (Math.random() < cfg.midChance || this.tracksSinceIdent >= 4 || this.tracksSinceTimeLine >= 5);

      if (wantMid) {
        const preferTimeLine = this.tracksSinceTimeLine >= this.tracksSinceIdent && Math.random() < 0.52;
        if (preferTimeLine) {
          const line = this.pickTimeLine();
          if (line) {
            djClips.push(this.makeDjSegment(line, 'timeLine'));
            this.tracksSinceTimeLine = 0;
          }
        } else {
          const ident = this.identBag.next();
          if (ident) {
            djClips.push(this.makeDjSegment(ident, 'ident'));
            this.tracksSinceIdent = 0;
          }
        }
      }

      // (c) Intro for next track (always include song-specific intro if the song has one)
      if (mustIntro) {
        const clip = nextIntroBag.next();
        if (clip) {
          if (djClips.length >= cfg.maxClips && !mustOutro) djClips.shift();
          djClips.push(this.makeDjSegment(clip, 'songIntro'));
        }
      } else if (djClips.length < cfg.maxClips && Math.random() < cfg.introChance && djClips.length === 0) {
        const clip = this.genericIntroBag.next();
        if (clip) djClips.push(this.makeDjSegment(clip, 'genericIntro'));
      }

      // Guarantee at least one clip if break triggered and none selected yet
      if (djClips.length === 0) {
        const fallback = nextIntroBag ? nextIntroBag.next() : this.identBag.next();
        if (fallback) {
          djClips.push(this.makeDjSegment(fallback, nextIntroBag ? 'songIntro' : 'ident'));
        }
      }

      segments.push(...djClips);
    }

    segments.push(this.makeTrackSegment(nextTrack, isRequested));
    return segments;
  }

  peekNextSegment() {
    if (this.pendingSegments.length === 0) {
      const block = this.planNextBlock();
      this.pendingSegments.push(...block);
    }
    return this.pendingSegments[0] || null;
  }

  nextSegment() {
    if (this.pendingSegments.length === 0) {
      const block = this.planNextBlock();
      this.pendingSegments.push(...block);
    }
    const seg = this.pendingSegments.shift() || null;
    if (seg && seg.type === 'track') {
      this.lastTrack = seg.track;
      this.lastWasRequested = Boolean(seg.isRequested);
      this.recentTrackIds.push(seg.track.id);
      if (this.recentTrackIds.length > 60) this.recentTrackIds.shift();
      this.tracksSinceIdent += 1;
      this.tracksSinceTimeLine += 1;
      this.history.unshift({
        id: seg.track.id,
        artist: seg.track.artist,
        title: seg.track.title,
        isRequested: seg.isRequested,
        playedAt: new Date().toISOString(),
      });
      if (this.history.length > 30) this.history.pop();
    }
    return seg;
  }

  peekNextTrack() {
    const queuedTrack = this.pendingSegments.find((s) => s.type === 'track');
    if (queuedTrack) return queuedTrack.track;
    if (this.requestQueue.length > 0) {
      return this.trackMap.get(this.requestQueue[0]) || null;
    }
    return null;
  }
}
