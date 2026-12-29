import {View, cleanup, effect, signal} from 'nsh';
import {cx} from '../../lib/utils';
import {useChonkMotion} from '../../lib/chonk';
import {attributes} from '../../lib/page-parts';
import {Svg, svgClass} from '../../ui/html';
import type {EasterEgg} from '../../../legacy/types/generated/EasterEgg';
import {CHONK_PALETTE, CHONK_PIXELS, CHONK_RUN_PIXELS} from '../../utils/easterEggs';
import {computed, ref, onMounted, watch} from '../../lib/vue';
import {useEasterEggs} from '../../composables/useEasterEggs';
import type {ComponentProps} from '../../lib/vue';

type PixelRun = {x: number; y: number; width: number; fill?: string; cls?: string};

export default function ChatChonkCat(
	props: {kind: EasterEgg; asleep?: boolean; display?: boolean; silhouette?: boolean; running?: boolean; distance?: number} & ComponentProps
) {
	function toRuns(pixelRows: string[]): PixelRun[] {
		return pixelRows.flatMap((row, y) => {
			const cells = [...row].map(cell => (cell === 'E' && props.asleep ? 'o' : cell));
			const result: PixelRun[] = [];
			cells.forEach((cell, x) => {
				if (!CHONK_PALETTE[cell]) return;
				const fill = props.silhouette ? undefined : CHONK_PALETTE[cell];
				const cls = props.silhouette ? 'fill-muted-foreground/30' : undefined;
				const last = result.at(-1);
				if (last && last.fill === fill && last.cls === cls && last.x + last.width === x) last.width++;
				else result.push({x, y, width: 1, fill, cls});
			});
			return result;
		});
	}

	const rows = computed(() => CHONK_PIXELS[props.kind]);
	const width = computed(() => Math.max(...rows.value.map(row => row.length)));
	const height = computed(() => rows.value.length);

	const runs = computed(() => toRuns(rows.value));
	const strideRuns = computed(() => {
		if (!props.running) return null;
		const alt = CHONK_RUN_PIXELS[props.kind];
		return alt ? toRuns(alt) : null;
	});

	const {meet} = useEasterEggs();
	const mounted = ref(false);
	onMounted(() => (mounted.value = true));
	watch([mounted, () => props.kind, () => props.display], ([ready, kind, display]) => {
		if (ready && !display) meet(kind);
	});

	const motion = useChonkMotion(() => cx(props.class), {distance: () => props.distance ?? 0, onEnd: event => props.onAnimationend?.(event)});
	const stride = signal(false);
	effect(() => {
		if (!strideRuns.value) return;
		const timer = setInterval(() => stride.update(on => !on), 110);
		cleanup(() => clearInterval(timer));
	});
	const drawn = () => (stride() && strideRuns.value) || runs.value;

	return (
		<View
			class={cx('shrink-0', props.class)}
			style={{aspectRatio: width.value / height.value, transformOrigin: 'bottom', ...motion.style}}
			testID={`easter-egg-${props.kind}`}
			{...attributes({'data-asleep': !!props.asleep, 'data-found': !props.silhouette})}
			accessibilityElementsHidden
		>
			<Svg
				class='h-full w-full'
				markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width.value} ${height.value}" shape-rendering="crispEdges">${drawn()
					.map(run => `<rect x="${run.x}" y="${run.y}" width="${run.width}" height="1"${run.fill ? ` fill="${run.fill}"` : ''}${svgClass(run.cls)}></rect>`)
					.join('')}</svg>`}
			/>
		</View>
	);
}
