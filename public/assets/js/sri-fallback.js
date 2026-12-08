(function () {
	'use strict';
	var meta = document.querySelector('meta[name="blym-sri-assets"]');
	if (!meta) return;
	var entries = [];
	try {
		entries = JSON.parse(meta.getAttribute('content') || '[]');
	} catch (_) {
		return;
	}
	if (!Array.isArray(entries)) return;

	var scriptLoadState = {};

	function injectFallback(item) {
		if (!item || !item.fallbackUrl || document.getElementById(item.id + '-fallback')) return;
		if (item.type === 'style') {
			var link = document.createElement('link');
			link.id = item.id + '-fallback';
			link.rel = 'stylesheet';
			link.href = item.fallbackUrl;
			document.head.appendChild(link);
		} else if (item.type === 'script') {
			var script = document.createElement('script');
			script.id = item.id + '-fallback';
			script.src = item.fallbackUrl;
			script.setAttribute('data-cfasync', 'false');
			script.defer = true;
			document.head.appendChild(script);
		}
	}

	entries.forEach(function (item) {
		var el = document.getElementById(item.id);
		if (!el) return;
		if (item.type === 'script') {
			el.addEventListener('load', function () {
				scriptLoadState[item.id] = 'loaded';
			});
		}
		el.addEventListener('error', function () {
			if (item.type === 'script') scriptLoadState[item.id] = 'error';
			injectFallback(item);
		});
	});

	function runHealthCheck() {
		entries.forEach(function (item) {
			var el = document.getElementById(item.id);
			if (!el) return;
			if (item.type === 'style') {
				if (el.sheet === null) {
					injectFallback(item);
				}
			} else if (item.type === 'script') {
				if (scriptLoadState[item.id] === 'error') {
					injectFallback(item);
				}
			}
		});
	}

	if (document.readyState === 'loading') {
		window.addEventListener('DOMContentLoaded', runHealthCheck, { once: true });
	} else {
		runHealthCheck();
	}
})();
