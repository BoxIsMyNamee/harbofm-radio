# HarboFM Radio

Multi-station analog FM web radio player built for **iPhone Safari**, **Mac Safari**, and GitHub Pages, starting with **Stockyard FM** (with Harrison & Victoria).

## Features
- **Tactile Analog FM Receiver UI** — Dark graphite chassis, warm cream typography, burnt vermilion & amber accents, custom station artwork, and PWA home-screen support.
- **iPhone & Mac Safari Background Reliability** — Reuses a single persistent `<audio playsinline preload="auto">` element across tracks and DJ breaks, with full `navigator.mediaSession` Lock Screen / Control Center metadata and controls.
- **Dynamic Radio Engine** — Anti-repeat shuffle bags, Harrison & Victoria station welcomes, song-specific DJ intros & outros, station idents, time-of-day DJ lines matched to your local clock, configurable **DJ Frequency** (`Light` / `Radio` / `Heavy`), and an optional **Live DJ Transcripts** toggle.
- **Request Early** — Search and queue 1+ songs before tuning in or while listening to bring them to the front of the broadcast with their matching DJ intro.
- **Client-Side Last.fm Scrobbling** — Live Now Playing and scrobbling (at 50% or 4 minutes, music tracks only). API Key & Shared Secret stay privately in `localStorage`, with a 1-tap `#hash` **Copy Sync Link** for iPhone ↔ Mac.

## Adding a Future Station
1. Create `stations/<station-slug>/` with `manifest.json`, `artwork-512.png`, and `audio/` (Safari-native AAC `.m4a` with `+faststart`).
2. Add an entry to [`stations.json`](stations.json).
3. The station switcher bar automatically appears as soon as 2+ stations exist in `stations.json`.
