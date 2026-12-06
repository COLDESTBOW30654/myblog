(function () {
	'use strict';
	try {
		var saved = localStorage.getItem('blym_blog_theme') || 'system';
		var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
		var effective = saved === 'system' ? (prefersDark ? 'dark' : 'light') : saved;
		if (effective === 'dark') {
			document.documentElement.setAttribute('data-theme', 'dark');
		} else {
			document.documentElement.removeAttribute('data-theme');
		}
	} catch (_) {}
})();
