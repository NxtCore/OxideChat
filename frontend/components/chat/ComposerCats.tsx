import {signal, Text, View} from 'nsh';
import {useChonkMotion} from '../../lib/chonk';
import {unref} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton, HtmlDiv} from '../../ui/html';
import {useDebounceFn, usePreferredReducedMotion} from '../../lib/vueuse';
import ChonkCat from './ChonkCat';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import {useEasterEggs} from '../../composables/useEasterEggs';
import {computed, ref, watch} from '../../lib/vue';
import {chonkOf} from '../../utils/easterEggs';
import type {ComponentProps} from '../../lib/vue';

export default function ChatComposerCats(props: {message: string} & ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const modelStore = useModelStore();
	const {enabled, familyComplete, meet} = useEasterEggs();

	const chonk = computed(() => (enabled.value ? chonkOf(modelStore.selectedModel) : null));
	const streaming = computed(() => chatStore.isStreaming);
	const reducedMotion = usePreferredReducedMotion();

	const settled = ref(false);
	const chonkClass = computed(() => (streaming.value ? 'chonk-twitch' : settled.value ? 'chonk-breathe' : 'chonk-settle'));
	watch(chonk, () => (settled.value = false));

	function onSettleEnd(event: AnimationEvent) {
		if (event.animationName === 'chonk-settle') settled.value = true;
	}

	const peeking = ref(false);
	const peekLater = useDebounceFn(() => {
		if (chonk.value === 'nano') peeking.value = true;
	}, 2500);
	function duck() {
		peeking.value = false;
		if (chonk.value === 'nano') peekLater();
	}
	watch(() => props.message, duck);
	watch(chonk, duck, {immediate: true});
	watch(peeking, shown => shown && chonk.value === 'nano' && meet('nano'));

	const zoomies = ref(0);
	watch(chonk, () => (zoomies.value = 0));
	watch(
		streaming,
		now => {
			if (!now || chonk.value !== 'flash') return;
			if (reducedMotion.value === 'reduce') {
				meet('flash');
				return;
			}
			zoomies.value++;
		},
		{immediate: true}
	);
	watch(reducedMotion, mode => {
		if (mode === 'reduce') zoomies.value = 0;
	});

	function onZoomEnd(event: AnimationEvent) {
		if (event.animationName === 'chonk-run' || event.animationName === 'chonk-run-family') zoomies.value = 0;
	}

	const purring = ref(false);
	const stopPurring = useDebounceFn(() => (purring.value = false), 1500);
	function purr() {
		purring.value = true;
		stopPurring();
	}

	const family = useChonkMotion(() => (chonk.value === 'le_chonk' && !settled.value && !streaming.value ? 'chonk-settle' : ''), {onEnd: onSettleEnd});
	const track = signal(0);

	return (
		<If when={chonk.value}>
			<If
				when={unref(familyComplete)}
				else={
					<If when={chonk.value === 'le_chonk'}>
						<ChonkCat
							class={cx('pointer-events-none absolute right-10 bottom-full h-8', chonkClass.value)}
							kind='le_chonk'
							asleep={!streaming.value}
							onAnimationend={onSettleEnd}
						/>
					</If>
				}
			>
				<HtmlButton
					class={cx('shrink min-w-auto absolute right-10 bottom-full flex items-end gap-0.5', props.class)}
					type='button'
					accessibilityLabel={store.getTranslation('easter_eggs.pet')}
					testID='easter-egg-family'
					onClick={purr}
				>
					<If when={!zoomies.value}>
						<ChonkCat class='chonk-breathe h-4' kind='flash' asleep />
					</If>
					<View class='shrink min-w-auto relative' style={{transformOrigin: 'bottom', ...family.style}}>
						<If when={!(chonk.value === 'nano' && peeking.value)}>
							<ChonkCat class='chonk-breathe absolute -top-1 left-7 h-4' kind='nano' asleep />
						</If>
						<ChonkCat
							class={cx('h-8', chonk.value === 'le_chonk' && streaming.value ? 'chonk-twitch' : 'chonk-breathe')}
							kind='le_chonk'
							asleep={chonk.value !== 'le_chonk' || !streaming.value}
						/>
					</View>
					<If when={purring.value}>
						<Text
							class='shrink min-w-auto absolute right-0 -top-6 rounded-full border border-border bg-card px-2 text-xs text-muted-foreground'
							testID='easter-egg-purr'
						>
							{store.getTranslation('easter_eggs.purr')}
						</Text>
					</If>
				</HtmlButton>
			</If>
			<If when={chonk.value === 'nano'}>
				<HtmlDiv
					class={cx('shrink min-w-auto absolute bottom-full h-6 w-8 overflow-hidden', unref(familyComplete) ? 'left-10' : 'right-10', props.class)}
					onPointerenter={duck}
				>
					<ChonkCat
						class={cx(
							'h-6 w-auto transition-transform duration-500 ease-out motion-reduce:transition-none',
							peeking.value ? 'translate-y-0' : 'translate-y-full'
						)}
						kind='nano'
						display
					/>
				</HtmlDiv>
			</If>
			<If when={zoomies.value}>
				<View class='pointer-events-none absolute inset-x-0 bottom-full h-5' onLayout={event => track.set(event.bounds.size.width)}>
					<If when={track()}>
						<ChonkCat
							class={cx('absolute left-0 h-5 chonk-run', {'chonk-run-family': unref(familyComplete)})}
							kind='flash'
							running
							distance={track()}
							onAnimationend={onZoomEnd}
						/>
					</If>
				</View>
			</If>
		</If>
	);
}
