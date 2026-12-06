import { sourceRepoConfig } from "../config";
import gitHistory from "../json/git-history.json";

export interface Commit {
	hash: string;
	date: string;
	message: string;
}

export function getPostHistory(postId: string): Commit[] {
	try {
		let normalizedId = postId.replace(/\\/g, "/");
		
		if (!normalizedId.endsWith('.md') && !normalizedId.endsWith('.mdx')) {
			normalizedId += '.md';
		}

		const historyMap = gitHistory as Record<string, Commit[]>;
		
		if (historyMap?.[normalizedId]) {
			return historyMap[normalizedId];
		}

		return [];
	} catch (e) {
		console.error(`Failed to get git history for post: ${postId}`, e);
		return [];
	}
}

export function getCommitUrl(hash: string): string {
	if (!sourceRepoConfig.enable || !sourceRepoConfig.baseUrl) {
		return "#";
	}

	const blobIndex = sourceRepoConfig.baseUrl.indexOf("/blob/");
	if (blobIndex !== -1) {
		const repoRoot = sourceRepoConfig.baseUrl.substring(0, blobIndex);
		return `${repoRoot}/commit/${hash}`;
	}

	return `${sourceRepoConfig.baseUrl}/../../commit/${hash}`;
}
