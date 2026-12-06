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
			script.defer = true;
			document.head.appendChild(script);
		}
	}

	entries.forEach(function (item) {
		var el = document.getElementById(item.id);
		if (!el) return;
		el.addEventListener('error', function () {
			injectFallback(item);
		});
	});

	window.addEventListener('DOMContentLoaded', function () {
		entries.forEach(function (item) {
			var el = document.getElementById(item.id);
			if (!el) return;
			if (item.type === 'style' && el.sheet === null) {
				injectFallback(item);
			}
		});
	});
})();
