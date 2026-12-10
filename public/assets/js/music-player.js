/**
 * 全站悬浮每日推荐音乐 & 「一起听」播放器引擎
 * 复用 api.blym.top/music 每日歌曲接口、Meting 备用节点与 wss://163.blym.top 同步房
 */
(function () {
    'use strict';

    const DEFAULT_COVER = 'https://cdn.blym.top/img/icon.png';
    const MUSIC_API_ENDPOINTS = [
        'https://api.blym.top/music/index.php',
        'https://blym.top/api/music/index.php',
    ];
    const METING_PROVIDERS = [
        'https://api.blym.top/music/index.php?action=parse',
        'https://api.blym.top/meting/',
        'https://api.injahow.cn/meting/',
    ];
    const DAILY_MUSIC_CACHE_KEY = 'blym_daily_music_cache_v1';

    function getLocalDateString(date = new Date()) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    function readDailyMusicCache(dateStr) {
        try {
            const raw = localStorage.getItem(DAILY_MUSIC_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed?.date === dateStr && parsed?.song) {
                return parsed;
            }
        } catch (_) {}
        return null;
    }

    function writeDailyMusicCache(dateStr, song) {
        if (!song) return;
        try {
            localStorage.setItem(DAILY_MUSIC_CACHE_KEY, JSON.stringify({
                date: dateStr,
                song,
                savedAt: Date.now(),
            }));
        } catch (_) {}
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async function fetchTextWithTimeout(url, timeoutMs = 5000) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
        try {
            const response = await fetch(url, {
                cache: 'no-store',
                signal: controller?.signal,
            });
            if (!response.ok) {
                const err = new Error(`HTTP ${response.status}`);
                err.status = response.status;
                throw err;
            }
            return await response.text();
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function fetchJsonWithTimeout(url, timeoutMs = 5500) {
        const text = await fetchTextWithTimeout(url, timeoutMs);
        return JSON.parse(text);
    }

    function parseLrcText(lrcText) {
        if (!lrcText || typeof lrcText !== 'string') return [];
        const rows = lrcText.split(/\r?\n/);
        let offsetMs = 0;
        const offsetMatch = lrcText.match(/\[offset:(-?\d+)\]/i);
        if (offsetMatch) {
            offsetMs = Number.parseInt(offsetMatch[1], 10) || 0;
        }
        const parsed = [];
        const timeTagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
        for (const row of rows) {
            const timestamps = [];
            let match;
            timeTagRegex.lastIndex = 0;
            while ((match = timeTagRegex.exec(row)) !== null) {
                const minutes = Number.parseInt(match[1], 10);
                const seconds = Number.parseInt(match[2], 10);
                const fracRaw = match[3] || '0';
                let millis = 0;
                if (fracRaw.length === 1) millis = Number.parseInt(fracRaw, 10) * 100;
                else if (fracRaw.length === 2) millis = Number.parseInt(fracRaw, 10) * 10;
                else millis = Number.parseInt(fracRaw.slice(0, 3), 10);
                timestamps.push(Math.max(0, minutes * 60000 + seconds * 1000 + millis - offsetMs));
            }
            if (timestamps.length === 0) continue;
            const text = row.replace(timeTagRegex, '').replace(/\[[a-zA-Z]+:[^\]]*\]/g, '').trim();
            if (!text) continue;
            for (const time of timestamps) {
                parsed.push({ time, text });
            }
        }
        parsed.sort((a, b) => a.time - b.time);
        return parsed;
    }

    function resolveSafeMusicServer(server) {
        return (server === 'tencent' || server === 'bilibili') ? server : 'netease';
    }

    async function fetchLyricsText(songData, server, songId) {
        const inlineLrcText = typeof songData?.lrcText === 'string' ? songData.lrcText.trim() : '';
        if (inlineLrcText) return inlineLrcText;
        const lrcField = typeof songData?.lrc === 'string' ? songData.lrc.trim() : '';
        if (lrcField && /\[\d{1,3}:\d{2}/.test(lrcField)) return lrcField;
        const candidates = [];
        if (/^https?:\/\//i.test(lrcField)) candidates.push(lrcField);
        if (songId) {
            const safeServer = resolveSafeMusicServer(server);
            if (safeServer !== 'bilibili') {
                candidates.push(`https://api.injahow.cn/meting/?server=${encodeURIComponent(safeServer)}&type=lrc&id=${encodeURIComponent(songId)}`);
            }
        }
        for (const url of candidates) {
            try {
                const text = (await fetchTextWithTimeout(url, 4500)).trim();
                if (text && !text.startsWith('{') && !text.startsWith('<')) return text;
            } catch (_) {}
        }
        return '';
    }

    async function fetchParsedSong(server, songId, startIndex = 0, songUrl = '') {
        if (!songId && !songUrl) return null;
        const safeServer = resolveSafeMusicServer(server);
        let metadataFallback = null;
        for (let i = startIndex; i < METING_PROVIDERS.length; i++) {
            const provider = METING_PROVIDERS[i];
            if (safeServer === 'bilibili' && provider.includes('injahow.cn')) continue;
            const sep = provider.includes('?') ? '&' : '?';
            let requestUrl = '';
            if (songId) {
                requestUrl = `${provider}${sep}server=${encodeURIComponent(safeServer)}&type=song&id=${encodeURIComponent(songId)}`;
            } else if (provider.includes('action=parse') && songUrl) {
                requestUrl = `${provider}${sep}server=${encodeURIComponent(safeServer)}&url=${encodeURIComponent(songUrl)}`;
            } else {
                continue;
            }
            try {
                const payload = await fetchJsonWithTimeout(requestUrl, 6000);
                const list = Array.isArray(payload)
                    ? payload
                    : (Array.isArray(payload?.data) ? payload.data : (payload?.song ? [payload.song] : []));
                const songData = list[0];
                if (!songData) continue;
                const directUrl = songData.url || '';
                const resolvedId = payload?.songId || songId;
                const directTypeUrl = (provider.includes('action=parse') || provider.includes('api.blym.top/meting') || !resolvedId)
                    ? ''
                    : `${provider}${sep}server=${encodeURIComponent(safeServer)}&type=url&id=${encodeURIComponent(resolvedId)}`;
                if (directUrl) {
                    return {
                        songData,
                        audioUrl: directUrl,
                        providerIndex: i,
                        resolvedId,
                        resolvedServer: payload?.server || safeServer,
                    };
                }
                if (!metadataFallback && (songData.title || songData.name) && directTypeUrl) {
                    metadataFallback = { songData, audioUrl: directTypeUrl, providerIndex: i };
                }
            } catch (_) {}
        }
        return metadataFallback;
    }

    function emitMusicState(player, extra = {}) {
        if (!player) return;
        const detail = {
            title: (player.titleEl?.textContent || '').trim() || '每日音乐',
            artist: (player.artistEl?.textContent || '').trim() || '网易云音乐',
            cover: player.coverEl?.src || DEFAULT_COVER,
            isPlaying: Boolean(player.isPlaying),
            togetherConnected: Boolean(window.listenTogether?.isConnected),
            ...extra,
        };
        window.__blymMusicState = detail;
        try {
            window.dispatchEvent(new CustomEvent('blym:music-state', { detail }));
        } catch (_) {}
    }

    function applySongMetadata(player, songData, fallbackSong = null) {
        if (!player || !songData) return;
        if (player.titleEl) {
            player.titleEl.textContent = songData.title || songData.name || fallbackSong?.title || '未知歌曲';
        }
        let artistText = songData.author || songData.artist || '';
        if (Array.isArray(artistText)) artistText = artistText.join('/');
        if (player.artistEl) {
            player.artistEl.textContent = artistText || '未知艺术家';
        }
        if (player.coverEl) {
            player.coverEl.onerror = () => {
                if (player.coverEl && player.coverEl.src !== DEFAULT_COVER) {
                    player.coverEl.src = DEFAULT_COVER;
                }
            };
            player.coverEl.src = songData.pic || DEFAULT_COVER;
        }
        emitMusicState(player);
    }

    class MusicPlayer {
        constructor() {
            this.audio = document.getElementById('musicAudio');
            this.player = document.getElementById('musicPlayer');
            this.toggle = document.getElementById('musicToggle');
            this.playBtn = document.getElementById('musicPlayBtn');
            this.playIcon = document.getElementById('playIcon');
            this.coverTrigger = document.getElementById('musicCoverTrigger');
            this.coverPlayIcon = document.getElementById('coverPlayIcon');
            this.sourceLabelEl = document.getElementById('musicSourceLabel');
            this.volumeBtn = document.getElementById('musicVolumeBtn');
            this.volumeIcon = document.getElementById('volumeIcon');
            this.volumeSlider = document.getElementById('musicVolumeSlider');
            this.volumeFill = document.getElementById('musicVolumeFill');
            this.currentTimeEl = document.getElementById('musicCurrentTime');
            this.durationEl = document.getElementById('musicDuration');
            this.progressBar = document.querySelector('.music-progress-bar');
            this.progressFill = document.getElementById('musicProgressFill');
            this.coverEl = document.getElementById('musicCover');
            this.titleEl = document.getElementById('musicTitle');
            this.artistEl = document.getElementById('musicArtist');
            this.closeBtn = document.getElementById('musicCloseBtn');

            this.lyricsSection = document.getElementById('togetherLyricsSection');
            this.currentLyricText = document.getElementById('togetherCurrentLyricText');
            this.lyricsList = document.getElementById('togetherLyricsList');
            this.lyricsToggleBtn = document.getElementById('lyricsToggleBtn');

            this.isPlaying = false;
            this.isMuted = false;
            this.volume = 0.25;
            this.dailySong = null;
            this.currentSongId = null;
            this.currentServer = 'netease';
            this.lastToggleTime = 0;

            this.lyricLines = [];
            this.activeLyricIndex = -1;
            this.lyricsExpanded = true;
            this._lyricsRenderKey = '';
            this._lyricRequestToken = 0;
            this._songLoadToken = 0;

            if (!this.player || !this.audio) return;
            this.init();
        }

        async init() {
            this.bindEvents();
            this.syncLyricsDrawerState();
            this.loadVolume();
            if (window.Icon && typeof window.Icon.replace === 'function') {
                window.Icon.replace();
            }
            await this.loadDailyMusic();
        }

        bindEvents() {
            this.closeBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.closePlayer();
            });
            this.playBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.togglePlay();
            });
            this.coverTrigger?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.togglePlay();
            });
            this.lyricsToggleBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleLyrics();
            });
            this.volumeBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleMute();
            });

            if (this.progressBar) {
                let isDragging = false;
                const handleSeek = (clientX) => {
                    if (!this.audio || !this.audio.duration || Number.isNaN(this.audio.duration)) return;
                    const rect = this.progressBar.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const percent = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                    if (this.progressFill) this.progressFill.style.setProperty('--progress-pct', `${percent * 100}%`);
                    const time = percent * this.audio.duration;
                    if (this.currentTimeEl) this.currentTimeEl.textContent = this.formatTime(time);
                    return time;
                };
                const applySeekTime = (time) => {
                    if (time === undefined || Number.isNaN(time)) return;
                    this.audio.currentTime = time;
                    this.syncDailyLyricsByTime(time * 1000);
                };
                this.progressBar.addEventListener('mousedown', (e) => {
                    if (window.listenTogether?.isConnected) return;
                    isDragging = true;
                    applySeekTime(handleSeek(e.clientX));
                });
                document.addEventListener('mousemove', (e) => { if (isDragging) handleSeek(e.clientX); });
                document.addEventListener('mouseup', (e) => {
                    if (!isDragging) return;
                    isDragging = false;
                    applySeekTime(handleSeek(e.clientX));
                });
                this.progressBar.addEventListener('touchstart', (e) => {
                    if (window.listenTogether?.isConnected) return;
                    if (e.touches?.[0]) { isDragging = true; applySeekTime(handleSeek(e.touches[0].clientX)); }
                }, { passive: true });
                document.addEventListener('touchmove', (e) => {
                    if (isDragging && e.touches?.[0]) handleSeek(e.touches[0].clientX);
                }, { passive: true });
                document.addEventListener('touchend', (e) => {
                    if (!isDragging) return;
                    isDragging = false;
                    if (e.changedTouches?.[0]) applySeekTime(handleSeek(e.changedTouches[0].clientX));
                });
            }

            if (this.volumeSlider) {
                let isVolDragging = false;
                const handleVolumeSlide = (clientX) => {
                    const rect = this.volumeSlider.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const percent = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                    this.volume = percent;
                    this.isMuted = (this.volume === 0);
                    this.audio.muted = this.isMuted;
                    this.audio.volume = this.volume;
                    this.updateVolumeUI();
                    this.saveVolume();
                };
                this.volumeSlider.addEventListener('mousedown', (e) => {
                    isVolDragging = true;
                    handleVolumeSlide(e.clientX);
                });
                document.addEventListener('mousemove', (e) => { if (isVolDragging) handleVolumeSlide(e.clientX); });
                document.addEventListener('mouseup', () => { isVolDragging = false; });
                this.volumeSlider.addEventListener('click', (e) => handleVolumeSlide(e.clientX));
                this.volumeSlider.addEventListener('touchstart', (e) => {
                    if (e.touches?.[0]) { isVolDragging = true; handleVolumeSlide(e.touches[0].clientX); }
                }, { passive: true });
                document.addEventListener('touchmove', (e) => {
                    if (isVolDragging && e.touches?.[0]) handleVolumeSlide(e.touches[0].clientX);
                }, { passive: true });
                document.addEventListener('touchend', () => { isVolDragging = false; });
            }

            this.audio.addEventListener('timeupdate', () => this.updateProgress());
            this.audio.addEventListener('loadedmetadata', () => this.updateDuration());
            this.audio.addEventListener('ended', () => this.onMusicEnded());
            this.audio.addEventListener('error', () => this.handleError());

            window.addEventListener('blym:audio-play', (e) => {
                if (e?.detail?.source !== 'floating-music-player' && this.isPlaying) {
                    this.pause();
                }
            });

            document.addEventListener('keydown', (e) => this.handleKeyboard(e));
            document.addEventListener('click', (e) => this.handleOutsideClick(e));
        }

        setSourceLabel(label) {
            if (this.sourceLabelEl && label) this.sourceLabelEl.textContent = label;
        }

        syncLyricsDrawerState() {
            const expanded = Boolean(this.lyricsExpanded);
            this.lyricsList?.classList.toggle('expanded', expanded);
            if (this.lyricsToggleBtn) {
                this.lyricsToggleBtn.textContent = expanded ? '收起' : '展开';
                this.lyricsToggleBtn.setAttribute('aria-expanded', String(expanded));
            }
        }

        toggleLyrics() {
            this.lyricsExpanded = !this.lyricsExpanded;
            this.syncLyricsDrawerState();
            if (this.lyricsExpanded) this.scrollActiveLyricIntoView();
        }

        scrollActiveLyricIntoView() {
            if (!this.lyricsExpanded || !this.lyricsList || this.activeLyricIndex < 0) return;
            const activeEl = this.lyricsList.children[this.activeLyricIndex];
            if (!activeEl || this.lyricsList.clientHeight <= 0) return;
            const listRect = this.lyricsList.getBoundingClientRect();
            const activeRect = activeEl.getBoundingClientRect();
            const targetScroll = this.lyricsList.scrollTop + (activeRect.top - listRect.top) - (listRect.height / 2 - activeRect.height / 2);
            this.lyricsList.scrollTop = Math.max(0, targetScroll);
        }

        clearLyrics() {
            this.lyricLines = [];
            this.activeLyricIndex = -1;
            this._lyricsRenderKey = '';
            if (this.currentLyricText) this.currentLyricText.textContent = '纯音乐，请欣赏';
            this.lyricsList?.replaceChildren();
            this.lyricsSection?.classList.remove('visible');
        }

        async loadDailyLyrics(songData, server, songId) {
            const token = ++this._lyricRequestToken;
            this.clearLyrics();
            const rawLrc = await fetchLyricsText(songData, server, songId);
            if (token !== this._lyricRequestToken || window.listenTogether?.isConnected) return;
            const lines = parseLrcText(rawLrc);
            if (lines.length > 0) {
                this.lyricLines = lines;
                this.renderLyricLines(lines, { interactive: true, renderKey: `daily:${server}:${songId}:${lines.length}` });
                this.lyricsSection?.classList.add('visible');
                this.syncLyricsDrawerState();
                this.syncDailyLyricsByTime((this.audio?.currentTime || 0) * 1000);
                return;
            }
            const fallbackPlain = rawLrc && !rawLrc.startsWith('{') ? rawLrc.substring(0, 300).trim() : '';
            if (this.currentLyricText) this.currentLyricText.textContent = fallbackPlain || '纯音乐，请欣赏';
            if (this.lyricsList) {
                const p = document.createElement('p');
                p.className = 'lyric-line';
                p.textContent = fallbackPlain || '纯音乐，请欣赏';
                this.lyricsList.replaceChildren(p);
            }
            this.lyricsSection?.classList.add('visible');
            this.syncLyricsDrawerState();
        }

        renderLyricLines(lines, { interactive = false, renderKey = '' } = {}) {
            if (!this.lyricsList) return;
            if (!renderKey || renderKey !== this._lyricsRenderKey) {
                this._lyricsRenderKey = renderKey;
                this.activeLyricIndex = -1;
                const fragment = document.createDocumentFragment();
                lines.forEach((line, index) => {
                    const el = document.createElement(interactive ? 'button' : 'p');
                    if (interactive) {
                        el.type = 'button';
                        el.addEventListener('click', (e) => {
                            e.stopPropagation();
                            this.seekToLyricTime(line.time);
                        });
                    }
                    el.className = 'lyric-line';
                    el.dataset.lyricIndex = String(index);
                    el.textContent = line.text || '';
                    fragment.appendChild(el);
                });
                this.lyricsList.replaceChildren(fragment);
            }
        }

        setActiveLyricIndex(lines, activeIndex, overrideCurrentText = '') {
            if (!lines || !lines.length) return;
            const nextText = overrideCurrentText || (activeIndex >= 0 ? lines[activeIndex]?.text : lines[0]?.text) || '纯音乐，请欣赏';
            if (this.currentLyricText && this.currentLyricText.textContent !== nextText) {
                this.currentLyricText.textContent = nextText;
            }
            if (!this.lyricsList || activeIndex === this.activeLyricIndex) return;
            if (this.activeLyricIndex >= 0) {
                const prevEl = this.lyricsList.children[this.activeLyricIndex];
                prevEl?.classList.remove('active');
                prevEl?.removeAttribute('aria-current');
            }
            this.activeLyricIndex = activeIndex;
            if (activeIndex >= 0) {
                const activeEl = this.lyricsList.children[activeIndex];
                if (activeEl) {
                    activeEl.classList.add('active');
                    activeEl.setAttribute('aria-current', 'true');
                    this.scrollActiveLyricIntoView();
                }
            }
        }

        syncDailyLyricsByTime(currentMs) {
            if (window.listenTogether?.isConnected || !this.lyricLines.length) return;
            let activeIndex = -1;
            for (let i = 0; i < this.lyricLines.length; i++) {
                if (this.lyricLines[i].time <= currentMs + 120) activeIndex = i;
                else break;
            }
            this.setActiveLyricIndex(this.lyricLines, activeIndex);
        }

        seekToLyricTime(timeMs) {
            if (window.listenTogether?.isConnected || !this.audio?.src) return;
            const targetSec = Math.max(0, timeMs / 1000);
            if (!Number.isNaN(this.audio.duration) && this.audio.duration > 0) {
                this.audio.currentTime = Math.min(this.audio.duration, targetSec);
            } else {
                this.audio.currentTime = targetSec;
            }
            this.updateProgress();
        }

        setSharedLyrics(lyrics, currentMs, currentLyric) {
            this.lyricLines = [];
            this.lyricsSection?.classList.add('visible');
            const currentText = currentLyric?.text?.trim() || '';
            if (lyrics?.available && lyrics.parsed?.length > 0) {
                const key = `together:${lyrics.parsed.length}:${lyrics.parsed[0]?.text || ''}`;
                this.renderLyricLines(lyrics.parsed, { interactive: false, renderKey: key });
                let activeIndex = -1;
                const currentLyricTime = currentLyric?.time;
                for (let i = 0; i < lyrics.parsed.length; i++) {
                    if (currentLyricTime !== undefined && lyrics.parsed[i].time === currentLyricTime) activeIndex = i;
                    else if (currentLyricTime === undefined && lyrics.parsed[i].time <= currentMs) activeIndex = i;
                }
                this.setActiveLyricIndex(lyrics.parsed, activeIndex, currentText || '纯音乐，请欣赏');
                return;
            }
            this._lyricsRenderKey = '';
            this.activeLyricIndex = -1;
            if (this.currentLyricText) this.currentLyricText.textContent = currentText || '纯音乐，请欣赏';
            if (this.lyricsList) {
                const p = document.createElement('p');
                p.className = 'lyric-line';
                p.textContent = lyrics?.raw ? lyrics.raw.substring(0, 300) : '纯音乐，请欣赏';
                this.lyricsList.replaceChildren(p);
            }
        }

        async loadDailyMusic(date = null) {
            const targetDate = date || getLocalDateString();
            let data = null;
            for (let attempt = 0; attempt < MUSIC_API_ENDPOINTS.length; attempt++) {
                const baseEndpoint = MUSIC_API_ENDPOINTS[attempt];
                let apiUrl = `${baseEndpoint}?action=daily`;
                if (date) apiUrl += `&date=${encodeURIComponent(date)}`;
                try {
                    data = await fetchJsonWithTimeout(apiUrl, 6000);
                    if (data?.success && (data.song || data.songs?.length > 0)) break;
                } catch (error) {
                    if (attempt === 0 && (error?.status === 503 || error?.status === 502 || error?.status === 504)) {
                        await sleep(350);
                        try {
                            data = await fetchJsonWithTimeout(`${apiUrl}&_t=${Date.now()}`, 6000);
                            if (data?.success && (data.song || data.songs?.length > 0)) break;
                        } catch (_) {}
                    }
                }
            }

            try {
                const remoteSong = data?.success ? (data.song || data.songs?.[0] || null) : null;
                if (remoteSong) {
                    this.dailySong = remoteSong;
                    writeDailyMusicCache(targetDate, remoteSong);
                    await this.loadSong(remoteSong);
                    return;
                }
                const cached = readDailyMusicCache(targetDate);
                if (cached?.song) {
                    this.dailySong = cached.song;
                    await this.loadSong(cached.song);
                    return;
                }
                this.loadDefaultMusic();
            } catch (_) {
                this.loadDefaultMusic();
            }
        }

        extractSongMeta(song) {
            if (!song) return null;
            const url = (song.url || '').trim();
            let server = song.server || 'netease';
            let songId = song.songId || '';

            if (server === 'bilibili' || /bilibili\.com|b23\.tv|\bBV1[a-zA-Z0-9]{9,}\b|\bav\d+\b|\bau\d+\b/i.test(url)) {
                server = 'bilibili';
                if (!songId) {
                    const pageMatch = url.match(/(?:[?&#]p=|_p)(\d+)/i);
                    const page = pageMatch ? Math.max(1, Number.parseInt(pageMatch[1], 10) || 1) : 1;
                    const cleanUrl = url.replace(/_p\d+(?=$|[?&#])/i, '');
                    const mAu = cleanUrl.match(/(?:\/audio\/au|\bau)(\d+)/i);
                    const mBv = cleanUrl.match(/\b(BV1[a-zA-Z0-9]{9,})\b/);
                    const mAv = cleanUrl.match(/\bav(\d+)\b/i);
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
            if (song.server === 'tencent' || song.server === 'netease' || song.server === 'bilibili') {
                server = song.server;
            }
            return { server, songId, url };
        }

        async loadSong(song, providerStartIndex = 0) {
            const wasPlaying = this.isPlaying;
            const loadToken = ++this._songLoadToken;
            try {
                const meta = this.extractSongMeta(song);
                if (!meta || (!meta.songId && !/^https?:\/\//i.test(meta.url || ''))) {
                    this.showError('无效的音乐链接');
                    return;
                }
                this._currentSong = song;
                this._currentMeta = meta;
                this._providerIndex = providerStartIndex;

                const resolved = await fetchParsedSong(meta.server, meta.songId, providerStartIndex, meta.url);
                if (loadToken !== this._songLoadToken) return;

                const resolvedId = resolved?.resolvedId || meta.songId;
                const resolvedServer = resolved?.resolvedServer || meta.server;
                if (resolved?.songData) {
                    this._providerIndex = resolved.providerIndex ?? providerStartIndex;
                    this._currentMeta = { ...meta, songId: resolvedId, server: resolvedServer };
                    applySongMetadata(this, resolved.songData, song);
                    this.setSourceLabel('今日推荐');
                    if (!window.listenTogether?.isConnected) {
                        this.loadDailyLyrics(resolved.songData, resolvedServer, resolvedId);
                    }
                    if (resolved.audioUrl) {
                        this.audio.src = resolved.audioUrl;
                        this.currentSongId = resolvedId;
                        this.currentServer = resolvedServer;
                        this.audio.load();
                        if (wasPlaying) {
                            this.audio.addEventListener('loadedmetadata', () => {
                                if (loadToken !== this._songLoadToken) return;
                                this.audio.play().catch(() => {});
                            }, { once: true });
                        }
                    } else {
                        this.showError('无法获取音频链接');
                    }
                } else {
                    this.loadDefaultMusic();
                }
            } catch (_) {
                if (loadToken !== this._songLoadToken) return;
                this.loadDefaultMusic();
            }
        }

        loadDefaultMusic() {
            if (this.titleEl) this.titleEl.textContent = '每日精选音乐';
            if (this.artistEl) this.artistEl.textContent = '点击「一起听」开启同步频道';
            if (this.coverEl) this.coverEl.src = DEFAULT_COVER;
            this.clearLyrics();
        }

        togglePlayer() {
            if (!this.player) return;
            const now = Date.now();
            if (now - this.lastToggleTime < 200) return;
            this.lastToggleTime = now;
            if (this.player.classList.contains('active')) this.closePlayer();
            else this.openPlayer();
        }

        openPlayer() {
            if (!this.player) return;
            this.lastToggleTime = Date.now();
            this.player.classList.add('active');
            this.toggle?.setAttribute('aria-expanded', 'true');
            requestAnimationFrame(() => this.scrollActiveLyricIntoView());
        }

        closePlayer() {
            if (!this.player) return;
            this.player.classList.remove('active');
            this.toggle?.setAttribute('aria-expanded', 'false');
        }

        handleOutsideClick(e) {
            if (!this.player || !this.player.classList.contains('active')) return;
            if (this.player.classList.contains('music-player--docked')) return;
            if (Date.now() - this.lastToggleTime < 200) return;
            if (e.target && document.body && !document.body.contains(e.target)) return;
            const isClickInside =
                this.player.contains(e.target) ||
                e.target.closest?.('#musicPlayer') ||
                e.target.closest?.('#musicToggle') ||
                e.target.closest?.('[data-action="open-music-player"]') ||
                e.target.closest?.('.sidebar-music-card');
            if (!isClickInside) this.closePlayer();
        }

        togglePlay() {
            if (this.isPlaying) this.pause();
            else this.play();
        }

        play() {
            if (!this.audio.src) return;
            window.dispatchEvent(new CustomEvent('blym:audio-play', { detail: { source: 'floating-music-player' } }));
            this.audio.play().then(() => {
                this.isPlaying = true;
                this.updateIcon(this.playIcon, 'pause');
                this.updateIcon(this.coverPlayIcon, 'pause');
                this.playBtn?.setAttribute('aria-label', '暂停');
                this.player.classList.add('playing');
                this.toggle?.classList.add('playing', 'is-pulse');
                emitMusicState(this);
            }).catch(() => {
                this.showError('音频加载受限或需要交互触发播放');
            });
        }

        pause() {
            this.audio.pause();
            this.isPlaying = false;
            this.updateIcon(this.playIcon, 'play');
            this.updateIcon(this.coverPlayIcon, 'play');
            this.playBtn?.setAttribute('aria-label', '播放');
            this.player.classList.remove('playing');
            this.toggle?.classList.remove('playing', 'is-pulse');
            emitMusicState(this);
        }

        onMusicEnded() {
            this.pause();
        }

        toggleMute() {
            this.isMuted = !this.isMuted;
            this.audio.muted = this.isMuted;
            this.updateVolumeUI();
        }

        updateProgress() {
            const currentTimeSec = this.audio?.currentTime || 0;
            this.syncDailyLyricsByTime(currentTimeSec * 1000);
            if (!this.audio.duration || Number.isNaN(this.audio.duration)) return;
            const percent = (currentTimeSec / this.audio.duration) * 100;
            if (this.progressFill) this.progressFill.style.setProperty('--progress-pct', `${percent}%`);
            this.progressBar?.setAttribute('aria-valuenow', String(Math.round(percent)));
            if (this.currentTimeEl) this.currentTimeEl.textContent = this.formatTime(currentTimeSec);
        }

        updateDuration() {
            if (this.durationEl && !Number.isNaN(this.audio.duration)) {
                this.durationEl.textContent = this.formatTime(this.audio.duration);
            }
        }

        updateVolumeUI() {
            const displayPercent = this.isMuted ? 0 : this.volume * 100;
            if (this.volumeFill) this.volumeFill.style.setProperty('--volume-pct', `${displayPercent}%`);
            this.volumeSlider?.setAttribute('aria-valuenow', String(Math.round(displayPercent)));
            this.volumeBtn?.setAttribute('aria-pressed', String(this.isMuted || this.volume === 0));
            this.updateVolumeIcon();
        }

        updateVolumeIcon() {
            let iconName = 'volume-up';
            if (this.isMuted || this.volume === 0) iconName = 'volume-mute';
            else if (this.volume < 0.5) iconName = 'volume-down';
            this.updateIcon(this.volumeIcon, iconName);
        }

        formatTime(seconds) {
            if (Number.isNaN(seconds)) return '0:00';
            const mins = Math.floor(seconds / 60);
            const secs = Math.floor(seconds % 60);
            return `${mins}:${secs.toString().padStart(2, '0')}`;
        }

        loadVolume() {
            const savedVolume = localStorage.getItem('musicVolume');
            if (savedVolume !== null) {
                const parsed = parseFloat(savedVolume);
                if (!Number.isNaN(parsed)) this.volume = Math.max(0, Math.min(1, parsed));
            }
            this.audio.volume = this.volume;
            this.updateVolumeUI();
        }

        saveVolume() {
            try { localStorage.setItem('musicVolume', String(this.volume)); } catch (_) {}
        }

        handleKeyboard(e) {
            if (!this.player.classList.contains('active')) return;
            if (e.target.closest('input, textarea, select, button, a')) return;
            if (e.code === 'Space') {
                e.preventDefault();
                this.togglePlay();
            } else if (e.code === 'KeyM') {
                e.preventDefault();
                this.toggleMute();
            }
        }

        async handleError() {
            const errorToken = this._songLoadToken;
            const nextIndex = (this._providerIndex ?? 0) + 1;
            if (this._currentSong && nextIndex < METING_PROVIDERS.length) {
                this._providerIndex = nextIndex;
                const resolved = await fetchParsedSong(
                    this._currentMeta?.server || 'netease',
                    this._currentMeta?.songId,
                    nextIndex,
                    this._currentMeta?.url || ''
                );
                if (errorToken !== this._songLoadToken) return;
                if (resolved?.audioUrl) {
                    this._providerIndex = resolved.providerIndex ?? nextIndex;
                    this.audio.src = resolved.audioUrl;
                    this.audio.load();
                    return;
                }
            }
            if (this.isPlaying || this.player?.classList.contains('active')) {
                this.showError('音频加载失败，已尝试切换备用节点');
            }
            this.pause();
        }

        showError(message) {
            if (typeof window.showToast === 'function') window.showToast(message);
            else console.error(message);
        }

        updateIcon(element, iconName) {
            if (!element) return;
            if (window.Icon && typeof window.Icon.create === 'function') {
                element.replaceChildren(window.Icon.create(iconName));
            } else if (window.Icon && typeof window.Icon.get === 'function') {
                element.innerHTML = window.Icon.get(iconName);
            }
        }
    }

    class ListenTogether {
        constructor(musicPlayer) {
            this.musicPlayer = musicPlayer;
            this.toggle = document.getElementById('listenTogetherToggle');
            this.statusBar = document.getElementById('listenTogetherStatusBar');
            this.statusDot = document.getElementById('togetherStatusDot');
            this.statusText = document.getElementById('listenTogetherStatus');

            this.ws = null;
            this.isConnected = false;
            this.reconnectTimeout = null;
            this.wsUrl = 'wss://163.blym.top';
            this.lastData = null;
            this.progressBase = { currentTime: 0, timestamp: 0 };
            this.localProgressInterval = null;
            this.currentSongId = null;
            this.userInteracted = false;
            this.userPaused = false;
            this.isManualDisconnect = false;
            this.lastClickTime = 0;

            if (!this.musicPlayer?.audio) return;
            this.setupAudioEvents();
        }

        setupAudioEvents() {
            this.musicPlayer.audio.addEventListener('ended', () => {
                this.userInteracted = false;
                this.userPaused = false;
            });
            this.musicPlayer.audio.addEventListener('play', () => {
                if (this.isConnected) { this.userInteracted = true; this.userPaused = false; }
            });
            this.musicPlayer.audio.addEventListener('pause', () => {
                if (this.isConnected) { this.userInteracted = true; this.userPaused = true; this.syncProgressImmediate(); }
            });
        }

        syncProgressImmediate() {
            const progress = this.lastData?.playing?.progress;
            if (!progress || !this.musicPlayer.audio.src) return;
            const elapsed = Date.now() - this.progressBase.timestamp;
            this.musicPlayer.audio.currentTime = ((progress.currentTime || 0) + elapsed) / 1000;
        }

        handleClick() {
            const now = Date.now();
            if (now - this.lastClickTime < 300) return;
            this.lastClickTime = now;
            if (this.isConnected) this.disconnect();
            else this.connect();
        }

        async loadSong(song) {
            if (!song || (!song.id && !song.songId)) return;
            const songId = song.id || song.songId;
            const server = song.server || 'netease';
            try {
                const resolved = await fetchParsedSong(server, songId);
                if (resolved?.songData && resolved.audioUrl) {
                    this.musicPlayer.audio.src = resolved.audioUrl;
                    this.currentSongId = songId;
                    applySongMetadata(this.musicPlayer, resolved.songData, song);
                    this.musicPlayer.audio.addEventListener('loadedmetadata', () => {
                        const serverMs = this.lastData?.playing?.progress?.currentTime;
                        if (serverMs) this.musicPlayer.audio.currentTime = serverMs / 1000;
                        if (this.lastData?.playing?.isPlaying || this.musicPlayer.isPlaying) this.musicPlayer.play();
                    }, { once: true });
                }
            } catch (_) {}
        }

        connect() {
            this.isManualDisconnect = false;
            if (this.reconnectTimeout) { clearTimeout(this.reconnectTimeout); this.reconnectTimeout = null; }
            if (this.toggle) { this.toggle.classList.add('connecting'); this.toggle.classList.remove('connected'); }
            this.statusBar?.classList.add('visible');
            this.updateStatus('connecting', '连接中...');

            try {
                this.ws = new WebSocket(this.wsUrl);
            } catch (_) {
                this.toggle?.classList.remove('connecting', 'connected');
                this.updateStatus('error', '连接失败');
                this.scheduleReconnect();
                return;
            }

            this.ws.onopen = () => {
                this.isConnected = true;
                if (this.toggle) {
                    this.toggle.classList.remove('connecting');
                    this.toggle.classList.add('connected');
                    this.toggle.setAttribute('aria-pressed', 'true');
                }
                this.musicPlayer.toggle?.classList.add('connected');
                this.updateStatus('connected', '已连接 · 实时同步中');
                this.musicPlayer.setSourceLabel('一起听 · 实时同步');
                emitMusicState(this.musicPlayer, { togetherConnected: true });
                this.musicPlayer.lyricsSection?.classList.add('visible');
                this.musicPlayer.progressBar?.classList.add('disabled');
                window.showToast?.('已成功连接一起听服务');
                this.ws.send(JSON.stringify({ type: 'get' }));
                this.startLocalProgress();
            };

            this.ws.onmessage = (event) => {
                try {
                    const msg = JSON.parse(event.data);
                    if (msg.type === 'update' && msg.data) {
                        this.lastData = msg.data;
                        this.progressBase = { currentTime: msg.data.playing?.progress?.currentTime || 0, timestamp: Date.now() };
                        this.updateUI(msg.data);
                    }
                } catch (_) {}
            };

            this.ws.onclose = () => {
                if (this.isManualDisconnect) return;
                this.isConnected = false;
                this.toggle?.classList.remove('connecting', 'connected');
                this.toggle?.setAttribute('aria-pressed', 'false');
                this.musicPlayer.toggle?.classList.remove('connected');
                this.updateStatus('error', '连接已断开');
                this.scheduleReconnect();
            };

            this.ws.onerror = () => {
                if (this.isManualDisconnect) return;
                this.toggle?.classList.remove('connecting', 'connected');
                this.updateStatus('error', '连接服务器失败');
                try { this.ws?.close(); } catch (_) {}
            };
        }

        updateUI(data) {
            if (!data?.playing) return;
            const { song, progress, lyrics, currentLyric } = data.playing;
            if (song?.id && song.id !== this.currentSongId) this.loadSong(song);
            if (progress && this.musicPlayer.audio.src) {
                const elapsed = Date.now() - this.progressBase.timestamp;
                const serverProgress = (progress.currentTime || 0) + elapsed;
                const localProgress = this.musicPlayer.audio.currentTime * 1000;
                const isUserPlaying = this.userInteracted && !this.userPaused;
                if (!isUserPlaying || Math.abs(serverProgress - localProgress) >= 3000) {
                    this.musicPlayer.audio.currentTime = serverProgress / 1000;
                }
            }
            const currentMs = (progress?.currentTime || 0) + (Date.now() - this.progressBase.timestamp);
            this.musicPlayer.setSharedLyrics(lyrics, currentMs, currentLyric);
        }

        startLocalProgress() {
            if (this.localProgressInterval) clearInterval(this.localProgressInterval);
            this.localProgressInterval = setInterval(() => {
                if (!this.lastData?.playing) return;
                const { progress, isPlaying, lyrics, currentLyric } = this.lastData.playing;
                if (progress && this.musicPlayer.audio.src) {
                    const elapsed = Date.now() - this.progressBase.timestamp;
                    const serverProgress = (progress.currentTime || 0) + elapsed;
                    const isUserPlaying = this.userInteracted && !this.userPaused;
                    if (!isUserPlaying || Math.abs(serverProgress - this.musicPlayer.audio.currentTime * 1000) >= 3000) {
                        this.musicPlayer.audio.currentTime = serverProgress / 1000;
                    }
                }
                if (!isPlaying) return;
                const currentMs = (progress?.currentTime || 0) + (Date.now() - this.progressBase.timestamp);
                if (lyrics?.parsed?.length > 0) this.musicPlayer.setSharedLyrics(lyrics, currentMs, currentLyric);
            }, 500);
        }

        scheduleReconnect() {
            if (this.isManualDisconnect) return;
            if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = setTimeout(() => {
                if (!this.isConnected && !this.isManualDisconnect && this.musicPlayer.isPlaying) this.connect();
            }, 3000);
        }

        updateStatus(state, text) {
            if (this.statusDot) this.statusDot.className = `together-status-dot ${state}`;
            if (this.statusText) this.statusText.textContent = text;
        }

        disconnect() {
            this.isManualDisconnect = true;
            if (this.reconnectTimeout) { clearTimeout(this.reconnectTimeout); this.reconnectTimeout = null; }
            if (this.localProgressInterval) { clearInterval(this.localProgressInterval); this.localProgressInterval = null; }
            if (this.ws) { try { this.ws.close(); } catch (_) {} this.ws = null; }
            this.isConnected = false;
            this.currentSongId = null;
            this.userInteracted = false;
            this.userPaused = false;
            if (this.toggle) {
                this.toggle.classList.remove('connecting', 'connected');
                this.toggle.setAttribute('aria-pressed', 'false');
            }
            this.musicPlayer.toggle?.classList.remove('connected');
            this.musicPlayer.progressBar?.classList.remove('disabled');
            this.statusBar?.classList.remove('visible');
            this.updateStatus('', '一起听：未连接');
            this.musicPlayer.setSourceLabel('今日推荐');
            emitMusicState(this.musicPlayer, { togetherConnected: false });
            if (this.musicPlayer?.dailySong) {
                this.musicPlayer.loadSong(this.musicPlayer.dailySong);
            }
        }
    }

    function bootFloatingMusicPlayer() {
        const playerEl = document.getElementById('musicPlayer');
        const toggleBtn = document.getElementById('musicToggle');
        if (!playerEl || !toggleBtn || playerEl.dataset.mpBooted === '1') return;
        playerEl.dataset.mpBooted = '1';

        const player = new MusicPlayer();
        const together = new ListenTogether(player);
        window.musicPlayer = player;
        window.listenTogether = together;

        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            player.togglePlayer();
        });

        const togetherBtn = document.getElementById('listenTogetherToggle');
        togetherBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            together.handleClick();
        });

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && together.isConnected && together.ws?.readyState !== WebSocket.OPEN) {
                together.connect();
            }
        });
    }

    window.initBlymFloatingMusicPlayer = bootFloatingMusicPlayer;

    document.addEventListener('DOMContentLoaded', bootFloatingMusicPlayer);
    document.addEventListener('astro:page-load', bootFloatingMusicPlayer);
    document.addEventListener('blog:page-loaded', () => {
        if (window.Icon && typeof window.Icon.replace === 'function') window.Icon.replace();
        bootFloatingMusicPlayer();
    });
    if (document.readyState === 'interactive' || document.readyState === 'complete') {
        bootFloatingMusicPlayer();
    }
})();

