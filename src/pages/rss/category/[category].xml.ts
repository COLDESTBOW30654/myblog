import rss from "@astrojs/rss";
import {
	getAllKnownCategories,
	getCategoryMeta,
	getRssSortedPosts,
	getSortedPostsList,
} from "@utils/content-utils";
import { url } from "@utils/url-utils";
import type { APIContext, GetStaticPaths } from "astro";
import MarkdownIt from "markdown-it";
import sanitizeHtml from "sanitize-html";
import { siteConfig } from "@/config";

const parser = new MarkdownIt();

function stripInvalidXmlChars(str: string): string {
	return str.replace(
		// biome-ignore lint/suspicious/noControlCharactersInRegex: https://www.w3.org/TR/xml/#charsets
		/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFDD0-\uFDEF\uFFFE\uFFFF]/g,
		"",
	);
}

export const getStaticPaths = (async () => {
	const knownCats = getAllKnownCategories();
	const posts = await getSortedPostsList();
	const pathMap = new Map<string, { slug: string; name: string; description: string }>();

	for (const cat of knownCats) {
		const slug = String(cat.slug || "").trim();
		if (!slug) continue;
		pathMap.set(slug, {
			slug,
			name: String(cat.name || slug).trim(),
			description: String(cat.description || "").trim(),
		});
	}

	for (const post of posts) {
		const catName = String(post.data.category || "").trim();
		const catSlug = String(post.data.categorySlug || "").trim();
		const meta = getCategoryMeta(catSlug || catName);
		const finalSlug = (meta?.slug || catSlug || catName).trim();
		if (!finalSlug || pathMap.has(finalSlug)) continue;
		pathMap.set(finalSlug, {
			slug: finalSlug,
			name: meta?.name || catName || finalSlug,
			description: meta?.description || "",
		});
	}

	return Array.from(pathMap.values()).map((cat) => ({
		params: { category: cat.slug },
		props: { categoryMeta: cat },
	}));
}) satisfies GetStaticPaths;

export async function GET(context: APIContext) {
	const props = context.props as {
		categoryMeta?: { slug: string; name: string; description: string };
	};
	const categorySlug = String(context.params.category || "").trim();
	const meta = props?.categoryMeta || getCategoryMeta(categorySlug);
	const displayName = meta?.name || categorySlug;
	const blog = await getRssSortedPosts(categorySlug || displayName);

	return rss({
		title: `${displayName} · ${siteConfig.title}`,
		description:
			meta?.description ||
			`${displayName} 分类文章订阅 · ${siteConfig.subtitle || siteConfig.title}`,
		site: context.site ?? "https://blog.119567.xyz",
		items: blog.map((post) => {
			const content =
				typeof post.body === "string" ? post.body : String(post.body || "");
			const cleanedContent = stripInvalidXmlChars(content);
			return {
				title: post.data.title,
				pubDate: post.data.published,
				description: post.data.description || "",
				link: url(`/posts/${post.slug}/`),
				content: sanitizeHtml(parser.render(cleanedContent), {
					allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img"]),
				}),
			};
		}),
		customData: `<language>${siteConfig.lang}</language>`,
	});
}
