import {cx} from '../../../lib/utils';
import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd} from '../../../ui/html';
import {ShadSkeleton} from '../../../ui';
import {useMainStore} from '../../../stores';
import type {ArenaResultRow} from '../../../../frontend/types/presets';
import {ref, onMounted} from '../../../lib/vue';
import {useNuxtApp} from '../../../lib/nuxt';
import {presetsPath} from '../../../../frontend/utils/presets';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsArenasResultsTab(props: {presetId: string} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`presets.arena.${key}`);
	const rows = ref<ArenaResultRow[] | null>(null);

	onMounted(async () => {
		try {
			const {$customFetch} = useNuxtApp();
			rows.value = await $customFetch<ArenaResultRow[]>(`${presetsPath}/${props.presetId}/arena-results`);
		} catch (e: any) {
			rows.value = [];
			store.toast(t('results_error'), {type: 'error', description: errorMessage(e, '')});
		}
	});

	return (
		<View class='shrink min-w-auto block space-y-3'>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{t('results_title')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('results_description')}
				</Text>
			</View>
			<If
				when={!rows.value}
				else={
					<If
						when={rows.value.length === 0}
						else={
							<HtmlTable class='w-full text-sm' testID='arena-results'>
								<HtmlCaption class={cx('sr-only')}>
									<Text>{t('results_title')}</Text>
								</HtmlCaption>
								<HtmlThead class='text-left text-xs text-muted-foreground'>
									<HtmlTr>
										<HtmlTh class='font-bold py-2 font-medium' scope='col'>
											<Text>{t('results_model')}</Text>
										</HtmlTh>
										<HtmlTh class='font-bold py-2 text-right font-medium' scope='col'>
											<Text>{t('results_rounds')}</Text>
										</HtmlTh>
										<HtmlTh class='font-bold py-2 text-right font-medium' scope='col'>
											<Text>{t('results_wins')}</Text>
										</HtmlTh>
										<HtmlTh class='font-bold py-2 text-right font-medium' scope='col'>
											<Text>{t('results_win_rate')}</Text>
										</HtmlTh>
									</HtmlTr>
								</HtmlThead>
								<HtmlTbody>
									<Each of={each(rows.value)} key={row => row.model_id}>
										{row => (
											<HtmlTr class='border-t border-border' testID='arena-results-row'>
												<HtmlTd class='py-2 text-foreground'>
													<Text>{row().model_name}</Text>
												</HtmlTd>
												<HtmlTd class='py-2 text-right tabular-nums' testID='arena-results-rounds'>
													<Text>{row().rounds}</Text>
												</HtmlTd>
												<HtmlTd class='py-2 text-right tabular-nums' testID='arena-results-wins'>
													<Text>{row().wins}</Text>
												</HtmlTd>
												<HtmlTd class='py-2 text-right tabular-nums'>
													<Text>
														{Math.round(row().win_rate * 100)}
														{'%'}
													</Text>
												</HtmlTd>
											</HtmlTr>
										)}
									</Each>
								</HtmlTbody>
							</HtmlTable>
						}
					>
						<Text
							class='rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground'
							testID='arena-results-empty'
							web={{element: 'p'}}
						>
							{t('results_empty')}
						</Text>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(3)} key={n => n}>
						{n => <ShadSkeleton class='h-8 w-full' />}
					</Each>
				</View>
			</If>
		</View>
	);
}
