import {View, Text} from 'nsh';
import {unref, renderSlot, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadButton, ShadTable, ShadTableCaption, ShadTableHeader, ShadTableRow, ShadTableHead, ShadTableBody, ShadTableCell} from '../../ui';
import {WideScroll} from '../../ui/html';
import {BarChart3, Table2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {ref, useId, computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export interface AccessibleChartColumn {
	key: string;
	label: string;
	align?: 'left' | 'right';
}

export default function SettingsAccessibleChart(
	props: {
		title: string;
		summary?: string;
		columns: AccessibleChartColumn[];
		rows: Record<string, string | number>[];
		emptyText?: string;
	} & ComponentProps
) {
	const store = useMainStore();
	const showTable = ref(false);
	const titleId = useId();
	const summaryId = useId();

	const toggleLabel = computed(() => {
		const key = showTable.value ? 'analytics.view_as_chart' : 'analytics.view_as_table';
		const translated = store.getTranslation(key);
		if (translated !== key) return translated;
		return showTable.value ? 'View as chart' : 'View as table';
	});

	return (
		<View class='shrink min-w-auto block space-y-2'>
			<View class='flex items-center justify-between gap-2'>
				<Text class={cx('shrink min-w-auto sr-only')}>{props.title}</Text>
				<If when={props.summary}>
					<Text class={cx('shrink min-w-auto sr-only')} web={{element: 'p'}}>
						{props.summary}
					</Text>
				</If>
				<View class='shrink min-w-auto block ml-auto'>
					<Text>
						<ShadButton
							class='h-7 px-2 text-xs text-muted-foreground hover:text-foreground'
							type='button'
							variant='ghost'
							size='sm'
							onClick={() => {
								showTable.value = !showTable.value;
							}}
							accessibilityState={{pressed: showTable.value}}
						>
							<If when={showTable.value} else={<Table2 class='size-3.5' accessibilityElementsHidden />}>
								<BarChart3 class='size-3.5' accessibilityElementsHidden />
							</If>
							<Text class='shrink min-w-auto'>{toggleLabel.value}</Text>
						</ShadButton>
					</Text>
				</View>
			</View>
			<If
				when={!showTable.value}
				else={
					<WideScroll class='border-border max-h-64 rounded-md border' contentClass='block'>
						<If
							when={props.rows.length}
							else={
								<Text class='p-4 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
									{props.emptyText || 'No data'}
								</Text>
							}
						>
							<ShadTable>
								<ShadTableCaption class={cx('sr-only')}>
									<Text>{props.title}</Text>
								</ShadTableCaption>
								<ShadTableHeader>
									<ShadTableRow>
										<Each of={each(props.columns)} key={col => col.key}>
											{col => (
												<ShadTableHead class={cx(col().align === 'right' ? 'text-right' : 'text-left')} scope='col'>
													<Text>{col().label}</Text>
												</ShadTableHead>
											)}
										</Each>
									</ShadTableRow>
								</ShadTableHeader>
								<ShadTableBody>
									<Each of={each(props.rows)} key={(row, idx) => idx}>
										{(row, idx) => (
											<ShadTableRow>
												<Each of={each(props.columns)} key={col => col.key}>
													{col => (
														<ShadTableCell class={cx(col().align === 'right' ? 'text-right tabular-nums' : '')}>
															<Text>{row()[col().key]}</Text>
														</ShadTableCell>
													)}
												</Each>
											</ShadTableRow>
										)}
									</Each>
								</ShadTableBody>
							</ShadTable>
						</If>
					</WideScroll>
				}
			>
				<View class='block'>
					{renderSlot(props.children, {
						get titleId() {
							return unref(titleId);
						},
						get summaryId() {
							return unref(summaryId);
						},
					})}
				</View>
			</If>
		</View>
	);
}
