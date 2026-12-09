import { defineCollection, z } from "astro:content";

const postsCollection = defineCollection({
	schema: z.object({
		title: z.string(),
		published: z.date(),
		updated: z.date().optional(),
		draft: z.boolean().optional().default(false),
		description: z.string().optional().default(""),
		image: z.string().optional().default(""),
		tags: z.array(z.string()).optional().default([]),
		category: z.string().optional().nullable().default(""),
		categorySlug: z.string().optional().default(""),
		lang: z.string().optional().default(""),
		pinned: z.boolean().optional().default(false),
		hideOnHome: z.boolean().optional().default(false),
		hideInRss: z.boolean().optional().default(false),
		seriesSlug: z.string().optional().default(""),
		seriesTitle: z.string().optional().default(""),
		seriesOrder: z.number().optional().default(0),
		protectedMode: z.enum(["public", "password", "login"]).optional().default("public"),
		accessHint: z.string().optional().default(""),

		/* For internal use */
		prevTitle: z.string().default(""),
		prevSlug: z.string().default(""),
		nextTitle: z.string().default(""),
		nextSlug: z.string().default(""),
	}),
});
const specCollection = defineCollection({
	schema: z.object({}),
});
export const collections = {
	posts: postsCollection,
	spec: specCollection,
};
