import {attributes} from '../../lib/page-parts';
import {View, Text, Scroll} from 'nsh';
import {each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlA, HtmlButton} from '../../ui/html';
import ChatNoticeBody from './NoticeBody';
import {NuxtLink} from '../../lib/nuxt';
import {useIntervalFn} from '../../lib/vueuse';
import {ExternalLink, Info, OctagonAlert, TriangleAlert, X} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useModelStore} from '../../stores/modelStore';
import {useNoticeStore} from '../../stores/noticeStore';
import type {Notice, NoticeLevel} from '../../../frontend/types/notices';
import {ref, watch, onScopeDispose, computed, onMounted} from '../../lib/vue';
import {isArena, baseModelId} from '../../../frontend/utils/presets';
import type {ComponentProps} from '../../lib/vue';

export type ComposerNotice = Pick<Notice, 'id' | 'level' | 'title' | 'body' | 'link' | 'provider_id' | 'dismissible'> &
	Partial<Notice> & {testid?: string; to?: string | null; actionLabel?: string | null; onDismiss?: () => void};

export default function ChatComposerNotices(props: {local: ComposerNotice[]} & ComponentProps) {
	const LEVEL_RANK: Record<NoticeLevel, number> = {critical: 0, warning: 1, info: 2};
	const LEVEL_ICON = {info: Info, warning: TriangleAlert, critical: OctagonAlert};
	const LEVEL_CLASS: Record<NoticeLevel, string> = {
		info: 'border-border bg-muted/50 text-muted-foreground',
		warning: 'border-warning/30 bg-warning/10 text-foreground',
		critical: 'border-destructive/30 bg-destructive/10 text-destructive',
	};

	const store = useMainStore();
	const modelStore = useModelStore();
	const noticeStore = useNoticeStore();
	const expanded = ref(false);
	const expiryTick = ref(0);
	const MAX_TIMEOUT_MS = 2_147_483_647;
	let expiryTimer: ReturnType<typeof setTimeout> | null = null;

	function clearExpiryTimer() {
		if (expiryTimer !== null) {
			clearTimeout(expiryTimer);
			expiryTimer = null;
		}
	}

	function scheduleNextExpiry() {
		clearExpiryTimer();
		if (!true) return;
		const nowMs = Date.now();
		let earliest = Infinity;
		for (const notice of noticeStore.notices) {
			if (!notice.ends_at) continue;
			const endMs = Date.parse(notice.ends_at);
			if (!Number.isFinite(endMs) || endMs <= nowMs) continue;
			if (endMs < earliest) earliest = endMs;
		}
		if (!Number.isFinite(earliest)) return;
		const delay = Math.min(Math.max(1, earliest - nowMs), MAX_TIMEOUT_MS);
		expiryTimer = setTimeout(() => {
			expiryTimer = null;
			expiryTick.value += 1;
		}, delay);
	}

	watch([() => noticeStore.notices, expiryTick], scheduleNextExpiry, {immediate: true});
	onScopeDispose(clearExpiryTimer);

	const visible = computed<ComposerNotice[]>(() => {
		void expiryTick.value;
		const nowMs = Date.now();
		const model = modelStore.selectedModel;
		const blind = isArena(model?.preset);
		const server = noticeStore.notices.filter(notice => {
			if (notice.dismissible && noticeStore.isDismissed(notice)) return false;
			if (notice.ends_at && Date.parse(notice.ends_at) <= nowMs) return false;
			if (notice.provider_id) return !blind && notice.provider_id === model?.provider.id;
			if (!notice.model_ids?.length && !notice.provider_ids?.length && !notice.preset_ids?.length) return true;
			if (model?.preset && notice.preset_ids?.includes(model.preset.id)) return true;
			return model && !blind && (notice.model_ids?.includes(baseModelId(model)) || notice.provider_ids?.includes(model.provider.id));
		});
		const pinned = props.local.filter(notice => !notice.dismissible);
		const remaining = [...props.local.filter(notice => notice.dismissible), ...server];
		return [...pinned, ...remaining.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level])];
	});
	const shown = computed(() => (expanded.value ? visible.value : visible.value.slice(0, 1)));

	function dismiss(notice: ComposerNotice) {
		if (notice.onDismiss) notice.onDismiss();
		else noticeStore.dismiss(notice);
	}

	function refresh() {
		noticeStore.ensure()?.catch(() => undefined);
	}

	onMounted(refresh);
	watch(() => modelStore.selectedModel?.provider.id, refresh);
	useIntervalFn(refresh, 60_000);

	return (
		<If when={visible.value.length}>
			<Scroll keyboardShouldPersistTaps='handled' class={cx('shrink min-w-auto max-h-[min(30dvh,16rem)] rounded-t-2xl', props.class)} contentClass='block'>
				<Each of={each(shown.value)} key={(notice, index) => notice.id}>
					{(notice, index) => (
						<View
							class={cx(
								'border-border flex items-center gap-2 border-b py-2 pr-3 pl-4 text-xs',
								LEVEL_CLASS[notice().level],
								index() === 0 && 'rounded-t-[15px]'
							)}
							testID={notice().testid ?? 'composer-notice'}
							{...attributes({'data-level': notice().level})}
							role={notice().level === 'critical' ? 'alert' : 'status'}
						>
							<Dynamic class='h-3.5 w-3.5 shrink-0' is={LEVEL_ICON[notice().level]} accessibilityElementsHidden />
							<If
								when={notice().source === 'manual'}
								else={
									<Text class='min-w-0 flex-1 truncate' accessibilityHint={notice().body ? `${notice().title}: ${notice().body}` : notice().title}>
										{notice().title}
										<If when={notice().body}>
											{': '}
											{notice().body}
										</If>
									</Text>
								}
							>
								<View class={cx('block min-w-0 flex-1 wrap-anywhere')}>
									<Text class='font-medium' web={{element: 'p'}}>
										{notice().title}
									</Text>
									<If when={notice().body}>
										<ChatNoticeBody body={notice().body} />
									</If>
								</View>
							</If>
							<If
								when={notice().to}
								else={
									<If when={notice().link}>
										<HtmlA
											class='min-w-auto inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline'
											href={notice().link}
											target='_blank'
											rel='noopener noreferrer'
										>
											<Text class='shrink min-w-auto'>{notice().actionLabel || store.getTranslation('notices.details')}</Text>
											<ExternalLink class='h-3 w-3' accessibilityElementsHidden />
										</HtmlA>
									</If>
								}
							>
								<NuxtLink class='inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline' to={notice().to}>
									<Text>{notice().actionLabel || store.getTranslation('notices.details')}</Text>
								</NuxtLink>
							</If>
							<If when={index() === 0 && visible.value.length > 1}>
								<HtmlButton
									class={cx('min-w-auto shrink-0 rounded px-1 font-medium hover:bg-accent focus-ring-visible')}
									type='button'
									testID='composer-notices-toggle'
									onClick={() => {
										expanded.value = !expanded.value;
									}}
								>
									<Text>
										{expanded.value ? store.getTranslation('notices.less') : store.getTranslation('notices.more', {count: visible.value.length - 1})}
									</Text>
								</HtmlButton>
							</If>
							<If when={notice().dismissible && notice().level !== 'critical'}>
								<HtmlButton
									class={cx('flex size-6 shrink-0 items-center justify-center rounded hover:bg-accent focus-ring-visible')}
									type='button'
									accessibilityLabel={store.getTranslation('notices.dismiss')}
									onClick={() => {
										dismiss(notice());
									}}
								>
									<X class='h-3.5 w-3.5' accessibilityElementsHidden />
								</HtmlButton>
							</If>
						</View>
					)}
				</Each>
			</Scroll>
		</If>
	);
}
