import { type CollectionEntry, getCollection } from "astro:content";
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import { getCategoryUrl } from "@utils/url-utils.ts";
import categoriesData from "../data/categories.json";

export interface CategoryMetaItem {
	id: number;
	name: string;
	slug: string;
	description: string;
	icon: string;
	sort_order: number;
	hide_on_home: boolean;
	hide_in_rss: boolean;
	post_count: number;
}

const rawCategoryItems: CategoryMetaItem[] = Array.isArray(
	(categoriesData as { items?: CategoryMetaItem[] })?.items,
)
	? (categoriesData as { items: CategoryMetaItem[] }).items
	: [];

const categoryMetaByNameOrSlug = new Map<string, CategoryMetaItem>();
for (const c of rawCategoryItems) {
	if (c.name) categoryMetaByNameOrSlug.set(c.name.trim().toLowerCase(), c);
	if (c.slug) categoryMetaByNameOrSlug.set(c.slug.trim().toLowerCase(), c);
}

export function getCategoryMeta(nameOrSlug?: string | null): CategoryMetaItem | null {
	const key = String(nameOrSlug || "").trim().toLowerCase();
	if (!key) return null;
	return categoryMetaByNameOrSlug.get(key) || null;
}

// // Retrieve posts and sort them by publication date
async function getRawSortedPosts(options: { homeOnly?: boolean; rssOnly?: boolean; category?: string } = {}) {
	const homeOnly = Boolean(options.homeOnly);
	const rssOnly = Boolean(options.rssOnly);
	const filterCat = String(options.category || "").trim().toLowerCase();
	const targetCatMeta = filterCat ? getCategoryMeta(filterCat) : null;

	const allBlogPosts = await getCollection("posts", ({ data }) => {
		const isPublished = import.meta.env.PROD ? data.draft !== true : true;
		if (!isPublished) return false;
		const postCatName = String(data.category || "").trim();
		const postCatSlug = String(data.categorySlug || "").trim();
		const catMeta = getCategoryMeta(postCatSlug || postCatName);

		if (filterCat) {
			const catMatches =
				postCatSlug.toLowerCase() === filterCat ||
				postCatName.toLowerCase() === filterCat ||
				(targetCatMeta !== null &&
					(postCatName.toLowerCase() === targetCatMeta.name.toLowerCase() ||
						postCatSlug.toLowerCase() === targetCatMeta.slug.toLowerCase()));
			if (!catMatches) return false;
		}
		if (homeOnly) {
			const hiddenHome = data.hideOnHome !== undefined ? Boolean(data.hideOnHome) : Boolean(catMeta?.hide_on_home);
			if (hiddenHome) return false;
		}
		if (rssOnly && !filterCat) {
			const hiddenRss =
				data.hideInRss !== undefined
					? Boolean(data.hideInRss)
					: Boolean(catMeta?.hide_in_rss) || Boolean(catMeta?.hide_on_home);
			if (hiddenRss) return false;
		}
		return true;
	});

	const sorted = allBlogPosts.sort((a, b) => {
		if (a.data.pinned !== b.data.pinned) {
			return a.data.pinned ? -1 : 1;
		}
		const dateA = new Date(a.data.published);
		const dateB = new Date(b.data.published);
		return dateA > dateB ? -1 : 1;
	});
	return sorted;
}

export async function getSortedPosts() {
	const sorted = await getRawSortedPosts();

	for (let i = 1; i < sorted.length; i++) {
		sorted[i].data.nextSlug = sorted[i - 1].slug;
		sorted[i].data.nextTitle = sorted[i - 1].data.title;
	}
	for (let i = 0; i < sorted.length - 1; i++) {
		sorted[i].data.prevSlug = sorted[i + 1].slug;
		sorted[i].data.prevTitle = sorted[i + 1].data.title;
	}

	return sorted;
}

export async function getHomeSortedPosts() {
	const sorted = await getRawSortedPosts({ homeOnly: true });

	for (let i = 1; i < sorted.length; i++) {
		sorted[i].data.nextSlug = sorted[i - 1].slug;
		sorted[i].data.nextTitle = sorted[i - 1].data.title;
	}
	for (let i = 0; i < sorted.length - 1; i++) {
		sorted[i].data.prevSlug = sorted[i + 1].slug;
		sorted[i].data.prevTitle = sorted[i + 1].data.title;
	}

	return sorted;
}

export async function getRssSortedPosts(categorySlugOrName?: string) {
	return getRawSortedPosts({
		rssOnly: !categorySlugOrName,
		category: categorySlugOrName,
	});
}

export function getAllKnownCategories(): CategoryMetaItem[] {
	return rawCategoryItems;
}
export type PostForList = {
	slug: string;
	data: CollectionEntry<"posts">["data"];
};
export async function getSortedPostsList(): Promise<PostForList[]> {
	const sortedFullPosts = await getRawSortedPosts();

	// delete post.body
	const sortedPostsList = sortedFullPosts.map((post) => ({
		slug: post.slug,
		data: post.data,
	}));

	return sortedPostsList;
}
export type Tag = {
	name: string;
	count: number;
};

export async function getTagList(): Promise<Tag[]> {
	const allBlogPosts = await getCollection<"posts">("posts", ({ data }) => {
		return import.meta.env.PROD ? data.draft !== true : true;
	});

	const countMap: { [key: string]: number } = {};
	allBlogPosts.forEach((post: { data: { tags: string[] } }) => {
		post.data.tags.forEach((tag: string) => {
			if (!countMap[tag]) countMap[tag] = 0;
			countMap[tag]++;
		});
	});

	// sort tags
	const keys: string[] = Object.keys(countMap).sort((a, b) => {
		return a.toLowerCase().localeCompare(b.toLowerCase());
	});

	return keys.map((key) => ({ name: key, count: countMap[key] }));
}

export type Category = {
	name: string;
	count: number;
	url: string;
};

export async function getCategoryList(): Promise<Category[]> {
	const allBlogPosts = await getCollection<"posts">("posts", ({ data }) => {
		return import.meta.env.PROD ? data.draft !== true : true;
	});
	const count: { [key: string]: number } = {};
	allBlogPosts.forEach((post: { data: { category: string | null } }) => {
		if (!post.data.category) {
			const ucKey = i18n(I18nKey.uncategorized);
			count[ucKey] = count[ucKey] ? count[ucKey] + 1 : 1;
			return;
		}

		const categoryName =
			typeof post.data.category === "string"
				? post.data.category.trim()
				: String(post.data.category).trim();

		count[categoryName] = count[categoryName] ? count[categoryName] + 1 : 1;
	});

	const lst = Object.keys(count).sort((a, b) => {
		const aLower = a.toLowerCase();
		const bLower = b.toLowerCase();
		const uncategorized = i18n(I18nKey.uncategorized).toLowerCase();
		if (aLower === uncategorized) return 1;
		if (bLower === uncategorized) return -1;
		return aLower.localeCompare(bLower);
	});

	const ret: Category[] = [];
	for (const c of lst) {
		ret.push({
			name: c,
			count: count[c],
			url: getCategoryUrl(c),
		});
	}
	return ret;
}
