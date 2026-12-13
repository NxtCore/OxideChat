import {defineStore} from 'pinia';
import {useLocalStorage} from '@vueuse/core';
import type {Notice} from '~/types/notices';

type DismissibleNotice = Pick<Notice, 'id' | 'level' | 'title' | 'body'> & {updated_at?: string};

const FRESH_MS = 55_000;

export function noticeKey(notice: DismissibleNotice) {
	return `${notice.updated_at ?? ''}|${notice.level}|${notice.title}|${notice.body ?? ''}`;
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
		dismiss(notice: DismissibleNotice) {
			this.dismissed[notice.id] = noticeKey(notice);
		},
		isDismissed(notice: DismissibleNotice) {
			return notice.level !== 'critical' && this.dismissed[notice.id] === noticeKey(notice);
		},
	},
});
