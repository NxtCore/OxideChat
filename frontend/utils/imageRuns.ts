import type {PaginatedResponse} from '~/types/chat';
import type {ImageRun, ImageModel, PictureFormat} from '~/types/images';

export interface ImageHistory {
	/** Always the newest runs without a gap, the newest first. */
	runs: ImageRun[];
	hasMore: boolean;
}

/**
 * The history once its newest page was loaded again. Runs the server no longer lists go, and one that was started or
 * deleted here while the request ran, since `asked` was held, stays so. When nothing held is on the new page, runs in
 * between may be missing, so the older ones go too and load again on demand.
 */
export function withNewestRuns(held: ImageHistory, asked: Set<string>, page: PaginatedResponse<ImageRun>, keepOlder: boolean): ImageHistory {
	const heldIds = new Set(held.runs.map(run => run.id));
	const newestIds = new Set(page.items.map(run => run.id));
	const known = held.runs.findLastIndex(run => newestIds.has(run.id));
	const older = keepOlder && page.has_more && known >= 0 ? held.runs.slice(known + 1) : [];
	const olderIds = new Set(older.map(run => run.id));
	const started = held.runs.filter(run => !asked.has(run.id) && !newestIds.has(run.id) && !olderIds.has(run.id));
	const newest = page.items.filter(run => heldIds.has(run.id) || !asked.has(run.id));
	return {runs: [...started, ...newest, ...older], hasMore: older.length ? held.hasMore : page.has_more};
}

export function imageFormat(image: ImageModel['image'], format: PictureFormat): PictureFormat {
	const offered = (options: string[], value?: string) => options.find(option => option === value);
	return {
		aspect_ratio: offered(image.aspect_ratios, format.aspect_ratio),
		resolution: offered(image.resolutions, format.resolution),
		quality: offered(image.qualities, format.quality),
	};
}
