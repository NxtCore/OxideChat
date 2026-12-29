import {window} from '../../lib/browser';
import {View} from 'nsh';
import {useModel, css, each, renderSlot} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlDiv, HtmlImg} from '../../ui/html';
import type {ImageArea, ImageResult} from '../../../legacy/types/images';
import {ref} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageCanvas(props: {result: ImageResult; urls: string[]; alt: string; selecting: boolean; transparent: boolean} & ComponentProps) {
	const area = useModel<ImageArea | null>(props, 'area', {required: true});

	/** The largest box of the picture's shape that fits, so the area drawn on it matches the picture. */
	const frame = ref<HTMLElement>();
	const from = ref<{x: number; y: number} | null>(null);

	const percent = (value: number) => `${value * 100}%`;

	function pointOf(event: PointerEvent) {
		const box = frame.value!.getBoundingClientRect();
		const within = (value: number) => Math.min(1, Math.max(0, value));
		return {x: within((event.clientX - box.left) / box.width), y: within((event.clientY - box.top) / box.height)};
	}

	function begin(event: PointerEvent) {
		if (!props.selecting) return;
		frame.value!.setPointerCapture?.(event.pointerId);
		from.value = pointOf(event);
		area.value = null;
	}

	function move(event: PointerEvent) {
		if (!from.value) return;
		const to = pointOf(event);
		area.value = {x: Math.min(from.value.x, to.x), y: Math.min(from.value.y, to.y), width: Math.abs(to.x - from.value.x), height: Math.abs(to.y - from.value.y)};
	}

	const room = ref({width: 0, height: 0});
	const inset = () => (window.innerWidth >= 1024 ? 64 : 32);

	return (
		<View
			class={cx('shrink min-w-auto flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/40 p-4 lg:p-8', props.class)}
			onLayout={event => {
				room.value = event.bounds.size;
			}}
		>
			<HtmlDiv
				class={cx('shrink relative overflow-hidden rounded-lg', {'cursor-crosshair touch-none select-none': props.selecting, transparency: props.transparent})}
				ref={(el: any) => {
					frame.value = dom(el);
				}}
				testID='image-canvas'
				onPointerdown={begin}
				onPointermove={move}
				onPointerup={() => {
					from.value = null;
				}}
				style={css({
					aspectRatio: `${props.result.width}/${props.result.height}`,
					width: `${Math.max(0, Math.min(room.value.width - inset(), ((room.value.height - inset()) * props.result.width) / props.result.height))}px`,
				})}
			>
				<Each of={each(props.urls)} key={(url, index) => index}>
					{(url, index) => <HtmlImg class='absolute inset-0 h-full w-full object-contain' src={url()} alt={index() === 0 ? props.alt : ''} draggable='false' />}
				</Each>
				<If when={props.selecting && area.value}>
					<View
						class='block absolute rounded-sm outline-2 outline-primary shadow-[0_0_0_9999px_var(--artwork-dim)] z-[1]'
						testID='image-area'
						style={css({left: percent(area.value.x), top: percent(area.value.y), width: percent(area.value.width), height: percent(area.value.height)})}
					/>
				</If>
				{renderSlot(props.children)}
			</HtmlDiv>
		</View>
	);
}
