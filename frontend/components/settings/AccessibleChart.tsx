import {View, Text} from 'nsh';
import {unref, renderSlot, each, css} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadButton, ShadTable, ShadTableCaption, ShadTableHeader, ShadTableRow, ShadTableHead, ShadTableBody, ShadTableCell} from '../../ui';
import {Svg, svgClass, svgOn, WideScroll} from '../../ui/html';
import {window} from '../../lib/browser';
import type {JSX} from 'nsh';
import {BarChart3, Table2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {ref, useId, computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export interface AccessibleChartColumn {
	key: string;
	label: string;
	align?: 'left' | 'right';
}

export function chartPoint(selected: boolean, show: (event: MouseEvent) => void, clear: () => void) {
	return svgOn({mousemove: show, click: selected ? clear : show});
}

interface CursorPosition {
	cx: number;
	points: {y: number; color: string}[];
}

/** The line and dots at the pointer, over the chart: drawn into it they would have the whole picture decoded again at every point. */
export function ChartCursor(props: {width: number; height: number; top: number; bottom: number; at: CursorPosition | null}) {
	return (
		<If when={props.at}>
			<Svg
				class='pointer-events-none absolute left-0 top-0 w-full overflow-visible'
				style={css({height: `${props.height}px`})}
				markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${props.width} ${props.height}"><line x1="${props.at.cx}" x2="${props.at.cx}" y1="${props.top}" y2="${props.bottom}" stroke="currentColor" stroke-opacity="0.3"${svgClass('text-muted-foreground')}></line>${props.at.points
					.map(point => `<circle cx="${props.at!.cx}" cy="${point.y}" r="4" fill="${point.color}" stroke="var(--card)" stroke-width="2"></circle>`)
					.join('')}</svg>`}
			/>
		</If>
	);
}

export function ChartDetails(props: {x: number; y: number; class: string; children: JSX.Element}) {
	const touch = window.matchMedia('(pointer: coarse)').matches;
	return (
		<View
			testID='chart-details'
			class={cx(
				'block rounded-lg border border-border bg-popover text-popover-foreground',
				touch ? 'mt-2 w-full px-3 py-2' : 'pointer-events-none absolute z-20 shadow-lg',
				!touch && props.class
			)}
			style={touch ? undefined : {left: props.x, top: props.y}}
		>
			{props.children}
		</View>
	);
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
