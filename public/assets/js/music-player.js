/**
 * 左侧独立完整「音乐播放器板块」引擎 (#blogMusicPanel)
 * 负责每日推荐拉取、多平台与 Meting 解析、播控/进度/音量、WebSocket「一起听」与逐行歌词
 */
(function () {
    'use strict';

    const DEFAULT_COVER = 'https://cdn.blym.top/img/icon.png';
    const DAILY_CACHE_KEY = 'blym_daily_music_cache_v1';
    const VOLUME_STORAGE_KEY = 'musicVolume';
    const LYRICS_PREF_KEY = 'blym_music_lyrics_pref';

    const MUSIC_ENDPOINTS = [
        'https://api.blym.top/music/index.php',
        'https://blym.top/api/music/index.php',
    ];
    const PARSE_PROVIDERS = [
        'https://api.blym.top/music/index.php?action=parse',
        'https://api.blym.top/meting/',
        'https://api.injahow.cn/meting/',
    ];

    function getLocalDateStr(date = new Date()) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function readDailyCache(dateStr) {
        try {
            const raw = localStorage.getItem(DAILY_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed?.date === dateStr && parsed?.song) return parsed;
        } catch (_) {}
        return null;
    }

    function writeDailyCache(dateStr, song) {
        if (!song) return;
        try {
            localStorage.setItem(DAILY_CACHE_KEY, JSON.stringify({
                date: dateStr,
                song,
                savedAt: Date.now(),
            }));
        } catch (_) {}
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async function fetchText(url, timeoutMs = 5500) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
        try {
            const res = await fetch(url, { cache: 'no-store', signal: controller?.signal });
            if (!res.ok) {
                const err = new Error(`HTTP ${res.status}`);
                err.status = res.status;
                throw err;
            }
            return await res.text();
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function fetchJson(url, timeoutMs = 5500) {
        return JSON.parse(await fetchText(url, timeoutMs));
    }

    function resolveServer(server) {
        return (server === 'tencent' || server === 'bilibili') ? server : 'netease';
    }

    function parseLrc(raw) {
        if (!raw || typeof raw !== 'string') return [];
        const rows = raw.split(/\r?\n/);
        const offsetMatch = raw.match(/\[offset:\s*(-?\d+)\]/i);
        const offsetMs = offsetMatch ? (Number.parseInt(offsetMatch[1], 10) || 0) : 0;
        const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
        const lines = [];

        for (const row of rows) {
            const times = [];
            let m;
            tagRe.lastIndex = 0;
            while ((m = tagRe.exec(row)) !== null) {
                const min = Number.parseInt(m[1], 10);
                const sec = Number.parseInt(m[2], 10);
                const frac = m[3] || '0';
                let ms = 0;
                if (frac.length === 1) ms = Number.parseInt(frac, 10) * 100;
                else if (frac.length === 2) ms = Number.parseInt(frac, 10) * 10;
                else ms = Number.parseInt(frac.slice(0, 3), 10);
                times.push(Math.max(0, min * 60000 + sec * 1000 + ms - offsetMs));
            }
            if (!times.length) continue;
            const text = row.replace(tagRe, '').replace(/\[[a-zA-Z]+:[^\]]*\]/g, '').trim();
            if (!text) continue;
            for (const time of times) {
                lines.push({ time, text });
            }
        }
        lines.sort((a, b) => a.time - b.time);
        return lines;
    }

    async function fetchSongLyrics(songData, server, songId) {
        const inlineLrc = typeof songData?.lrcText === 'string' ? songData.lrcText.trim() : '';
        if (inlineLrc) return inlineLrc;

        const field = typeof songData?.lrc === 'string' ? songData.lrc.trim() : '';
        if (field && !/^https?:\/\//i.test(field)) return field;

        const urls = [];
        if (field) urls.push(field);
        if (songId) {
            const safeSrv = resolveServer(server);
            for (const base of PARSE_PROVIDERS) {
                const sep = base.includes('?') ? '&' : '?';
                urls.push(`${base}${sep}server=${safeSrv}&type=lrc&id=${encodeURIComponent(songId)}`);
            }
        }

        for (const url of urls) {
            try {
                const txt = (await fetchText(url, 4500)).trim();
                if (!txt) continue;
                if (txt.startsWith('{') || txt.startsWith('[')) {
                    const parsed = JSON.parse(txt);
                    const extracted = parsed?.lrc || parsed?.lyric || parsed?.data?.lrc || '';
                    if (typeof extracted === 'string' && extracted.trim()) return extracted.trim();
                } else {
                    return txt;
                }
            } catch (_) {}
        }
        return '';
    }

    function buildParseEndpointUrl(base, server, songId) {
        const sep = base.includes('?') ? '&' : '?';
        return `${base}${sep}server=${resolveServer(server)}&type=song&id=${encodeURIComponent(songId)}`;
    }

    function normalizeParseResult(raw) {
        const item = Array.isArray(raw)
            ? raw[0]
            : (raw?.song || (Array.isArray(raw?.data) ? raw.data[0] : (raw?.data || raw)));
        if (!item || typeof item !== 'object') return null;
        return {
            title: item.name || item.title || '',
            artist: item.artist || item.author || '',
            cover: item.pic || item.cover || '',
            audioUrl: item.url || item.audioUrl || '',
            lrc: item.lrc || '',
            lrcText: item.lrcText || '',
            resolvedId: item.songId || item.id || '',
            resolvedServer: item.server || '',
        };
    }

    async function resolvePlayableSong(server, songId, startIdx = 0, rawUrl = '') {
        for (let i = startIdx; i < PARSE_PROVIDERS.length; i++) {
            const base = PARSE_PROVIDERS[i];
            if (!songId && i > 0) continue;
            let reqUrl = '';
            if (base.includes('action=parse')) {
                const qs = [];
                if (server) qs.push(`server=${encodeURIComponent(resolveServer(server))}`);
                if (songId) qs.push(`id=${encodeURIComponent(songId)}`);
                if (rawUrl) qs.push(`url=${encodeURIComponent(rawUrl)}`);
                reqUrl = `${base}&type=song&${qs.join('&')}`;
            } else {
                reqUrl = buildParseEndpointUrl(base, server, songId);
            }
            try {
                const json = await fetchJson(reqUrl, 6000);
                const normalized = normalizeParseResult(json);
                if (normalized?.audioUrl) {
                    return {
                        songData: normalized,
                        audioUrl: normalized.audioUrl,
                        providerIndex: i,
                        resolvedId: normalized.resolvedId || songId,
                        resolvedServer: normalized.resolvedServer || server,
                    };
                }
            } catch (_) {}
        }
        return null;
    }

    class ListenTogetherClient {
        constructor(panel) {
            this.panel = panel;
            this.wsUrl = 'wss://api.blym.top/shijian-music/ws';
            this.ws = null;
            this.isConnected = false;
            this.isManualDisconnect = false;
            this.programmaticAudioOp = false;
            this.reconnectTimer = null;
            this.localSyncTimer = null;
            this.pingTimer = null;
            this.lastData = null;
            this.progressAnchor = { currentTime: 0, timestamp: 0 };
            this.currentSongId = null;
            this.loadingSongId = null;
            this.userInteracted = false;
            this.userPaused = false;
            this.lastClickMs = 0;

            this.bindAudioSync();
        }

        isRoomStopped(playing = this.lastData?.playing) {
            return Boolean(!playing?.song?.id || playing.song.id <= 0 || playing.playbackState === 'stopped');
        }

        programmaticPause(clearTrack = false) {
            const audio = this.panel?.audio;
            this.programmaticAudioOp = true;
            try {
                if (audio && !audio.paused) {
                    audio.pause();
                }
                if (clearTrack && audio) {
                    audio.removeAttribute('src');
                    audio.load();
                    this.panel.els?.root?.style.setProperty('--bmp-progress', '0%');
                    this.panel.els?.progressTrack?.setAttribute('aria-valuenow', '0');
                    if (this.panel.els?.currentTime) this.panel.els.currentTime.textContent = '0:00';
                    if (this.panel.els?.duration) this.panel.els.duration.textContent = '0:00';
                }
            } finally {
                setTimeout(() => { this.programmaticAudioOp = false; }, 0);
            }
            this.panel.isPlaying = false;
            this.panel.syncPlayStateUI();
            this.panel.emitState({ isPlaying: false });
        }

        bindAudioSync() {
            const audio = this.panel?.audio;
            if (!audio || audio.dataset.bmpTogetherBound === '1') return;
            audio.dataset.bmpTogetherBound = '1';

            audio.addEventListener('ended', () => {
                this.userInteracted = false;
                this.userPaused = false;
            });
            audio.addEventListener('play', () => {
                if (this.isConnected && !this.programmaticAudioOp) {
                    this.userInteracted = true;
                    this.userPaused = false;
                }
            });
            audio.addEventListener('pause', () => {
                if (this.isConnected && !this.programmaticAudioOp && !this.isRoomStopped()) {
                    this.userInteracted = true;
                    this.userPaused = true;
                    this.snapToServerTime();
                }
            });
        }

        snapToServerTime() {
            const audio = this.panel?.audio;
            const prog = this.lastData?.playing?.progress;
            if (!audio || !prog || !audio.src) return;
            const elapsed = Date.now() - this.progressAnchor.timestamp;
            audio.currentTime = Math.max(0, ((prog.currentTime || 0) + elapsed) / 1000);
        }

        toggleConnection() {
            const now = Date.now();
            if (now - this.lastClickMs < 300) return;
            this.lastClickMs = now;
            if (this.isConnected) this.disconnect();
            else this.connect();
        }

        setStatusUI(state, text) {
            const btn = this.panel.els.togetherBtn;
            const banner = this.panel.els.togetherBanner;
            const dot = this.panel.els.togetherDot;
            const statusText = this.panel.els.togetherStatus;

            if (btn) {
                btn.classList.toggle('is-connecting', state === 'connecting');
                btn.classList.toggle('is-connected', state === 'connected');
                btn.setAttribute('aria-pressed', state === 'connected' ? 'true' : 'false');
            }
            if (banner) {
                banner.hidden = state === 'idle';
            }
            if (dot) {
                dot.className = `bmp-together-dot ${state === 'idle' ? '' : state}`.trim();
            }
            if (statusText) {
                statusText.textContent = text;
            }
        }

        connect() {
            if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
                return;
            }
            this.isManualDisconnect = false;
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
            }
            this.setStatusUI('connecting', '一起听：正在连接同步房...');

            let socket;
            try {
                socket = new WebSocket(this.wsUrl);
                this.ws = socket;
            } catch (_) {
                this.setStatusUI('error', '一起听：连接初始化失败');
                this.scheduleReconnect();
                return;
            }

            socket.onopen = () => {
                if (this.ws !== socket || this.isManualDisconnect) return;
                this.isConnected = true;
                this.setStatusUI('connected', '一起听：已连接 · 实时同步中');
                this.panel.setProgressLocked(true);
                this.panel.setSourceLabel('一起听 · 实时同步');
                this.panel.emitState({ togetherConnected: true });
                window.showToast?.('已成功连接一起听同步服务');
                try { socket.send(JSON.stringify({ type: 'get' })); } catch (_) {}
                if (this.pingTimer) clearInterval(this.pingTimer);
                this.pingTimer = setInterval(() => {
                    if (this.ws === socket && socket.readyState === WebSocket.OPEN) {
                        try { socket.send(JSON.stringify({ type: 'ping' })); } catch (_) {}
                    }
                }, 25000);
                this.startSyncLoop();
            };

            socket.onmessage = (event) => {
                if (this.ws !== socket) return;
                try {
                    const msg = JSON.parse(event.data);
                    if (msg?.type === 'update' && msg.data) {
                        this.lastData = msg.data;
                        this.progressAnchor = {
                            currentTime: msg.data.playing?.progress?.currentTime || 0,
                            timestamp: Date.now(),
                        };
                        this.applyRoomPayload(msg.data);
                    }
                } catch (_) {}
            };

            socket.onclose = () => {
                if (this.ws !== socket) return;
                if (this.pingTimer) {
                    clearInterval(this.pingTimer);
                    this.pingTimer = null;
                }
                if (this.localSyncTimer) {
                    clearInterval(this.localSyncTimer);
                    this.localSyncTimer = null;
                }
                this.isConnected = false;
                this.ws = null;
                if (this.isManualDisconnect) return;
                this.panel.setProgressLocked(false);
                this.setStatusUI('error', '一起听：连接已断开，等待重连');
                this.panel.emitState({ togetherConnected: false });
                this.scheduleReconnect();
            };

            socket.onerror = () => {
                if (this.ws !== socket || this.isManualDisconnect) return;
                this.setStatusUI('error', '一起听：无法访问同步服务器');
                try { socket.close(); } catch (_) {}
            };
        }

        async loadRoomTrack(song) {
            const songId = song?.id || song?.songId;
            if (!songId || this.loadingSongId === songId) return;
            const server = song.server || 'netease';
            const artistStr = Array.isArray(song.artists)
                ? song.artists.filter(Boolean).join(' / ')
                : (song.artist || song.author || '');
            const fallbackMeta = {
                title: song.name || song.title || '未知歌曲',
                artist: artistStr || '实时同步',
                cover: song.album?.cover || song.cover || song.pic || DEFAULT_COVER,
            };

            this.loadingSongId = songId;
            this.panel.applyMetadata(fallbackMeta);
            try {
                const resolved = await resolvePlayableSong(server, songId);
                if (!this.isConnected || this.isManualDisconnect) return;
                if (this.lastData?.playing?.song?.id && this.lastData.playing.song.id !== songId) return;

                this.currentSongId = songId;
                this.userInteracted = false;
                this.userPaused = false;

                if (resolved?.audioUrl) {
                    this.panel.applyMetadata(resolved.songData, fallbackMeta);
                    this.panel.audio.src = resolved.audioUrl;
                    this.panel.audio.load();
                    this.panel.audio.addEventListener('loadedmetadata', () => {
                        if (!this.isConnected || this.currentSongId !== songId) return;
                        const playing = this.lastData?.playing;
                        const prog = playing?.progress;
                        if (prog) {
                            const elapsed = playing.isPlaying ? Math.max(0, Date.now() - this.progressAnchor.timestamp) : 0;
                            const targetSec = Math.max(0, ((prog.currentTime || 0) + elapsed) / 1000);
                            if (targetSec > 0) this.panel.audio.currentTime = targetSec;
                        }
                        if (playing?.isPlaying) {
                            this.panel.play();
                        } else {
                            this.programmaticPause(false);
                        }
                    }, { once: true });
                } else {
                    this.panel.applyMetadata(fallbackMeta);
                    this.programmaticPause(true);
                    this.panel.notify('当前同步曲目音频解析受限，已同步歌名与歌词');
                }
            } catch (_) {
                if (this.isConnected) {
                    this.panel.applyMetadata(fallbackMeta);
                }
            } finally {
                if (this.loadingSongId === songId) {
                    this.loadingSongId = null;
                }
            }
        }

        applyRoomPayload(data) {
            if (!data?.playing) return;
            const { song, progress, lyrics, currentLyric, playbackState, isPlaying } = data.playing;
            if (this.isRoomStopped(data.playing)) {
                this.currentSongId = null;
                this.loadingSongId = null;
                this.userInteracted = false;
                this.userPaused = false;
                this.programmaticPause(true);
                this.setStatusUI('connected', '一起听：已连接 · 对方暂未播放');
                this.panel.setSourceLabel('一起听 · 等待播放');
                this.panel.applyMetadata({ title: '当前未在播放', artist: '等待实时同步', cover: DEFAULT_COVER });
                this.panel.clearLyrics();
                return;
            }
            this.panel.setSourceLabel('一起听 · 实时同步');
            this.setStatusUI('connected', isPlaying ? '一起听：已连接 · 实时同步中' : '一起听：已连接 · 对方已暂停');
            if (song?.id && song.id !== this.currentSongId) {
                this.loadRoomTrack(song);
            } else if (song?.id && song.id === this.currentSongId && this.panel.audio?.src) {
                if (isPlaying && this.panel.audio.paused && !this.userPaused) {
                    this.panel.play();
                } else if (!isPlaying && !this.panel.audio.paused && !this.userInteracted) {
                    this.programmaticPause(false);
                }
            }
            const elapsed = isPlaying ? Math.max(0, Date.now() - this.progressAnchor.timestamp) : 0;
            const nowMs = (progress?.currentTime || 0) + elapsed;
            if (progress && this.panel.audio?.src) {
                const localMs = this.panel.audio.currentTime * 1000;
                const userActive = this.userInteracted && !this.userPaused;
                if (!userActive || Math.abs(nowMs - localMs) >= 3000) {
                    this.panel.audio.currentTime = Math.max(0, nowMs / 1000);
                }
            }
            this.panel.renderSharedLyrics(lyrics, nowMs, currentLyric);
        }

        startSyncLoop() {
            if (this.localSyncTimer) clearInterval(this.localSyncTimer);
            this.localSyncTimer = setInterval(() => {
                if (!this.lastData?.playing || this.isRoomStopped(this.lastData.playing)) return;
                const { progress, isPlaying, lyrics, currentLyric } = this.lastData.playing;
                const elapsed = isPlaying ? Math.max(0, Date.now() - this.progressAnchor.timestamp) : 0;
                const serverMs = (progress?.currentTime || 0) + elapsed;
                if (progress && this.panel.audio?.src) {
                    const userActive = this.userInteracted && !this.userPaused;
                    if (!userActive || Math.abs(serverMs - this.panel.audio.currentTime * 1000) >= 3000) {
                        this.panel.audio.currentTime = Math.max(0, serverMs / 1000);
                    }
                }
                if (isPlaying && lyrics?.parsed?.length > 0) {
                    this.panel.renderSharedLyrics(lyrics, serverMs, currentLyric);
                }
            }, 500);
        }

        scheduleReconnect() {
            if (this.isManualDisconnect) return;
            if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => {
                if (!this.isConnected && !this.isManualDisconnect) {
                    this.connect();
                }
            }, 3000);
        }

        disconnect() {
            this.isManualDisconnect = true;
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
            }
            if (this.localSyncTimer) {
                clearInterval(this.localSyncTimer);
                this.localSyncTimer = null;
            }
            if (this.pingTimer) {
                clearInterval(this.pingTimer);
                this.pingTimer = null;
            }
            if (this.ws) {
                this.ws.onopen = null;
                this.ws.onmessage = null;
                this.ws.onclose = null;
                this.ws.onerror = null;
                try { this.ws.close(); } catch (_) {}
                this.ws = null;
            }
            this.isConnected = false;
            this.currentSongId = null;
            this.loadingSongId = null;
            this.lastData = null;
            this.userInteracted = false;
            this.userPaused = false;
            this.programmaticPause(false);
            this.panel.setProgressLocked(false);
            this.setStatusUI('idle', '一起听：未连接');
            this.panel.setSourceLabel('今日音乐 · 推荐');
            this.panel.emitState({ togetherConnected: false });
            if (this.panel.dailySong) {
                this.panel.loadSong(this.panel.dailySong);
            } else {
                this.panel.loadDailyMusic();
            }
        }
    }

    class BlogMusicController {
        constructor() {
            this.audio = document.getElementById('musicAudio');
            this.els = {};
            this.isPlaying = false;
            this.isMuted = false;
            this.volume = 0.25;
            this.dailySong = null;
            this.currentSong = null;
            this.currentMeta = null;
            this.providerIndex = 0;
            this.lyricLines = [];
            this.activeLyricIndex = -1;
            this.lyricsRenderKey = '';
            this.lyricToken = 0;
            this.songToken = 0;
            this.lyricsExpanded = false;
            this.lastStateMeta = { title: '', artist: '', cover: DEFAULT_COVER };
            this.together = null;

            if (!this.audio) return;
            this.bindAudioEvents();
            this.bindGlobalKeyboard();
            this.loadSavedVolume();
            this.refreshBindings();
            this.together = new ListenTogetherClient(this);
            this.loadDailyMusic();
        }

        getLyricPrefStorageKey(isDrawerMode) {
            return `${LYRICS_PREF_KEY}_${isDrawerMode ? 'drawer' : 'inline'}`;
        }

        readLyricPreference(isDrawerMode) {
            try {
                const val = sessionStorage.getItem(this.getLyricPrefStorageKey(isDrawerMode));
                if (val === '1') return true;
                if (val === '0') return false;
            } catch (_) {}
            return null;
        }

        queryPanelElements() {
            const root = document.getElementById('blogMusicPanel');
            return {
                root,
                sourceLabel: document.getElementById('bmpSourceLabel'),
                togetherBtn: document.getElementById('bmpTogetherBtn'),
                coverBtn: document.getElementById('bmpCoverBtn'),
                coverImg: document.getElementById('bmpCoverImg'),
                coverOverlayIcon: document.getElementById('bmpCoverOverlayIcon'),
                title: document.getElementById('bmpTitle'),
                artist: document.getElementById('bmpArtist'),
                playBtn: document.getElementById('bmpPlayBtn'),
                playIcon: document.getElementById('bmpPlayIcon'),
                progressTrack: document.getElementById('bmpProgressTrack'),
                progressFill: document.getElementById('bmpProgressFill'),
                currentTime: document.getElementById('bmpCurrentTime'),
                duration: document.getElementById('bmpDuration'),
                syncHint: document.getElementById('bmpProgressSyncHint'),
                muteBtn: document.getElementById('bmpMuteBtn'),
                volumeIcon: document.getElementById('bmpVolumeIcon'),
                volumeTrack: document.getElementById('bmpVolumeTrack'),
                volumeFill: document.getElementById('bmpVolumeFill'),
                volumePct: document.getElementById('bmpVolumePct'),
                lyricsToggleBtn: document.getElementById('bmpLyricsToggleBtn'),
                lyricsToggleLabel: document.getElementById('bmpLyricsToggleLabel'),
                togetherBanner: document.getElementById('bmpTogetherBanner'),
                togetherDot: document.getElementById('bmpTogetherDot'),
                togetherStatus: document.getElementById('bmpTogetherStatus'),
                currentLyricText: document.getElementById('bmpCurrentLyricText'),
                lyricsViewport: document.getElementById('bmpLyricsViewport'),
                lyricsList: document.getElementById('bmpLyricsList'),
            };
        }

        refreshBindings() {
            this.els = this.queryPanelElements();
            const { root } = this.els;
            if (!root) return false;

            if (root.dataset.bmpBound !== '1') {
                root.dataset.bmpBound = '1';
                this.bindPanelControls();
            }
            this.syncDisplayMode();
            this.syncPlayStateUI();
            this.updateVolumeUI();
            this.updateProgressUI();
            if (this.lastStateMeta.title) {
                if (this.els.title) this.els.title.textContent = this.lastStateMeta.title;
                if (this.els.artist) this.els.artist.textContent = this.lastStateMeta.artist || '网易云音乐';
                if (this.els.coverImg && this.lastStateMeta.cover) this.els.coverImg.src = this.lastStateMeta.cover;
            }
            return true;
        }

        syncDisplayMode() {
            const drawer = document.getElementById('leftFuncDrawer');
            const isDrawerMode = Boolean(drawer?.classList.contains('is-drawer-mode'));
            const savedPref = this.readLyricPreference(isDrawerMode);
            this.lyricsExpanded = savedPref !== null ? savedPref : isDrawerMode;
            this.applyLyricsVisibility();
        }

        applyLyricsVisibility() {
            const expanded = Boolean(this.lyricsExpanded);
            if (this.els.lyricsViewport) {
                this.els.lyricsViewport.hidden = !expanded;
            }
            if (this.els.lyricsToggleBtn) {
                this.els.lyricsToggleBtn.setAttribute('aria-expanded', String(expanded));
            }
            if (this.els.lyricsToggleLabel) {
                this.els.lyricsToggleLabel.textContent = expanded ? '收起' : '歌词';
            }
            if (expanded) {
                requestAnimationFrame(() => this.scrollActiveLyricIntoView());
            }
        }

        bindAudioEvents() {
            this.audio.addEventListener('timeupdate', () => this.updateProgressUI());
            this.audio.addEventListener('loadedmetadata', () => this.updateDurationUI());
            this.audio.addEventListener('ended', () => this.pause());
            this.audio.addEventListener('error', () => this.handleAudioError());

            window.addEventListener('blym:audio-play', (e) => {
                if (e?.detail?.source !== 'sidebar-music-panel' && this.isPlaying) {
                    this.pause();
                }
            });
            document.addEventListener('visibilitychange', () => {
                if (
                    document.visibilityState === 'visible' &&
                    this.together?.isConnected &&
                    this.together.ws?.readyState !== WebSocket.OPEN
                ) {
                    this.together.connect();
                }
            });
        }

        bindPanelControls() {
            this.els.playBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.togglePlay();
            });
            this.els.coverBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.togglePlay();
            });
            this.els.togetherBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.together?.toggleConnection();
            });
            this.els.muteBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleMute();
            });
            this.els.lyricsToggleBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                const drawer = document.getElementById('leftFuncDrawer');
                const isDrawerMode = Boolean(drawer?.classList.contains('is-drawer-mode'));
                this.lyricsExpanded = !this.lyricsExpanded;
                try {
                    sessionStorage.setItem(
                        this.getLyricPrefStorageKey(isDrawerMode),
                        this.lyricsExpanded ? '1' : '0'
                    );
                } catch (_) {}
                this.applyLyricsVisibility();
            });

            this.bindProgressSlider();
            this.bindVolumeSlider();
        }

        bindProgressSlider() {
            const track = this.els.progressTrack;
            if (!track) return;
            let dragging = false;

            const calcTargetSec = (clientX) => {
                const dur = this.audio?.duration;
                if (!dur || Number.isNaN(dur)) return undefined;
                const rect = track.getBoundingClientRect();
                if (rect.width <= 0) return undefined;
                const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                this.els.root?.style.setProperty('--bmp-progress', `${pct * 100}%`);
                if (this.els.currentTime) this.els.currentTime.textContent = this.formatTime(pct * dur);
                return pct * dur;
            };

            const commitSeek = (sec) => {
                if (sec === undefined || Number.isNaN(sec)) return;
                this.audio.currentTime = sec;
                this.syncDailyLyricsByTime(sec * 1000);
            };

            track.addEventListener('mousedown', (e) => {
                if (this.together?.isConnected) return;
                dragging = true;
                track.classList.add('is-dragging');
                commitSeek(calcTargetSec(e.clientX));
            });
            document.addEventListener('mousemove', (e) => {
                if (dragging) calcTargetSec(e.clientX);
            });
            document.addEventListener('mouseup', (e) => {
                if (!dragging) return;
                dragging = false;
                track.classList.remove('is-dragging');
                commitSeek(calcTargetSec(e.clientX));
            });

            track.addEventListener('touchstart', (e) => {
                if (this.together?.isConnected || !e.touches?.[0]) return;
                dragging = true;
                track.classList.add('is-dragging');
                commitSeek(calcTargetSec(e.touches[0].clientX));
            }, { passive: true });
            document.addEventListener('touchmove', (e) => {
                if (dragging && e.touches?.[0]) calcTargetSec(e.touches[0].clientX);
            }, { passive: true });
            document.addEventListener('touchend', (e) => {
                if (!dragging) return;
                dragging = false;
                track.classList.remove('is-dragging');
                if (e.changedTouches?.[0]) commitSeek(calcTargetSec(e.changedTouches[0].clientX));
            });

            track.addEventListener('keydown', (e) => {
                if (this.together?.isConnected || !this.audio?.duration) return;
                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    commitSeek(Math.min(this.audio.duration, this.audio.currentTime + 5));
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    commitSeek(Math.max(0, this.audio.currentTime - 5));
                }
            });
        }

        bindVolumeSlider() {
            const track = this.els.volumeTrack;
            if (!track) return;
            let dragging = false;

            const applyVolumePct = (pct) => {
                this.volume = Math.max(0, Math.min(1, pct));
                this.isMuted = this.volume === 0;
                this.audio.muted = this.isMuted;
                this.audio.volume = this.volume;
                this.updateVolumeUI();
                this.saveVolume();
            };

            const slideFromX = (clientX) => {
                const rect = track.getBoundingClientRect();
                if (rect.width <= 0) return;
                applyVolumePct((clientX - rect.left) / rect.width);
            };

            track.addEventListener('mousedown', (e) => {
                dragging = true;
                slideFromX(e.clientX);
            });
            document.addEventListener('mousemove', (e) => {
                if (dragging) slideFromX(e.clientX);
            });
            document.addEventListener('mouseup', () => { dragging = false; });
            track.addEventListener('click', (e) => slideFromX(e.clientX));
            track.addEventListener('touchstart', (e) => {
                if (e.touches?.[0]) { dragging = true; slideFromX(e.touches[0].clientX); }
            }, { passive: true });
            document.addEventListener('touchmove', (e) => {
                if (dragging && e.touches?.[0]) slideFromX(e.touches[0].clientX);
            }, { passive: true });
            document.addEventListener('touchend', () => { dragging = false; });

            track.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    applyVolumePct(this.volume + 0.05);
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    applyVolumePct(this.volume - 0.05);
                }
            });
        }

        bindGlobalKeyboard() {
            document.addEventListener('keydown', (e) => {
                if (e.target.closest('input, textarea, select, button, a, [role="slider"]')) return;
                const drawer = document.getElementById('leftFuncDrawer');
                const panelFocused = Boolean(e.target.closest?.('#blogMusicPanel'));
                const drawerMusicOpen = Boolean(drawer?.classList.contains('is-open') && drawer.getAttribute('data-active-tab') === 'music');
                if (!panelFocused && !drawerMusicOpen) return;

                if (e.code === 'Space') {
                    e.preventDefault();
                    this.togglePlay();
                } else if (e.code === 'KeyM') {
                    e.preventDefault();
                    this.toggleMute();
                }
            });
        }

        setSourceLabel(text) {
            if (this.els.sourceLabel && text) {
                this.els.sourceLabel.textContent = text;
            }
        }

        setProgressLocked(locked) {
            this.els.progressTrack?.classList.toggle('is-locked', Boolean(locked));
            if (this.els.syncHint) this.els.syncHint.hidden = !locked;
        }

        applyMetadata(songData, fallbackSong = null) {
            const title = songData?.title || songData?.name || fallbackSong?.title || fallbackSong?.name || '今日推荐音乐';
            const fallbackArtist = Array.isArray(fallbackSong?.artists)
                ? fallbackSong.artists.filter(Boolean).join(' / ')
                : (fallbackSong?.artist || fallbackSong?.author || '');
            const songArtist = Array.isArray(songData?.artists)
                ? songData.artists.filter(Boolean).join(' / ')
                : (songData?.artist || songData?.author || '');
            const artist = songArtist || fallbackArtist || '网易云音乐';
            const cover = songData?.cover || songData?.pic || fallbackSong?.cover || fallbackSong?.pic || fallbackSong?.album?.cover || DEFAULT_COVER;
            this.lastStateMeta = { title, artist, cover };

            if (this.els.title) this.els.title.textContent = title;
            if (this.els.artist) this.els.artist.textContent = artist;
            if (this.els.coverImg) {
                this.els.coverImg.src = cover;
                this.els.coverImg.alt = `${title} - ${artist}`;
            }
            this.emitState({ title, artist, cover });
        }

        emitState(extra = {}) {
            const detail = {
                isPlaying: Boolean(this.isPlaying),
                togetherConnected: Boolean(this.together?.isConnected),
                title: this.els.title?.textContent?.trim() || this.lastStateMeta.title || '每日推荐音乐',
                artist: this.els.artist?.textContent?.trim() || this.lastStateMeta.artist || '网易云音乐',
                cover: this.els.coverImg?.src || this.lastStateMeta.cover || DEFAULT_COVER,
                ...extra,
            };
            window.__blymMusicState = detail;
            window.dispatchEvent(new CustomEvent('blym:music-state', { detail }));
        }

        extractSongMeta(song) {
            if (!song) return null;
            const url = (song.url || '').trim();
            let server = song.server || 'netease';
            let songId = song.songId || '';

            if (server === 'bilibili' || /bilibili\.com|b23\.tv|\bBV1[a-zA-Z0-9]{9,}\b|\bav\d+\b|\bau\d+\b/i.test(url)) {
                server = 'bilibili';
                if (!songId) {
                    const pMatch = url.match(/(?:[?&#]p=|_p)(\d+)/i);
                    const page = pMatch ? Math.max(1, Number.parseInt(pMatch[1], 10) || 1) : 1;
                    const clean = url.replace(/_p\d+(?=$|[?&#])/i, '');
                    const mAu = clean.match(/(?:\/audio\/au|\bau)(\d+)/i);
                    const mBv = clean.match(/\b(BV1[a-zA-Z0-9]{9,})\b/);
                    const mAv = clean.match(/\bav(\d+)\b/i);
                    if (mAu) songId = `au${mAu[1]}`;
                    else if (mBv) songId = page > 1 ? `${mBv[1]}_p${page}` : mBv[1];
                    else if (mAv) songId = page > 1 ? `av${mAv[1]}_p${page}` : `av${mAv[1]}`;
                }
            } else if (server === 'tencent' || /qq\.com/i.test(url)) {
                server = 'tencent';
                if (!songId) {
                    const m1 = url.match(/songDetail\/([a-zA-Z0-9_]+)/i);
                    const m2 = url.match(/[?&](?:songmid|songid)=([a-zA-Z0-9_]+)/i);
                    const m3 = url.match(/\/song\/([a-zA-Z0-9_]+)(?:\.html)?/i);
                    const m4 = url.match(/[?&]id=([a-zA-Z0-9_]+)/i);
                    songId = m1?.[1] || m2?.[1] || m3?.[1] || m4?.[1] || ((/^[a-zA-Z0-9_]{14}$/.test(url) || /^\d+$/.test(url)) ? url : '');
                }
            } else {
                server = 'netease';
                if (!songId) {
                    const m1 = url.match(/[?&]id=(\d+)/i);
                    const m2 = url.match(/\/song\/(\d+)/i);
                    songId = m1?.[1] || m2?.[1] || (/^\d+$/.test(url) ? url : '');
                }
            }
            if (['netease', 'tencent', 'bilibili'].includes(song.server)) {
                server = song.server;
            }
            return { server, songId, url };
        }

        async loadDailyMusic(date = null) {
            const targetDate = date || getLocalDateStr();
            let data = null;

            for (let attempt = 0; attempt < MUSIC_ENDPOINTS.length; attempt++) {
                let apiUrl = `${MUSIC_ENDPOINTS[attempt]}?action=daily`;
                if (date) apiUrl += `&date=${encodeURIComponent(date)}`;
                try {
                    data = await fetchJson(apiUrl, 6000);
                    if (data?.success && (data.song || data.songs?.length > 0)) break;
                } catch (err) {
                    if (attempt === 0 && [502, 503, 504].includes(err?.status)) {
                        await sleep(350);
                        try {
                            data = await fetchJson(`${apiUrl}&_t=${Date.now()}`, 6000);
                            if (data?.success && (data.song || data.songs?.length > 0)) break;
                        } catch (_) {}
                    }
                }
            }

            try {
                const remoteSong = data?.success ? (data.song || data.songs?.[0] || null) : null;
                if (remoteSong) {
                    this.dailySong = remoteSong;
                    writeDailyCache(targetDate, remoteSong);
                    await this.loadSong(remoteSong);
                    return;
                }
                const cached = readDailyCache(targetDate);
                if (cached?.song) {
                    this.dailySong = cached.song;
                    await this.loadSong(cached.song);
                    return;
                }
                this.loadFallbackState();
            } catch (_) {
                this.loadFallbackState();
            }
        }

        loadFallbackState() {
            this.applyMetadata({ title: '每日精选音乐', artist: '点击「一起听」开启同步频道', cover: DEFAULT_COVER });
            this.clearLyrics();
        }

        async loadSong(song, startProvider = 0) {
            const wasPlaying = this.isPlaying;
            const token = ++this.songToken;
            try {
                const meta = this.extractSongMeta(song);
                if (!meta || (!meta.songId && !/^https?:\/\//i.test(meta.url || ''))) return;
                this.currentSong = song;
                this.currentMeta = meta;
                this.providerIndex = startProvider;

                const resolved = await resolvePlayableSong(meta.server, meta.songId, startProvider, meta.url);
                if (token !== this.songToken) return;

                if (resolved?.songData) {
                    const resolvedId = resolved.resolvedId || meta.songId;
                    const resolvedServer = resolved.resolvedServer || meta.server;
                    this.providerIndex = resolved.providerIndex ?? startProvider;
                    this.currentMeta = { ...meta, songId: resolvedId, server: resolvedServer };
                    this.applyMetadata(resolved.songData, song);
                    if (!this.together?.isConnected) {
                        this.setSourceLabel(this.isPlaying ? '今日音乐 · 播放中' : '今日音乐 · 推荐');
                        this.loadDailyLyrics(resolved.songData, resolvedServer, resolvedId);
                    }
                    if (resolved.audioUrl) {
                        this.audio.src = resolved.audioUrl;
                        this.audio.load();
                        if (wasPlaying) {
                            this.audio.addEventListener('loadedmetadata', () => {
                                if (token === this.songToken) this.audio.play().catch(() => {});
                            }, { once: true });
                        }
                    } else {
                        this.notify('无法获取音频播放链接');
                    }
                } else {
                    this.loadFallbackState();
                }
            } catch (_) {
                if (token === this.songToken) this.loadFallbackState();
            }
        }

        clearLyrics() {
            this.lyricLines = [];
            this.activeLyricIndex = -1;
            this.lyricsRenderKey = '';
            if (this.els.currentLyricText) this.els.currentLyricText.textContent = '纯音乐，请欣赏';
            this.els.lyricsList?.replaceChildren();
        }

        async loadDailyLyrics(songData, server, songId) {
            const token = ++this.lyricToken;
            this.clearLyrics();
            const rawLrc = await fetchSongLyrics(songData, server, songId);
            if (token !== this.lyricToken || this.together?.isConnected) return;

            const lines = parseLrc(rawLrc);
            if (lines.length > 0) {
                this.lyricLines = lines;
                this.renderLyricNodes(lines, true, `daily:${server}:${songId}:${lines.length}`);
                this.syncDailyLyricsByTime((this.audio?.currentTime || 0) * 1000);
                return;
            }
            const plain = rawLrc && !rawLrc.startsWith('{') ? rawLrc.slice(0, 300).trim() : '';
            if (this.els.currentLyricText) this.els.currentLyricText.textContent = plain || '纯音乐，请欣赏';
            if (this.els.lyricsList) {
                const p = document.createElement('p');
                p.className = 'bmp-lyric-item';
                p.textContent = plain || '纯音乐，请欣赏';
                this.els.lyricsList.replaceChildren(p);
            }
        }

        renderLyricNodes(lines, interactive, renderKey) {
            const listEl = this.els.lyricsList;
            if (!listEl) return;
            if (renderKey && renderKey === this.lyricsRenderKey) return;

            this.lyricsRenderKey = renderKey;
            this.activeLyricIndex = -1;
            const frag = document.createDocumentFragment();
            lines.forEach((line, idx) => {
                const node = document.createElement(interactive ? 'button' : 'p');
                if (interactive) {
                    node.type = 'button';
                    node.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.seekToMs(line.time);
                    });
                }
                node.className = 'bmp-lyric-item';
                node.dataset.lyricIndex = String(idx);
                node.textContent = line.text || '';
                frag.appendChild(node);
            });
            listEl.replaceChildren(frag);
        }

        setActiveLyric(lines, activeIndex, overrideText = '') {
            if (!lines?.length) return;
            const text = overrideText || (activeIndex >= 0 ? lines[activeIndex]?.text : lines[0]?.text) || '纯音乐，请欣赏';
            if (this.els.currentLyricText && this.els.currentLyricText.textContent !== text) {
                this.els.currentLyricText.textContent = text;
            }
            const listEl = this.els.lyricsList;
            if (!listEl || activeIndex === this.activeLyricIndex) return;

            if (this.activeLyricIndex >= 0) {
                const prev = listEl.children[this.activeLyricIndex];
                prev?.classList.remove('is-active');
                prev?.removeAttribute('aria-current');
            }
            this.activeLyricIndex = activeIndex;
            if (activeIndex >= 0) {
                const next = listEl.children[activeIndex];
                if (next) {
                    next.classList.add('is-active');
                    next.setAttribute('aria-current', 'true');
                    this.scrollActiveLyricIntoView();
                }
            }
        }

        scrollActiveLyricIntoView() {
            const listEl = this.els.lyricsList;
            if (!this.lyricsExpanded || !listEl || this.activeLyricIndex < 0) return;
            const activeEl = listEl.children[this.activeLyricIndex];
            if (!activeEl || listEl.clientHeight <= 0) return;
            const listRect = listEl.getBoundingClientRect();
            const itemRect = activeEl.getBoundingClientRect();
            const offset = listEl.scrollTop + (itemRect.top - listRect.top) - (listRect.height / 2 - itemRect.height / 2);
            listEl.scrollTop = Math.max(0, offset);
        }

        syncDailyLyricsByTime(currentMs) {
            if (this.together?.isConnected || !this.lyricLines.length) return;
            let active = -1;
            for (let i = 0; i < this.lyricLines.length; i++) {
                if (this.lyricLines[i].time <= currentMs + 120) active = i;
                else break;
            }
            this.setActiveLyric(this.lyricLines, active);
        }

        seekToMs(ms) {
            if (this.together?.isConnected || !this.audio?.src) return;
            const sec = Math.max(0, ms / 1000);
            if (!Number.isNaN(this.audio.duration) && this.audio.duration > 0) {
                this.audio.currentTime = Math.min(this.audio.duration, sec);
            } else {
                this.audio.currentTime = sec;
            }
            this.updateProgressUI();
        }

        renderSharedLyrics(lyrics, currentMs, currentLyric) {
            this.lyricLines = [];
            const currentText = currentLyric?.text?.trim() || '';
            if (lyrics?.available && lyrics.parsed?.length > 0) {
                const key = `together:${lyrics.parsed.length}:${lyrics.parsed[0]?.text || ''}`;
                this.renderLyricNodes(lyrics.parsed, false, key);
                let active = -1;
                const refTime = currentLyric?.time;
                for (let i = 0; i < lyrics.parsed.length; i++) {
                    if (refTime !== undefined && lyrics.parsed[i].time === refTime) active = i;
                    else if (refTime === undefined && lyrics.parsed[i].time <= currentMs) active = i;
                }
                this.setActiveLyric(lyrics.parsed, active, currentText || '纯音乐，请欣赏');
                return;
            }
            this.lyricsRenderKey = '';
            this.activeLyricIndex = -1;
            if (this.els.currentLyricText) this.els.currentLyricText.textContent = currentText || '纯音乐，请欣赏';
            if (this.els.lyricsList) {
                const p = document.createElement('p');
                p.className = 'bmp-lyric-item';
                p.textContent = lyrics?.raw ? lyrics.raw.slice(0, 300) : '纯音乐，请欣赏';
                this.els.lyricsList.replaceChildren(p);
            }
        }

        togglePlay() {
            if (this.isPlaying) this.pause();
            else this.play();
        }

        play() {
            if (this.together?.isConnected && this.together.isRoomStopped()) {
                this.notify('同步房当前暂未播放曲目');
                return;
            }
            if (!this.audio?.getAttribute('src') && !this.audio?.src) {
                if (this.together?.isConnected) {
                    this.notify('同步曲目暂未就绪或音频解析受限');
                }
                return;
            }
            window.dispatchEvent(new CustomEvent('blym:audio-play', { detail: { source: 'sidebar-music-panel' } }));
            this.audio.play().then(() => {
                this.isPlaying = true;
                if (!this.together?.isConnected) this.setSourceLabel('今日音乐 · 播放中');
                this.syncPlayStateUI();
                this.emitState();
            }).catch(() => {
                this.notify('音频加载受限或需要交互触发播放');
            });
        }

        pause() {
            this.audio?.pause();
            this.isPlaying = false;
            if (!this.together?.isConnected) this.setSourceLabel('今日音乐 · 推荐');
            this.syncPlayStateUI();
            this.emitState();
        }

        syncPlayStateUI() {
            this.els.root?.classList.toggle('is-playing', Boolean(this.isPlaying));
            const iconName = this.isPlaying ? 'pause' : 'play';
            this.setIcon(this.els.playIcon, iconName);
            this.setIcon(this.els.coverOverlayIcon, iconName);
            this.els.playBtn?.setAttribute('aria-label', this.isPlaying ? '暂停音乐' : '播放音乐');
        }

        toggleMute() {
            this.isMuted = !this.isMuted;
            this.audio.muted = this.isMuted;
            this.updateVolumeUI();
        }

        updateProgressUI() {
            const cur = this.audio?.currentTime || 0;
            this.syncDailyLyricsByTime(cur * 1000);
            const dur = this.audio?.duration;
            if (!dur || Number.isNaN(dur)) return;
            const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
            this.els.root?.style.setProperty('--bmp-progress', `${pct}%`);
            this.els.progressTrack?.setAttribute('aria-valuenow', String(Math.round(pct)));
            if (this.els.currentTime) this.els.currentTime.textContent = this.formatTime(cur);
        }

        updateDurationUI() {
            if (this.els.duration && this.audio?.duration && !Number.isNaN(this.audio.duration)) {
                this.els.duration.textContent = this.formatTime(this.audio.duration);
            }
        }

        updateVolumeUI() {
            const pct = Math.round((this.isMuted ? 0 : this.volume) * 100);
            this.els.root?.style.setProperty('--bmp-volume', `${pct}%`);
            this.els.volumeTrack?.setAttribute('aria-valuenow', String(pct));
            this.els.muteBtn?.setAttribute('aria-pressed', String(this.isMuted || this.volume === 0));
            if (this.els.volumePct) this.els.volumePct.textContent = `${pct}%`;

            let icon = 'volume-up';
            if (this.isMuted || this.volume === 0) icon = 'volume-mute';
            else if (this.volume < 0.5) icon = 'volume-down';
            this.setIcon(this.els.volumeIcon, icon);
        }

        loadSavedVolume() {
            try {
                const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
                if (raw !== null) {
                    const num = Number.parseFloat(raw);
                    if (!Number.isNaN(num)) this.volume = Math.max(0, Math.min(1, num));
                }
            } catch (_) {}
            this.audio.volume = this.volume;
            this.updateVolumeUI();
        }

        saveVolume() {
            try { localStorage.setItem(VOLUME_STORAGE_KEY, String(this.volume)); } catch (_) {}
        }

        formatTime(seconds) {
            if (!seconds || Number.isNaN(seconds)) return '0:00';
            const mins = Math.floor(seconds / 60);
            const secs = Math.floor(seconds % 60);
            return `${mins}:${String(secs).padStart(2, '0')}`;
        }

        async handleAudioError() {
            if (!this.audio?.getAttribute('src')) return;
            if (this.together?.isConnected) {
                if (this.isPlaying) {
                    this.notify('同步曲目音频加载失败');
                }
                this.together.programmaticPause(false);
                return;
            }
            const token = this.songToken;
            const nextProvider = (this.providerIndex ?? 0) + 1;
            if (this.currentSong && nextProvider < PARSE_PROVIDERS.length) {
                this.providerIndex = nextProvider;
                const resolved = await resolvePlayableSong(
                    this.currentMeta?.server || 'netease',
                    this.currentMeta?.songId,
                    nextProvider,
                    this.currentMeta?.url || ''
                );
                if (token !== this.songToken) return;
                if (resolved?.audioUrl) {
                    this.providerIndex = resolved.providerIndex ?? nextProvider;
                    this.audio.src = resolved.audioUrl;
                    this.audio.load();
                    return;
                }
            }
            if (this.isPlaying) {
                this.notify('音频加载失败，已尝试切换备用节点');
            }
            this.pause();
        }

        setIcon(target, iconName) {
            if (!target) return;
            if (window.Icon && typeof window.Icon.create === 'function') {
                target.replaceChildren(window.Icon.create(iconName));
            } else if (window.Icon && typeof window.Icon.get === 'function') {
                target.innerHTML = window.Icon.get(iconName);
            }
        }

        notify(msg) {
            if (typeof window.showToast === 'function') window.showToast(msg);
            else console.error(msg);
        }
    }

    function bootSidebarMusicPanel() {
        const audioEl = document.getElementById('musicAudio');
        const panelEl = document.getElementById('blogMusicPanel');
        if (!audioEl || !panelEl) return;

        let ctrl = window.__blymMusicPanelController;
        if (!ctrl || typeof ctrl.refreshBindings !== 'function') {
            ctrl = new BlogMusicController();
            window.__blymMusicPanelController = ctrl;
            window.blogMusicPanel = ctrl;
            window.listenTogether = ctrl.together;
        } else {
            window.blogMusicPanel = ctrl;
            window.listenTogether = ctrl.together;
            ctrl.refreshBindings();
        }
    }

    window.initBlymSidebarMusicPanel = bootSidebarMusicPanel;

    document.addEventListener('DOMContentLoaded', bootSidebarMusicPanel);
    document.addEventListener('astro:page-load', bootSidebarMusicPanel);
    document.addEventListener('blog:page-loaded', () => {
        if (window.Icon && typeof window.Icon.replace === 'function') window.Icon.replace();
        bootSidebarMusicPanel();
    });
    if (document.readyState === 'interactive' || document.readyState === 'complete') {
        bootSidebarMusicPanel();
    }
})();
