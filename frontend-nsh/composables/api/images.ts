import {useNuxtApp} from '../../lib/nuxt';
import {errorMessage} from '../../utils/format';
import {useMainStore} from '../../stores';
import {fileErrorReason} from './files';
import type {PaginatedResponse} from '../../../frontend/types/chat';
import type {ImageModel, ImageRun, ImageRunRequest, ImageVersion} from '../../../frontend/types/images';

const runsPath = '/api/v1/image-runs';
const versionsPath = (imageId: string) => `/api/v1/image-versions/${encodeURIComponent(imageId)}`;

/** Every model the user may make images with; the list has no pages. */
export const imageModels = () => useNuxtApp().$customFetch<ImageModel[]>('/api/v1/image-models');

export const IMAGE_RUNS_PAGE_SIZE = 20;

export const imageRuns = (before?: ImageRun, size = IMAGE_RUNS_PAGE_SIZE) =>
	useNuxtApp().$customFetch<PaginatedResponse<ImageRun>>(runsPath, {params: {size: String(size), before: before?.created_at, before_id: before?.id}});

export function imageErrorMessage(error: unknown, fallback: string) {
	const reason = fileErrorReason(error);
	if (!reason) return errorMessage(error, useMainStore().getTranslation(fallback));
	const scope = ['invalid', 'invalid_svg', 'model_unavailable'].includes(reason) ? 'images' : 'files';
	return useMainStore().getTranslation(`${scope}.error.${reason}`);
}

export const imageRun = (id: string) => useNuxtApp().$customFetch<ImageRun>(`${runsPath}/${id}`);

export const startImageRun = (body: ImageRunRequest) => useNuxtApp().$customFetch<ImageRun>(runsPath, {method: 'POST', body});

export const deleteImageRun = (id: string) => useNuxtApp().$customFetch(`${runsPath}/${id}`, {method: 'DELETE'});

export const imageVersions = (imageId: string) => useNuxtApp().$customFetch<ImageVersion[]>(versionsPath(imageId));

export const saveSvgVersion = (imageId: string, svg: string) => useNuxtApp().$customFetch<ImageVersion>(versionsPath(imageId), {method: 'POST', body: {svg}});
