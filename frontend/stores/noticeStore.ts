import {defineStore} from 'pinia';
import {useLocalStorage} from '@vueuse/core';
import type {Notice} from '~/types/notices';

const FRESH_MS = 5 * 60 * 1000;

export function noticeKey(notice: Notice) {
	return `${notice.level}|${notice.title}|${notice.body ?? ''}`;
}

export const useNoticeStore = defineStore('notices', {
	state: () => ({
		notices: [] as Notice[],
		loadedAt: 0,
		dismissed: useLocalStorage<Record<string, string>>('oxide-dismissed-notices', {}),
	}),
	actions: {
		ensure() {
			if (Date.now() - this.loadedAt < FRESH_MS) return;
			return inflight('notices', async () => {
				this.notices = (await useNuxtApp().$customFetch<Notice[]>('/api/v1/notices')) ?? [];
				this.loadedAt = Date.now();
			});
		},
		dismiss(notice: Notice) {
			this.dismissed[notice.id] = noticeKey(notice);
		},
		isDismissed(notice: Notice) {
			return this.dismissed[notice.id] === noticeKey(notice);
		},
	},
});
