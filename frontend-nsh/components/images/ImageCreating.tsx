import {View, Text} from 'nsh';
import {cx} from '../../lib/utils';
import {Loader2} from '../../lib/icons';
import type {ImageRun} from '../../../frontend/types/images';
import {useMainStore} from '../../stores';
import {useSharedSecondClock} from '../../composables/useSharedSecondClock';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageCreating(props: {run: ImageRun} & ComponentProps) {
	const store = useMainStore();
	const now = useSharedSecondClock();
	const elapsed = computed(() => {
		const seconds = Math.max(0, Math.round((Number(now.value) - Date.parse(props.run.created_at)) / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	});

	return (
		<View
			class={cx('shrink min-w-auto flex items-center gap-1.5 rounded-md bg-background/90 px-1.5 py-0.5 text-xs tabular-nums text-foreground', props.class)}
			testID='image-creating'
		>
			<Loader2 class='h-3 w-3 animate-spin motion-reduce:animate-none' />
			<Text class='shrink min-w-auto'>
				{store.getTranslation('images.creating')} {elapsed.value}
			</Text>
		</View>
	);
}
