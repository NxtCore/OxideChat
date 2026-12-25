import type {PaginatedResponse} from '~/types/chat';
import type {ImageModel, ImageRun, ImageRunRequest, ImageVersion} from '~/types/images';

const runsPath = '/api/v1/image-runs';
const versionsPath = (imageId: string) => `/api/v1/image-versions/${encodeURIComponent(imageId)}`;

export const imageModelsPath = '/api/v1/image-models';

/** Every image model the user may use; the list has no pages. */
export const imageModels = () => useNuxtApp().$customFetch<PaginatedResponse<ImageModel>>(imageModelsPath);

export const imageRuns = (page: number) => useNuxtApp().$customFetch<PaginatedResponse<ImageRun>>(runsPath, {params: {page: String(page), size: '20'}});

export const imageRun = (id: string) => useNuxtApp().$customFetch<ImageRun>(`${runsPath}/${id}`);

export const startImageRun = (body: ImageRunRequest) => useNuxtApp().$customFetch<ImageRun>(runsPath, {method: 'POST', body});

export const deleteImageRun = (id: string) => useNuxtApp().$customFetch(`${runsPath}/${id}`, {method: 'DELETE'});

export const imageVersions = (imageId: string) => useNuxtApp().$customFetch<ImageVersion[]>(versionsPath(imageId));

export const saveSvgVersion = (imageId: string, svg: string) => useNuxtApp().$customFetch<ImageVersion>(versionsPath(imageId), {method: 'POST', body: {svg}});
