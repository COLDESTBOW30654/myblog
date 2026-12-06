<script lang="ts">
import { onDestroy, onMount } from "svelte";

interface Props {
	slug: string;
	apiUrl?: string;
	turnstileSiteKey?: string;
}

interface CommentNode {
	id: number;
	post_id: number;
	parent_id: number;
	author_name: string;
	author_url?: string;
	avatar?: string;
	content: string;
	is_admin?: boolean;
	likes: number;
	source_domain?: string;
	created_at_formatted?: string;
	children?: CommentNode[];
}

const {
	slug,
	apiUrl = "https://blog.blym.top/api/comments.php",
	turnstileSiteKey = "0x4AAAAAAGg3z34V4uRi-JMA",
}: Props = $props();

let loading = $state(true);
let fetchError = $state("");
let comments = $state<CommentNode[]>([]);
let totalCount = $state(0);
let resolvedPostId = $state(0);
let crossOriginToken = $state("");

let authorName = $state("");
let authorEmail = $state("");
let authorUrl = $state("");
let content = $state("");
let replyParentId = $state(0);
let replyAuthorName = $state("");

let submitting = $state(false);
let feedbackType = $state<"success" | "error" | "">("");
let feedbackMessage = $state("");

let turnstileToken = $state("");
let turnstileStatus = $state<"loading" | "verified" | "expired" | "error">("loading");
let turnstileContainer = $state<HTMLDivElement | null>(null);
let widgetId: string | null = null;
let likedIds = $state<Record<number, boolean>>({});

let activeController: AbortController | null = null;
let themeObserver: MutationObserver | null = null;
let destroyed = false;

function countTreeNodes(nodes: CommentNode[]): number {
	let count = 0;
	for (const node of nodes) {
		count += 1;
		if (Array.isArray(node.children) && node.children.length > 0) {
			count += countTreeNodes(node.children);
		}
	}
	return count;
}

function updateLikesInTree(
	nodes: CommentNode[],
	targetId: number,
	newLikes: number,
): CommentNode[] {
	return nodes.map((node) => {
		const updatedChildren = node.children?.length
			? updateLikesInTree(node.children, targetId, newLikes)
			: node.children;
		if (node.id === targetId) {
			return { ...node, likes: newLikes, children: updatedChildren };
		}
		return { ...node, children: updatedChildren };
	});
}

function getSafeLines(raw: string): string[] {
	const normalized = String(raw || "")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/&lt;br\s*\/?&gt;/gi, "\n")
		.replace(/&quot;/g, '"')
		.replace(/&#039;|&apos;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&");
	return normalized.split(/\r?\n/);
}

function isSafeExternalUrl(raw?: string): boolean {
	if (!raw) return false;
	return /^https?:\/\//i.test(raw.trim());
}

function ensureTurnstileScript(): Promise<void> {
	if (typeof window === "undefined") return Promise.resolve();
	if (window.turnstile) return Promise.resolve();
	if (window.__blymTurnstilePromise) return window.__blymTurnstilePromise;

	window.__blymTurnstilePromise = new Promise<void>((resolve, reject) => {
		const existing = document.querySelector<HTMLScriptElement>(
			'script[src*="challenges.cloudflare.com/turnstile"]',
		);
		if (existing) {
			const started = Date.now();
			const check = () => {
				if (window.turnstile) {
					resolve();
				} else if (Date.now() - started > 10000) {
					reject(new Error("Turnstile script load timeout"));
				} else {
					window.setTimeout(check, 80);
				}
			};
			check();
			return;
		}

		const script = document.createElement("script");
		script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
		script.async = true;
		script.defer = true;
		script.onload = () => {
			const started = Date.now();
			const check = () => {
				if (window.turnstile) {
					resolve();
				} else if (Date.now() - started > 5000) {
					reject(new Error("Turnstile API unavailable"));
				} else {
					window.setTimeout(check, 50);
				}
			};
			check();
		};
		script.onerror = () => reject(new Error("Turnstile script failed to load"));
		document.head.appendChild(script);
	});

	return window.__blymTurnstilePromise;
}

async function mountTurnstile() {
	if (!turnstileContainer || destroyed) return;
	turnstileStatus = "loading";
	turnstileToken = "";

	try {
		await ensureTurnstileScript();
		if (destroyed || !turnstileContainer || !window.turnstile) return;

		if (widgetId !== null) {
			try {
				window.turnstile.remove(widgetId);
			} catch {
				// Ignore stale widget ID
			}
			widgetId = null;
		}
		turnstileContainer.innerHTML = "";

		const isDark = document.documentElement.classList.contains("dark");
		widgetId = window.turnstile.render(turnstileContainer, {
			sitekey: turnstileSiteKey,
			action: "comment",
			theme: isDark ? "dark" : "light",
			size: "flexible",
			callback: (token: string) => {
				turnstileToken = token;
				turnstileStatus = "verified";
			},
			"expired-callback": () => {
				turnstileToken = "";
				turnstileStatus = "expired";
			},
			"error-callback": () => {
				turnstileToken = "";
				turnstileStatus = "error";
			},
		});
	} catch {
		turnstileStatus = "error";
	}
}

async function fetchComments() {
	activeController?.abort();
	activeController = new AbortController();
	const timer = window.setTimeout(() => activeController?.abort(), 8000);

	loading = true;
	fetchError = "";

	try {
		const url = `${apiUrl}?action=tree&slug=${encodeURIComponent(slug)}`;
		const res = await fetch(url, {
			method: "GET",
			signal: activeController.signal,
		});
		if (!res.ok) {
			throw new Error(`评论服务暂时不可用 (${res.status})`);
		}
		const payload = await res.json();
		if (payload?.success) {
			const data = payload.data || {};
			resolvedPostId = Number(data.post_id || 0);
			comments = Array.isArray(data.comments_tree) ? data.comments_tree : [];
			totalCount = Number(
				data.total_count ?? countTreeNodes(comments),
			);
			crossOriginToken = String(
				payload.cross_origin_token || data.cross_origin_token || "",
			);
		} else {
			fetchError = payload?.message || "暂未获取到该文章的评论数据";
			comments = [];
			totalCount = 0;
		}
	} catch (err) {
		if ((err as Error)?.name !== "AbortError") {
			fetchError = "连接主站评论接口失败，请稍后刷新重试";
		}
	} finally {
		window.clearTimeout(timer);
		loading = false;
	}
}

function setReplyTo(parentId: number, name: string) {
	replyParentId = parentId;
	replyAuthorName = name;
	const textarea = document.getElementById("local-comment-content");
	textarea?.focus();
}

function cancelReply() {
	replyParentId = 0;
	replyAuthorName = "";
}

async function handleSubmit(e: Event) {
	e.preventDefault();
	feedbackType = "";
	feedbackMessage = "";

	if (!turnstileToken) {
		feedbackType = "error";
		feedbackMessage = "请先完成 Cloudflare Turnstile 人机验证";
		return;
	}

	const trimmedName = authorName.trim();
	const trimmedContent = content.trim();
	if (!trimmedName) {
		feedbackType = "error";
		feedbackMessage = "请填写您的昵称";
		return;
	}
	if (trimmedContent.length < 2) {
		feedbackType = "error";
		feedbackMessage = "评论内容至少需要 2 个字符";
		return;
	}

	submitting = true;
	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		if (crossOriginToken) {
			headers["X-Cross-Origin-Token"] = crossOriginToken;
		}

		const payload = {
			action: "submit",
			slug,
			...(resolvedPostId > 0 ? { post_id: resolvedPostId } : {}),
			parent_id: replyParentId,
			author_name: trimmedName,
			author_email: authorEmail.trim(),
			author_url: authorUrl.trim(),
			content: trimmedContent,
			source_domain: window.location.hostname || "static-mirror",
			cross_origin_token: crossOriginToken,
			"cf-turnstile-response": turnstileToken,
			turnstile_token: turnstileToken,
		};

		const res = await fetch(`${apiUrl}?action=submit`, {
			method: "POST",
			headers,
			body: JSON.stringify(payload),
		});
		const data = await res.json();
		if (data?.success) {
			feedbackType = "success";
			feedbackMessage = data.message || "评论提交成功！";
			content = "";
			cancelReply();
			turnstileToken = "";
			turnstileStatus = "loading";
			if (widgetId !== null && window.turnstile?.reset) {
				window.turnstile.reset(widgetId);
			}
			await fetchComments();
		} else {
			feedbackType = "error";
			feedbackMessage = data?.message || "评论提交失败，请检查输入或稍后重试";
			turnstileToken = "";
			turnstileStatus = "expired";
			if (widgetId !== null && window.turnstile?.reset) {
				window.turnstile.reset(widgetId);
			}
		}
	} catch {
		feedbackType = "error";
		feedbackMessage = "网络通信异常，评论未能发送";
	} finally {
		submitting = false;
	}
}

async function handleLike(commentId: number) {
	if (likedIds[commentId]) return;
	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		if (crossOriginToken) {
			headers["X-Cross-Origin-Token"] = crossOriginToken;
		}
		const res = await fetch(`${apiUrl}?action=like`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				action: "like",
				comment_id: commentId,
				slug,
				source_domain: window.location.hostname || "static-mirror",
				cross_origin_token: crossOriginToken,
			}),
		});
		const data = await res.json();
		if (data?.success) {
			likedIds = { ...likedIds, [commentId]: true };
			if (typeof data.likes === "number") {
				comments = updateLikesInTree(comments, commentId, data.likes);
			}
		}
	} catch {
		// Ignore transient like errors
	}
}

onMount(() => {
	destroyed = false;
	try {
		const savedName = localStorage.getItem("blym_mirror_comment_name");
		const savedEmail = localStorage.getItem("blym_mirror_comment_email");
		const savedUrl = localStorage.getItem("blym_mirror_comment_url");
		if (savedName) authorName = savedName;
		if (savedEmail) authorEmail = savedEmail;
		if (savedUrl) authorUrl = savedUrl;
	} catch {
		// Ignore storage error
	}

	fetchComments();
	mountTurnstile();

	let lastIsDark = document.documentElement.classList.contains("dark");
	themeObserver = new MutationObserver(() => {
		const nowIsDark = document.documentElement.classList.contains("dark");
		if (nowIsDark !== lastIsDark) {
			lastIsDark = nowIsDark;
			if (turnstileStatus !== "verified") {
				mountTurnstile();
			}
		}
	});
	themeObserver.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["class"],
	});
});

$effect(() => {
	try {
		if (authorName) localStorage.setItem("blym_mirror_comment_name", authorName);
		if (authorEmail) localStorage.setItem("blym_mirror_comment_email", authorEmail);
		if (authorUrl) localStorage.setItem("blym_mirror_comment_url", authorUrl);
	} catch {
		// Ignore storage error
	}
});

onDestroy(() => {
	destroyed = true;
	activeController?.abort();
	themeObserver?.disconnect();
	if (widgetId !== null && typeof window !== "undefined" && window.turnstile?.remove) {
		try {
			window.turnstile.remove(widgetId);
		} catch {
			// Ignore cleanup error
		}
		widgetId = null;
	}
});
</script>

{#snippet commentBranch(item: CommentNode, depth: number)}
    <div
        class={`rounded-xl p-4 border border-[var(--glass-border)] bg-black/[0.02] dark:bg-white/[0.03] ${depth > 0 ? "ml-4 md:ml-8 border-l-2 border-l-[var(--primary)]" : ""}`}
        id={`comment-${item.id}`}
    >
        <div class="flex items-start gap-3">
            <img
                src={item.avatar || "https://cravatar.cn/avatar/?d=mp&s=120"}
                alt={item.author_name}
                loading="lazy"
                class="w-9 h-9 rounded-full object-cover border border-[var(--glass-border)] shrink-0"
            />
            <div class="flex-1 min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                    {#if isSafeExternalUrl(item.author_url)}
                        <a
                            href={item.author_url}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            class="font-bold text-sm text-[var(--primary)] hover:underline"
                        >
                            {item.author_name}
                        </a>
                    {:else}
                        <span class="font-bold text-sm text-90">{item.author_name}</span>
                    {/if}

                    {#if item.is_admin}
                        <span class="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[var(--primary)] text-white dark:text-slate-900">
                            博主
                        </span>
                    {/if}

                    {#if item.source_domain && item.source_domain !== "blog.blym.top"}
                        <span class="px-1.5 py-0.5 rounded text-[10px] bg-[var(--btn-regular-bg)] text-[var(--btn-content)]">
                            {item.source_domain}
                        </span>
                    {/if}

                    <span class="text-xs text-50">{item.created_at_formatted || ""}</span>
                </div>

                <div class="mt-2 text-sm text-75 leading-relaxed break-words space-y-1">
                    {#each getSafeLines(item.content) as line}
                        <p>{line}</p>
                    {/each}
                </div>

                <div class="mt-2.5 flex items-center gap-4 text-xs">
                    <button
                        type="button"
                        class="inline-flex items-center gap-1 font-semibold text-[var(--primary)] hover:underline cursor-pointer"
                        onclick={() => setReplyTo(item.id, item.author_name)}
                    >
                        <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z" />
                        </svg>
                        <span>回复</span>
                    </button>
                    <button
                        type="button"
                        class={`inline-flex items-center gap-1 cursor-pointer transition ${likedIds[item.id] ? "text-[var(--primary)] font-bold" : "text-50 hover:text-[var(--primary)]"}`}
                        onclick={() => handleLike(item.id)}
                    >
                        <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z" />
                        </svg>
                        <span>{item.likes || 0}</span>
                    </button>
                </div>
            </div>
        </div>

        {#if item.children && item.children.length > 0}
            <div class="mt-3 space-y-3">
                {#each item.children as child}
                    {@render commentBranch(child, depth + 1)}
                {/each}
            </div>
        {/if}
    </div>
{/snippet}

<section id="local-comments" class="mt-6 pt-6 border-t border-[var(--line-divider)] onload-animation" aria-label="读者评论区">
    <div class="flex flex-wrap items-center justify-between gap-2 mb-5">
        <div class="flex items-center gap-2">
            <svg class="w-5 h-5 text-[var(--primary)]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z" />
            </svg>
            <h2 class="text-lg font-bold text-90">读者讨论</h2>
            <span class="px-2 py-0.5 rounded-full text-xs font-bold bg-[var(--btn-regular-bg)] text-[var(--btn-content)]">
                {totalCount}
            </span>
        </div>
        <div class="flex items-center gap-1.5 text-xs text-50">
            <svg class="w-4 h-4 text-[var(--primary)]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z" />
            </svg>
            <span>由主站安全评论引擎与 Turnstile 防护驱动</span>
        </div>
    </div>

    <form
        onsubmit={handleSubmit}
        class="p-4 md:p-5 rounded-2xl bg-[var(--license-block-bg)] border border-[var(--glass-border)] mb-6"
    >
        {#if replyParentId > 0}
            <div class="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--btn-regular-bg)] text-xs font-semibold text-[var(--btn-content)] mb-3">
                <span>正在回复 <strong>{replyAuthorName}</strong></span>
                <button type="button" class="text-rose-500 hover:underline cursor-pointer" onclick={cancelReply}>
                    取消回复
                </button>
            </div>
        {/if}

        <div class="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
            <div>
                <label for="local-comment-author" class="block text-xs font-bold text-75 mb-1">昵称 *</label>
                <input
                    id="local-comment-author"
                    type="text"
                    required
                    maxlength="32"
                    bind:value={authorName}
                    placeholder="你的称呼"
                    class="w-full h-9 px-3 rounded-lg border border-[var(--glass-border)] bg-[var(--card-bg)] text-sm text-90 outline-none focus:border-[var(--primary)]"
                />
            </div>
            <div>
                <label for="local-comment-email" class="block text-xs font-bold text-75 mb-1">邮箱 (选填 / QQ 邮箱自动匹配头像)</label>
                <input
                    id="local-comment-email"
                    type="email"
                    maxlength="128"
                    bind:value={authorEmail}
                    placeholder="name@domain.com"
                    class="w-full h-9 px-3 rounded-lg border border-[var(--glass-border)] bg-[var(--card-bg)] text-sm text-90 outline-none focus:border-[var(--primary)]"
                />
            </div>
            <div>
                <label for="local-comment-url" class="block text-xs font-bold text-75 mb-1">个人主页 (选填)</label>
                <input
                    id="local-comment-url"
                    type="url"
                    maxlength="255"
                    bind:value={authorUrl}
                    placeholder="https://..."
                    class="w-full h-9 px-3 rounded-lg border border-[var(--glass-border)] bg-[var(--card-bg)] text-sm text-90 outline-none focus:border-[var(--primary)]"
                />
            </div>
        </div>

        <div class="mb-3">
            <label for="local-comment-content" class="sr-only">评论内容</label>
            <textarea
                id="local-comment-content"
                rows="3"
                required
                maxlength="1000"
                bind:value={content}
                placeholder="撰写友善的评论内容（支持跨站同步展示，通过审核后立即显示）..."
                class="w-full p-3 rounded-xl border border-[var(--glass-border)] bg-[var(--card-bg)] text-sm text-90 leading-relaxed outline-none focus:border-[var(--primary)] resize-y"
            ></textarea>
        </div>

        {#if feedbackMessage}
            <div
                class={`mb-3 px-3 py-2 rounded-lg text-xs font-semibold ${feedbackType === "success" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/15 text-rose-600 dark:text-rose-400"}`}
                role="status"
            >
                {feedbackMessage}
            </div>
        {/if}

        <div class="flex flex-wrap items-center justify-between gap-3">
            <div bind:this={turnstileContainer} class="min-h-[65px] flex items-center"></div>

            <div class="flex items-center gap-3 ml-auto">
                <span class="text-xs text-50 inline-flex items-center gap-1">
                    {#if turnstileStatus === "verified"}
                        <svg class="w-4 h-4 text-emerald-500" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                        </svg>
                        <span>人机验证已通过</span>
                    {:else if turnstileStatus === "expired" || turnstileStatus === "error"}
                        <svg class="w-4 h-4 text-amber-500" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
                        </svg>
                        <button type="button" class="hover:underline cursor-pointer" onclick={mountTurnstile}>
                            验证异常，点击重试
                        </button>
                    {:else}
                        <svg class="w-4 h-4 animate-spin text-[var(--primary)]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8z" opacity="0.3" />
                            <path d="M12 2a10 10 0 0 1 10 10h-2a8 8 0 0 0-8-8V2z" />
                        </svg>
                        <span>人机验证加载中...</span>
                    {/if}
                </span>

                <button
                    type="submit"
                    disabled={submitting || !turnstileToken}
                    class="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--primary)] text-white dark:text-slate-900 font-bold text-sm transition active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
                    </svg>
                    <span>{submitting ? "提交中..." : "发送评论"}</span>
                </button>
            </div>
        </div>
    </form>

    {#if loading}
        <div class="py-8 text-center text-sm text-50">正在同步主站评论列表...</div>
    {:else if fetchError}
        <div class="py-8 text-center text-sm text-50 flex flex-col items-center gap-2">
            <span>{fetchError}</span>
            <button type="button" class="btn-regular px-3 py-1 rounded-lg text-xs font-bold" onclick={fetchComments}>
                重试加载
            </button>
        </div>
    {:else if comments.length === 0}
        <div class="py-10 text-center text-sm text-50">
            暂无公开展示的评论，欢迎发表第一条留言。
        </div>
    {:else}
        <div class="space-y-4">
            {#each comments as item}
                {@render commentBranch(item, 0)}
            {/each}
        </div>
    {/if}
</section>
