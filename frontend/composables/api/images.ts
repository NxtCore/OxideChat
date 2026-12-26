import type {PaginatedResponse} from '~/types/chat';
import type {ImageModel, ImageRun, ImageRunRequest, ImageVersion} from '~/types/images';

const runsPath = '/api/v1/image-runs';
const versionsPath = (imageId: string) => `/api/v1/image-versions/${encodeURIComponent(imageId)}`;

/** Every model the user may make images with; the list has no pages. */
export const imageModels = () => useNuxtApp().$customFetch<ImageModel[]>('/api/v1/image-models');

export const setModelFavorite = (id: string, isFavorite: boolean) =>
	useNuxtApp().$customFetch(`/api/v1/models/${id}/favorite`, {method: 'POST', body: {is_favorite: isFavorite}});

export const imageRuns = (page: number) => useNuxtApp().$customFetch<PaginatedResponse<ImageRun>>(runsPath, {params: {page: String(page), size: '20'}});

export const imageRun = (id: string) => useNuxtApp().$customFetch<ImageRun>(`${runsPath}/${id}`);

export const startImageRun = (body: ImageRunRequest) => useNuxtApp().$customFetch<ImageRun>(runsPath, {method: 'POST', body});

export const deleteImageRun = (id: string) => useNuxtApp().$customFetch(`${runsPath}/${id}`, {method: 'DELETE'});

export const imageVersions = (imageId: string) => useNuxtApp().$customFetch<ImageVersion[]>(versionsPath(imageId));

export const saveSvgVersion = (imageId: string, svg: string) => useNuxtApp().$customFetch<ImageVersion>(versionsPath(imageId), {method: 'POST', body: {svg}});
