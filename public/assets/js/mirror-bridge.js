/**
 * 静态镜像站跨源动态桥接引擎 (Static Mirror Bridge)
 * 安全引入主站样式并无状态接入 https://blog.blym.top 动态 API（阅读/点赞/评论/修订/日历/天气/站点探测）
 * 路径: blog/assets/js/mirror-bridge.js
 */
(function () {
    'use strict';

    const DEFAULT_API_BASE = 'https://blog.blym.top';
    const DEFAULT_SITE_KEY = '0x4AAAAAAGg3z34V4uRi-JMA';
    const THEME_KEY = 'blym_blog_theme';
    const THEMES = ['system', 'light', 'dark'];

    let crossOriginToken = '';
    let tokenExpiresAt = 0;
    let activeTurnstileWidgetId = null;
    let searchIndexCache = null;
    let currentCalYear = new Date().getFullYear();
    let currentCalMonth = new Date().getMonth() + 1;
    let currentActiveAudio = null;

    function getMeta(name, fallback = '') {
        const el = document.querySelector(`meta[name="${name}"]`);
        const val = el ? (el.getAttribute('content') || '').trim() : '';
        return val || fallback;
    }

    function getApiBase() {
        return getMeta('blym-api-base', DEFAULT_API_BASE).replace(/\/+$/, '');
    }

    function getTurnstileSiteKey() {
        return getMeta('blym-turnstile-sitekey', DEFAULT_SITE_KEY);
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

    function applyTheme(theme, clickEvent) {
        const root = document.documentElement;
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const effective = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;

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

    async function fetchSidebarWeather(force = false) {
        const locEl = document.getElementById('wxLocationName');
        const tempEl = document.getElementById('wxTempVal');
        const condEl = document.getElementById('wxConditionText');
        const humEl = document.getElementById('wxHumidity');
        const windEl = document.getElementById('wxWind');
        const rangeEl = document.getElementById('wxRange');
        const iconBox = document.getElementById('wxIconBox');
        const hintEl = document.getElementById('wxMobileHint');
        const refreshSvg = document.querySelector('#sidebarWeatherRefreshBtn svg');
        if (!locEl && !tempEl) return;

        if (refreshSvg) refreshSvg.classList.add('icon-spin');
        const cacheKey = 'blym_blog_weather_v1';
        let weatherData = null;

        if (!force) {
            try {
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
                const res = await fetch('https://api.blym.top/weather/', { cache: 'no-store' });
                if (!res.ok) throw new Error('Weather API failed');
                const json = await res.json();
                if (!json || !json.success || !json.weather) throw new Error('Invalid weather payload');
                weatherData = json.weather;
                try {
                    sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: weatherData }));
                } catch (_) {}
            }

            const locName = (weatherData.location && weatherData.location.name) || '西安';
            const today = Array.isArray(weatherData.daily) && weatherData.daily.length > 0 ? weatherData.daily[0] : null;
            if (locEl) locEl.textContent = locName;
            if (today) {
                if (tempEl) tempEl.textContent = `${today.high ?? '--'}°`;
                if (condEl) condEl.textContent = today.textDay || '晴朗';
                if (humEl) humEl.textContent = today.humidity ? `${today.humidity}%` : '--';
                if (windEl) windEl.textContent = today.windScale ? `${today.windDirection || ''}${today.windScale}级` : (today.windDirection || '--');
                if (rangeEl) rangeEl.textContent = `${today.low ?? '-'}~${today.high ?? '-'}°`;
                if (hintEl) hintEl.textContent = `${locName} · ${today.high ?? '--'}° ${today.textDay || ''}`;
                if (iconBox) {
                    const code = parseInt(today.codeDay, 10);
                    let iconName = 'cloud-sun';
                    if ([0, 1, 2, 3].includes(code)) iconName = 'sun';
                    else if ([10, 11, 12, 13, 14, 15, 16, 17, 18].includes(code)) iconName = 'cloud-rain';
                    else if ([4, 5, 6, 7, 8, 9].includes(code)) iconName = 'cloud';
                    iconBox.innerHTML = svgHtml(iconName) || iconBox.innerHTML;
                }
            }
        } catch (_) {
            if (locEl && locEl.textContent === '定位中...') locEl.textContent = '本地';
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

    function copySidebarHitokoto() {
        const textEl = document.getElementById('sidebarQuoteText');
        const authorEl = document.getElementById('sidebarQuoteAuthor');
        if (!textEl) return;
        const full = `${textEl.textContent} ${authorEl ? authorEl.textContent : ''}`.trim();
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(full).then(() => showToast('一言已复制到剪贴板')).catch(() => {});
        }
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

    async function initDiffBellNotification() {
        const wrap = document.getElementById('newPostNotification');
        const bellBtn = document.getElementById('diffBellBtn');
        const badgeEl = document.getElementById('diffBellBadge');
        const panel = document.getElementById('diffPanel');
        const listEl = document.getElementById('diffPanelList');
        const closeBtn = document.getElementById('diffPanelCloseBtn');
        if (!wrap || !bellBtn || !panel || !listEl) return;

        if (bellBtn.dataset.bound !== '1') {
            bellBtn.dataset.bound = '1';
            bellBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const isOpen = panel.classList.toggle('open');
                if (isOpen && badgeEl) {
                    badgeEl.hidden = true;
                    try {
                        localStorage.setItem('blym_seen_rev_ts', String(Date.now()));
                    } catch (_) {}
                }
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
            const items = revs.length ? revs : posts;
            if (!items.length) return;

            wrap.hidden = false;
            const seenTs = Number(localStorage.getItem('blym_seen_rev_ts') || '0');
            const unseen = items.filter((item) => (Date.parse(item.created_at || item.updated_at || '') || 0) > seenTs).length;
            if (badgeEl) {
                if (unseen > 0) {
                    badgeEl.textContent = String(Math.min(99, unseen));
                    badgeEl.hidden = false;
                } else {
                    badgeEl.hidden = true;
                }
            }

            listEl.textContent = '';
            items.slice(0, 8).forEach((item) => {
                const a = document.createElement('a');
                const slug = encodeURIComponent(item.slug || '');
                a.href = `/posts/${slug}?diff=1#revision-history`;
                a.className = 'diff-panel-item';

                const titleDiv = document.createElement('div');
                titleDiv.className = 'diff-panel-item-title';
                titleDiv.textContent = item.title || item.slug || '内容更新';
                a.appendChild(titleDiv);

                const metaDiv = document.createElement('div');
                metaDiv.className = 'diff-panel-item-meta';
                const msgSpan = document.createElement('span');
                msgSpan.textContent = item.commit_message || '内容已更新';
                const timeEl = document.createElement('time');
                timeEl.textContent = String(item.created_at || item.updated_at || '').slice(0, 10);
                metaDiv.appendChild(msgSpan);
                metaDiv.appendChild(timeEl);
                a.appendChild(metaDiv);

                listEl.appendChild(a);
            });
        } catch (_) {}
    }

    async function ensureCrossOriginToken(slug) {
        const nowSec = Math.floor(Date.now() / 1000);
        if (crossOriginToken && tokenExpiresAt - 60 > nowSec) {
            return crossOriginToken;
        }
        try {
            const url = `${getApiBase()}/api/comments.php?action=token&slug=${encodeURIComponent(slug || '')}`;
            const res = await fetch(url);
            if (!res.ok) return '';
            const data = await res.json();
            if (data && data.success && data.cross_origin_token) {
                crossOriginToken = data.cross_origin_token;
                tokenExpiresAt = Number(data.token_expires_at || (nowSec + 3500));
                return crossOriginToken;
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

            if (data.cross_origin_token) {
                crossOriginToken = data.cross_origin_token;
                tokenExpiresAt = Number(data.token_expires_at || (Math.floor(Date.now() / 1000) + 3500));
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
        } catch (_) {}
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

            data.revisions.forEach((rev) => {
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
                    statSpan.textContent = ` · +${diffObj.added_lines || 0} / -${diffObj.removed_lines || 0}`;
                    timeDiv.appendChild(statSpan);
                }
                item.appendChild(timeDiv);

                if (diffObj && Array.isArray(diffObj.added_preview) && diffObj.added_preview.length > 0) {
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

    function appendSafeCommentText(container, rawText) {
        const normalized = String(rawText || '').replace(/<br\s*\/?>/gi, '\n');
        const lines = normalized.split('\n');
        lines.forEach((line, idx) => {
            if (idx > 0) container.appendChild(document.createElement('br'));
            container.appendChild(document.createTextNode(line));
        });
    }

    function createCommentNode(c, depth) {
        const item = document.createElement('div');
        item.className = 'comment-item' + (depth > 0 ? ' is-reply' : '');
        item.id = `comment-${Number(c.id)}`;

        const row = document.createElement('div');
        row.className = 'comment-item-row';

        const img = document.createElement('img');
        img.className = 'comment-item-avatar';
        img.width = 38;
        img.height = 38;
        img.loading = 'lazy';
        img.alt = String(c.author_name || '访客');
        img.src = safeHttpUrl(c.avatar) || 'https://cdn.blym.top/img/myicon.png';
        row.appendChild(img);

        const main = document.createElement('div');
        main.className = 'comment-item-main';

        const meta = document.createElement('div');
        meta.className = 'comment-item-meta';

        const safeAuthorHref = safeHttpUrl(c.author_url);
        if (safeAuthorHref) {
            const a = document.createElement('a');
            a.className = 'comment-author-link';
            a.href = safeAuthorHref;
            a.target = '_blank';
            a.rel = 'nofollow noopener noreferrer';
            a.textContent = String(c.author_name || '匿名访客');
            meta.appendChild(a);
        } else {
            const sp = document.createElement('span');
            sp.className = 'comment-author-name';
            sp.textContent = String(c.author_name || '匿名访客');
            meta.appendChild(sp);
        }

        if (c.is_admin) {
            const owner = document.createElement('span');
            owner.className = 'comment-owner-badge';
            owner.textContent = '博主';
            meta.appendChild(owner);
        }

        const timeSpan = document.createElement('span');
        timeSpan.className = 'comment-item-time';
        timeSpan.textContent = String(c.created_at || '').slice(0, 16);
        meta.appendChild(timeSpan);
        main.appendChild(meta);

        const contentDiv = document.createElement('div');
        contentDiv.className = 'comment-item-content';
        appendSafeCommentText(contentDiv, c.content);
        main.appendChild(contentDiv);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'comment-item-actions';

        const replyBtn = document.createElement('button');
        replyBtn.type = 'button';
        replyBtn.className = 'comment-action-btn is-reply';
        replyBtn.setAttribute('data-action', 'reply-comment');
        replyBtn.setAttribute('data-comment-id', String(c.id));
        replyBtn.setAttribute('data-author', String(c.author_name || ''));
        setButtonIcon(replyBtn, 'reply', '回复');
        actionsDiv.appendChild(replyBtn);

        const likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        likeBtn.className = 'comment-action-btn is-like';
        likeBtn.setAttribute('data-action', 'like-comment');
        likeBtn.setAttribute('data-comment-id', String(c.id));
        const likeSlot = document.createElement('span');
        likeSlot.className = 'inline-icon-slot';
        likeSlot.setAttribute('aria-hidden', 'true');
        likeSlot.innerHTML = svgHtml('thumbs-up');
        const likeCountSpan = document.createElement('span');
        likeCountSpan.id = `commentLikes_${Number(c.id)}`;
        likeCountSpan.textContent = String(Number(c.likes || 0));
        likeBtn.appendChild(likeSlot);
        likeBtn.appendChild(document.createTextNode(' '));
        likeBtn.appendChild(likeCountSpan);
        actionsDiv.appendChild(likeBtn);

        main.appendChild(actionsDiv);
        row.appendChild(main);
        item.appendChild(row);

        if (Array.isArray(c.children) && c.children.length > 0) {
            const childWrap = document.createElement('div');
            childWrap.className = 'comment-children';
            c.children.forEach((child) => {
                childWrap.appendChild(createCommentNode(child, depth + 1));
            });
            item.appendChild(childWrap);
        }

        return item;
    }

    async function loadRemoteComments(slug) {
        const listEl = document.getElementById('commentsList');
        const totalBadge = document.getElementById('commentTotalCount');
        if (!listEl || !slug) return;

        try {
            const res = await fetch(`${getApiBase()}/api/comments.php?action=tree&slug=${encodeURIComponent(slug)}`);
            if (!res.ok) throw new Error('Comment load failed');
            const payload = await res.json();
            if (!payload || !payload.success || !payload.data) throw new Error('Invalid payload');

            const data = payload.data;
            if (payload.cross_origin_token || data.cross_origin_token) {
                crossOriginToken = payload.cross_origin_token || data.cross_origin_token;
                tokenExpiresAt = Number(payload.token_expires_at || data.token_expires_at || (Math.floor(Date.now() / 1000) + 3500));
            }

            if (totalBadge) {
                totalBadge.textContent = `${Number(data.top_count ?? data.total_count ?? 0)} 条主楼`;
            }

            const tree = Array.isArray(data.comments_tree) ? data.comments_tree : [];
            listEl.textContent = '';

            if (tree.length === 0) {
                const emptyDiv = document.createElement('div');
                emptyDiv.className = 'comments-empty-state';
                const iconDiv = document.createElement('div');
                iconDiv.className = 'comments-empty-icon';
                iconDiv.innerHTML = svgHtml('comment-dots');
                emptyDiv.appendChild(iconDiv);
                emptyDiv.appendChild(document.createTextNode('暂无评论，欢迎抢占沙发留下你的见解。'));
                listEl.appendChild(emptyDiv);
                return;
            }

            tree.forEach((node) => {
                listEl.appendChild(createCommentNode(node, 0));
            });
        } catch (_) {
            if (listEl && listEl.children.length === 0) {
                const errDiv = document.createElement('div');
                errDiv.className = 'comments-empty-state';
                errDiv.textContent = '评论列表加载失败，请确认网络连通后刷新重试。';
                listEl.appendChild(errDiv);
            }
        }
    }

    function ensureTurnstileScript() {
        if (window.turnstile && typeof window.turnstile.render === 'function') {
            return Promise.resolve(true);
        }
        if (window._blymTurnstilePromise) return window._blymTurnstilePromise;
        window._blymTurnstilePromise = new Promise((resolve) => {
            const existing = document.querySelector('script[src*="challenges.cloudflare.com/turnstile"]');
            if (existing) {
                const checkTimer = setInterval(() => {
                    if (window.turnstile && typeof window.turnstile.render === 'function') {
                        clearInterval(checkTimer);
                        resolve(true);
                    }
                }, 150);
                setTimeout(() => { clearInterval(checkTimer); resolve(Boolean(window.turnstile)); }, 8000);
                return;
            }
            const sc = document.createElement('script');
            sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
            sc.async = true;
            sc.defer = true;
            sc.onload = () => resolve(true);
            sc.onerror = () => resolve(false);
            document.head.appendChild(sc);
        });
        return window._blymTurnstilePromise;
    }

    function setTurnstileStatus(kind, msg) {
        const statusText = document.getElementById('turnstileStatusText');
        if (!statusText) return;
        const iconName = kind === 'ok' ? 'check-circle' : (kind === 'warn' ? 'warning' : 'spinner');
        const extraCls = kind === 'loading' ? 'icon-spin' : '';
        setButtonIcon(statusText, iconName, msg, extraCls);
        statusText.classList.remove('is-ok', 'is-warn');
        if (kind === 'ok') statusText.classList.add('is-ok');
        if (kind === 'warn') statusText.classList.add('is-warn');
    }

    function setReplyTo(parentId, authorName) {
        const pidEl = document.getElementById('commentParentId');
        const nameEl = document.getElementById('replyAuthorName');
        const noticeEl = document.getElementById('replyingNotice');
        const contentEl = document.getElementById('commentContent');
        if (pidEl) pidEl.value = String(parentId || 0);
        if (nameEl) nameEl.textContent = authorName || '';
        if (noticeEl) noticeEl.style.display = 'flex';
        if (contentEl) contentEl.focus();
    }

    function cancelReply() {
        const pidEl = document.getElementById('commentParentId');
        const noticeEl = document.getElementById('replyingNotice');
        if (pidEl) pidEl.value = '0';
        if (noticeEl) noticeEl.style.display = 'none';
    }

    async function likeRemoteComment(commentId, btnEl) {
        const { slug } = getCurrentPostContext();
        try {
            const token = await ensureCrossOriginToken(slug);
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers['X-Cross-Origin-Token'] = token;

            const res = await fetch(`${getApiBase()}/api/comments.php?action=like`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    comment_id: commentId,
                    source_domain: window.location.hostname || 'blog.119567.xyz',
                    cross_origin_token: token
                })
            });
            const data = await res.json();
            if (data && data.success) {
                const countEl = document.getElementById(`commentLikes_${commentId}`);
                const nextVal = (data.data && data.data.likes !== undefined) ? data.data.likes : data.likes;
                if (countEl && nextVal !== undefined) countEl.textContent = String(nextVal);
                if (btnEl) {
                    btnEl.classList.add('is-reply');
                    const icon = btnEl.querySelector('svg');
                    if (icon) icon.classList.add('heart-burst');
                }
            } else {
                showToast((data && data.message) || '操作失败');
            }
        } catch (_) {
            showToast('网络请求异常');
        }
    }

    async function initMirrorComments() {
        const section = document.getElementById('comments');
        const form = document.getElementById('commentForm');
        const container = document.getElementById('commentTurnstileContainer');
        const { slug } = getCurrentPostContext();
        if (!section || !form || !slug) return;

        loadRemoteComments(slug);

        const domainInput = document.getElementById('commentSourceDomain');
        if (domainInput) {
            domainInput.value = window.location.hostname || 'blog.119567.xyz';
        }

        if (activeTurnstileWidgetId !== null && window.turnstile && typeof window.turnstile.remove === 'function') {
            try { window.turnstile.remove(activeTurnstileWidgetId); } catch (_) {}
            activeTurnstileWidgetId = null;
        }

        if (container) {
            container.textContent = '';
            const loaded = await ensureTurnstileScript();
            if (loaded && window.turnstile && typeof window.turnstile.render === 'function') {
                const sitekey = container.getAttribute('data-sitekey') || getTurnstileSiteKey();
                const action = container.getAttribute('data-action') || 'comment';
                const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
                try {
                    activeTurnstileWidgetId = window.turnstile.render(container, {
                        sitekey,
                        action,
                        theme,
                        callback: (token) => {
                            const input = document.getElementById('turnstileTokenInput');
                            if (input) input.value = token || '';
                            setTurnstileStatus('ok', '人机验证已通过');
                        },
                        'expired-callback': () => {
                            const input = document.getElementById('turnstileTokenInput');
                            if (input) input.value = '';
                            setTurnstileStatus('warn', '验证已过期或待校验');
                        },
                        'error-callback': () => {
                            const input = document.getElementById('turnstileTokenInput');
                            if (input) input.value = '';
                            setTurnstileStatus('warn', '人机校验未就绪');
                        }
                    });
                } catch (_) {}
            } else {
                setTurnstileStatus('warn', 'Turnstile 组件加载超时');
            }
        }

        if (form.dataset.bound !== '1') {
            form.dataset.bound = '1';
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                const tsVal = (document.getElementById('turnstileTokenInput')?.value || '').trim();
                if (!tsVal) {
                    showToast('请先完成 Cloudflare 人机安全校验后再发送评论');
                    return;
                }

                const submitBtn = document.getElementById('commentSubmitBtn');
                if (submitBtn) {
                    submitBtn.disabled = true;
                    setButtonIcon(submitBtn, 'spinner', '提交中...', 'icon-spin');
                }

                try {
                    const token = await ensureCrossOriginToken(slug);
                    const fd = new FormData(form);
                    fd.set('slug', slug);
                    fd.set('source_domain', window.location.hostname || 'blog.119567.xyz');
                    if (token) fd.set('cross_origin_token', token);

                    const res = await fetch(`${getApiBase()}/api/comments.php?action=submit`, {
                        method: 'POST',
                        headers: token ? { 'X-Cross-Origin-Token': token } : {},
                        body: fd
                    });
                    const data = await res.json();
                    if (data && data.success) {
                        showToast(data.message || '评论已提交');
                        form.reset();
                        if (domainInput) domainInput.value = window.location.hostname || 'blog.119567.xyz';
                        cancelReply();
                        const tsInput = document.getElementById('turnstileTokenInput');
                        if (tsInput) tsInput.value = '';
                        setTurnstileStatus('warn', '请重新完成校验');
                        if (window.turnstile && typeof window.turnstile.reset === 'function') {
                            try { window.turnstile.reset(activeTurnstileWidgetId); } catch (_) {}
                        }
                        await loadRemoteComments(slug);
                    } else {
                        showToast((data && data.message) || '评论提交失败，请检查内容后重试');
                        if (window.turnstile && typeof window.turnstile.reset === 'function') {
                            try { window.turnstile.reset(activeTurnstileWidgetId); } catch (_) {}
                        }
                    }
                } catch (_) {
                    showToast('网络请求异常，评论发送失败');
                } finally {
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        setButtonIcon(submitBtn, 'paper-plane', '发送评论');
                    }
                }
            });
        }

        if (section.dataset.delegated !== '1') {
            section.dataset.delegated = '1';
            section.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-action]');
                if (!btn) return;
                const act = btn.getAttribute('data-action');
                const cid = parseInt(btn.getAttribute('data-comment-id') || '0', 10);
                if (act === 'cancel-reply') cancelReply();
                else if (act === 'reply-comment' && cid) setReplyTo(cid, btn.getAttribute('data-author') || '');
                else if (act === 'like-comment' && cid) likeRemoteComment(cid, btn);
            });
        }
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
            const matched = list.filter((item) => {
                const hay = `${item.title || ''} ${item.summary || ''} ${item.category || ''} ${(item.tags || []).join(' ')}`.toLowerCase();
                return hay.includes(q);
            }).slice(0, 10);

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

    function initStaticArchiveFilter() {
        const root = document.getElementById('archiveTimelineRoot');
        if (!root) return;
        const params = new URLSearchParams(window.location.search);
        const cat = (params.get('category') || '').trim().toLowerCase();
        const tag = (params.get('tag') || '').trim().toLowerCase();
        if (!cat && !tag) return;

        root.querySelectorAll('.archive-year-section').forEach((sec) => {
            let visibleCount = 0;
            sec.querySelectorAll('.archive-item-row').forEach((row) => {
                const rowCat = (row.getAttribute('data-category') || '').toLowerCase();
                const rowTags = (row.getAttribute('data-tags') || '').toLowerCase().split('|').filter(Boolean);
                const matchCat = !cat || rowCat === cat;
                const matchTag = !tag || rowTags.includes(tag);
                const ok = matchCat && matchTag;
                row.hidden = !ok;
                if (ok) visibleCount++;
            });
            sec.hidden = visibleCount === 0;
        });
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
            }
        });

        document.addEventListener('click', (e) => {
            const searchModal = document.getElementById('searchModal');
            if (searchModal && (e.target === searchModal || e.target.closest('#searchModalCloseBtn'))) {
                closeSearchModal();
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

            switch (action) {
                case 'toggle-theme':
                    window.toggleThemeNext(e);
                    break;
                case 'open-search':
                    openSearchModal();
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
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(url).then(() => showToast('已复制文章链接到剪贴板！')).catch(() => {});
                    }
                    break;
                }
                case 'like-post':
                    handleLikePost();
                    break;
                default:
                    break;
            }
        });
    }

    function bootMirrorBridge() {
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
            initDiffBellNotification,
            initPostEnhancements,
            syncLivePostStats,
            initPostRevisionHistory,
            initMirrorComments,
            hydrateAboutFriendLinksIfNeeded,
            initSearchModal,
            initStaticSearchPage,
            initStaticArchiveFilter,
            initStaticGalleryFilter,
            bindDelegatedEvents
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
