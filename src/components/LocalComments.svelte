<script lang="ts">
interface Props {
	slug: string;
	embedBaseUrl?: string;
}

const {
	slug,
	embedBaseUrl = "https://blog.blym.top/embed/comments.php",
}: Props = $props();

const iframeSrc = `${embedBaseUrl}?slug=${encodeURIComponent(slug)}`;
</script>

<section id="local-comments" class="mt-6 pt-6 border-t border-[var(--line-divider)] onload-animation" aria-label="读者评论区">
	<iframe
		title="评论区"
		src={iframeSrc}
		class="comments-embed-frame"
		loading="lazy"
	></iframe>
</section>
