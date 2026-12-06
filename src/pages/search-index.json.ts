import { getSortedPosts } from "@utils/content-utils";
import type { APIContext } from "astro";

export async function GET(_context: APIContext) {
	const posts = await getSortedPosts();
	const payload = await Promise.all(
		posts.map(async (entry) => {
			let excerpt = entry.data.description || "";
			try {
				const rendered = await entry.render();
				if (!excerpt && rendered.remarkPluginFrontmatter?.excerpt) {
					excerpt = String(rendered.remarkPluginFrontmatter.excerpt);
				}
			} catch (_) {}
			return {
				slug: entry.slug,
				title: entry.data.title,
				summary: excerpt,
				published: entry.data.published
					? new Date(entry.data.published).toISOString().slice(0, 10)
					: "",
				category: entry.data.category || "",
				tags: Array.isArray(entry.data.tags) ? entry.data.tags : [],
				pinned: Boolean(entry.data.pinned),
			};
		}),
	);

	return new Response(JSON.stringify(payload), {
		status: 200,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "public, max-age=600",
		},
	});
}
