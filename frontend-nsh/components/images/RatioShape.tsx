import {View} from 'nsh';
import {css} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesRatioShape(props: {ratio: string} & ComponentProps) {
	const wide = computed(() => {
		const [width = 1, height = 1] = props.ratio.split(':').map(Number);
		return width >= height;
	});

	return (
		<View class={cx('shrink min-w-auto flex h-4 w-4 shrink-0 items-center justify-center', props.class)} accessibilityElementsHidden>
			<View
				class='shrink min-w-auto block rounded-[2px] border-[1.5px] border-current'
				style={css({aspectRatio: props.ratio.replace(':', '/'), [wide.value ? 'width' : 'height']: '14px'})}
			/>
		</View>
	);
}
