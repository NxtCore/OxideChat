import {inflight} from '../../frontend/utils/inflight';
import {useNuxtApp} from '../lib/nuxt';
import {defineStore} from '../lib/pinia';
import {useLocalStorage} from '../lib/vueuse';
import {useMainStore} from './';
import type {Notice} from '../../frontend/types/notices';

type DismissibleNotice = Pick<Notice, 'id' | 'level'> & {updated_at?: string};

const FRESH_MS = 55_000;

export const useNoticeStore = defineStore('notices', {
	state: () => ({
		notices: [] as Notice[],
		loadedAt: 0,
		generation: 0,
		dismissed: useLocalStorage<Record<string, string>>('oxide-dismissed-notices', {}),
	}),
	actions: {
		reset() {
			this.generation++;
			this.notices = [];
			this.loadedAt = 0;
		},
		ensure() {
			const main = useMainStore();
			const userId = main.auth.user?.id;
			if (!userId || Date.now() - this.loadedAt < FRESH_MS) return;
			const generation = this.generation;
			return inflight(`notices:${userId}:${generation}`, async () => {
				const notices = await useNuxtApp().$customFetch<Notice[]>('/api/v1/notices');
				if (generation !== this.generation || main.auth.user?.id !== userId) return;
				this.notices = notices ?? [];
				this.loadedAt = Date.now();
			});
		},
		dismiss(notice: DismissibleNotice) {
			const userId = useMainStore().auth.user?.id;
			if (userId && notice.updated_at) this.dismissed[`${userId}:${notice.id}`] = notice.updated_at;
		},
		isDismissed(notice: DismissibleNotice) {
			const userId = useMainStore().auth.user?.id;
			return !!userId && !!notice.updated_at && notice.level !== 'critical' && this.dismissed[`${userId}:${notice.id}`] === notice.updated_at;
		},
	},
});
