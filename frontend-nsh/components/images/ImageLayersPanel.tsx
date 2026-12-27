import {View, Text} from 'nsh';
import {useModel, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlImg} from '../../ui/html';
import {ShadButton} from '../../ui';
import {Download} from '../../lib/icons';
import ImageHideButton from './ImageHideButton';
import type {ImageLayer} from '../../../frontend/types/images';
import {saveAs} from '../../../frontend/utils/svgEdit';
import {useMainStore} from '../../stores';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageLayersPanel(props: {layers: ImageLayer[]} & ComponentProps) {
	const hidden = useModel<string[]>(props, 'hidden', {required: true});

	const store = useMainStore();

	const frontFirst = computed(() =>
		props.layers
			.map((layer, index) => ({layer, name: store.getTranslation(index === 0 ? 'images.layers.background' : 'images.layers.layer', {number: index})}))
			.reverse()
	);

	return (
		<View class={cx('shrink min-w-auto block p-4', props.class)} web={{element: 'section'}}>
			<Text class='text-sm font-medium' role='header' accessibilityLevel={2}>
				{store.getTranslation('images.layers.title')}
			</Text>
			<Text class='mb-3 mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
				{store.getTranslation('images.layers.text')}
			</Text>
			<View class='block -mx-2' web={{element: 'ul'}}>
				<Each of={each(frontFirst.value)} key={entry => entry.layer.id}>
					{entry => (
						<View class='flex items-center gap-2 rounded-md p-2 text-sm hover:bg-accent/60' testID='image-layer' web={{element: 'li'}}>
							<HtmlImg
								class={cx('h-10 w-14 shrink-0 rounded border border-border bg-artwork object-contain', {
									'opacity-30': hidden.value.includes(entry().layer.id),
								})}
								src={entry().layer.url}
								alt=''
							/>
							<Text class={cx('min-w-0 flex-1 truncate', {'text-muted-foreground line-through': hidden.value.includes(entry().layer.id)})}>
								{entry().name}
							</Text>
							<ShadButton
								variant='ghost'
								size='icon-sm'
								accessibilityLabel={store.getTranslation('images.layers.download', {name: entry().name})}
								accessibilityHint={store.getTranslation('images.layers.download', {name: entry().name})}
								onClick={() => {
									saveAs(entry().layer.url, `${entry().name}.png`);
								}}
							>
								<Download />
							</ShadButton>
							<ImageHideButton
								id={entry().layer.id}
								hidden={hidden.value}
								onUpdateHidden={($value: any) => {
									hidden.value = $value;
								}}
								name={entry().name}
							/>
						</View>
					)}
				</Each>
			</View>
		</View>
	);
}
