import {View, Text} from 'nsh';
import {useEmit, each, css} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlImg} from '../../ui/html';
import {ShadButton} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {AlertTriangle, History, RotateCcw, Trash2} from '../../lib/icons';
import type {ImageRun} from '../../../frontend/types/images';
import ImagePending from './ImagePending';
import {useMainStore} from '../../stores';
import {formatMoney, formatDateTime} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function ImagesImageRunRow(props: {run: ImageRun} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();

	return (
		<View class='shrink min-w-auto block' testID='image-run' web={{element: 'article'}}>
			<View class='mb-3 flex items-start gap-4'>
				<View class='block min-w-0 flex-1'>
					<Text class='line-clamp-2 max-w-[689px] text-sm text-foreground' role='header' accessibilityLevel={2}>
						{props.run.prompt}
					</Text>
					<View class='mt-1 flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground' web={{element: 'p'}}>
						<If when={props.run.model}>
							<Text class='shrink min-w-auto'>{props.run.model.display_name}</Text>
						</If>
						<If when={props.run.format.resolution}>
							<Text class='shrink min-w-auto'>{props.run.format.resolution}</Text>
						</If>
						<If when={props.run.cost !== null}>
							<Text class='shrink min-w-auto whitespace-nowrap'>{formatMoney(props.run.cost)}</Text>
						</If>
						<Text class='shrink min-w-auto' datetime={props.run.created_at}>
							{formatDateTime(props.run.created_at)}
						</Text>
					</View>
				</View>
				<View class='min-w-auto flex shrink-0 gap-1'>
					<ShadButton
						variant='ghost'
						size='sm'
						testID='image-reuse'
						onClick={() => {
							emit('reuse');
						}}
					>
						<RotateCcw />
						<Text class='shrink min-w-auto'>{store.getTranslation('images.reuse')}</Text>
					</ShadButton>
					<If when={props.run.status !== 'running'}>
						<ShadButton
							variant='ghost'
							size='icon-sm'
							accessibilityLabel={store.getTranslation('images.delete')}
							accessibilityHint={store.getTranslation('images.delete')}
							onClick={() => {
								emit('remove');
							}}
						>
							<Trash2 />
						</ShadButton>
					</If>
				</View>
			</View>
			<If
				when={props.run.status === 'failed'}
				else={
					<View class='grid grid-cols-2 gap-3 lg:grid-cols-4'>
						<Each of={each(props.run.results)} key={(result, index) => result.id}>
							{(result, index) => (
								<NuxtLink
									class={cx(
										'group relative block overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60',
										{'bg-artwork': result().kind === 'svg'}
									)}
									to={`/images/${result().id}`}
									testID='image-result'
									style={css({aspectRatio: `${result().width}/${result().height}`})}
								>
									<HtmlImg
										class='h-full w-full object-contain transition-opacity group-hover:opacity-85'
										src={result().url}
										alt={store.getTranslation('images.result_alt', {number: index() + 1, prompt: props.run.prompt})}
										loading='lazy'
									/>
									<If when={result().version_count > 1}>
										<View class='absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-background/90 px-1.5 py-0.5 text-xs tabular-nums text-foreground'>
											<History class='h-3 w-3' />
											<Text class='shrink min-w-auto'>{store.getTranslation('images.version_count', {count: result().version_count})}</Text>
										</View>
									</If>
								</NuxtLink>
							)}
						</Each>
						<If when={props.run.status === 'running'}>
							<Each of={each(props.run.count)} key={index => index}>
								{index => <ImagePending run={props.run} preview={index() === 1 ? props.run.preview : null} />}
							</Each>
						</If>
					</View>
				}
			>
				<View class='flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm' role='alert' web={{element: 'p'}}>
					<AlertTriangle class='h-4 w-4 shrink-0 text-destructive' />
					<Text class='shrink min-w-auto'>{props.run.error ?? store.getTranslation('images.failed')}</Text>
				</View>
			</If>
			<If when={props.run.status === 'done' && props.run.error}>
				<View class='mt-2 flex items-center gap-2 text-sm text-muted-foreground' role='status' testID='image-run-notice' web={{element: 'p'}}>
					<AlertTriangle class='h-4 w-4 shrink-0' />
					<Text class='shrink min-w-auto'>{props.run.error}</Text>
				</View>
			</If>
		</View>
	);
}
