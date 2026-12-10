/**
 * 静态镜像站跨源动态桥接引擎 (Static Mirror Bridge)
 * 安全引入主站样式并无状态接入 https://blog.blym.top 动态 API（阅读/点赞/评论/修订/日历/天气/站点探测）
 * 路径: blog/assets/js/mirror-bridge.js
 */
(function () {
    'use strict';

    const DEFAULT_API_BASE = 'https://blog.blym.top';
    const THEME_KEY = 'blym_blog_theme';
    const THEMES = ['system', 'light', 'dark'];
    const PREF_STORAGE_KEY = 'blym_user_preferences';
    const defaultUserPrefs = {
        pagination: 'infinite',
        smooth_scroll: true,
        reading_font_size: 'normal'
    };

    let crossOriginTokenMap = Object.create(null);
    let searchIndexCache = null;
    let currentCalYear = new Date().getFullYear();
    let currentCalMonth = new Date().getMonth() + 1;
    let currentActiveAudio = null;
    let currentUserPreferences = Object.assign({}, defaultUserPrefs);
    let infiniteObserver = null;
    let isLoadingMorePosts = false;

    function getMeta(name, fallback = '') {
        const el = document.querySelector(`meta[name="${name}"]`);
        const val = el ? (el.getAttribute('content') || '').trim() : '';
        return val || fallback;
    }

    function getApiBase() {
        return getMeta('blym-api-base', DEFAULT_API_BASE).replace(/\/+$/, '');
    }

    function svgHtml(name, extraClass = '') {
        if (window.Icon && typeof window.Icon.get === 'function') {
            return window.Icon.get(name, extraClass);
        }
        return '';
    }

    function setButtonIcon(el, iconName, text, extraClass = '') {
        if (!el) return;
        el.textContent = '';
        const iconSpan = document.createElement('span');
        iconSpan.className = 'inline-icon-slot';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.innerHTML = svgHtml(iconName, extraClass);
        el.appendChild(iconSpan);
        if (text) {
            el.appendChild(document.createTextNode(' ' + text));
        }
    }

    function escHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escAttr(str) {
        return escHtml(str);
    }

    function safeHttpUrl(raw) {
        const val = String(raw || '').trim();
        if (!val) return '';
        if (val.startsWith('/') && !val.startsWith('//')) return val;
        try {
            const u = new URL(val, window.location.origin);
            if (u.protocol === 'http:' || u.protocol === 'https:') {
                return u.href;
            }
        } catch (_) {}
        return '';
    }

    function showToast(message, duration = 2600) {
        let toast = document.getElementById('siteToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'siteToast';
            toast.className = 'toast-msg';
            document.body.appendChild(toast);
        }
        toast.textContent = String(message || '');
        toast.classList.add('show');
        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => {
            toast.classList.remove('show');
        }, duration);
    }
    window.showToast = showToast;

    function getSavedTheme() {
        try {
            return localStorage.getItem(THEME_KEY) || 'system';
        } catch (_) {
            return 'system';
        }
    }

    function getEffectiveThemeMode(theme) {
        const t = theme || getSavedTheme();
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        return t === 'system' ? (prefersDark ? 'dark' : 'light') : (t === 'dark' ? 'dark' : 'light');
    }

    function syncEmbedCommentTheme(targetFrame, forcedTheme) {
        const frame = targetFrame || document.getElementById('commentsEmbedFrame');
        if (!frame || !frame.contentWindow) return;
        const themeMode = forcedTheme === 'dark' || forcedTheme === 'light'
            ? forcedTheme
            : getEffectiveThemeMode();
        try {
            frame.contentWindow.postMessage(
                { type: 'blym_embed_theme', theme: themeMode },
                getApiBase()
            );
        } catch (_) {}
    }

    function applyTheme(theme, clickEvent) {
        const root = document.documentElement;
        const effective = getEffectiveThemeMode(theme);

        const updateDom = () => {
            if (effective === 'dark') {
                root.setAttribute('data-theme', 'dark');
            } else {
                root.removeAttribute('data-theme');
            }
            document.querySelectorAll('[data-theme-trigger-icon]').forEach((icon) => {
                const matched = icon.getAttribute('data-theme-trigger-icon') === theme;
                icon.hidden = !matched;
            });
        };

        if (clickEvent && document.startViewTransition) {
            const x = clickEvent.clientX;
            const y = clickEvent.clientY;
            const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
            const transition = document.startViewTransition(updateDom);
            transition.ready.then(() => {
                document.documentElement.animate(
                    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`] },
                    { duration: 360, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' }
                );
            }).catch(() => {});
        } else {
            updateDom();
        }

        try {
            localStorage.setItem(THEME_KEY, theme);
        } catch (_) {}

        syncEmbedCommentTheme(null, effective);
    }

    window.toggleThemeNext = function (e) {
        const cur = getSavedTheme();
        const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
        applyTheme(next, e);
    };

    function initThemeWatcher() {
        applyTheme(getSavedTheme(), null);
        if (window._mirrorThemeWatched) return;
        window._mirrorThemeWatched = true;
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
                if (getSavedTheme() === 'system') applyTheme('system', null);
            });
        }
    }

    function normalizePath(pathname) {
        let p = String(pathname || '/').replace(/\/+$/, '') || '/';
        p = p.replace(/\.html$/i, '') || '/';
        if (p === '/index') return '/';
        return p;
    }

    function initNavAndDock() {
        const currentPath = normalizePath(window.location.pathname);
        const container = document.getElementById('navLinksContainer');
        const glider = document.getElementById('navGlider');

        document.querySelectorAll('.nav-links .nav-link').forEach((link) => {
            try {
                const linkPath = normalizePath(new URL(link.href, window.location.origin).pathname);
                const active = (currentPath === '/' && linkPath === '/') || (linkPath !== '/' && currentPath.startsWith(linkPath));
                link.classList.toggle('active', active);
            } catch (_) {}
        });

        document.querySelectorAll('.mobile-bottom-dock a.dock-item').forEach((link) => {
            try {
                const u = new URL(link.href, window.location.origin);
                if (u.origin !== window.location.origin) return;
                const linkPath = normalizePath(u.pathname);
                const active = (currentPath === '/' && linkPath === '/') || (linkPath !== '/' && currentPath.startsWith(linkPath));
                link.classList.toggle('active', active);
            } catch (_) {}
        });

        if (container && glider) {
            const moveTo = (el) => {
                if (!el) return;
                glider.style.width = el.offsetWidth + 'px';
                glider.style.transform = `translateX(${el.offsetLeft}px)`;
                glider.style.opacity = '1';
            };
            const reset = () => {
                const active = container.querySelector('.nav-link.active');
                if (active) moveTo(active);
                else glider.style.opacity = '0';
            };
            if (container.dataset.gliderBound !== '1') {
                container.dataset.gliderBound = '1';
                container.querySelectorAll('.nav-link').forEach((l) => l.addEventListener('mouseenter', () => moveTo(l)));
                container.addEventListener('mouseleave', reset);
                if (window.ResizeObserver) new ResizeObserver(reset).observe(container);
            }
            requestAnimationFrame(reset);
        }
    }

    function initScrollChrome() {
        const backToTopBtn = document.getElementById('backToTopBtn');
        const progressRing = document.getElementById('progressRingCircle');
        const siteHeader = document.getElementById('site-header');
        const progressBar = document.getElementById('readingProgressBar');
        const capsule = document.getElementById('readingBgmFloatingCapsule');
        const circumference = 2 * Math.PI * 15;

        const onScroll = () => {
            const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
            const docHeight = document.documentElement.scrollHeight - window.innerHeight;
            const ratio = docHeight > 0 ? Math.min(1, Math.max(0, scrollTop / docHeight)) : 0;

            if (progressBar && !progressBar.classList.contains('loading')) {
                progressBar.style.width = (ratio * 100).toFixed(2) + '%';
            }
            if (backToTopBtn) {
                backToTopBtn.classList.toggle('visible', scrollTop > 280);
            }
            if (progressRing) {
                progressRing.style.strokeDashoffset = String(circumference - ratio * circumference);
            }
            if (siteHeader) {
                siteHeader.classList.toggle('scrolled', scrollTop > 20);
            }
            if (capsule && !capsule.classList.contains('playing')) {
                capsule.style.display = scrollTop > 320 ? 'flex' : 'none';
            }
        };

        if (!window._mirrorScrollBound) {
            window._mirrorScrollBound = true;
            window.addEventListener('scroll', onScroll, { passive: true });
        }
        onScroll();
    }

    function initScrollReveal() {
        const els = document.querySelectorAll('.post-card, .side-card, .prev-next-card, .category-card');
        if (!('IntersectionObserver' in window)) {
            els.forEach((el) => el.classList.add('revealed'));
            return;
        }
        const obs = new IntersectionObserver((entries, observer) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('revealed');
                    observer.unobserve(entry.target);
                }
            });
        }, { rootMargin: '0px 0px -30px 0px', threshold: 0.05 });

        els.forEach((el, idx) => {
            el.classList.add('reveal-item');
            el.style.setProperty('--card-index', String(idx % 10));
            obs.observe(el);
        });
    }

    function initCollapsibleSidebar() {
        document.querySelectorAll('.side-card-collapsible .side-card-toggle').forEach((btn) => {
            const card = btn.closest('.side-card-collapsible');
            if (!card) return;
            btn.setAttribute('aria-expanded', card.classList.contains('is-expanded') ? 'true' : 'false');
        });
    }

    async function probeDomainSwitchers(force = false) {
        const items = document.querySelectorAll('.domain-switcher-item[data-domain-url]');
        if (!items.length) return;

        const currentHost = (window.location.hostname || '').toLowerCase();
        const mobileHint = document.querySelector('#sidebarDomainSwitcher .side-card-mobile-hint');
        if (mobileHint && currentHost) {
            mobileHint.textContent = currentHost;
        }

        const btnSvg = document.querySelector('#domainProbeRefreshBtn svg');
        if (btnSvg && force) btnSvg.classList.add('icon-spin');

        const tasks = Array.from(items).map(async (item) => {
            const rawUrl = item.getAttribute('data-domain-url') || '';
            const dotEl = item.querySelector('.domain-status-dot');
            const latEl = item.querySelector('.domain-latency');
            if (!rawUrl || !latEl) return;

            try {
                const targetHost = new URL(rawUrl).hostname.toLowerCase();
                item.classList.toggle('active', targetHost === currentHost);
            } catch (_) {}

            if (!force && item.getAttribute('data-probed') === '1') return;
            item.setAttribute('data-probed', '1');

            const isCurrent = item.classList.contains('active');
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3500);
            const t0 = performance.now();

            try {
                await fetch(`${rawUrl.replace(/\/+$/, '')}/favicon.ico?_t=${Date.now()}`, {
                    method: 'HEAD',
                    mode: 'no-cors',
                    cache: 'no-store',
                    signal: controller.signal
                });
                clearTimeout(timer);
                const ms = Math.max(1, Math.round(performance.now() - t0));
                if (dotEl) {
                    dotEl.classList.remove('slow', 'offline');
                    if (ms > 1200) dotEl.classList.add('slow');
                }
                latEl.textContent = isCurrent ? `当前 · ${ms}ms` : `${ms}ms`;
            } catch (_) {
                clearTimeout(timer);
                if (dotEl) {
                    dotEl.classList.remove('slow');
                    dotEl.classList.add('offline');
                }
                latEl.textContent = isCurrent ? '当前 · 超时' : '超时';
            }
        });

        await Promise.allSettled(tasks);
        if (btnSvg && force) setTimeout(() => btnSvg.classList.remove('icon-spin'), 300);
    }

    function mapWeatherCodeToSvg(codeDay) {
        const code = String(codeDay ?? '').trim();
        if (['0', '2', '38'].includes(code)) return 'sun';
        if (['1', '3'].includes(code)) return 'moon-stars';
        if (['4', '5', '7'].includes(code)) return 'cloud-sun';
        if (['6', '8'].includes(code)) return 'cloud-moon';
        if (code === '9') return 'cloud-overcast';
        if (code === '10') return 'cloud-rain';
        if (code === '11') return 'cloud-lightning';
        if (code === '12') return 'cloud-lightning-hail';
        if (code === '13') return 'cloud-drizzle';
        if (['14', '15', '16', '17', '18'].includes(code)) return 'cloud-heavy-rain';
        if (['19', '20'].includes(code)) return 'cloud-sleet';
        if (['21', '22', '23', '24', '25'].includes(code)) return 'cloud-snow';
        if (['26', '27', '28', '29', '30', '31'].includes(code)) return 'cloud-fog';
        if (['32', '33'].includes(code)) return 'wind';
        if (['34', '35', '36'].includes(code)) return 'tornado';
        return 'cloud';
    }

    function formatWeatherWind(dir, scale) {
        const d = String(dir || '').trim();
        const s = String(scale ?? '').trim();
        const dirLabel = d ? (d.includes('风') ? d : `${d}风`) : '';
        if (!s) return dirLabel || '--';
        const scaleLabel = (s.includes('级') || s.includes('风')) ? s : `${s}级`;
        return dirLabel ? `${dirLabel} ${scaleLabel}` : scaleLabel;
    }

    async function fetchSidebarWeather(force = false) {
        const locEl = document.getElementById('wxLocationName');
        const tempEl = document.getElementById('wxTempVal');
        const condEl = document.getElementById('wxConditionText');
        const humEl = document.getElementById('wxHumidity');
        const windEl = document.getElementById('wxWind');
        const rangeEl = document.getElementById('wxRange');
        const iconBox = document.getElementById('wxIconBox');
        const alertBar = document.getElementById('wxAlertBar');
        const alertText = document.getElementById('wxAlertText');
        const jieQiBadge = document.getElementById('wxJieQiBadge');
        const hintEl = document.getElementById('wxMobileHint');
        const refreshSvg = document.querySelector('#sidebarWeatherRefreshBtn svg');
        if (!locEl && !tempEl) return;

        if (refreshSvg && force) refreshSvg.classList.add('icon-spin');
        const cacheKey = 'blym_weather_cache_v2';
        let weatherData = null;

        if (!force) {
            try {
                sessionStorage.removeItem('blym_blog_weather_v1');
                const raw = sessionStorage.getItem(cacheKey);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && (Date.now() - parsed.ts < 600000)) {
                        weatherData = parsed.data;
                    }
                }
            } catch (_) {}
        }

        try {
            if (!weatherData) {
                const reqUrl = force
                    ? `https://api.blym.top/weather/?_t=${Date.now()}`
                    : 'https://api.blym.top/weather/';
                const res = await fetch(reqUrl, { cache: 'no-store' });
                if (!res.ok) throw new Error('Weather API failed');
                const json = await res.json();
                if (!json || !json.success || !json.weather) throw new Error('Invalid weather payload');
                weatherData = json.weather;
                try {
                    sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: weatherData }));
                } catch (_) {}
            }

            const locName = (weatherData.location && weatherData.location.name) || '衡阳';
            const now = weatherData.now && typeof weatherData.now === 'object' ? weatherData.now : null;
            const today = Array.isArray(weatherData.daily) && weatherData.daily.length > 0 ? weatherData.daily[0] : null;
            const alarms = Array.isArray(weatherData.alarm) ? weatherData.alarm : [];
            const jieQi = String(weatherData.jieQi || '').trim();

            if (locEl) {
                locEl.textContent = locName;
                if (weatherData.location && weatherData.location.path) {
                    locEl.title = weatherData.location.path;
                }
            }

            if (jieQiBadge) {
                if (jieQi) {
                    jieQiBadge.textContent = jieQi;
                    jieQiBadge.hidden = false;
                } else {
                    jieQiBadge.hidden = true;
                }
            }

            if (alertBar && alertText) {
                if (alarms.length > 0 && alarms[0] && alarms[0].title) {
                    alertText.textContent = alarms[0].title;
                    alertBar.title = alarms[0].description || alarms[0].title;
                    alertBar.hidden = false;
                } else {
                    alertBar.hidden = true;
                }
            }

            if (today || now) {
                const hasNowTemp = now && now.temperature !== null && now.temperature !== undefined && Number.isFinite(Number(now.temperature));
                const mainTemp = hasNowTemp ? String(now.temperature) : (today?.high ?? '--');
                const baseCond = (today && today.textDay) || '晴朗';
                const hasFeelst = now && now.feelst !== null && now.feelst !== undefined && Number.isFinite(Number(now.feelst));
                const humVal = (now && now.humidity !== null && now.humidity !== undefined && Number.isFinite(Number(now.humidity)))
                    ? String(now.humidity)
                    : (today && today.humidity && today.humidity !== '0' ? String(today.humidity) : '');
                const windDir = (now && now.windDirection) || (today && today.windDirection) || '';
                const windScale = (now && now.windScale) || (today && today.windScale) || '';

                if (tempEl) tempEl.textContent = `${mainTemp}°`;
                if (condEl) condEl.textContent = hasFeelst ? `${baseCond} · 体感 ${now.feelst}°` : baseCond;
                if (humEl) humEl.textContent = humVal !== '' ? `${humVal}%` : '--';
                if (windEl) windEl.textContent = formatWeatherWind(windDir, windScale);
                if (rangeEl && today) rangeEl.textContent = `${today.low ?? '-'}~${today.high ?? '-'}°`;
                if (hintEl) hintEl.textContent = `${locName} · ${mainTemp}° ${baseCond}`;
                window.__blymWeatherSummary = `${locName} · ${mainTemp}°`;
                window.dispatchEvent(new CustomEvent('blym:weather-updated', { detail: { locName, temp: mainTemp, cond: baseCond } }));
                if (iconBox && today) {
                    iconBox.innerHTML = svgHtml(mapWeatherCodeToSvg(today.codeDay)) || iconBox.innerHTML;
                }
            }
        } catch (_) {
            if (locEl && locEl.textContent === '定位中...') locEl.textContent = '衡阳';
            if (condEl && condEl.textContent.includes('正在获取')) condEl.textContent = '天气服务暂不可用';
        } finally {
            if (refreshSvg) setTimeout(() => refreshSvg.classList.remove('icon-spin'), 300);
        }
    }

    function fetchSidebarHitokoto() {
        const textEl = document.getElementById('sidebarQuoteText');
        const authorEl = document.getElementById('sidebarQuoteAuthor');
        const refreshBtn = document.getElementById('sidebarHitokotoRefreshBtn');
        if (!textEl || !authorEl) return;

        const icon = refreshBtn ? refreshBtn.querySelector('svg, .blog-icon') : null;
        if (icon) icon.classList.add('icon-spin');
        textEl.style.opacity = '0.35';
        authorEl.style.opacity = '0.35';

        const categories = ['h', 'i', 'j'];
        const randomCat = categories[Math.floor(Math.random() * categories.length)];
        fetch(`https://v1.hitokoto.cn/?c=${randomCat}`)
            .then((r) => {
                if (!r.ok) throw new Error('Hitokoto error');
                return r.json();
            })
            .then((data) => {
                if (data && data.hitokoto) {
                    const content = data.hitokoto.trim();
                    const author = data.from_who ? `— ${data.from_who}` : (data.from ? `— ${data.from}` : '— 原创');
                    const source = (data.from && data.from_who && data.from !== data.from_who) ? `《${data.from}》` : '';
                    textEl.textContent = `“${content}”`;
                    authorEl.textContent = `${author} ${source}`.trim();
                }
            })
            .catch(() => {
                textEl.textContent = '“保持清醒，保持温度，在代码与文字间构建宁静的花园。”';
                authorEl.textContent = '— 白鹿原嚒';
            })
            .finally(() => {
                textEl.style.opacity = '1';
                authorEl.style.opacity = '1';
                if (icon) setTimeout(() => icon.classList.remove('icon-spin'), 400);
            });
    }

    function copyTextFallback(text, okMessage) {
        const value = String(text || '');
        if (!value) return;
        const msg = okMessage || '已复制到剪贴板';
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(value).then(() => showToast(msg)).catch(() => {
                legacyCopy(value, msg);
            });
            return;
        }
        legacyCopy(value, msg);
    }

    function legacyCopy(value, msg) {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
            showToast(msg);
        } catch (_) {
            showToast('复制失败，请手动复制');
        }
        document.body.removeChild(ta);
    }

    function copySidebarHitokoto() {
        const textEl = document.getElementById('sidebarQuoteText');
        const authorEl = document.getElementById('sidebarQuoteAuthor');
        if (!textEl) return;
        const full = `${textEl.textContent} ${authorEl ? authorEl.textContent : ''}`.trim();
        copyTextFallback(full, '一言已复制到剪贴板');
    }

    function renderCalendarGrid(data) {
        const yearMonthEl = document.getElementById('calYearMonthText');
        const ganzhiEl = document.getElementById('calGanzhiText');
        const gridEl = document.getElementById('calGridContainer');
        const bannerDay = document.getElementById('calTodayDay');
        const bannerWeek = document.getElementById('calTodayWeekday');
        const bannerLunar = document.getElementById('calTodayLunar');
        const bannerSub = document.getElementById('calTodaySub');
        const mobileHint = document.getElementById('calMobileHint');
        if (!gridEl) return;

        if (yearMonthEl && data.title) yearMonthEl.textContent = data.title;
        if (ganzhiEl && data.ganZhi) ganzhiEl.textContent = data.ganZhi;

        const days = Array.isArray(data.days) ? data.days : [];
        const todayCell = days.find((d) => d.isToday);
        if (todayCell) {
            const wkNames = { 1: '星期一', 2: '星期二', 3: '星期三', 4: '星期四', 5: '星期五', 6: '星期六', 7: '星期日' };
            if (bannerDay) bannerDay.textContent = String(todayCell.day || '');
            if (bannerWeek) bannerWeek.textContent = wkNames[todayCell.dayOfWeek] || '';
            if (bannerLunar) bannerLunar.textContent = `农历 ${todayCell.fullLunar || todayCell.shortDisplay || ''}`;
            if (bannerSub && data.ganZhi) bannerSub.textContent = String(data.ganZhi);
            if (mobileHint) mobileHint.textContent = `农历 ${todayCell.shortDisplay || ''}`;
        }

        gridEl.textContent = '';
        days.forEach((d) => {
            const cell = document.createElement('div');
            cell.className = 'cal-cell'
                + (d.isToday ? ' today' : '')
                + (!d.isCurrentMonth ? ' other-month' : '')
                + (d.dayOfWeek >= 6 ? ' weekend' : '');
            cell.title = `${d.solarDate || ''} ${d.fullLunar || ''}${d.festival ? ' · ' + d.festival : ''}`.trim();

            if (d.isRest || d.isWork) {
                const tag = document.createElement('span');
                tag.className = d.isRest ? 'cal-tag-rest' : 'cal-tag-work';
                tag.textContent = d.isRest ? '休' : '班';
                cell.appendChild(tag);
            }

            const solarSpan = document.createElement('span');
            solarSpan.className = 'cal-solar-num';
            solarSpan.textContent = String(d.day ?? '');
            cell.appendChild(solarSpan);

            const lunarSpan = document.createElement('span');
            lunarSpan.className = 'cal-lunar-txt' + (d.festival ? ' fest' : '');
            lunarSpan.textContent = String(d.shortDisplay || '');
            cell.appendChild(lunarSpan);

            gridEl.appendChild(cell);
        });
    }

    async function loadCalendarMonth(year, month) {
        const gridEl = document.getElementById('calGridContainer');
        if (!gridEl) return;
        try {
            const res = await fetch(`${getApiBase()}/api/calendar.php?year=${year}&month=${month}`);
            if (!res.ok) return;
            const json = await res.json();
            if (json && json.success && json.data) {
                renderCalendarGrid(json.data);
            }
        } catch (_) {}
    }

    function switchCalendarMonth(delta) {
        if (delta === 0) {
            const now = new Date();
            currentCalYear = now.getFullYear();
            currentCalMonth = now.getMonth() + 1;
        } else {
            currentCalMonth += delta;
            if (currentCalMonth > 12) {
                currentCalMonth = 1;
                currentCalYear++;
            } else if (currentCalMonth < 1) {
                currentCalMonth = 12;
                currentCalYear--;
            }
        }
        loadCalendarMonth(currentCalYear, currentCalMonth);
    }

    function initDualWingDrawers() {
        const inlineSidebarEl = document.querySelector('.main-content-layout #leftFuncDrawer');
        document.body.classList.toggle('has-inline-left-sidebar', Boolean(inlineSidebarEl));

        const leftDrawer = document.getElementById('leftFuncDrawer');
        const rightDrawer = document.getElementById('rightInfoDrawer');
        const backdrop = document.getElementById('sideDrawerBackdrop');
        const leftTrigger = document.getElementById('leftFuncDrawerTrigger');
        const rightTrigger = document.getElementById('rightInfoDrawerTrigger');
        const mqMobile = window.matchMedia('(max-width: 991px)');
        const LEFT_TAB_KEY = 'blym_left_tab';
        const RIGHT_TAB_KEY = 'blym_right_tab';
        let activeSide = null;
        let lastOpener = null;

        const inertTargets = () => [
            document.querySelector('header.site-header'),
            document.querySelector('main.layout-container'),
            document.querySelector('nav.mobile-bottom-dock'),
            document.querySelector('footer.site-footer'),
            document.getElementById('leftFuncCapsule'),
            document.getElementById('rightInfoCapsule'),
        ].filter(Boolean);

        function setBackgroundInert(flag) {
            inertTargets().forEach((node) => {
                try { node.inert = flag; } catch (_) {}
            });
        }

        function undockMusicPlayer() {
            const player = document.getElementById('musicPlayer');
            const audio = document.getElementById('musicAudio');
            if (!player || !player.classList.contains('music-player--docked')) return;
            player.classList.remove('music-player--docked', 'active');
            if (audio && audio.parentNode) {
                audio.parentNode.insertBefore(player, audio);
            } else {
                document.body.appendChild(player);
            }
        }

        function dockMusicPlayerIntoDrawer() {
            const player = document.getElementById('musicPlayer');
            const mount = document.getElementById('mobileMusicDrawerMount');
            if (!player || !mount) return;
            if (mount.firstElementChild !== player) {
                mount.appendChild(player);
            }
            player.classList.add('music-player--docked', 'active');
        }

        function selectLeftTab(tabKey) {
            const safeTab = ['profile', 'music', 'weather', 'calendar'].includes(tabKey) ? tabKey : 'profile';
            if (!leftDrawer) return;
            leftDrawer.setAttribute('data-active-tab', safeTab);
            leftDrawer.querySelectorAll('[data-left-tab-btn]').forEach((btn) => {
                const isSel = btn.getAttribute('data-left-tab-btn') === safeTab;
                btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
                btn.setAttribute('tabindex', isSel ? '0' : '-1');
            });
            leftDrawer.querySelectorAll('[data-left-panel]').forEach((panel) => {
                panel.hidden = panel.getAttribute('data-left-panel') !== safeTab;
            });
            try { sessionStorage.setItem(LEFT_TAB_KEY, safeTab); } catch (_) {}

            const inDrawerMode = leftDrawer.classList.contains('is-drawer-mode');
            if (inDrawerMode && safeTab === 'music') {
                dockMusicPlayerIntoDrawer();
            } else if (!inDrawerMode) {
                undockMusicPlayer();
            }
        }

        function selectRightTab(tabKey) {
            if (!rightDrawer) return;
            const tocBtn = document.getElementById('rightTabBtnToc');
            const hasToc = tocBtn && !tocBtn.hidden;
            const safeTab = (['updates', 'stats', 'toc'].includes(tabKey) && (tabKey !== 'toc' || hasToc)) ? tabKey : 'updates';
            rightDrawer.setAttribute('data-active-tab', safeTab);
            rightDrawer.querySelectorAll('[data-right-tab-btn]').forEach((btn) => {
                const isSel = btn.getAttribute('data-right-tab-btn') === safeTab;
                btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
                btn.setAttribute('tabindex', isSel ? '0' : '-1');
            });
            rightDrawer.querySelectorAll('[data-right-panel]').forEach((panel) => {
                panel.hidden = panel.getAttribute('data-right-panel') !== safeTab;
            });
            try { sessionStorage.setItem(RIGHT_TAB_KEY, safeTab); } catch (_) {}
        }

        function syncDrawerResponsiveMode() {
            if (!leftDrawer) return;
            const drawerOnly = leftDrawer.getAttribute('data-drawer-only') === '1';
            const shouldBeDrawer = drawerOnly || mqMobile.matches;
            leftDrawer.classList.toggle('is-drawer-mode', shouldBeDrawer);
            if (!shouldBeDrawer) {
                leftDrawer.classList.remove('is-open');
                leftDrawer.hidden = false;
                leftDrawer.removeAttribute('role');
                leftDrawer.removeAttribute('aria-modal');
                undockMusicPlayer();
                if (activeSide === 'left') {
                    activeSide = null;
                    if (backdrop) { backdrop.classList.remove('is-open'); backdrop.hidden = true; }
                    setBackgroundInert(false);
                }
            } else if (!leftDrawer.classList.contains('is-open')) {
                leftDrawer.hidden = true;
                selectLeftTab(leftDrawer.getAttribute('data-active-tab') || 'profile');
            }
        }

        function syncRightDrawerToc() {
            const tocBtn = document.getElementById('rightTabBtnToc');
            const tocBody = document.getElementById('rightDrawerTocBody');
            if (!tocBtn || !tocBody) return;
            const sourceList = document.querySelector('.toc-sidebar .toc-nav-list');
            const links = sourceList ? sourceList.querySelectorAll('a.toc-link') : [];
            if (!links.length) {
                tocBtn.hidden = true;
                tocBody.innerHTML = '<p class="drawer-empty-hint">本文暂无章节目录</p>';
                return;
            }
            const cloneList = sourceList.cloneNode(true);
            cloneList.querySelectorAll('[data-toc-link]').forEach((a) => a.removeAttribute('data-toc-link'));
            tocBody.innerHTML = '';
            tocBody.appendChild(cloneList);
            tocBtn.hidden = false;
        }

        function syncMusicSummaryCard(state) {
            const data = state || window.__blymMusicState;
            if (!data) return;
            const card = document.getElementById('sidebarMusicCard');
            const titleEl = document.getElementById('sidebarMusicTitle');
            const artistEl = document.getElementById('sidebarMusicArtist');
            const coverEl = document.getElementById('sidebarMusicCover');
            const badgeEl = document.getElementById('sidebarMusicBadge');
            const playIconSlot = document.getElementById('sidebarMusicPlayIcon');
            const quickBtn = document.getElementById('leftMusicQuickBtn');
            const metaEl = document.getElementById('leftCapsuleMeta');

            if (titleEl) titleEl.textContent = data.title || '每日推荐音乐';
            if (artistEl) artistEl.textContent = data.artist || '网易云音乐';
            if (coverEl && data.cover) coverEl.src = data.cover;
            if (badgeEl) badgeEl.textContent = data.togetherConnected ? '一起听同步' : (data.isPlaying ? '播放中' : '每日推荐');
            if (card) card.classList.toggle('is-playing', Boolean(data.isPlaying));
            if (quickBtn) quickBtn.classList.toggle('is-playing', Boolean(data.isPlaying));
            if (playIconSlot) {
                playIconSlot.innerHTML = svgHtml(data.isPlaying ? 'pause' : 'play');
            }
            if (metaEl) {
                if (data.isPlaying && data.title) {
                    metaEl.textContent = data.title;
                } else if (window.__blymWeatherSummary) {
                    metaEl.textContent = window.__blymWeatherSummary;
                }
            }
        }

        function closeSideDrawers(restoreFocus = true) {
            if (!activeSide) return;
            activeSide = null;
            if (leftDrawer) {
                leftDrawer.classList.remove('is-open');
                if (leftDrawer.classList.contains('is-drawer-mode')) {
                    setTimeout(() => {
                        if (!leftDrawer.classList.contains('is-open') && leftDrawer.classList.contains('is-drawer-mode')) {
                            leftDrawer.hidden = true;
                            undockMusicPlayer();
                        }
                    }, 260);
                }
                leftDrawer.removeAttribute('aria-modal');
            }
            if (rightDrawer) {
                rightDrawer.classList.remove('is-open');
                rightDrawer.removeAttribute('aria-modal');
                setTimeout(() => {
                    if (!rightDrawer.classList.contains('is-open')) rightDrawer.hidden = true;
                }, 260);
            }
            if (backdrop) {
                backdrop.classList.remove('is-open');
                setTimeout(() => {
                    if (!activeSide) backdrop.hidden = true;
                }, 220);
            }
            leftTrigger?.setAttribute('aria-expanded', 'false');
            rightTrigger?.setAttribute('aria-expanded', 'false');
            setBackgroundInert(false);
            if (restoreFocus && lastOpener && typeof lastOpener.focus === 'function') {
                lastOpener.focus();
            }
        }

        function openLeftDrawer(targetTab = '', openerEl = null) {
            if (!leftDrawer) return;
            if (!leftDrawer.classList.contains('is-drawer-mode')) {
                if (targetTab === 'music') {
                    window.musicPlayer?.openPlayer?.();
                } else {
                    leftDrawer.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
                return;
            }
            if (activeSide === 'right') closeSideDrawers(false);
            lastOpener = openerEl || leftTrigger;
            const remembered = (() => { try { return sessionStorage.getItem(LEFT_TAB_KEY); } catch (_) { return ''; } })();
            const nextTab = targetTab || remembered || 'profile';
            leftDrawer.hidden = false;
            leftDrawer.setAttribute('role', 'dialog');
            leftDrawer.setAttribute('aria-modal', 'true');
            selectLeftTab(nextTab);
            if (backdrop) {
                backdrop.hidden = false;
                requestAnimationFrame(() => backdrop.classList.add('is-open'));
            }
            requestAnimationFrame(() => leftDrawer.classList.add('is-open'));
            leftTrigger?.setAttribute('aria-expanded', 'true');
            setBackgroundInert(true);
            activeSide = 'left';
            document.getElementById('leftDrawerCloseBtn')?.focus({ preventScroll: true });
        }

        function openRightDrawer(targetTab = '', openerEl = null) {
            if (!rightDrawer) return;
            if (activeSide === 'left') closeSideDrawers(false);
            lastOpener = openerEl || rightTrigger;
            const remembered = (() => { try { return sessionStorage.getItem(RIGHT_TAB_KEY); } catch (_) { return ''; } })();
            const nextTab = targetTab || remembered || 'updates';
            rightDrawer.hidden = false;
            rightDrawer.setAttribute('role', 'dialog');
            rightDrawer.setAttribute('aria-modal', 'true');
            selectRightTab(nextTab);
            if (backdrop) {
                backdrop.hidden = false;
                requestAnimationFrame(() => backdrop.classList.add('is-open'));
            }
            requestAnimationFrame(() => rightDrawer.classList.add('is-open'));
            rightTrigger?.setAttribute('aria-expanded', 'true');
            setBackgroundInert(true);
            activeSide = 'right';
            document.getElementById('rightDrawerCloseBtn')?.focus({ preventScroll: true });
        }

        window.openBlogLeftDrawer = openLeftDrawer;
        window.openBlogRightDrawer = openRightDrawer;
        window.closeBlogSideDrawers = closeSideDrawers;

        syncDrawerResponsiveMode();
        syncRightDrawerToc();
        syncMusicSummaryCard(window.__blymMusicState);

        if (document.body.dataset.wingDrawersBound !== '1') {
            document.body.dataset.wingDrawersBound = '1';

            mqMobile.addEventListener('change', syncDrawerResponsiveMode);
            backdrop?.addEventListener('click', () => closeSideDrawers(true));
            window.addEventListener('blym:music-state', (e) => syncMusicSummaryCard(e.detail));
            window.addEventListener('blym:weather-updated', (e) => {
                const metaEl = document.getElementById('leftCapsuleMeta');
                if (metaEl && !window.__blymMusicState?.isPlaying && e.detail) {
                    metaEl.textContent = `${e.detail.locName || '本地'} · ${e.detail.temp ?? '--'}°`;
                }
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && activeSide) {
                    e.preventDefault();
                    closeSideDrawers(true);
                }
            });

            document.addEventListener('click', (e) => {
                const leftTabBtn = e.target.closest('[data-left-tab-btn]');
                if (leftTabBtn) {
                    selectLeftTab(leftTabBtn.getAttribute('data-left-tab-btn') || 'profile');
                    return;
                }
                const rightTabBtn = e.target.closest('[data-right-tab-btn]');
                if (rightTabBtn) {
                    selectRightTab(rightTabBtn.getAttribute('data-right-tab-btn') || 'updates');
                    return;
                }
                const tocAnchor = e.target.closest('#rightDrawerTocBody a.toc-link');
                if (tocAnchor) {
                    closeSideDrawers(false);
                }
            });

            document.querySelectorAll('.drawer-tablist').forEach((tablist) => {
                tablist.addEventListener('keydown', (e) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
                    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]')).filter((t) => !t.hidden);
                    const idx = tabs.indexOf(document.activeElement);
                    if (idx === -1 || !tabs.length) return;
                    e.preventDefault();
                    let nextIdx = idx;
                    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
                    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
                    else if (e.key === 'Home') nextIdx = 0;
                    else if (e.key === 'End') nextIdx = tabs.length - 1;
                    const nextTab = tabs[nextIdx];
                    nextTab.focus();
                    nextTab.click();
                });
            });

            [
                { el: leftDrawer, dir: -1 },
                { el: rightDrawer, dir: 1 },
            ].forEach(({ el, dir }) => {
                if (!el) return;
                let startX = 0;
                let startY = 0;
                el.addEventListener('touchstart', (e) => {
                    if (!e.touches || !e.touches[0]) return;
                    startX = e.touches[0].clientX;
                    startY = e.touches[0].clientY;
                }, { passive: true });
                el.addEventListener('touchend', (e) => {
                    if (!e.changedTouches || !e.changedTouches[0] || !el.classList.contains('is-open')) return;
                    const dx = e.changedTouches[0].clientX - startX;
                    const dy = Math.abs(e.changedTouches[0].clientY - startY);
                    if (Math.abs(dx) > 64 && Math.abs(dx) > dy * 1.4 && (dir < 0 ? dx < -64 : dx > 64)) {
                        closeSideDrawers(true);
                    }
                }, { passive: true });
            });
        }
    }

    async function initDiffBellNotification() {
        const wrap = document.getElementById('newPostNotification');
        const bellBtn = document.getElementById('diffBellBtn') || document.getElementById('rightInfoDrawerTrigger');
        const badgeEl = document.getElementById('diffBellBadge');
        const panel = document.getElementById('diffPanel');
        const listEl = document.getElementById('diffPanelList');
        const closeBtn = document.getElementById('diffPanelCloseBtn');
        if (!wrap || !bellBtn || !panel || !listEl) return;

        let markAllBtn = document.getElementById('diffMarkAllReadBtn');
        if (!markAllBtn) {
            const headerActions = panel.querySelector('.diff-panel-header-actions') || panel.querySelector('.diff-panel-header');
            if (headerActions) {
                markAllBtn = document.createElement('button');
                markAllBtn.type = 'button';
                markAllBtn.id = 'diffMarkAllReadBtn';
                markAllBtn.className = 'diff-mark-read-btn';
                markAllBtn.title = '将全部近期更新标记为已读';
                markAllBtn.textContent = '一键已读';
                if (closeBtn && closeBtn.parentNode === headerActions) {
                    headerActions.insertBefore(markAllBtn, closeBtn);
                } else {
                    headerActions.appendChild(markAllBtn);
                }
            }
        }

        const SEEN_TS_KEY = 'blym_seen_rev_ts';
        const SEEN_IDS_KEY = 'blym_seen_rev_ids';

        const parseRevTs = (item) => {
            const raw = String(item?.created_at || item?.updated_at || '').trim();
            if (!raw) return 0;
            const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
            const parsed = Date.parse(normalized);
            return Number.isFinite(parsed) ? parsed : (Date.parse(raw) || 0);
        };

        const getRevKey = (item) => {
            const slug = String(item?.slug || '').trim();
            const idPart = String(item?.id || item?.revision_id || parseRevTs(item) || '');
            return `${slug}:${idPart}`;
        };

        const loadSeenIds = () => {
            try {
                const raw = localStorage.getItem(SEEN_IDS_KEY);
                const arr = raw ? JSON.parse(raw) : [];
                return new Set(Array.isArray(arr) ? arr.map(String) : []);
            } catch (_) {
                return new Set();
            }
        };

        const saveSeenIds = (set) => {
            try {
                const sliced = Array.from(set).slice(-80);
                localStorage.setItem(SEEN_IDS_KEY, JSON.stringify(sliced));
            } catch (_) {}
        };

        if (bellBtn && bellBtn.id === 'diffBellBtn' && bellBtn.dataset.bound !== '1') {
            bellBtn.dataset.bound = '1';
            bellBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                panel.classList.toggle('open');
            });
            if (closeBtn) {
                closeBtn.addEventListener('click', () => panel.classList.remove('open'));
            }
            document.addEventListener('click', (e) => {
                if (!wrap.contains(e.target)) panel.classList.remove('open');
            });
        }

        try {
            const res = await fetch(`${getApiBase()}/api/revisions.php?action=list`);
            if (!res.ok) return;
            const data = await res.json();
            if (!data || !data.success) return;

            const revs = Array.isArray(data.recent_revisions) ? data.recent_revisions : [];
            const posts = Array.isArray(data.posts) ? data.posts : [];
            const items = (revs.length ? revs : posts).slice(0, 12);
            if (!items.length) return;

            wrap.hidden = false;

            const syncReadUi = () => {
                const seenTs = Number(localStorage.getItem(SEEN_TS_KEY) || '0');
                const seenIds = loadSeenIds();
                let unseenCount = 0;

                items.forEach((item) => {
                    const t = parseRevTs(item);
                    const key = getRevKey(item);
                    if (t > seenTs && !seenIds.has(key)) {
                        unseenCount++;
                    }
                });

                if (badgeEl) {
                    if (unseenCount > 0) {
                        badgeEl.textContent = String(Math.min(99, unseenCount));
                        badgeEl.hidden = false;
                        badgeEl.style.display = '';
                    } else {
                        badgeEl.textContent = '0';
                        badgeEl.hidden = true;
                        badgeEl.style.display = 'none';
                    }
                }

                if (markAllBtn) {
                    const labelEl = markAllBtn.querySelector('span');
                    if (unseenCount > 0) {
                        markAllBtn.disabled = false;
                        markAllBtn.classList.remove('is-done');
                        if (labelEl) labelEl.textContent = '一键已读';
                        else markAllBtn.textContent = '一键已读';
                    } else {
                        markAllBtn.disabled = true;
                        markAllBtn.classList.add('is-done');
                        if (labelEl) labelEl.textContent = '已全部已读';
                        else markAllBtn.textContent = '已全部已读';
                    }
                }

                listEl.querySelectorAll('.diff-panel-item').forEach((row) => {
                    const key = row.getAttribute('data-rev-key') || '';
                    const rowTs = Number(row.getAttribute('data-rev-ts') || '0');
                    const isUnread = rowTs > seenTs && !seenIds.has(key);
                    row.classList.toggle('is-unread', isUnread);
                    const dot = row.querySelector('.diff-unread-dot');
                    if (dot) dot.hidden = !isUnread;
                });
            };

            listEl.textContent = '';
            items.slice(0, 8).forEach((item) => {
                const a = document.createElement('a');
                const slug = encodeURIComponent(item.slug || '');
                const revTs = parseRevTs(item);
                const revKey = getRevKey(item);
                a.href = `/posts/${slug}?diff=1#revision-history`;
                a.className = 'diff-panel-item';
                a.setAttribute('data-rev-key', revKey);
                a.setAttribute('data-rev-ts', String(revTs));

                const titleRow = document.createElement('div');
                titleRow.className = 'diff-panel-item-title-row';
                const dotSpan = document.createElement('span');
                dotSpan.className = 'diff-unread-dot';
                dotSpan.setAttribute('aria-hidden', 'true');
                dotSpan.hidden = true;
                const titleDiv = document.createElement('div');
                titleDiv.className = 'diff-panel-item-title';
                titleDiv.textContent = item.title || item.slug || '内容更新';
                titleRow.appendChild(dotSpan);
                titleRow.appendChild(titleDiv);
                a.appendChild(titleRow);

                const metaDiv = document.createElement('div');
                metaDiv.className = 'diff-panel-item-meta';
                const msgSpan = document.createElement('span');
                msgSpan.textContent = item.commit_message || '内容已更新';
                const timeEl = document.createElement('time');
                timeEl.textContent = String(item.created_at || item.updated_at || '').slice(0, 10);
                metaDiv.appendChild(msgSpan);
                metaDiv.appendChild(timeEl);
                a.appendChild(metaDiv);

                a.addEventListener('click', () => {
                    const seenIds = loadSeenIds();
                    seenIds.add(revKey);
                    saveSeenIds(seenIds);
                    syncReadUi();
                });

                listEl.appendChild(a);
            });

            if (markAllBtn && markAllBtn.dataset.bound !== '1') {
                markAllBtn.dataset.bound = '1';
                markAllBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const maxTs = items.reduce((acc, it) => Math.max(acc, parseRevTs(it)), 0);
                    const nextWatermark = Math.max(Date.now(), maxTs) + 1000;
                    try {
                        localStorage.setItem(SEEN_TS_KEY, String(nextWatermark));
                        const seenIds = loadSeenIds();
                        items.forEach((it) => seenIds.add(getRevKey(it)));
                        saveSeenIds(seenIds);
                    } catch (_) {}
                    syncReadUi();
                    showToast('已将全部更新提醒标记为已读', 2200);
                });
            }

            syncReadUi();
        } catch (_) {}
    }

    async function ensureCrossOriginToken(slug) {
        const cleanSlug = String(slug || '').trim();
        if (!cleanSlug) return '';
        const nowSec = Math.floor(Date.now() / 1000);
        const cached = crossOriginTokenMap[cleanSlug];
        if (cached && cached.expiresAt - 60 > nowSec) {
            return cached.token;
        }
        try {
            const url = `${getApiBase()}/api/comments.php?action=token&slug=${encodeURIComponent(cleanSlug)}`;
            const res = await fetch(url);
            if (!res.ok) return '';
            const data = await res.json();
            if (data && data.success && data.cross_origin_token) {
                crossOriginTokenMap[cleanSlug] = {
                    token: data.cross_origin_token,
                    expiresAt: Number(data.token_expires_at || (nowSec + 3500))
                };
                return data.cross_origin_token;
            }
        } catch (_) {}
        return '';
    }

    function getCurrentPostContext() {
        const article = document.querySelector('article[data-post-slug]');
        const commentsSection = document.getElementById('comments');
        const slug = (article && article.getAttribute('data-post-slug'))
            || (commentsSection && commentsSection.getAttribute('data-post-slug'))
            || '';
        const postId = parseInt(
            (article && article.getAttribute('data-post-id'))
            || (commentsSection && commentsSection.getAttribute('data-post-id'))
            || '0',
            10
        );
        return { slug: String(slug).trim(), postId };
    }

    function applyLikeButtonState(likeBtn, liked) {
        if (!likeBtn) return;
        likeBtn.classList.toggle('liked', Boolean(liked));
        if (liked) {
            likeBtn.setAttribute('title', '您已点赞');
            const icon = likeBtn.querySelector('svg');
            if (icon) icon.style.color = '#e11d48';
            likeBtn.style.background = 'rgba(238, 135, 139, 0.15)';
            likeBtn.style.borderColor = 'var(--color-coral)';
        }
    }

    async function syncLivePostStats() {
        const { slug, postId } = getCurrentPostContext();
        if (!slug && !postId) return;

        const viewEl = document.getElementById('postViewCount');
        const likeEl = document.getElementById('postLikeCount');
        const likeBtn = document.getElementById('postLikeBtn');
        const syncKey = slug || String(postId || '');
        const articleEl = document.querySelector('article[data-post-id], article[data-post-slug], #post-container');
        if (articleEl && articleEl.dataset.statsSyncedFor === syncKey) return;
        if (articleEl) articleEl.dataset.statsSyncedFor = syncKey;

        const runSync = async () => {
            try {
                const payload = slug ? { slug } : { post_id: postId };
                const res = await fetch(`${getApiBase()}/api/views.php`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                if (!res.ok) return;
                const data = await res.json();
                if (!data || !data.success) return;

                if (data.cross_origin_token && syncKey) {
                    crossOriginTokenMap[syncKey] = {
                        token: String(data.cross_origin_token),
                        expiresAt: Number(data.token_expires_at || (Math.floor(Date.now() / 1000) + 3500))
                    };
                }
                if (viewEl && typeof data.views === 'number') {
                    viewEl.textContent = data.views.toLocaleString();
                }
                if (likeEl && typeof data.likes === 'number') {
                    likeEl.textContent = data.likes.toLocaleString();
                }
                if (likeBtn && data.post_id) {
                    likeBtn.setAttribute('data-post-id', String(data.post_id));
                }
                if (data.has_liked) {
                    applyLikeButtonState(likeBtn, true);
                }
                if (Object.prototype.hasOwnProperty.call(data, 'pre_read_notice')) {
                    applyMirrorPreReadNotice(data.pre_read_notice);
                }
                if (Object.prototype.hasOwnProperty.call(data, 'series')) {
                    hydrateMirrorSeriesNav(data.series);
                }
                if (Object.prototype.hasOwnProperty.call(data, 'sponsor')) {
                    hydrateMirrorSponsorCard(data.sponsor);
                }
                if (data.access && typeof data.access === 'object') {
                    reconcileMirrorAccessState(data.access, syncKey);
                }
            } catch (_) {}
        };

        const scheduleSync = () => {
            setTimeout(() => {
                runSync();
            }, 180);
        };

        if (document.visibilityState === 'hidden') {
            document.addEventListener('visibilitychange', function onVisible() {
                if (document.visibilityState === 'visible') {
                    document.removeEventListener('visibilitychange', onVisible);
                    scheduleSync();
                }
            });
        } else {
            scheduleSync();
        }
    }

    function applyReactionBarState(bar, counts, userReactions) {
        if (!bar) return;
        const activeSet = new Set(Array.isArray(userReactions) ? userReactions : []);
        bar.querySelectorAll('[data-action="toggle-reaction"]').forEach((btn) => {
            const key = btn.getAttribute('data-reaction') || '';
            const countEl = btn.querySelector('[data-reaction-count]');
            if (countEl && counts && typeof counts[key] === 'number') {
                countEl.textContent = counts[key].toLocaleString();
            }
            const active = activeSet.has(key);
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    async function initPostReactions() {
        const bar = document.getElementById('postReactionsBar');
        if (!bar) return;
        const { slug, postId } = getCurrentPostContext();
        if (!slug && !postId) return;

        const key = slug || String(postId);
        if (bar.dataset.loaded === key) return;
        bar.dataset.loaded = key;

        try {
            const qs = slug ? `slug=${encodeURIComponent(slug)}` : `post_id=${postId}`;
            const res = await fetch(`${getApiBase()}/api/reactions.php?${qs}`);
            if (!res.ok) return;
            const data = await res.json();
            if (data && data.success && data.counts) {
                applyReactionBarState(bar, data.counts, data.user_reactions || []);
            }
        } catch (_) {}
    }

    async function handleToggleReaction(btnEl) {
        const bar = document.getElementById('postReactionsBar');
        if (!bar || !btnEl || btnEl.disabled) return;
        const reaction = btnEl.getAttribute('data-reaction') || '';
        const { slug, postId } = getCurrentPostContext();
        if (!reaction || (!slug && !postId)) return;

        btnEl.disabled = true;
        try {
            const token = await ensureCrossOriginToken(slug);
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers['X-Cross-Origin-Token'] = token;

            const res = await fetch(`${getApiBase()}/api/reactions.php`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    slug,
                    post_id: postId || undefined,
                    reaction,
                    source_domain: window.location.hostname || 'blog.119567.xyz',
                    cross_origin_token: token
                })
            });
            const data = await res.json();
            if (data && data.success) {
                applyReactionBarState(bar, data.counts, data.user_reactions || []);
                btnEl.classList.add('is-pop');
                setTimeout(() => btnEl.classList.remove('is-pop'), 420);
                showToast(data.message || '感谢你的互动支持！');
            } else {
                showToast((data && data.message) || '操作受限，请稍后再试');
            }
        } catch (_) {
            showToast('网络请求异常，请稍后重试');
        } finally {
            btnEl.disabled = false;
        }
    }

    async function handleLikePost() {
        const likeBtn = document.getElementById('postLikeBtn');
        const countEl = document.getElementById('postLikeCount');
        const { slug, postId } = getCurrentPostContext();
        if (!likeBtn || likeBtn.disabled || (!slug && !postId)) return;

        likeBtn.disabled = true;
        try {
            const token = await ensureCrossOriginToken(slug);
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers['X-Cross-Origin-Token'] = token;

            const payload = {
                slug,
                post_id: postId || undefined,
                source_domain: window.location.hostname || 'blog.119567.xyz',
                cross_origin_token: token
            };

            const res = await fetch(`${getApiBase()}/api/like.php`, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (data && data.success) {
                if (countEl && typeof data.likes === 'number') {
                    countEl.textContent = data.likes.toLocaleString();
                }
                applyLikeButtonState(likeBtn, true);
                const icon = likeBtn.querySelector('svg');
                if (icon) {
                    icon.classList.add('heart-burst');
                    setTimeout(() => icon.classList.remove('heart-burst'), 450);
                }
                showToast(data.message || '感谢你的点赞支持！');
            } else {
                showToast((data && data.message) || '点赞受限，请稍后再试');
            }
        } catch (_) {
            showToast('网络请求异常，请稍后重试');
        } finally {
            likeBtn.disabled = false;
        }
    }

    async function initPostRevisionHistory() {
        const card = document.getElementById('revision-history');
        if (!card) return;
        const slug = (card.getAttribute('data-slug') || '').trim();
        if (!slug) return;

        const toggleBtn = document.getElementById('revisionHistoryToggle');
        const bodyEl = document.getElementById('revisionHistoryBody');
        const listEl = document.getElementById('revisionTimelineList');
        const countEl = document.getElementById('revisionCount');
        if (!toggleBtn || !bodyEl || !listEl) return;

        if (toggleBtn.dataset.bound !== '1') {
            toggleBtn.dataset.bound = '1';
            toggleBtn.addEventListener('click', () => {
                const isOpen = !bodyEl.hidden;
                bodyEl.hidden = isOpen;
                toggleBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
            });
        }

        try {
            const res = await fetch(`${getApiBase()}/api/revisions.php?action=post_history&slug=${encodeURIComponent(slug)}&include_diff=1`);
            if (!res.ok) return;
            const data = await res.json();
            if (!data || !data.success || !Array.isArray(data.revisions) || data.revisions.length === 0) {
                card.hidden = true;
                return;
            }

            if (countEl) countEl.textContent = String(data.total_revisions || data.revisions.length);
            listEl.textContent = '';

            data.revisions.forEach((rev, revIdx) => {
                const item = document.createElement('div');
                item.className = 'revision-item';

                const head = document.createElement('div');
                head.className = 'revision-item-head';
                const strong = document.createElement('strong');
                strong.textContent = rev.commit_message || '内容更新与修订';
                const chip = document.createElement('span');
                chip.className = 'revision-diff-chip';
                chip.textContent = rev.commit_hash ? String(rev.commit_hash).slice(0, 7) : 'local';
                head.appendChild(strong);
                head.appendChild(chip);
                item.appendChild(head);

                const timeDiv = document.createElement('div');
                timeDiv.className = 'revision-item-time';
                const authorSpan = document.createElement('span');
                authorSpan.textContent = rev.author_name || '白鹿原嚒';
                const timeEl = document.createElement('time');
                timeEl.textContent = rev.created_at || '';
                timeDiv.appendChild(authorSpan);
                timeDiv.appendChild(document.createTextNode(' · '));
                timeDiv.appendChild(timeEl);

                const diffObj = rev.diff && typeof rev.diff === 'object' ? rev.diff : null;
                if (diffObj) {
                    const statSpan = document.createElement('span');
                    statSpan.className = 'rev-stat-badge';
                    statSpan.textContent = ` · +${diffObj.added_lines || 0} / -${diffObj.removed_lines || 0}`;
                    timeDiv.appendChild(statSpan);
                }
                item.appendChild(timeDiv);

                const hunks = diffObj && Array.isArray(diffObj.hunks) ? diffObj.hunks : [];
                if (hunks.length > 0) {
                    const toggleDiffBtn = document.createElement('button');
                    toggleDiffBtn.type = 'button';
                    toggleDiffBtn.className = 'revision-diff-toggle';
                    const autoOpenDiff = revIdx === 0 && (card.getAttribute('data-auto-open') === '1' || new URLSearchParams(window.location.search).get('diff') === '1');
                    toggleDiffBtn.setAttribute('aria-expanded', autoOpenDiff ? 'true' : 'false');
                    const lblSpan = document.createElement('span');
                    lblSpan.textContent = autoOpenDiff ? '收起文本对比' : '查看逐行对比';
                    toggleDiffBtn.appendChild(lblSpan);

                    const diffView = document.createElement('div');
                    diffView.className = 'revision-diff-view';
                    diffView.hidden = !autoOpenDiff;
                    hunks.forEach((h) => {
                        const t = h.type === 'add' ? 'add' : (h.type === 'del' ? 'del' : (h.type === 'gap' ? 'gap' : 'ctx'));
                        const lineDiv = document.createElement('div');
                        lineDiv.className = `rev-diff-line is-${t}`;
                        const ln = document.createElement('span');
                        ln.className = 'rev-diff-ln';
                        ln.textContent = t === 'gap' ? '' : String(h.new_line || h.old_line || '');
                        const sign = document.createElement('span');
                        sign.className = 'rev-diff-sign';
                        sign.textContent = t === 'add' ? '+' : (t === 'del' ? '-' : (t === 'gap' ? '...' : ' '));
                        const txt = document.createElement('span');
                        txt.className = 'rev-diff-text';
                        txt.textContent = String(h.text || '');
                        lineDiv.appendChild(ln);
                        lineDiv.appendChild(sign);
                        lineDiv.appendChild(txt);
                        diffView.appendChild(lineDiv);
                    });

                    toggleDiffBtn.addEventListener('click', () => {
                        const nextHidden = !diffView.hidden;
                        diffView.hidden = nextHidden;
                        toggleDiffBtn.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');
                        lblSpan.textContent = nextHidden ? '查看逐行对比' : '收起文本对比';
                    });
                    item.appendChild(toggleDiffBtn);
                    item.appendChild(diffView);
                } else if (diffObj && Array.isArray(diffObj.added_preview) && diffObj.added_preview.length > 0) {
                    const prevDiv = document.createElement('div');
                    prevDiv.className = 'revision-item-preview';
                    prevDiv.textContent = String(diffObj.added_preview[0] || '');
                    item.appendChild(prevDiv);
                }

                listEl.appendChild(item);
            });

            card.hidden = false;
            const params = new URLSearchParams(window.location.search);
            if (params.get('diff') === '1' || card.getAttribute('data-auto-open') === '1' || window.location.hash === '#revision-history') {
                bodyEl.hidden = false;
                toggleBtn.setAttribute('aria-expanded', 'true');
            }
        } catch (_) {}
    }

    function initEmbedComments() {
        const frame = document.getElementById('commentsEmbedFrame');
        if (!frame) return;

        if (frame.dataset.themeBound !== '1') {
            frame.dataset.themeBound = '1';
            frame.addEventListener('load', () => {
                syncEmbedCommentTheme(frame);
            });
        }
        syncEmbedCommentTheme(frame);

        if (window._mirrorEmbedMsgBound) return;
        window._mirrorEmbedMsgBound = true;

        window.addEventListener('message', (event) => {
            if (event.origin !== getApiBase()) return;
            const data = event.data;
            if (!data || typeof data !== 'object' || data.type !== 'blym_comments_meta') return;

            const activeFrame = document.getElementById('commentsEmbedFrame');
            if (!activeFrame || (activeFrame.contentWindow && event.source !== activeFrame.contentWindow)) {
                return;
            }

            const rawHeight = parseInt(data.height || '320', 10);
            if (Number.isFinite(rawHeight) && rawHeight > 0) {
                activeFrame.style.height = `${Math.max(240, Math.min(8000, rawHeight))}px`;
            }

            const badge = document.getElementById('commentTotalCount');
            if (badge) {
                const topCount = Number(data.top_count ?? data.total_count ?? 0);
                badge.textContent = `${Number.isFinite(topCount) ? topCount : 0} 条主楼`;
            }

            syncEmbedCommentTheme(activeFrame);
        });
    }

    function loadUserPreferences() {
        try {
            const raw = localStorage.getItem(PREF_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    currentUserPreferences = Object.assign({}, defaultUserPrefs, parsed);
                }
            }
        } catch (_) {}
        applyUserPreferencesToUI();
    }

    function saveUserPreferences(patch) {
        currentUserPreferences = Object.assign({}, currentUserPreferences, patch);
        try {
            localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(currentUserPreferences));
        } catch (_) {}
        applyUserPreferencesToUI();
        showToast('阅读偏好设置已保存！');
    }

    function applyUserPreferencesToUI() {
        const classicPag = document.getElementById('classicPagination');
        const sentinel = document.getElementById('infiniteScrollSentinel');
        const postStream = document.getElementById('post-stream');

        document.documentElement.classList.toggle('no-smooth-scroll', currentUserPreferences.smooth_scroll === false);

        if (postStream && (classicPag || sentinel)) {
            const totalPages = parseInt(
                (sentinel && sentinel.getAttribute('data-total-pages')) ||
                (classicPag && classicPag.getAttribute('data-total-pages')) ||
                '1',
                10
            );
            const currentPage = parseInt(
                (sentinel && sentinel.getAttribute('data-page')) ||
                (classicPag && classicPag.getAttribute('data-current-page')) ||
                '1',
                10
            );

            if (currentUserPreferences.pagination === 'infinite') {
                if (classicPag) classicPag.classList.add('is-hidden');
                if (sentinel) {
                    if (totalPages > 1) {
                        sentinel.classList.remove('is-hidden');
                        if (currentPage >= totalPages) {
                            const loadingEl = document.getElementById('infiniteLoadingIndicator');
                            const endEl = document.getElementById('infiniteEndIndicator');
                            if (loadingEl) loadingEl.classList.add('is-hidden');
                            if (endEl) endEl.classList.remove('is-hidden');
                        } else {
                            initInfiniteScrollObserver();
                        }
                    } else {
                        sentinel.classList.add('is-hidden');
                    }
                }
            } else {
                if (classicPag) {
                    classicPag.classList.toggle('is-hidden', totalPages <= 1);
                }
                if (sentinel) sentinel.classList.add('is-hidden');
                if (infiniteObserver) {
                    infiniteObserver.disconnect();
                    infiniteObserver = null;
                }
            }
        }

        const modeInfiniteBtn = document.getElementById('prefBtnInfinite');
        const modeClassicBtn = document.getElementById('prefBtnClassic');
        if (modeInfiniteBtn && modeClassicBtn) {
            modeInfiniteBtn.classList.toggle('active', currentUserPreferences.pagination === 'infinite');
            modeClassicBtn.classList.toggle('active', currentUserPreferences.pagination === 'classic');
        }

        const smoothCheck = document.getElementById('prefCheckSmoothScroll');
        if (smoothCheck) {
            smoothCheck.checked = currentUserPreferences.smooth_scroll !== false;
        }

        const activeFont = ['small', 'normal', 'large', 'xlarge'].includes(currentUserPreferences.reading_font_size)
            ? currentUserPreferences.reading_font_size
            : (['small', 'normal', 'large', 'xlarge'].includes(currentUserPreferences.font_size) ? currentUserPreferences.font_size : 'normal');
        document.documentElement.setAttribute('data-reading-font', activeFont);
        document.querySelectorAll('#postComfortFontTools [data-font-size], #prefFontSizeGroup [data-font-size]').forEach((btn) => {
            const matched = btn.getAttribute('data-font-size') === activeFont;
            btn.classList.toggle('is-active', matched);
            btn.classList.toggle('active', matched);
        });
    }

    function initInfiniteScrollObserver() {
        const sentinel = document.getElementById('infiniteScrollSentinel');
        const postStream = document.getElementById('post-stream');
        if (!sentinel || !postStream || currentUserPreferences.pagination !== 'infinite') return;

        if (infiniteObserver) {
            infiniteObserver.disconnect();
            infiniteObserver = null;
        }

        const currentPage = parseInt(sentinel.getAttribute('data-page') || '1', 10);
        const totalPages = parseInt(sentinel.getAttribute('data-total-pages') || '1', 10);
        const nextUrl = (sentinel.getAttribute('data-next-url') || '').trim();
        if (!nextUrl || currentPage >= totalPages) {
            const loadingEl = document.getElementById('infiniteLoadingIndicator');
            const endEl = document.getElementById('infiniteEndIndicator');
            if (loadingEl) loadingEl.classList.add('is-hidden');
            if (endEl) endEl.classList.remove('is-hidden');
            return;
        }

        if (!('IntersectionObserver' in window)) return;

        infiniteObserver = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting && !isLoadingMorePosts) {
                    loadNextStaticPostPage();
                }
            });
        }, { rootMargin: '220px 0px', threshold: 0.05 });

        infiniteObserver.observe(sentinel);
    }

    async function loadNextStaticPostPage() {
        const sentinel = document.getElementById('infiniteScrollSentinel');
        const postStream = document.getElementById('post-stream');
        const loadingEl = document.getElementById('infiniteLoadingIndicator');
        const endEl = document.getElementById('infiniteEndIndicator');
        if (!sentinel || !postStream || isLoadingMorePosts) return;

        const currentPage = parseInt(sentinel.getAttribute('data-page') || '1', 10);
        const totalPages = parseInt(sentinel.getAttribute('data-total-pages') || '1', 10);
        const nextUrl = (sentinel.getAttribute('data-next-url') || '').trim();
        const safeNextUrl = safeHttpUrl(nextUrl);

        if (!safeNextUrl || currentPage >= totalPages) {
            if (loadingEl) loadingEl.classList.add('is-hidden');
            if (endEl) endEl.classList.remove('is-hidden');
            if (infiniteObserver) {
                infiniteObserver.disconnect();
                infiniteObserver = null;
            }
            return;
        }

        isLoadingMorePosts = true;
        if (loadingEl) loadingEl.classList.remove('is-hidden');
        if (endEl) endEl.classList.add('is-hidden');

        try {
            const res = await fetch(safeNextUrl, { credentials: 'same-origin' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const html = await res.text();
            const parsedDoc = new DOMParser().parseFromString(html, 'text/html');
            const nextCards = parsedDoc.querySelectorAll('#post-stream > article.post-card, #post-stream > .post-card');

            nextCards.forEach((card) => {
                const imported = document.importNode(card, true);
                imported.classList.add('onload-animation');
                postStream.appendChild(imported);
            });

            const nextSentinel = parsedDoc.getElementById('infiniteScrollSentinel');
            const nextPageNum = nextSentinel
                ? parseInt(nextSentinel.getAttribute('data-page') || String(currentPage + 1), 10)
                : currentPage + 1;
            const nextPageHref = nextSentinel ? (nextSentinel.getAttribute('data-next-url') || '').trim() : '';

            sentinel.setAttribute('data-page', String(nextPageNum));
            sentinel.setAttribute('data-next-url', nextPageHref);

            if (window.Icon && typeof window.Icon.replace === 'function') {
                window.Icon.replace();
            }
            initScrollReveal();

            if (!nextPageHref || nextPageNum >= totalPages || nextCards.length === 0) {
                if (endEl) endEl.classList.remove('is-hidden');
                if (infiniteObserver) {
                    infiniteObserver.disconnect();
                    infiniteObserver = null;
                }
            }
        } catch (err) {
            console.warn('Static infinite scroll failed:', err);
        } finally {
            isLoadingMorePosts = false;
            if (loadingEl) loadingEl.classList.add('is-hidden');
        }
    }

    function closeUserPreferencesModal() {
        const modal = document.getElementById('userPreferencesModal');
        if (modal) modal.classList.remove('active');
    }

    function openUserPreferencesModal() {
        let modal = document.getElementById('userPreferencesModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'userPreferencesModal';
            modal.className = 'user-prefs-backdrop';
            modal.innerHTML = `
                <div class="user-prefs-card" role="dialog" aria-modal="true" aria-labelledby="userPrefsModalTitle">
                    <div class="user-prefs-header">
                        <h4 class="user-prefs-title" id="userPrefsModalTitle">${svgHtml('sliders')} <span>读者个性化偏好设置</span></h4>
                        <button type="button" class="studio-submodal-close" id="prefCloseBtn" aria-label="关闭偏好设置">${svgHtml('close')}</button>
                    </div>
                    <div class="user-prefs-body">
                        <div class="pref-group">
                            <label class="pref-label">${svgHtml('scroll')} <span>博客文章翻页浏览方式</span></label>
                            <p class="pref-desc">选择符合你阅读习惯的翻页模式，设置将保存在当前浏览器。</p>
                            <div class="pref-segmented-control">
                                <button type="button" class="pref-segment-btn" id="prefBtnInfinite">
                                    ${svgHtml('water')} <span>无尽瀑布流模式</span>
                                </button>
                                <button type="button" class="pref-segment-btn" id="prefBtnClassic">
                                    ${svgHtml('list-ol')} <span>经典按需分页</span>
                                </button>
                            </div>
                        </div>

                        <div class="pref-group">
                            <label class="pref-label">${svgHtml('font')} <span>文章阅读字号大小</span></label>
                            <div class="pref-segmented-control" id="prefFontSizeGroup">
                                <button type="button" class="pref-segment-btn" data-action="set-reading-font" data-font-size="small">紧凑 S</button>
                                <button type="button" class="pref-segment-btn" data-action="set-reading-font" data-font-size="normal">标准 M</button>
                                <button type="button" class="pref-segment-btn" data-action="set-reading-font" data-font-size="large">舒适 L</button>
                                <button type="button" class="pref-segment-btn" data-action="set-reading-font" data-font-size="xlarge">放大 XL</button>
                            </div>
                        </div>

                        <div class="pref-group">
                            <div class="pref-switch-row">
                                <div class="pref-switch-text">
                                    <span class="pref-switch-title">${svgHtml('feather')} <span>原生平滑滚动</span></span>
                                    <span class="pref-desc">启用浏览器原生平滑锚点与跳转过渡</span>
                                </div>
                                <input type="checkbox" id="prefCheckSmoothScroll" class="pref-checkbox-input">
                            </div>
                        </div>
                    </div>
                </div>
            `;
            const card = modal.querySelector('.user-prefs-card');
            if (card) card.addEventListener('click', (ev) => ev.stopPropagation());
            const closeBtn = modal.querySelector('#prefCloseBtn');
            if (closeBtn) closeBtn.addEventListener('click', closeUserPreferencesModal);
            const infBtn = modal.querySelector('#prefBtnInfinite');
            if (infBtn) infBtn.addEventListener('click', () => saveUserPreferences({ pagination: 'infinite' }));
            const clsBtn = modal.querySelector('#prefBtnClassic');
            if (clsBtn) clsBtn.addEventListener('click', () => saveUserPreferences({ pagination: 'classic' }));
            const smoothChk = modal.querySelector('#prefCheckSmoothScroll');
            if (smoothChk) smoothChk.addEventListener('change', (ev) => saveUserPreferences({ smooth_scroll: Boolean(ev.target.checked) }));
            modal.addEventListener('click', closeUserPreferencesModal);
            document.body.appendChild(modal);
        }
        applyUserPreferencesToUI();
        modal.classList.add('active');
    }

    function initPostEnhancements() {
        // TOC sliding indicator
        const tocLinks = Array.from(document.querySelectorAll('[data-toc-link]'));
        const indicator = document.querySelector('[data-toc-indicator]');
        const tocList = document.querySelector('.toc-nav-list');
        if (tocLinks.length > 0 && indicator && tocList) {
            const headings = tocLinks.map((link) => {
                const hash = decodeURIComponent(link.getAttribute('href') || '').replace('#', '');
                const target = document.getElementById(hash);
                return target ? { heading: target, link } : null;
            }).filter(Boolean);

            if (headings.length > 0) {
                const updateToc = () => {
                    const vh = window.innerHeight;
                    let activeIdx = 0;
                    for (let i = 0; i < headings.length; i++) {
                        if (headings[i].heading.getBoundingClientRect().top <= vh * 0.28) activeIdx = i;
                        else break;
                    }
                    const listRect = tocList.getBoundingClientRect();
                    tocLinks.forEach((link, idx) => {
                        const isAct = idx === activeIdx;
                        link.classList.toggle('active', isAct);
                        if (isAct) {
                            const rect = link.getBoundingClientRect();
                            indicator.style.top = (rect.top - listRect.top) + 'px';
                            indicator.style.height = rect.height + 'px';
                            indicator.style.opacity = '1';
                        }
                    });
                };
                if (!window._mirrorTocBound) {
                    window._mirrorTocBound = true;
                    let ticking = false;
                    window.addEventListener('scroll', () => {
                        if (!ticking) {
                            ticking = true;
                            window.requestAnimationFrame(() => { updateToc(); ticking = false; });
                        }
                    }, { passive: true });
                }
                setTimeout(updateToc, 80);
            }
        }

        // Spoiler blocks
        document.querySelectorAll('.prose-spoiler').forEach((el) => {
            if (el.dataset.bound === '1') return;
            el.dataset.bound = '1';
            el.addEventListener('click', () => el.classList.toggle('revealed'));
        });

        // Code copy buttons
        document.querySelectorAll('.prose-copy-btn').forEach((btn) => {
            if (btn.dataset.bound === '1') return;
            btn.dataset.bound = '1';
            btn.addEventListener('click', () => {
                const wrap = btn.closest('.code-block-wrapper');
                const code = wrap && (wrap.querySelector('pre code') || wrap.querySelector('pre'));
                if (!code) return;
                const text = code.innerText || code.textContent || '';
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(text).then(() => {
                        const prev = btn.innerHTML;
                        setButtonIcon(btn, 'check', '已复制');
                        setTimeout(() => { btn.innerHTML = prev; }, 1600);
                    }).catch(() => {});
                }
            });
        });

        // Ambient reading BGM banner
        const bgmBanner = document.getElementById('readingBgmBanner');
        const bgmCapsule = document.getElementById('readingBgmFloatingCapsule');
        const bgmBtn = document.getElementById('readingBgmPlayBtn');
        const bgmTitle = document.getElementById('readingBgmTitle');
        const rawBgm = (bgmBanner && bgmBanner.getAttribute('data-bgm')) || (bgmCapsule && bgmCapsule.getAttribute('data-bgm')) || '';
        if (rawBgm && bgmBtn && bgmBtn.dataset.bound !== '1') {
            bgmBtn.dataset.bound = '1';
            let audio = null;
            let songUrl = rawBgm;

            if (/^\d+$/.test(rawBgm.trim())) {
                fetch(`https://api.blym.top/meting/?server=netease&type=song&id=${encodeURIComponent(rawBgm.trim())}`)
                    .then((r) => r.json())
                    .then((arr) => {
                        const song = Array.isArray(arr) ? arr[0] : arr;
                        if (song) {
                            if (bgmTitle) bgmTitle.textContent = `${song.name || '伴读音乐'} - ${song.artist || ''}`.replace(/ - $/, '');
                            if (song.url) songUrl = song.url;
                        }
                    }).catch(() => {});
            } else if (bgmTitle) {
                bgmTitle.textContent = '文章专属伴读音乐';
            }

            const toggle = () => {
                if (!audio) {
                    audio = new Audio(songUrl);
                    audio.addEventListener('ended', () => {
                        if (bgmBanner) bgmBanner.classList.remove('playing');
                        if (bgmCapsule) bgmCapsule.classList.remove('playing');
                        setButtonIcon(bgmBtn, 'play', '开启伴读');
                    });
                }
                if (audio.paused) {
                    if (currentActiveAudio && currentActiveAudio !== audio) currentActiveAudio.pause();
                    currentActiveAudio = audio;
                    window.dispatchEvent(new CustomEvent('blym:audio-play', { detail: { source: 'reading-bgm' } }));
                    audio.play().then(() => {
                        if (bgmBanner) bgmBanner.classList.add('playing');
                        if (bgmCapsule) {
                            bgmCapsule.classList.add('playing');
                            bgmCapsule.style.display = 'flex';
                        }
                        setButtonIcon(bgmBtn, 'pause', '暂停伴读');
                    }).catch(() => showToast('音频资源暂不可播放'));
                } else {
                    audio.pause();
                    if (bgmBanner) bgmBanner.classList.remove('playing');
                    if (bgmCapsule) bgmCapsule.classList.remove('playing');
                    setButtonIcon(bgmBtn, 'play', '开启伴读');
                }
            };
            bgmBtn.addEventListener('click', toggle);
            if (bgmCapsule) bgmCapsule.addEventListener('click', toggle);
            if (!window._mirrorBgmMutexBound) {
                window._mirrorBgmMutexBound = true;
                window.addEventListener('blym:audio-play', (e) => {
                    if (e?.detail?.source === 'floating-music-player' && audio && !audio.paused) {
                        audio.pause();
                        if (bgmBanner) bgmBanner.classList.remove('playing');
                        if (bgmCapsule) bgmCapsule.classList.remove('playing');
                        setButtonIcon(bgmBtn, 'play', '开启伴读');
                    }
                });
            }
        }
    }

    async function hydrateAboutFriendLinksIfNeeded() {
        const grid = document.getElementById('friendLinksGrid');
        if (!grid || !grid.querySelector('.friend-links-loading')) return;
        try {
            const res = await fetch('https://api.blym.top/friend-links/api.php?action=list');
            const data = await res.json();
            if (!data || !data.success || !Array.isArray(data.data) || data.data.length === 0) return;

            grid.textContent = '';
            data.data.forEach((item) => {
                const url = safeHttpUrl(item.url) || '#';
                const name = String(item.name || '未命名站点');
                const desc = String(item.description || '一位热爱思考与探索的互联网伙伴');
                const iconUrl = safeHttpUrl(item.icon);

                const a = document.createElement('a');
                a.href = url;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.className = 'link-card-item';

                if (iconUrl) {
                    const img = document.createElement('img');
                    img.src = iconUrl;
                    img.alt = name;
                    img.className = 'friend-link-avatar';
                    img.width = 42;
                    img.height = 42;
                    img.loading = 'lazy';
                    a.appendChild(img);
                } else {
                    const letter = document.createElement('div');
                    letter.className = 'friend-letter-avatar';
                    letter.textContent = name.slice(0, 1) || '友';
                    a.appendChild(letter);
                }

                const body = document.createElement('div');
                body.className = 'friend-link-body';
                const nm = document.createElement('div');
                nm.className = 'friend-link-name';
                nm.textContent = name;
                const ds = document.createElement('div');
                ds.className = 'friend-link-desc';
                ds.textContent = desc;
                body.appendChild(nm);
                body.appendChild(ds);
                a.appendChild(body);
                grid.appendChild(a);
            });
        } catch (_) {}
    }

    function openLightbox(src, caption = '') {
        const modal = document.getElementById('blogLightbox');
        const img = document.getElementById('lightboxImg');
        const cap = document.getElementById('lightboxCaption');
        if (!modal || !img || !src) return;
        img.src = src;
        img.alt = caption || '图片预览';
        if (cap) cap.textContent = caption || '';
        modal.classList.add('open');
        document.body.style.overflow = 'hidden';
    }

    function closeLightbox() {
        const modal = document.getElementById('blogLightbox');
        if (!modal || !modal.classList.contains('open')) return;
        modal.classList.remove('open');
        document.body.style.overflow = '';
    }

    function openSearchModal() {
        const modal = document.getElementById('searchModal');
        const input = document.getElementById('searchInput');
        if (!modal) return;
        modal.classList.remove('closing');
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
        if (input) setTimeout(() => input.focus(), 80);
    }

    function closeSearchModal() {
        const modal = document.getElementById('searchModal');
        if (!modal || !modal.classList.contains('active')) return;
        modal.classList.remove('active');
        document.body.style.overflow = '';
    }

    async function loadStaticSearchIndex() {
        if (searchIndexCache) return searchIndexCache;
        try {
            const res = await fetch('/search-index.json');
            if (!res.ok) return [];
            const data = await res.json();
            searchIndexCache = Array.isArray(data) ? data : [];
        } catch (_) {
            searchIndexCache = [];
        }
        return searchIndexCache;
    }

    function initSearchModal() {
        const input = document.getElementById('searchInput');
        const resultsBox = document.getElementById('searchResultsBox');
        if (!input || !resultsBox || input.dataset.bound === '1') return;
        input.dataset.bound = '1';

        input.addEventListener('input', async () => {
            const q = input.value.trim().toLowerCase();
            resultsBox.textContent = '';
            if (!q) return;

            const list = await loadStaticSearchIndex();
            let matched = list.filter((item) => {
                const hay = `${item.title || ''} ${item.summary || ''} ${item.category || ''} ${(item.tags || []).join(' ')}`.toLowerCase();
                return hay.includes(q);
            }).slice(0, 10);

            if (matched.length === 0) {
                try {
                    const liveRes = await fetch(`${getApiBase()}/api/search.php?q=${encodeURIComponent(q)}&limit=8`);
                    if (liveRes.ok) {
                        const liveData = await liveRes.json();
                        if (liveData && liveData.success && Array.isArray(liveData.results)) {
                            matched = liveData.results.map((r) => ({
                                slug: r.slug,
                                title: r.title,
                                summary: r.summary,
                                category: r.category_name
                            }));
                        }
                    }
                } catch (_) {}
            }

            if (matched.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'search-modal-empty';
                empty.textContent = '未找到匹配的静态归档文章';
                resultsBox.appendChild(empty);
                return;
            }

            matched.forEach((item) => {
                const a = document.createElement('a');
                a.href = `/posts/${encodeURIComponent(item.slug || '')}`;
                a.className = 'diff-panel-item';
                a.addEventListener('click', closeSearchModal);

                const title = document.createElement('div');
                title.className = 'diff-panel-item-title';
                title.textContent = item.title || item.slug || '';
                const meta = document.createElement('div');
                meta.className = 'diff-panel-item-meta';
                meta.textContent = item.summary || item.category || '';
                a.appendChild(title);
                a.appendChild(meta);
                resultsBox.appendChild(a);
            });
        });

        const modalCard = document.querySelector('.search-modal-card');
        if (modalCard && modalCard.dataset.enterBound !== '1') {
            modalCard.dataset.enterBound = '1';
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && input.value.trim()) {
                    e.preventDefault();
                    closeSearchModal();
                    window.location.href = `/search?q=${encodeURIComponent(input.value.trim())}`;
                }
            });
        }
    }

    function createStaticPostCardElement(item) {
        const postUrl = `/posts/${encodeURIComponent(item.slug || '')}`;
        const article = document.createElement('article');
        article.className = 'post-card revealed';

        const main = document.createElement('div');
        main.className = 'post-card-main';

        const headerRow = document.createElement('div');
        headerRow.className = 'post-card-header-row';
        const titleRow = document.createElement('div');
        titleRow.className = 'post-card-title-row';
        const bar = document.createElement('span');
        bar.className = 'post-accent-bar';
        bar.setAttribute('aria-hidden', 'true');
        const h3 = document.createElement('h3');
        h3.className = 'post-card-title';
        const a = document.createElement('a');
        a.href = postUrl;
        a.textContent = item.title || item.slug || '';
        h3.appendChild(a);
        titleRow.appendChild(bar);
        titleRow.appendChild(h3);
        headerRow.appendChild(titleRow);
        main.appendChild(headerRow);

        const metaRow = document.createElement('div');
        metaRow.className = 'post-meta-row';

        const datePill = document.createElement('span');
        datePill.className = 'meta-pill';
        const calBadge = document.createElement('span');
        calBadge.className = 'meta-icon-badge';
        calBadge.innerHTML = svgHtml('calendar');
        const time = document.createElement('time');
        time.textContent = String(item.published || '').slice(0, 10);
        datePill.appendChild(calBadge);
        datePill.appendChild(time);
        metaRow.appendChild(datePill);

        if (item.category) {
            const catPill = document.createElement('span');
            catPill.className = 'meta-pill';
            const catBadge = document.createElement('span');
            catBadge.className = 'meta-icon-badge';
            catBadge.innerHTML = svgHtml('folder');
            const catName = document.createElement('span');
            catName.textContent = item.category;
            catPill.appendChild(catBadge);
            catPill.appendChild(catName);
            metaRow.appendChild(catPill);
        }
        main.appendChild(metaRow);

        const excerpt = document.createElement('p');
        excerpt.className = 'post-excerpt';
        excerpt.textContent = item.summary || '';
        main.appendChild(excerpt);

        if (Array.isArray(item.tags) && item.tags.length > 0) {
            const tagsDiv = document.createElement('div');
            tagsDiv.className = 'post-tags-list';
            item.tags.slice(0, 5).forEach((tag) => {
                const ta = document.createElement('a');
                ta.href = `/search?tag=${encodeURIComponent(tag)}`;
                ta.className = 'tag-badge';
                ta.textContent = `#${tag}`;
                tagsDiv.appendChild(ta);
            });
            main.appendChild(tagsDiv);
        }

        const action = document.createElement('a');
        action.href = postUrl;
        action.className = 'post-action-btn expand-animation';
        action.setAttribute('aria-label', `阅读文章 ${item.title || ''}`);
        action.innerHTML = svgHtml('chevron-right');

        article.appendChild(main);
        article.appendChild(action);
        return article;
    }

    async function initStaticSearchPage() {
        const form = document.getElementById('staticSearchForm');
        const input = document.getElementById('staticSearchInput');
        const summaryEl = document.getElementById('staticSearchSummary');
        const listEl = document.getElementById('staticSearchResults');
        if (!form || !input || !listEl) return;

        const runQuery = async () => {
            const params = new URLSearchParams(window.location.search);
            const q = (params.get('q') || '').trim();
            const tag = (params.get('tag') || '').trim();
            const cat = (params.get('category') || '').trim();
            if (q && !input.value) input.value = q;

            const all = await loadStaticSearchIndex();
            let filtered = all;
            if (q) {
                const needle = q.toLowerCase();
                filtered = filtered.filter((it) => {
                    const hay = `${it.title || ''} ${it.summary || ''} ${it.category || ''} ${(it.tags || []).join(' ')}`.toLowerCase();
                    return hay.includes(needle);
                });
            }
            if (tag) {
                const tagLower = tag.toLowerCase();
                filtered = filtered.filter((it) =>
                    Array.isArray(it.tags) && it.tags.some((t) => String(t).toLowerCase() === tagLower)
                );
            }
            if (cat) {
                const catLower = cat.toLowerCase();
                filtered = filtered.filter((it) => String(it.category || '').toLowerCase() === catLower);
            }

            if (summaryEl) {
                if (q) summaryEl.textContent = `关于 “${q}” 的搜索结果（共 ${filtered.length} 篇）：`;
                else if (tag) summaryEl.textContent = `标签 #${tag} 下的文章（共 ${filtered.length} 篇）：`;
                else if (cat) summaryEl.textContent = `专栏 ${cat} 下的文章（共 ${filtered.length} 篇）：`;
                else summaryEl.textContent = `全部公开归档文章（共 ${filtered.length} 篇）：`;
            }

            listEl.textContent = '';
            if (filtered.length === 0) {
                const emptyCard = document.createElement('div');
                emptyCard.className = 'side-card reading-empty-card';
                const iconDiv = document.createElement('div');
                iconDiv.className = 'reading-empty-icon';
                iconDiv.innerHTML = svgHtml('frown');
                const span = document.createElement('span');
                span.textContent = '未找到与检索条件匹配的文章内容，换个词试试吧';
                emptyCard.appendChild(iconDiv);
                emptyCard.appendChild(span);
                listEl.appendChild(emptyCard);
                return;
            }
            filtered.forEach((item) => listEl.appendChild(createStaticPostCardElement(item)));
        };

        if (form.dataset.bound !== '1') {
            form.dataset.bound = '1';
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const q = input.value.trim();
                const target = q ? `/search?q=${encodeURIComponent(q)}` : '/search';
                window.history.pushState({}, '', target);
                runQuery();
            });
        }
        await runQuery();
    }

    async function initStaticMomentsHydration() {
        const root = document.getElementById('momentsTimelineRoot');
        const filterBar = document.getElementById('momentsFilterBar');
        if (!root) return;

        let activeFilter = 'all';
        const applyFilter = () => {
            root.querySelectorAll('.moment-card[data-moment-type]').forEach((card) => {
                const t = card.getAttribute('data-moment-type') || 'moment';
                card.hidden = !(activeFilter === 'all' || t === activeFilter);
            });
        };

        if (filterBar && filterBar.dataset.bound !== '1') {
            filterBar.dataset.bound = '1';
            filterBar.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-moment-filter]');
                if (!btn) return;
                activeFilter = btn.getAttribute('data-moment-filter') || 'all';
                filterBar.querySelectorAll('[data-moment-filter]').forEach((el) => {
                    el.classList.toggle('active', el === btn);
                });
                applyFilter();
            });
        }

        try {
            const res = await fetch(`${getApiBase()}/api/moments.php?limit=40`);
            if (!res.ok) return;
            const data = await res.json();
            if (!data || !data.success || !Array.isArray(data.moments)) return;

            const totalEl = document.getElementById('momentsTotalCount');
            if (totalEl) totalEl.textContent = String(data.total || data.moments.length);

            if (data.moments.length === 0) return;

            root.textContent = '';
            data.moments.forEach((item) => {
                const isNotice = item.type === 'announcement' || item.type === 'notice';
                const card = document.createElement('article');
                card.className = `moment-card onload-animation${isNotice ? ' is-announcement' : ''}${item.is_pinned ? ' is-pinned' : ''}`;
                card.setAttribute('data-moment-id', String(item.id));
                card.setAttribute('data-moment-type', isNotice ? 'announcement' : 'moment');

                const header = document.createElement('div');
                header.className = 'moment-card-header';
                const badges = document.createElement('div');
                badges.className = 'moment-badges';
                if (item.is_pinned) {
                    const pin = document.createElement('span');
                    pin.className = 'moment-badge moment-badge-pinned';
                    pin.innerHTML = `${svgHtml('thumbtack')} <span>置顶</span>`;
                    badges.appendChild(pin);
                }
                const tpBadge = document.createElement('span');
                tpBadge.className = `moment-badge ${isNotice ? 'moment-badge-notice' : 'moment-badge-thought'}`;
                tpBadge.innerHTML = `${svgHtml(isNotice ? 'bell' : 'feather')} <span>${isNotice ? '全站公告' : '日常随笔'}</span>`;
                badges.appendChild(tpBadge);

                const timeEl = document.createElement('time');
                timeEl.className = 'moment-time';
                if (item.created_at_iso) timeEl.setAttribute('datetime', item.created_at_iso);
                timeEl.innerHTML = `${svgHtml('clock')} <span></span>`;
                const tsSpan = timeEl.querySelector('span');
                if (tsSpan) tsSpan.textContent = item.date_label || '';

                header.appendChild(badges);
                header.appendChild(timeEl);

                const body = document.createElement('div');
                body.className = 'moment-card-body prose-content prose';
                const paragraphs = String(item.content || '').split(/\n{2,}/);
                paragraphs.forEach((pg) => {
                    const trimmed = pg.trim();
                    if (!trimmed) return;
                    const p = document.createElement('p');
                    p.textContent = trimmed;
                    body.appendChild(p);
                });

                const footer = document.createElement('div');
                footer.className = 'moment-card-footer';
                const likeBtn = document.createElement('button');
                likeBtn.type = 'button';
                likeBtn.className = 'moment-like-btn';
                likeBtn.setAttribute('data-action', 'like-moment');
                likeBtn.setAttribute('data-moment-id', String(item.id));
                likeBtn.innerHTML = `${svgHtml('heart')} <span class="moment-like-count">${Number(item.likes || 0).toLocaleString()}</span>`;
                footer.appendChild(likeBtn);

                card.appendChild(header);
                card.appendChild(body);
                card.appendChild(footer);
                root.appendChild(card);
            });
            applyFilter();
        } catch (_) {}
    }

    function initStaticArchiveFilter() {
        const root = document.getElementById('archiveTimelineRoot');
        if (!root) return;
        const params = new URLSearchParams(window.location.search);
        const catRaw = (params.get('category') || '').trim();
        const cat = catRaw.toLowerCase();
        const tag = (params.get('tag') || '').trim().toLowerCase();
        const rssBar = document.getElementById('archiveCatRssBar');
        if (!cat && !tag) {
            if (rssBar) rssBar.hidden = true;
            return;
        }

        let matchedSlug = '';
        let matchedCatName = catRaw;
        root.querySelectorAll('.archive-year-section').forEach((sec) => {
            let visibleCount = 0;
            sec.querySelectorAll('.archive-item-row').forEach((row) => {
                const rowCat = (row.getAttribute('data-category') || '').toLowerCase();
                const rowCatSlug = (row.getAttribute('data-category-slug') || '').toLowerCase();
                const rowTags = (row.getAttribute('data-tags') || '').toLowerCase().split('|').filter(Boolean);
                const matchCat = !cat || rowCat === cat || (rowCatSlug && rowCatSlug === cat);
                const matchTag = !tag || rowTags.includes(tag);
                const ok = matchCat && matchTag;
                row.hidden = !ok;
                if (ok) {
                    visibleCount++;
                    if (!matchedSlug) matchedSlug = row.getAttribute('data-category-slug') || '';
                    if (!matchedCatName) matchedCatName = row.getAttribute('data-category') || catRaw;
                }
            });
            sec.hidden = visibleCount === 0;
        });

        if (rssBar && cat) {
            const finalSlug = matchedSlug || catRaw;
            const rssPath = `/rss/category/${encodeURIComponent(finalSlug)}.xml`;
            rssBar.textContent = '';
            const actions = document.createElement('div');
            actions.className = 'cat-rss-actions';

            const link = document.createElement('a');
            link.href = rssPath;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'cat-rss-pill';
            setButtonIcon(link, 'rss', `订阅「${matchedCatName}」RSS`);

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'cat-rss-copy-btn';
            copyBtn.setAttribute('data-action', 'copy-rss-url');
            copyBtn.setAttribute('data-rss-path', rssPath);
            copyBtn.setAttribute('data-cat-name', matchedCatName);
            setButtonIcon(copyBtn, 'copy', '复制链接');

            actions.appendChild(link);
            actions.appendChild(copyBtn);
            rssBar.appendChild(actions);
            rssBar.hidden = false;
        }
    }

    function initStaticGalleryFilter() {
        const bar = document.getElementById('staticGalleryFilters');
        const grid = document.getElementById('staticGalleryGrid');
        if (!bar || !grid || bar.dataset.bound === '1') return;
        bar.dataset.bound = '1';

        bar.addEventListener('click', (e) => {
            const pill = e.target.closest('.gallery-pill[data-album]');
            if (!pill) return;
            const targetAlbum = pill.getAttribute('data-album') || 'all';
            bar.querySelectorAll('.gallery-pill[data-album]').forEach((btn) => {
                const active = btn === pill;
                btn.classList.toggle('active', active);
                btn.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            grid.querySelectorAll('.gallery-card[data-album]').forEach((card) => {
                const cardAlbum = card.getAttribute('data-album') || '';
                card.hidden = !(targetAlbum === 'all' || cardAlbum === targetAlbum);
            });
        });
    }

    function bindDelegatedEvents() {
        if (window._mirrorDelegationBound) return;
        window._mirrorDelegationBound = true;

        document.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                const modal = document.getElementById('searchModal');
                if (modal && modal.classList.contains('active')) closeSearchModal();
                else openSearchModal();
            } else if (e.key === 'Escape') {
                closeSearchModal();
                closeLightbox();
                closeUserPreferencesModal();
                closeMirrorBookmarksModal();
                if (document.body.classList.contains('is-zen-reading')) {
                    toggleMirrorZenMode(false);
                }
            }
        });

        document.addEventListener('click', (e) => {
            const searchModal = document.getElementById('searchModal');
            if (searchModal && (e.target === searchModal || e.target.closest('#searchModalCloseBtn'))) {
                closeSearchModal();
                return;
            }

            const bmModal = document.getElementById('bookmarksModal');
            if (bmModal && bmModal.classList.contains('active') && (e.target === bmModal || e.target.closest('[data-action="close-bookmarks"]'))) {
                closeMirrorBookmarksModal();
                return;
            }

            const lb = document.getElementById('blogLightbox');
            if (lb && (e.target === lb || e.target.closest('#lightboxCloseBtn'))) {
                closeLightbox();
                return;
            }

            const galleryWrap = e.target.closest('.gallery-thumb-wrap[data-lightbox-src]');
            if (galleryWrap) {
                e.preventDefault();
                openLightbox(
                    galleryWrap.getAttribute('data-lightbox-src'),
                    galleryWrap.getAttribute('data-lightbox-title') || galleryWrap.getAttribute('data-lightbox-desc') || ''
                );
                return;
            }

            const proseImg = e.target.closest('img.prose-img, img[data-lightbox="1"]');
            if (proseImg && !proseImg.closest('a')) {
                openLightbox(proseImg.currentSrc || proseImg.src, proseImg.alt || '');
                return;
            }

            const calBtn = e.target.closest('[data-cal-nav]');
            if (calBtn) {
                const delta = parseInt(calBtn.getAttribute('data-cal-nav') || '0', 10);
                switchCalendarMonth(delta);
                return;
            }

            const sideHeader = e.target.closest('.side-card-collapsible .side-card-header');
            if (sideHeader && !e.target.closest('button, a')) {
                if (window.innerWidth <= 991) {
                    const card = sideHeader.closest('.side-card-collapsible');
                    const toggleBtn = card ? card.querySelector('.side-card-toggle') : null;
                    if (card) {
                        const expanded = card.classList.toggle('is-expanded');
                        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                    }
                    return;
                }
            }

            const actionEl = e.target.closest('[data-action]');
            if (!actionEl) return;
            const action = actionEl.getAttribute('data-action');
            const toolsPopover = document.getElementById('mobileToolsPopover');
            if (toolsPopover && toolsPopover.contains(actionEl)) {
                try { toolsPopover.hidePopover?.(); } catch (_) {}
                toolsPopover.classList.remove('is-open');
            }

            switch (action) {
                case 'toggle-theme':
                    window.toggleThemeNext(e);
                    break;
                case 'open-search':
                    openSearchModal();
                    break;
                case 'open-prefs':
                    openUserPreferencesModal();
                    break;
                case 'scroll-to-top':
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    break;
                case 'toggle-side-card': {
                    const card = actionEl.closest('.side-card-collapsible');
                    if (card) {
                        const expanded = card.classList.toggle('is-expanded');
                        actionEl.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                    }
                    break;
                }
                case 'probe-domains':
                    probeDomainSwitchers(true);
                    break;
                case 'refresh-weather':
                    fetchSidebarWeather(true);
                    break;
                case 'refresh-sidebar-hitokoto':
                    fetchSidebarHitokoto();
                    break;
                case 'copy-sidebar-hitokoto':
                    copySidebarHitokoto();
                    break;
                case 'copy-post-link': {
                    const url = actionEl.getAttribute('data-post-url') || window.location.href;
                    copyTextFallback(url, '已复制文章链接到剪贴板！');
                    break;
                }
                case 'copy-rss-url': {
                    const rawPath = actionEl.getAttribute('data-rss-path') || '';
                    const rssUrl = rawPath ? new URL(rawPath, window.location.origin).href : `${window.location.origin}/rss.xml`;
                    const catName = actionEl.getAttribute('data-cat-name') || '';
                    copyTextFallback(rssUrl, catName ? `已复制「${catName}」分类 RSS 地址！` : '已复制 RSS 订阅地址！');
                    break;
                }
                case 'like-post':
                    handleLikePost();
                    break;
                case 'toggle-reaction':
                    handleToggleReaction(actionEl);
                    break;
                case 'set-reading-font': {
                    const size = actionEl.getAttribute('data-font-size') || 'normal';
                    saveUserPreferences({ reading_font_size: size, font_size: size });
                    break;
                }
                case 'like-moment': {
                    const mId = parseInt(actionEl.getAttribute('data-moment-id') || '0', 10);
                    if (mId && !actionEl.disabled) {
                        actionEl.disabled = true;
                        fetch(`${getApiBase()}/api/moments.php`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ id: mId })
                        })
                            .then((r) => r.json())
                            .then((data) => {
                                if (data && data.success) {
                                    const cntEl = actionEl.querySelector('.moment-like-count');
                                    if (cntEl && typeof data.likes === 'number') {
                                        cntEl.textContent = data.likes.toLocaleString();
                                    }
                                    actionEl.classList.add('is-liked');
                                    showToast(data.message || '点赞成功！');
                                } else {
                                    showToast((data && data.message) || '操作失败');
                                }
                            })
                            .catch(() => showToast('网络请求异常'))
                            .finally(() => { actionEl.disabled = false; });
                    }
                    break;
                }
                case 'clear-archive-date':
                    document.querySelectorAll('.archive-item-row.is-highlighted').forEach((row) => row.classList.remove('is-highlighted'));
                    actionEl.hidden = true;
                    break;
                case 'open-left-drawer': {
                    const tab = actionEl.getAttribute('data-left-tab') || '';
                    if (typeof window.openBlogLeftDrawer === 'function') {
                        window.openBlogLeftDrawer(tab, actionEl);
                    }
                    break;
                }
                case 'open-right-drawer': {
                    const tab = actionEl.getAttribute('data-right-tab') || '';
                    if (typeof window.openBlogRightDrawer === 'function') {
                        window.openBlogRightDrawer(tab, actionEl);
                    }
                    break;
                }
                case 'close-side-drawers':
                    if (typeof window.closeBlogSideDrawers === 'function') {
                        window.closeBlogSideDrawers(true);
                    }
                    break;
                case 'sidebar-music-toggle-play':
                    window.musicPlayer?.togglePlay?.();
                    break;
                case 'open-music-player':
                    if (window.matchMedia('(max-width: 991px)').matches && typeof window.openBlogLeftDrawer === 'function') {
                        window.openBlogLeftDrawer('music', actionEl);
                    } else {
                        window.musicPlayer?.openPlayer?.();
                    }
                    break;
                case 'scroll-year': {
                    const y = actionEl.getAttribute('data-year') || '';
                    const sec = document.getElementById(`archive-year-${y}`);
                    if (sec) {
                        e.preventDefault();
                        sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                    break;
                }
                case 'random-walk':
                    triggerMirrorRandomWalk(actionEl);
                    break;
                case 'open-bookmarks':
                    openMirrorBookmarksModal();
                    break;
                case 'close-bookmarks':
                    closeMirrorBookmarksModal();
                    break;
                case 'clear-bookmarks':
                    clearMirrorBookmarks();
                    break;
                case 'toggle-bookmark': {
                    const slug = (actionEl.getAttribute('data-slug') || '').trim();
                    const title = (actionEl.getAttribute('data-title') || '').trim();
                    const category = (actionEl.getAttribute('data-category') || '').trim();
                    if (slug) toggleMirrorBookmark({ slug, title, category });
                    break;
                }
                case 'remove-bookmark': {
                    const slug = (actionEl.getAttribute('data-slug') || '').trim();
                    if (slug) toggleMirrorBookmark({ slug });
                    break;
                }
                case 'toggle-zen-mode':
                    toggleMirrorZenMode();
                    break;
                case 'toggle-series-list': {
                    const list = document.getElementById('postSeriesList');
                    if (list) {
                        const willOpen = list.hidden;
                        list.hidden = !willOpen;
                        actionEl.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                        const sp = actionEl.querySelector('span:last-child');
                        if (sp) sp.textContent = willOpen ? '收起目录' : '展开目录';
                    }
                    break;
                }
                case 'toggle-sponsor': {
                    const body = document.getElementById('postSponsorBody');
                    if (body) {
                        const willOpen = body.hidden;
                        body.hidden = !willOpen;
                        actionEl.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                    }
                    break;
                }
                default:
                    break;
            }
        });
    }

    function isStaticUserBusyEditing() {
        const active = document.activeElement;
        if (active) {
            const tag = (active.tagName || '').toUpperCase();
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
                return true;
            }
        }
        const searchModal = document.getElementById('searchModal');
        if (searchModal && searchModal.classList.contains('active')) return true;
        return false;
    }

    function showStaticUpdateBanner(text) {
        let banner = document.getElementById('liveUpdateBanner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'liveUpdateBanner';
            banner.className = 'live-update-banner';
            banner.setAttribute('role', 'status');

            const label = document.createElement('span');
            label.className = 'live-update-banner-text';

            const reloadBtn = document.createElement('button');
            reloadBtn.type = 'button';
            reloadBtn.className = 'live-update-banner-btn';
            setButtonIcon(reloadBtn, 'refresh', '立即刷新');
            reloadBtn.addEventListener('click', () => window.location.reload());

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'live-update-banner-close';
            closeBtn.setAttribute('aria-label', '关闭刷新提示');
            setButtonIcon(closeBtn, 'close', '');
            closeBtn.addEventListener('click', () => { banner.hidden = true; });

            banner.appendChild(label);
            banner.appendChild(reloadBtn);
            banner.appendChild(closeBtn);
            document.body.appendChild(banner);
        }
        const labelEl = banner.querySelector('.live-update-banner-text');
        if (labelEl) labelEl.textContent = text || '站点新版本已就绪';
        banner.hidden = false;
    }

    function initStaticRealtimeWsClient() {
        if (window._blymStaticWsInitialized || typeof WebSocket === 'undefined') return;
        window._blymStaticWsInitialized = true;

        const apiUrl = new URL(getApiBase());
        const wsProto = apiUrl.protocol === 'http:' ? 'ws:' : 'wss:';
        const wsUrl = `${wsProto}//${apiUrl.host}/ws`;
        const currentBuildId = getMeta('blym-build-id', '');

        let ws = null;
        let retryMs = 4000;
        let closedByPage = false;
        let pendingStaticBuildId = '';

        const triggerStaticReload = (buildId) => {
            if (isStaticUserBusyEditing() || document.visibilityState === 'hidden') {
                pendingStaticBuildId = buildId;
                showStaticUpdateBanner('新版本内容已部署完成，点击即可刷新查看');
                return;
            }
            showToast('博客最新内容已上线，正在为您刷新...');
            setTimeout(() => {
                window.location.reload();
            }, 1200);
        };

        const verifySameOriginBuildReady = async (targetBuildId, allowRetry) => {
            try {
                const res = await fetch(`/build-meta.json?_=${Date.now()}`, { cache: 'no-store' });
                if (res.ok) {
                    const meta = await res.json();
                    const remoteBuild = String(meta?.build_id || '');
                    if (remoteBuild && remoteBuild !== currentBuildId && (!targetBuildId || remoteBuild === targetBuildId)) {
                        triggerStaticReload(remoteBuild);
                        return;
                    }
                }
            } catch (_) {}

            if (allowRetry) {
                setTimeout(() => verifySameOriginBuildReady(targetBuildId, false), 4500);
            }
        };

        const connect = () => {
            if (closedByPage || document.visibilityState === 'hidden') return;
            try {
                ws = new WebSocket(wsUrl);
            } catch (_) {
                scheduleReconnect();
                return;
            }
            ws.addEventListener('open', () => {
                retryMs = 4000;
            });
            ws.addEventListener('message', (ev) => {
                let msg;
                try {
                    msg = JSON.parse(String(ev.data || '{}'));
                } catch (_) {
                    return;
                }
                if (!msg || msg.type !== 'content_updated' || msg.target !== 'static') return;
                const incomingBuild = String(msg.build_id || '');
                if (!incomingBuild || (currentBuildId && incomingBuild === currentBuildId)) return;
                verifySameOriginBuildReady(incomingBuild, true);
            });
            ws.addEventListener('close', () => {
                ws = null;
                if (!closedByPage) scheduleReconnect();
            });
            ws.addEventListener('error', () => {
                if (ws) {
                    try { ws.close(); } catch (_) {}
                }
            });
        };

        const scheduleReconnect = () => {
            if (closedByPage) return;
            setTimeout(() => {
                retryMs = Math.min(60000, Math.round(retryMs * 1.8));
                connect();
            }, retryMs);
        };

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                if (pendingStaticBuildId && !isStaticUserBusyEditing()) {
                    const bid = pendingStaticBuildId;
                    pendingStaticBuildId = '';
                    triggerStaticReload(bid);
                    return;
                }
                if (!ws) connect();
            }
        });
        window.addEventListener('beforeunload', () => {
            closedByPage = true;
            if (ws) {
                try { ws.close(); } catch (_) {}
            }
        });

        connect();
    }

    function initArchiveHeatmapInteraction() {
        const card = document.querySelector('.archive-heatmap-card');
        if (!card || card.dataset.bound === '1') return;
        card.dataset.bound = '1';
        const tooltip = document.getElementById('archiveHeatmapTooltip');
        const clearBtn = document.getElementById('archiveDateClearBtn');

        const showTip = (cell) => {
            if (!tooltip || !cell) return;
            const dateStr = cell.getAttribute('data-date') || '';
            const countVal = parseInt(cell.getAttribute('data-count') || '0', 10);
            tooltip.textContent = `${dateStr}：${countVal} 篇文章`;
            tooltip.hidden = false;
        };
        card.addEventListener('mouseover', (e) => {
            const cell = e.target.closest('.heatmap-cell');
            if (cell) showTip(cell);
        });
        card.addEventListener('focusin', (e) => {
            const cell = e.target.closest('.heatmap-cell');
            if (cell) showTip(cell);
        });
        card.addEventListener('mouseleave', () => {
            if (tooltip) tooltip.hidden = true;
        });
        card.addEventListener('click', (e) => {
            const cell = e.target.closest('.heatmap-cell');
            if (!cell) return;
            const dateStr = cell.getAttribute('data-date') || '';
            const countVal = parseInt(cell.getAttribute('data-count') || '0', 10);
            if (!dateStr || countVal <= 0) return;
            const rows = Array.from(document.querySelectorAll('.archive-item-row'));
            let firstMatch = null;
            rows.forEach((row) => {
                const match = row.getAttribute('data-date') === dateStr;
                row.classList.toggle('is-highlighted', match);
                if (match && !firstMatch) firstMatch = row;
            });
            if (clearBtn) clearBtn.hidden = !firstMatch;
            if (firstMatch) firstMatch.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    }

    function initStaticSharePosterModal() {
        const currentModal = document.getElementById('sharePosterModal');
        if (!currentModal) return;

        document.querySelectorAll('body > #sharePosterModal').forEach((stale) => {
            if (stale !== currentModal) stale.remove();
        });

        if (document.documentElement.dataset.staticPosterGlobalBound === '1') return;
        document.documentElement.dataset.staticPosterGlobalBound = '1';

        const QR_ECC_CODEWORDS_L = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18];
        const QR_TOTAL_BLOCKS_L  = [0, 1,  1,  1,  1,  1,  2,  2,  2,  2,  4];
        const QR_TOTAL_CW        = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
        const QR_ALIGN_POS = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
        const gfMul = (a, b) => {
            let p = 0;
            for (let i = 0; i < 8; i++) {
                if (b & 1) p ^= a;
                const hi = a & 0x80;
                a = (a << 1) & 0xff;
                if (hi) a ^= 0x11d;
                b >>= 1;
            }
            return p;
        };
        const rsComputeEcc = (data, eccLen) => {
            let gen = [1];
            let root = 1;
            for (let i = 0; i < eccLen; i++) {
                const next = new Array(gen.length + 1).fill(0);
                for (let j = 0; j < gen.length; j++) {
                    next[j] ^= gen[j];
                    next[j + 1] ^= gfMul(gen[j], root);
                }
                gen = next;
                root = gfMul(root, 2);
            }
            const rem = new Array(eccLen).fill(0);
            for (const b of data) {
                const factor = b ^ rem[0];
                rem.shift();
                rem.push(0);
                for (let i = 0; i < eccLen; i++) rem[i] ^= gfMul(gen[i + 1], factor);
            }
            return rem;
        };
        const encodeQr = (text) => {
            const bytes = Array.from(new TextEncoder().encode(String(text || 'https://blog.119567.xyz')));
            let ver = 1;
            for (; ver <= 10; ver++) {
                const cap = QR_TOTAL_CW[ver] - QR_ECC_CODEWORDS_L[ver] * QR_TOTAL_BLOCKS_L[ver];
                if (Math.ceil(((ver >= 10 ? 20 : 12) + bytes.length * 8) / 8) <= cap) break;
            }
            if (ver > 10) ver = 10;
            const eccPerBlk = QR_ECC_CODEWORDS_L[ver];
            const blocks = QR_TOTAL_BLOCKS_L[ver];
            const totalData = QR_TOTAL_CW[ver] - eccPerBlk * blocks;
            const bits = [];
            const push = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
            push(0b0100, 4);
            push(Math.min(bytes.length, totalData - 2), ver >= 10 ? 16 : 8);
            for (let i = 0; i < Math.min(bytes.length, totalData - 2); i++) push(bytes[i], 8);
            while (bits.length < totalData * 8 && bits.length < totalData * 8 - 4) bits.push(0);
            while (bits.length % 8 !== 0) bits.push(0);
            const dataCw = [];
            for (let i = 0; i < bits.length; i += 8) {
                let v = 0;
                for (let j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] || 0);
                dataCw.push(v);
            }
            for (let t = 0; dataCw.length < totalData; t++) dataCw.push(t % 2 === 0 ? 0xEC : 0x11);
            const shortLen = Math.floor(totalData / blocks);
            const numLong = totalData % blocks;
            const dBlks = [];
            const eBlks = [];
            let off = 0;
            for (let b = 0; b < blocks; b++) {
                const len = shortLen + (b >= blocks - numLong ? 1 : 0);
                const sl = dataCw.slice(off, off + len);
                off += len;
                dBlks.push(sl);
                eBlks.push(rsComputeEcc(sl, eccPerBlk));
            }
            const finalCw = [];
            const maxL = Math.max(...dBlks.map((b) => b.length));
            for (let i = 0; i < maxL; i++) for (const blk of dBlks) if (i < blk.length) finalCw.push(blk[i]);
            for (let i = 0; i < eccPerBlk; i++) for (const blk of eBlks) finalCw.push(blk[i]);
            const size = ver * 4 + 17;
            const mods = Array.from({ length: size }, () => new Array(size).fill(false));
            const fn = Array.from({ length: size }, () => new Array(size).fill(false));
            const setM = (r, c, d) => { if (r >= 0 && r < size && c >= 0 && c < size) { mods[r][c] = !!d; fn[r][c] = true; } };
            const finder = (r0, c0) => {
                for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
                    const in7 = r >= 0 && r <= 6 && c >= 0 && c <= 6;
                    setM(r0 + r, c0 + c, in7 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)));
                }
            };
            finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
            for (const r of QR_ALIGN_POS[ver]) for (const c of QR_ALIGN_POS[ver]) {
                if ((r < 9 && c < 9) || (r < 9 && c > size - 9) || (r > size - 9 && c < 9)) continue;
                for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setM(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
            }
            for (let i = 8; i < size - 8; i++) { setM(6, i, i % 2 === 0); setM(i, 6, i % 2 === 0); }
            setM(size - 8, 8, true);
            for (let i = 0; i <= 8; i++) { if (!fn[8][i]) setM(8, i, false); if (!fn[i][8]) setM(i, 8, false); }
            for (let i = size - 8; i < size; i++) { if (!fn[8][i]) setM(8, i, false); if (!fn[i][8]) setM(i, 8, false); }
            if (ver >= 7) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { setM(i, size - 11 + j, false); setM(size - 11 + j, i, false); }
            const allBits = [];
            for (const cw of finalCw) for (let b = 7; b >= 0; b--) allBits.push((cw >> b) & 1);
            let bi = 0;
            for (let right = size - 1; right >= 1; right -= 2) {
                if (right === 6) right = 5;
                for (let vert = 0; vert < size; vert++) {
                    const r = (((right + 1) & 2) === 0) ? size - 1 - vert : vert;
                    for (let j = 0; j < 2; j++) {
                        const c = right - j;
                        if (!fn[r][c]) {
                            let bit = bi < allBits.length ? allBits[bi++] : 0;
                            if (((r + c) % 2) === 0) bit ^= 1;
                            mods[r][c] = bit === 1;
                        }
                    }
                }
            }
            const fmt = 0b111011111000100;
            for (let i = 0; i <= 5; i++) mods[8][i] = ((fmt >> i) & 1) === 1;
            mods[8][7] = ((fmt >> 6) & 1) === 1; mods[8][8] = ((fmt >> 7) & 1) === 1; mods[7][8] = ((fmt >> 8) & 1) === 1;
            for (let i = 9; i < 15; i++) mods[14 - i][8] = ((fmt >> i) & 1) === 1;
            for (let i = 0; i < 8; i++) mods[8][size - 1 - i] = ((fmt >> i) & 1) === 1;
            for (let i = 8; i < 15; i++) mods[size - 15 + i][8] = ((fmt >> i) & 1) === 1;
            return mods;
        };

        const rrect = (ctx, x, y, w, h, r) => {
            ctx.beginPath();
            ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
            ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
            ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
        };

        const render = (meta) => {
            const canvas = document.getElementById('sharePosterCanvas');
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            const W = canvas.width;
            const H = canvas.height;
            const g = ctx.createLinearGradient(0, 0, W, H);
            g.addColorStop(0, '#ecfdf5'); g.addColorStop(0.55, '#d1fae5'); g.addColorStop(1, '#e0f2fe');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, W, H);

            ctx.save();
            ctx.shadowColor = 'rgba(15, 23, 42, 0.10)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 18;
            rrect(ctx, 56, 60, W - 112, H - 120, 36);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
            ctx.fill();
            ctx.restore();

            const padX = 110;
            ctx.fillStyle = '#0f172a';
            ctx.font = '700 28px "MiSans L3", "MiSans", "PingFang SC", sans-serif';
            ctx.fillText('白鹿原嚒的博客', padX, 146);
            ctx.fillStyle = '#5AA85E';
            ctx.font = '600 20px "MiSans L3", "MiSans", sans-serif';
            ctx.fillText(meta.cat || '精选文章', padX, 188);

            const wrap = (text, mw, ml) => {
                const chars = Array.from(String(text || '').trim());
                const lines = []; let cur = '';
                for (const ch of chars) {
                    if (ctx.measureText(cur + ch).width > mw && cur) {
                        lines.push(cur); cur = ch;
                        if (lines.length >= ml) break;
                    } else cur += ch;
                }
                if (cur && lines.length < ml) lines.push(cur);
                if (lines.length === ml && chars.length > lines.join('').length) lines[ml - 1] = lines[ml - 1].slice(0, -1) + '…';
                return lines;
            };

            ctx.fillStyle = '#0f172a';
            ctx.font = '700 44px "MiSans L3", "MiSans", sans-serif';
            let y = 290;
            for (const line of wrap(meta.title || document.title, W - padX * 2, 4)) { ctx.fillText(line, padX, y); y += 62; }
            y += 24;
            ctx.fillStyle = '#475569';
            ctx.font = '400 26px "MiSans L3", "MiSans", sans-serif';
            for (const line of wrap(meta.summary || '扫码前往阅读全文', W - padX * 2, 5)) { ctx.fillText(line, padX, y); y += 44; }
            ctx.fillStyle = '#64748b';
            ctx.font = '500 22px "MiSans L3", "MiSans", sans-serif';
            ctx.fillText(`发布于 ${meta.date || ''}`, padX, 780);

            const qrSize = 186; const qrX = W - padX - qrSize; const qrY = 858;
            rrect(ctx, qrX - 12, qrY - 12, qrSize + 24, qrSize + 24, 18);
            ctx.fillStyle = '#ffffff'; ctx.fill();
            const mat = encodeQr(meta.url || window.location.href);
            const cell = qrSize / mat.length;
            ctx.fillStyle = '#0f172a';
            for (let r = 0; r < mat.length; r++) for (let c = 0; c < mat.length; c++) {
                if (mat[r][c]) ctx.fillRect(qrX + c * cell, qrY + r * cell, Math.ceil(cell), Math.ceil(cell));
            }
            ctx.fillStyle = '#0f172a'; ctx.font = '700 26px "MiSans L3", "MiSans", sans-serif';
            ctx.fillText('扫码阅读原文', padX, 922);
            ctx.fillStyle = '#475569'; ctx.font = '400 20px "MiSans L3", "MiSans", sans-serif';
            ctx.fillText(String(meta.url || '').replace(/^https?:\/\//i, '').slice(0, 42), padX, 962);
        };

        const resolveActiveModal = () => {
            const insideMain = document.querySelector('main #sharePosterModal');
            const atBody = document.querySelector('body > #sharePosterModal');
            if (insideMain && atBody && insideMain !== atBody) {
                atBody.remove();
            }
            return document.getElementById('sharePosterModal');
        };

        const closePosterModal = () => {
            const active = document.getElementById('sharePosterModal');
            if (active) active.hidden = true;
            document.body.style.overflow = '';
        };

        document.addEventListener('click', (e) => {
            const openBtn = e.target.closest('[data-action="open-share-poster"]');
            if (openBtn) {
                const modal = resolveActiveModal();
                if (!modal) return;
                if (modal.parentElement !== document.body) {
                    document.body.appendChild(modal);
                }
                modal.hidden = false;
                document.body.style.overflow = 'hidden';
                render({
                    title: openBtn.getAttribute('data-post-title') || document.title,
                    url: openBtn.getAttribute('data-post-url') || window.location.href,
                    summary: openBtn.getAttribute('data-post-summary') || '',
                    date: openBtn.getAttribute('data-post-date') || '',
                    cat: openBtn.getAttribute('data-post-cat') || '精选文章',
                });
                return;
            }
            const activeModal = document.getElementById('sharePosterModal');
            if (activeModal && !activeModal.hidden && (e.target === activeModal || e.target.closest('[data-action="close-share-poster"]'))) {
                closePosterModal();
                return;
            }
            if (e.target.closest('[data-action="download-share-poster"]')) {
                const canvas = document.getElementById('sharePosterCanvas');
                if (!canvas) return;
                const a = document.createElement('a');
                a.download = `share-card-${Date.now()}.png`;
                a.href = canvas.toDataURL('image/png');
                a.click();
                showToast('分享海报已保存！');
            }
        });

        document.addEventListener('keydown', (e) => {
            const activeModal = document.getElementById('sharePosterModal');
            if (e.key === 'Escape' && activeModal && !activeModal.hidden) {
                closePosterModal();
            }
        });
    }

    // =========================================================================
    // 静态镜像站：阅读前提醒 / 访问密码解锁 / 专栏连载 / 打赏 / 书签 / Zen / 断点续读
    // =========================================================================
    const MIRROR_BOOKMARKS_KEY = 'blym_blog_bookmarks';
    const MIRROR_PROGRESS_KEY = 'blym_reading_progress';

    function getPreReadAckKey(slug, version) {
        return `blym_preread_${String(slug || 'post').replace(/[^a-zA-Z0-9_-]/g, '_')}_${String(version || 'v1').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    }

    function isMirrorPreReadAcknowledged(slug, policy, version) {
        if (!slug || policy === 'always') return false;
        const key = getPreReadAckKey(slug, version);
        try {
            if (policy === 'day_24h') {
                const exp = Number(localStorage.getItem(key) || 0);
                if (exp > Date.now()) return true;
                localStorage.removeItem(key);
                return false;
            }
            return sessionStorage.getItem(key) === '1';
        } catch (_) {
            return false;
        }
    }

    function markMirrorPreReadAcknowledged(slug, policy, version) {
        if (!slug || policy === 'always') return;
        const key = getPreReadAckKey(slug, version);
        try {
            if (policy === 'day_24h') {
                localStorage.setItem(key, String(Date.now() + 86400 * 1000));
            } else {
                sessionStorage.setItem(key, '1');
            }
        } catch (_) {}
    }

    function ensureMirrorPreReadContainers() {
        const card = document.querySelector('article.post-detail-card');
        if (!card) return { banner: null, overlay: null };
        let banner = document.getElementById('postPreReadBanner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'postPreReadBanner';
            banner.className = 'post-pre-read-banner tone-warning';
            banner.hidden = true;
            banner.innerHTML = `
                <div class="pre-read-banner-head">
                    <span class="pre-read-badge" id="preReadBannerBadge">${svgHtml('warning')} <span>阅读提示</span></span>
                    <strong class="pre-read-title" id="preReadBannerTitle"></strong>
                </div>
                <div class="pre-read-banner-body" id="preReadBannerBody"></div>
            `;
            const header = card.querySelector('.post-detail-header');
            if (header) header.insertAdjacentElement('afterend', banner);
            else card.prepend(banner);
        }

        let overlay = document.getElementById('postPreReadOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'postPreReadOverlay';
            overlay.className = 'post-pre-read-overlay';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-labelledby', 'preReadModalTitle');
            overlay.hidden = true;
            overlay.innerHTML = `
                <div class="post-pre-read-modal tone-warning" id="postPreReadModalCard">
                    <div class="pre-read-modal-accent"></div>
                    <div class="pre-read-modal-header">
                        <span class="pre-read-badge" id="preReadModalBadge">${svgHtml('warning')} <span>阅读前提醒</span></span>
                    </div>
                    <h2 class="pre-read-modal-title" id="preReadModalTitle">阅读前提醒</h2>
                    <div class="pre-read-modal-body" id="preReadModalBody"></div>
                    <div class="pre-read-modal-actions">
                        <a href="/" class="btn btn-ghost btn-sm">${svgHtml('arrow-left')} <span>返回列表</span></a>
                        <button type="button" class="btn btn-primary btn-sm" id="preReadConfirmBtn" data-action="confirm-pre-read">
                            ${svgHtml('check')} <span>我已了解并继续阅读</span>
                        </button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
        }
        return { banner, overlay };
    }

    function applyMirrorPreReadNotice(notice) {
        const { slug } = getCurrentPostContext();
        const { banner, overlay } = ensureMirrorPreReadContainers();
        const proseEl = document.getElementById('articleProse');
        const modalCard = document.getElementById('postPreReadModalCard');

        if (!notice || !notice.display_mode) {
            if (banner) banner.hidden = true;
            if (overlay) {
                overlay.hidden = true;
                overlay.setAttribute('data-notice-enabled', '0');
            }
            if (proseEl) proseEl.classList.remove('is-pre-read-locked');
            document.body.classList.remove('has-pre-read-modal');
            return;
        }

        const mode = notice.display_mode === 'before_read_modal' ? 'before_read_modal' : 'top_banner';
        const tone = ['info', 'warning', 'danger', 'emerald'].includes(notice.tone) ? notice.tone : 'warning';
        const badgeText = notice.badge || '阅读提示';
        const titleText = notice.title || '阅读前提醒';
        const titleHtml = notice.title_html
            ? String(notice.title_html).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=/gi, ' data-x=')
            : '';
        const bodyHtml = notice.content_html || '';
        const policy = ['always', 'session', 'day_24h'].includes(notice.remember_policy) ? notice.remember_policy : 'session';
        const version = notice.version || 'v1';
        const confirmText = notice.confirm_text || '我已了解并继续阅读';

        if (mode === 'top_banner') {
            if (overlay) overlay.hidden = true;
            if (proseEl) proseEl.classList.remove('is-pre-read-locked');
            document.body.classList.remove('has-pre-read-modal');
            if (banner) {
                banner.classList.remove('tone-info', 'tone-warning', 'tone-danger', 'tone-emerald');
                banner.classList.add(`tone-${tone}`);
                const bSpan = document.querySelector('#preReadBannerBadge span:last-child');
                if (bSpan) bSpan.textContent = badgeText;
                const tEl = document.getElementById('preReadBannerTitle');
                const bodyEl = document.getElementById('preReadBannerBody');
                if (tEl) {
                    if (titleHtml) tEl.innerHTML = titleHtml;
                    else tEl.textContent = titleText;
                }
                if (bodyEl) bodyEl.innerHTML = bodyHtml;
                banner.hidden = false;
            }
            return;
        }

        if (banner) banner.hidden = true;
        if (!overlay) return;
        overlay.setAttribute('data-notice-enabled', '1');
        overlay.setAttribute('data-display-mode', 'before_read_modal');
        overlay.setAttribute('data-remember-policy', policy);
        overlay.setAttribute('data-notice-version', version);
        if (modalCard) {
            modalCard.classList.remove('tone-info', 'tone-warning', 'tone-danger', 'tone-emerald');
            modalCard.classList.add(`tone-${tone}`);
        }
        const mBadgeSpan = document.querySelector('#preReadModalBadge span:last-child');
        if (mBadgeSpan) mBadgeSpan.textContent = badgeText;
        const mTitle = document.getElementById('preReadModalTitle');
        const mBody = document.getElementById('preReadModalBody');
        const cBtn = document.getElementById('preReadConfirmBtn');
        if (mTitle) {
            if (titleHtml) mTitle.innerHTML = titleHtml;
            else mTitle.textContent = titleText;
        }
        if (mBody) mBody.innerHTML = bodyHtml;
        if (cBtn) {
            const cSpan = cBtn.querySelector('span:last-child');
            if (cSpan) cSpan.textContent = confirmText;
            if (cBtn.dataset.bound !== '1') {
                cBtn.dataset.bound = '1';
                cBtn.addEventListener('click', () => {
                    const curPolicy = overlay.getAttribute('data-remember-policy') || 'session';
                    const curVersion = overlay.getAttribute('data-notice-version') || 'v1';
                    markMirrorPreReadAcknowledged(slug, curPolicy, curVersion);
                    overlay.hidden = true;
                    if (proseEl) proseEl.classList.remove('is-pre-read-locked');
                    document.body.classList.remove('has-pre-read-modal');
                });
            }
        }

        if (isMirrorPreReadAcknowledged(slug, policy, version)) {
            overlay.hidden = true;
            if (proseEl) proseEl.classList.remove('is-pre-read-locked');
            document.body.classList.remove('has-pre-read-modal');
        } else {
            if (overlay.parentElement !== document.body) {
                document.body.appendChild(overlay);
            }
            overlay.hidden = false;
            if (proseEl && !proseEl.hidden) proseEl.classList.add('is-pre-read-locked');
            document.body.classList.add('has-pre-read-modal');
        }
    }

    function initMirrorPreReadNotice() {
        const overlay = document.getElementById('postPreReadOverlay');
        if (!overlay) return;
        const enabled = overlay.getAttribute('data-notice-enabled') === '1';
        const mode = overlay.getAttribute('data-display-mode') || '';
        const policy = overlay.getAttribute('data-remember-policy') || 'session';
        const version = overlay.getAttribute('data-notice-version') || 'v1';
        const { slug } = getCurrentPostContext();
        const proseEl = document.getElementById('articleProse');

        if (enabled && mode === 'before_read_modal') {
            if (isMirrorPreReadAcknowledged(slug, policy, version)) {
                overlay.hidden = true;
                if (proseEl) proseEl.classList.remove('is-pre-read-locked');
                document.body.classList.remove('has-pre-read-modal');
            } else {
                if (overlay.parentElement !== document.body) {
                    document.body.appendChild(overlay);
                }
                overlay.hidden = false;
                if (proseEl && !proseEl.hidden) proseEl.classList.add('is-pre-read-locked');
                document.body.classList.add('has-pre-read-modal');
            }
        }

        const cBtn = document.getElementById('preReadConfirmBtn');
        if (cBtn && cBtn.dataset.bound !== '1') {
            cBtn.dataset.bound = '1';
            cBtn.addEventListener('click', () => {
                markMirrorPreReadAcknowledged(slug, policy, version);
                overlay.hidden = true;
                if (proseEl) proseEl.classList.remove('is-pre-read-locked');
                document.body.classList.remove('has-pre-read-modal');
            });
        }
    }

    function hydrateMirrorSeriesNav(series) {
        const card = document.querySelector('article.post-detail-card');
        if (!card) return;
        let box = document.getElementById('postSeriesNav');
        if (!box) {
            box = document.createElement('section');
            box.id = 'postSeriesNav';
            box.className = 'post-series-card not-prose';
            box.hidden = true;
            const prose = document.getElementById('articleProse');
            if (prose) prose.insertAdjacentElement('beforebegin', box);
            else card.appendChild(box);
        }
        if (!series || !Array.isArray(series.items) || !series.items.length) {
            box.hidden = true;
            return;
        }
        const curIdx = typeof series.current_index === 'number' && series.current_index >= 0
            ? ` · 第 ${series.current_index + 1} 篇`
            : '';
        const listHtml = series.items.map((item, idx) => `
            <a href="/posts/${encodeURIComponent(item.slug)}/" class="post-series-item ${item.is_current ? 'is-current' : ''}">
                <span class="series-item-idx">${idx + 1}</span>
                <span class="series-item-title">${escHtml(item.title || item.slug)}</span>
            </a>
        `).join('');
        const prevList = document.getElementById('postSeriesList');
        const wasOpen = prevList ? !prevList.hidden : false;
        box.innerHTML = `
            <div class="post-series-head">
                <div class="post-series-title-wrap">
                    ${svgHtml('layers')}
                    <span>专栏连载：<strong>${escHtml(series.title || series.slug)}</strong></span>
                    <span class="post-series-counter">共 ${Number(series.total || series.items.length)} 篇${curIdx}</span>
                </div>
                <button type="button" class="btn btn-ghost btn-xs" id="seriesListToggleBtn" data-action="toggle-series-list" aria-expanded="${wasOpen ? 'true' : 'false'}">
                    ${svgHtml('chevron-down')} <span>${wasOpen ? '收起目录' : '展开目录'}</span>
                </button>
            </div>
            <div class="post-series-list" id="postSeriesList" ${wasOpen ? '' : 'hidden'}>${listHtml}</div>
        `;
        box.hidden = false;
    }

    function hydrateMirrorSponsorCard(sponsor) {
        const card = document.querySelector('article.post-detail-card');
        if (!card) return;
        let box = document.getElementById('postSponsorCard');
        if (!box) {
            box = document.createElement('section');
            box.id = 'postSponsorCard';
            box.className = 'post-sponsor-card not-prose';
            box.hidden = true;
            box.innerHTML = `
                <div class="post-sponsor-header">
                    <div class="post-sponsor-title-row">
                        <span class="post-sponsor-icon">${svgHtml('coffee')}</span>
                        <div>
                            <strong id="postSponsorTitle">请博主喝杯咖啡</strong>
                            <p id="postSponsorDesc"></p>
                        </div>
                    </div>
                    <button type="button" class="btn btn-primary btn-sm" id="postSponsorToggleBtn" data-action="toggle-sponsor" aria-expanded="false">
                        ${svgHtml('heart')} <span>赞赏支持</span>
                    </button>
                </div>
                <div class="post-sponsor-body" id="postSponsorBody" hidden>
                    <div class="post-sponsor-qrs" id="postSponsorQrs"></div>
                    <div class="post-sponsor-ext" id="postSponsorExt" hidden>
                        <a href="#" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" id="postSponsorExtLink">
                            ${svgHtml('external-link')} <span>前往创作者支持主页</span>
                        </a>
                    </div>
                </div>
            `;
            const endMatter = card.querySelector('.post-end-matter');
            const likeWrap = endMatter ? endMatter.querySelector('.post-like-wrap') : null;
            if (likeWrap) likeWrap.insertAdjacentElement('beforebegin', box);
            else if (endMatter) endMatter.prepend(box);
            else card.appendChild(box);
        }
        if (!sponsor || !sponsor.enabled) {
            box.hidden = true;
            return;
        }
        const tEl = document.getElementById('postSponsorTitle');
        const dEl = document.getElementById('postSponsorDesc');
        const qrsEl = document.getElementById('postSponsorQrs');
        const extEl = document.getElementById('postSponsorExt');
        const extLink = document.getElementById('postSponsorExtLink');
        if (tEl && sponsor.title) tEl.textContent = sponsor.title;
        if (dEl && sponsor.desc) dEl.textContent = sponsor.desc;
        if (qrsEl) {
            const parts = [];
            const wx = safeHttpUrl(sponsor.qr_wechat);
            const ali = safeHttpUrl(sponsor.qr_alipay);
            if (wx) parts.push(`<figure class="sponsor-qr-item"><img src="${escAttr(wx)}" alt="微信赞赏码" width="160" height="160" loading="lazy"><figcaption>微信赞赏</figcaption></figure>`);
            if (ali) parts.push(`<figure class="sponsor-qr-item"><img src="${escAttr(ali)}" alt="支付宝赞赏码" width="160" height="160" loading="lazy"><figcaption>支付宝打赏</figcaption></figure>`);
            qrsEl.innerHTML = parts.join('');
        }
        if (extEl && extLink) {
            const af = safeHttpUrl(sponsor.afdian_url);
            if (af) {
                extLink.setAttribute('href', af);
                extEl.hidden = false;
            } else {
                extEl.hidden = true;
            }
        }
        box.hidden = false;
    }

    function applyUnlockedContent(proseEl, gateEl, data) {
        if (!proseEl || !data || !data.success) return;
        proseEl.innerHTML = data.html || '';
        proseEl.hidden = false;
        if (gateEl) gateEl.hidden = true;

        const card = document.querySelector('.toc-card');
        if (card && Array.isArray(data.headings)) {
            card.querySelector('.toc-empty-hint')?.remove();
            let wrap = card.querySelector('.toc-nav-wrap');
            if (!data.headings.length) {
                wrap?.remove();
                const p = document.createElement('p');
                p.className = 'toc-empty-hint';
                p.textContent = '本文暂无章节标题';
                card.appendChild(p);
            } else {
                if (!wrap) {
                    wrap = document.createElement('div');
                    wrap.className = 'toc-nav-wrap';
                    wrap.innerHTML = '<div class="toc-sliding-indicator" data-toc-indicator aria-hidden="true"></div><ul class="toc-nav-list"></ul>';
                    card.appendChild(wrap);
                }
                const ul = wrap.querySelector('.toc-nav-list');
                if (ul) {
                    let h2 = 0;
                    ul.innerHTML = data.headings.map((h) => {
                        const d = Number(h.depth || 2);
                        if (d === 2) h2++;
                        const badge = d === 2 ? `<span class="toc-num-badge">${h2}</span>` : '<span class="toc-dot-marker" aria-hidden="true"></span>';
                        return `<li><a href="#${escAttr(h.id)}" class="toc-link${d === 3 ? ' is-sub-heading' : ''}" data-toc-link>${badge}<span class="toc-link-text">${escHtml(h.text)}</span></a></li>`;
                    }).join('');
                }
            }
        }

        const article = document.querySelector('article[data-post-slug]');
        if (article) article.setAttribute('data-access-unlocked', '1');
        initPostEnhancements();
        initMirrorReadingProgress();
    }

    function reconcileMirrorAccessState(access, slug) {
        const proseEl = document.getElementById('articleProse');
        let gateEl = document.getElementById('postAccessGate');
        if (!access || !proseEl) return;

        if (!access.is_protected) {
            return;
        }
        if (access.unlocked) {
            if (gateEl && !gateEl.hidden && slug) {
                fetch(`${getApiBase()}/api/post_unlock.php`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ slug })
                })
                    .then((r) => r.json())
                    .then((data) => {
                        if (data && data.success) applyUnlockedContent(proseEl, gateEl, data);
                    })
                    .catch(() => {});
            }
            return;
        }
        if (access.mode === 'password' && slug) {
            let storedToken = '';
            try { storedToken = sessionStorage.getItem(`blym_post_unlock_token:${slug}`) || ''; } catch (_) {}
            if (storedToken) {
                fetch(`${getApiBase()}/api/post_unlock.php`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ slug, unlock_token: storedToken })
                })
                    .then((r) => r.json())
                    .then((data) => {
                        if (data && data.success) {
                            applyUnlockedContent(proseEl, document.getElementById('postAccessGate'), data);
                        } else {
                            try { sessionStorage.removeItem(`blym_post_unlock_token:${slug}`); } catch (_) {}
                        }
                    })
                    .catch(() => {});
            }
        }

        // 未解锁但文章受保护：确保静态页不会意外露出正文并渲染解锁表单
        if (!proseEl.hidden) {
            proseEl.hidden = true;
            proseEl.innerHTML = '';
        }
        if (!gateEl) {
            gateEl = document.createElement('section');
            gateEl.id = 'postAccessGate';
            gateEl.className = 'post-access-gate not-prose';
            gateEl.setAttribute('data-mode', access.mode || 'password');
            const hintHtml = access.hint
                ? `<p class="post-access-gate-hint">${svgHtml('info')} <span>提示：${escHtml(access.hint)}</span></p>`
                : '';
            const actionHtml = access.mode === 'login'
                ? `<p class="post-access-gate-desc">请先登录统一账号后再阅读完整内容（主站登录后刷新即可解锁）。</p><a href="${getApiBase()}/sso/login.php?redirect=${encodeURIComponent(window.location.href)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">${svgHtml('login')} <span>前往主站登录解锁</span></a>`
                : `<form class="post-access-gate-form" id="postUnlockForm"><input type="password" class="post-access-input" id="postUnlockPasswordInput" placeholder="请输入阅读访问密码..." required autocomplete="off"><button type="submit" class="btn btn-primary btn-sm" id="postUnlockSubmitBtn">${svgHtml('lock-open')} <span>验证并解锁</span></button></form><p class="post-access-gate-status" id="postUnlockStatus" role="status"></p>`;
            gateEl.innerHTML = `
                <div class="post-access-gate-icon">${svgHtml('lock')}</div>
                <h2 class="post-access-gate-title">${access.mode === 'login' ? '本文仅限已登录账号阅读' : '本文已开启密码保护'}</h2>
                ${hintHtml}
                ${actionHtml}
            `;
            proseEl.insertAdjacentElement('beforebegin', gateEl);
        } else {
            gateEl.hidden = false;
        }
        initMirrorProtectedPostGate();
    }

    function initMirrorProtectedPostGate() {
        const form = document.getElementById('postUnlockForm');
        const gate = document.getElementById('postAccessGate');
        const proseEl = document.getElementById('articleProse');
        const { slug } = getCurrentPostContext();
        if (!form || !gate || !proseEl || !slug) return;
        if (form.dataset.bound === '1') return;
        form.dataset.bound = '1';

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const input = document.getElementById('postUnlockPasswordInput');
            const btn = document.getElementById('postUnlockSubmitBtn');
            const statusEl = document.getElementById('postUnlockStatus');
            const password = input ? input.value : '';
            if (!password) return;

            const origHtml = btn ? btn.innerHTML : '';
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = `${svgHtml('spinner', 'icon-spin')} <span>验证中...</span>`;
            }
            if (statusEl) {
                statusEl.textContent = '';
                statusEl.className = 'post-access-gate-status';
            }
            try {
                const res = await fetch(`${getApiBase()}/api/post_unlock.php`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ slug, password })
                });
                const data = await res.json();
                if (data && data.success) {
                    if (data.unlock_token) {
                        try { sessionStorage.setItem(`blym_post_unlock_token:${slug}`, data.unlock_token); } catch (_) {}
                    }
                    applyUnlockedContent(proseEl, gate, data);
                    showToast('文章已解锁，欢迎阅读');
                } else if (statusEl) {
                    statusEl.textContent = (data && data.message) || '访问密码不正确';
                    statusEl.className = 'post-access-gate-status is-error';
                }
            } catch (_) {
                if (statusEl) {
                    statusEl.textContent = '验证请求失败，请检查网络连接';
                    statusEl.className = 'post-access-gate-status is-error';
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = origHtml || `${svgHtml('lock-open')} <span>验证并解锁</span>`;
                }
            }
        });
    }

    function getMirrorBookmarks() {
        try {
            const arr = JSON.parse(localStorage.getItem(MIRROR_BOOKMARKS_KEY) || '[]');
            return Array.isArray(arr) ? arr.filter((x) => x && x.slug) : [];
        } catch (_) {
            return [];
        }
    }

    function setMirrorBookmarks(list) {
        const clean = Array.isArray(list) ? list.slice(0, 200) : [];
        try { localStorage.setItem(MIRROR_BOOKMARKS_KEY, JSON.stringify(clean)); } catch (_) {}
        return clean;
    }

    function syncMirrorBookmarksUI() {
        const list = getMirrorBookmarks();
        const badge = document.getElementById('headerBookmarksBadge');
        const mobileBadge = document.getElementById('mobileToolsBadge');
        const mobileCount = document.getElementById('mobileBookmarksCount');
        const badgeText = list.length > 99 ? '99+' : String(list.length);
        [badge, mobileBadge, mobileCount].forEach((b) => {
            if (!b) return;
            if (list.length > 0) {
                b.textContent = badgeText;
                b.hidden = false;
                b.style.display = '';
            } else {
                b.textContent = '0';
                b.hidden = true;
                b.style.display = 'none';
            }
        });
        const postBtn = document.getElementById('postBookmarkBtn');
        if (postBtn) {
            const slug = (postBtn.getAttribute('data-slug') || '').trim();
            const isBm = list.some((x) => x.slug === slug);
            postBtn.classList.toggle('is-active', isBm);
            postBtn.setAttribute('aria-pressed', isBm ? 'true' : 'false');
            const label = postBtn.querySelector('span:last-child');
            if (label) label.textContent = isBm ? '已收藏' : '收藏';
        }
    }

    function renderMirrorBookmarksList() {
        const container = document.getElementById('bookmarksModalList');
        if (!container) return;
        const list = getMirrorBookmarks();
        if (!list.length) {
            container.innerHTML = '<div class="bookmarks-empty-hint">暂无收藏文章，阅读时点击顶栏或文章标题旁的书签图标即可加入。</div>';
            return;
        }
        container.innerHTML = list.map((item) => {
            const href = `/posts/${encodeURIComponent(item.slug)}/`;
            return `
                <div class="bookmark-drawer-item">
                    <a href="${escAttr(href)}" class="bookmark-drawer-link" data-action="close-bookmarks">
                        <div class="bookmark-drawer-title">${escHtml(item.title || item.slug)}</div>
                        <div class="bookmark-drawer-meta">
                            <span class="bookmark-drawer-cat">${escHtml(item.category || '精选文章')}</span>
                        </div>
                    </a>
                    <div class="bookmark-drawer-actions">
                        <button type="button" class="btn-icon btn-xs" data-action="remove-bookmark" data-slug="${escAttr(item.slug)}" aria-label="移出收藏">${svgHtml('close')}</button>
                    </div>
                </div>
            `;
        }).join('');
    }

    function openMirrorBookmarksModal() {
        const modal = document.getElementById('bookmarksModal');
        if (!modal) return;
        renderMirrorBookmarksList();
        modal.classList.remove('closing');
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
    }

    function closeMirrorBookmarksModal() {
        const modal = document.getElementById('bookmarksModal');
        if (!modal || !modal.classList.contains('active')) return;
        modal.classList.add('closing');
        setTimeout(() => {
            modal.classList.remove('active', 'closing');
            document.body.style.overflow = '';
        }, 200);
    }

    function toggleMirrorBookmark(payload) {
        const slug = String((payload && payload.slug) || '').trim();
        if (!slug) return;
        const list = getMirrorBookmarks();
        const exists = list.some((x) => x.slug === slug);
        const title = String((payload && payload.title) || document.querySelector('h1.post-detail-title')?.textContent || slug).trim();
        const category = String((payload && payload.category) || '').trim();
        const next = exists
            ? list.filter((x) => x.slug !== slug)
            : [{ slug, title, category, saved_at: Math.floor(Date.now() / 1000) }, ...list];
        setMirrorBookmarks(next);
        syncMirrorBookmarksUI();
        renderMirrorBookmarksList();
        showToast(exists ? '已移出稍后阅读收藏' : '已加入稍后阅读收藏');
    }

    function clearMirrorBookmarks() {
        setMirrorBookmarks([]);
        syncMirrorBookmarksUI();
        renderMirrorBookmarksList();
        showToast('已清空收藏列表');
    }

    function toggleMirrorZenMode(forceState) {
        const next = typeof forceState === 'boolean'
            ? forceState
            : !document.body.classList.contains('is-zen-reading');
        document.body.classList.toggle('is-zen-reading', next);
        const bar = document.getElementById('zenFloatingBar');
        if (bar) bar.hidden = !next;
        const btn = document.getElementById('postZenBtn');
        if (btn) {
            btn.classList.toggle('is-active', next);
            btn.setAttribute('aria-pressed', next ? 'true' : 'false');
            const sp = btn.querySelector('span:last-child');
            if (sp) sp.textContent = next ? '退出专注' : '专注';
        }
    }

    async function triggerMirrorRandomWalk(triggerEl) {
        if (triggerEl && triggerEl.dataset.loading === '1') return;
        if (triggerEl) triggerEl.dataset.loading = '1';
        try {
            const { slug } = getCurrentPostContext();
            const res = await fetch(`${getApiBase()}/api/runtime.php?action=random_post&exclude=${encodeURIComponent(slug || '')}`);
            const data = await res.json();
            if (data && data.success && data.post && data.post.slug) {
                window.location.href = `/posts/${encodeURIComponent(data.post.slug)}/`;
                return;
            }
            showToast((data && data.message) || '暂无可漫步的公开文章');
        } catch (_) {
            showToast('随机漫步请求失败');
        } finally {
            if (triggerEl) triggerEl.dataset.loading = '0';
        }
    }

    function initMirrorReadingProgress() {
        const proseEl = document.getElementById('articleProse');
        const { slug } = getCurrentPostContext();
        document.getElementById('readingResumePill')?.remove();
        if (!proseEl || proseEl.hidden || !slug) return;

        try {
            const map = JSON.parse(localStorage.getItem(MIRROR_PROGRESS_KEY) || '{}');
            const saved = map && map[slug];
            if (saved && Number(saved.percent) >= 8 && Number(saved.percent) <= 92 && window.scrollY < 160) {
                const pill = document.createElement('div');
                pill.id = 'readingResumePill';
                pill.className = 'reading-resume-pill';
                pill.innerHTML = `
                    <button type="button" class="reading-resume-jump">
                        ${svgHtml('bookmark-filled')}
                        <span>上次阅读至 ${Number(saved.percent)}% · 点击继续</span>
                    </button>
                    <button type="button" class="reading-resume-close" aria-label="忽略">${svgHtml('close')}</button>
                `;
                document.body.appendChild(pill);
                pill.querySelector('.reading-resume-jump')?.addEventListener('click', () => {
                    if (saved.heading_id) {
                        const target = document.getElementById(saved.heading_id);
                        if (target) {
                            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            pill.remove();
                            return;
                        }
                    }
                    const y = proseEl.getBoundingClientRect().top + window.scrollY + Math.max(0, proseEl.offsetHeight - window.innerHeight) * (Number(saved.percent) / 100);
                    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
                    pill.remove();
                });
                pill.querySelector('.reading-resume-close')?.addEventListener('click', () => pill.remove());
                setTimeout(() => pill.remove(), 12000);
            }
        } catch (_) {}

        if (proseEl.dataset.progressBound === '1') return;
        proseEl.dataset.progressBound = '1';

        let raf = false;
        let lastPct = -1;
        window.addEventListener('scroll', () => {
            if (raf) return;
            raf = true;
            requestAnimationFrame(() => {
                raf = false;
                if (proseEl.hidden || proseEl.classList.contains('is-pre-read-locked')) return;
                const rect = proseEl.getBoundingClientRect();
                const total = Math.max(1, proseEl.offsetHeight - window.innerHeight * 0.55);
                const pct = Math.max(0, Math.min(100, Math.round((Math.max(0, -rect.top + window.innerHeight * 0.25) / total) * 100)));
                if (Math.abs(pct - lastPct) < 3 && pct !== 100) return;
                lastPct = pct;
                let headingId = '';
                proseEl.querySelectorAll('h2[id], h3[id]').forEach((h) => {
                    if (h.getBoundingClientRect().top <= 140) headingId = h.id;
                });
                try {
                    const map = JSON.parse(localStorage.getItem(MIRROR_PROGRESS_KEY) || '{}');
                    map[slug] = { percent: pct, heading_id: headingId, updated_at: Math.floor(Date.now() / 1000) };
                    localStorage.setItem(MIRROR_PROGRESS_KEY, JSON.stringify(map));
                } catch (_) {}
            });
        }, { passive: true });
    }

    function bootMirrorBridge() {
        document.querySelectorAll('body > #sharePosterModal, body > #postPreReadOverlay').forEach((m) => {
            if (!m.hidden) document.body.style.overflow = '';
            m.remove();
        });
        document.body.classList.remove('has-pre-read-modal');
        if (!document.getElementById('postZenBtn') && document.body.classList.contains('is-zen-reading')) {
            toggleMirrorZenMode(false);
        }
        const guards = [
            initThemeWatcher,
            () => { if (window.Icon && typeof window.Icon.replace === 'function') window.Icon.replace(); },
            initNavAndDock,
            initScrollChrome,
            initScrollReveal,
            initCollapsibleSidebar,
            () => probeDomainSwitchers(false),
            () => fetchSidebarWeather(false),
            () => loadCalendarMonth(currentCalYear, currentCalMonth),
            initDualWingDrawers,
            initDiffBellNotification,
            initPostEnhancements,
            initMirrorPreReadNotice,
            initMirrorProtectedPostGate,
            initMirrorReadingProgress,
            syncMirrorBookmarksUI,
            syncLivePostStats,
            initPostReactions,
            initPostRevisionHistory,
            initStaticSharePosterModal,
            initEmbedComments,
            loadUserPreferences,
            hydrateAboutFriendLinksIfNeeded,
            initSearchModal,
            initStaticSearchPage,
            initStaticArchiveFilter,
            initArchiveHeatmapInteraction,
            initStaticMomentsHydration,
            initStaticGalleryFilter,
            bindDelegatedEvents,
            initStaticRealtimeWsClient
        ];
        guards.forEach((fn) => {
            try {
                fn();
            } catch (err) {
                console.warn('Mirror bridge module fallback:', err);
            }
        });
    }

    document.addEventListener('DOMContentLoaded', bootMirrorBridge);
    document.addEventListener('astro:page-load', bootMirrorBridge);
    if (document.readyState === 'interactive' || document.readyState === 'complete') {
        bootMirrorBridge();
    }
})();
