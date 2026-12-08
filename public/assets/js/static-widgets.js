/**
 * 静态镜像站辅助交互组件脚本 (Static Widgets)
 * 集中承载 BackToTop / DomainSwitcher / PostUpdateNotice / Clarity 初始化，避免内联脚本触发 CSP 拦截
 */
(function () {
	'use strict';

	function initClarity() {
		var meta = document.querySelector('meta[name="clarity-project-id"]');
		var projectId = meta ? (meta.getAttribute('content') || '').trim() : '';
		if (!projectId || projectId === 'YOUR_PROJECT_ID' || window.clarity) return;
		window.clarity = window.clarity || function () {
			(window.clarity.q = window.clarity.q || []).push(arguments);
		};
		var tag = document.createElement('script');
		tag.async = true;
		tag.src = 'https://www.clarity.ms/tag/' + encodeURIComponent(projectId);
		var firstScript = document.getElementsByTagName('script')[0];
		if (firstScript && firstScript.parentNode) {
			firstScript.parentNode.insertBefore(tag, firstScript);
		} else {
			document.head.appendChild(tag);
		}
	}

	function updatePostNotice() {
		var notice = document.getElementById('outdated-notice');
		var message = document.getElementById('outdated-message');
		var historyLink = document.getElementById('history-link');
		if (!notice || !message) return;

		var publishedAt = notice.getAttribute('data-published') || '';
		var lastUpdated = notice.getAttribute('data-updated') || '';
		if (!publishedAt || !lastUpdated) return;

		var publishedDate = new Date(publishedAt);
		var updatedDate = new Date(lastUpdated);
		if (isNaN(publishedDate.getTime()) || isNaN(updatedDate.getTime())) return;
		var now = new Date();

		var dayMs = 1000 * 60 * 60 * 24;
		var todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
		var updatedUtc = Date.UTC(updatedDate.getFullYear(), updatedDate.getMonth(), updatedDate.getDate());
		var publishedUtc = Date.UTC(publishedDate.getFullYear(), publishedDate.getMonth(), publishedDate.getDate());

		var diffDaysUpdated = Math.floor(Math.abs(todayUtc - updatedUtc) / dayMs);
		var diffDaysPublished = Math.floor(Math.abs(todayUtc - publishedUtc) / dayMs);

		if (diffDaysUpdated === 0) {
			message.textContent = '这篇文章今天刚刚更新，内容非常新鲜。';
			if (historyLink) historyLink.classList.add('hidden');
		} else {
			message.textContent =
				'文章初次发布于 ' + diffDaysPublished + ' 天前，最后修改于 ' + diffDaysUpdated + ' 天前，部分技术细节可能已随时间演变，请结合实际情况参考。';
			if (historyLink) {
				historyLink.classList.remove('hidden');
				historyLink.classList.add('flex');
			}
		}

		notice.classList.remove('hidden');
		notice.classList.add('flex');
	}

	function updateFloatingControls() {
		var isArticlePage = window.location.pathname.indexOf('/posts/') !== -1;
		var goToCommentsBtn = document.getElementById('go-to-comments-btn');
		var backToTopBtn = document.getElementById('back-to-top-btn');
		var scrollY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;

		if (goToCommentsBtn && backToTopBtn) {
			var hasComments = !!(document.getElementById('local-comments') || document.getElementById('comments'));
			if (isArticlePage && hasComments) {
				goToCommentsBtn.style.display = 'flex';
				backToTopBtn.style.display = 'flex';
			} else {
				goToCommentsBtn.style.display = 'none';
				backToTopBtn.style.display = scrollY > 300 ? 'flex' : 'none';
			}
		}
	}

	function bindFloatingControls() {
		var goToCommentsBtn = document.getElementById('go-to-comments-btn');
		var backToTopBtn = document.getElementById('back-to-top-btn');
		if (goToCommentsBtn && !goToCommentsBtn.dataset.bound) {
			goToCommentsBtn.addEventListener('click', function () {
				var comments = document.getElementById('local-comments') || document.getElementById('comments');
				if (comments) comments.scrollIntoView({ behavior: 'smooth' });
			});
			goToCommentsBtn.dataset.bound = '1';
		}
		if (backToTopBtn && !backToTopBtn.dataset.bound) {
			backToTopBtn.addEventListener('click', function () {
				window.scroll({ top: 0, behavior: 'smooth' });
			});
			backToTopBtn.dataset.bound = '1';
		}
	}

	function updateDomainSwitcher() {
		var currentHost = window.location.hostname;
		var currentHostEl = document.getElementById('current-host');
		if (currentHostEl) currentHostEl.textContent = currentHost;

		var domainItems = document.querySelectorAll('.domain-item');
		if (!domainItems.length) return;

		var domains = [];
		domainItems.forEach(function (item) {
			var domain = item.getAttribute('data-domain') || '';
			if (!domain) return;
			domains.push(domain);
			if (currentHost === domain || currentHost.indexOf(domain) !== -1) {
				item.classList.add('current');
			} else {
				item.classList.remove('current');
			}
		});

		function pingDomains() {
			domains.forEach(function (domain) {
				var start = performance.now();
				fetch('https://' + domain + '?t=' + Date.now(), {
					mode: 'no-cors',
					cache: 'no-store'
				}).then(function () {
					var latency = Math.round(performance.now() - start);
					var el = document.querySelector('[data-latency="' + domain + '"]');
					if (el) {
						el.textContent = latency + 'ms';
						el.classList.remove('timeout');
					}
				}).catch(function () {
					var el = document.querySelector('[data-latency="' + domain + '"]');
					if (el) {
						el.textContent = '超时';
						el.classList.add('timeout');
					}
				});
			});
		}

		pingDomains();
		if (window.__blymDomainTimer) clearInterval(window.__blymDomainTimer);
		window.__blymDomainTimer = setInterval(pingDomains, 30000);
	}

	function refreshAllWidgets() {
		bindFloatingControls();
		updateFloatingControls();
		updatePostNotice();
		updateDomainSwitcher();
	}

	function initAll() {
		initClarity();
		refreshAllWidgets();

		if (!window.__blymWidgetsScrollBound) {
			window.__blymWidgetsScrollBound = true;
			window.addEventListener('scroll', updateFloatingControls, { passive: true });
			window.addEventListener('resize', updateFloatingControls, { passive: true });
			window.addEventListener('popstate', refreshAllWidgets);
		}

		var hookSwup = function () {
			if (window.swup && window.swup.hooks && !window.__blymSwupWidgetsHooked) {
				window.__blymSwupWidgetsHooked = true;
				window.swup.hooks.on('page:view', refreshAllWidgets);
			}
		};

		if (window.swup && window.swup.hooks) {
			hookSwup();
		} else {
			document.addEventListener('swup:enable', hookSwup, { once: true });
		}
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', initAll, { once: true });
	} else {
		initAll();
	}
})();
