import {View, Text, Scroll} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton, WideScroll} from '../../../ui/html';
import {
	ShadInput,
	ShadButton,
	ShadTable,
	ShadTableHeader,
	ShadTableRow,
	ShadTableHead,
	ShadTableBody,
	ShadTableCell,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
} from '../../../ui';
import {ArrowDown, ArrowUp, ArrowUpDown, Download, Maximize2, Search, X} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {downloadCsv} from '../../../utils/interactiveUi/export';
import {ref, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

interface ColumnDef {
	key: string;
	label: string;
	align: 'left' | 'center' | 'right';
}

const InteractiveTable = ChatInteractiveTable;

export default function ChatInteractiveTable(
	props: {
		columns?: unknown[];
		rows?: unknown[];
		sortable?: boolean;
		searchable?: boolean;
		caption?: string;
		expanded?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();

	const sortKey = ref<string | null>(null);
	const sortDir = ref<'asc' | 'desc'>('asc');
	const query = ref('');
	const isExpanded = ref(false);

	const normalizedRows = computed<unknown[]>(() => (Array.isArray(props.rows) ? props.rows : []));
	const showSearch = computed(() => Boolean(props.searchable || normalizedRows.value.length > 5));

	const normalizedColumns = computed<ColumnDef[]>(() => {
		const rawCols = Array.isArray(props.columns) ? props.columns : [];
		if (rawCols.length > 0) {
			return rawCols.map((col, idx) => {
				if (typeof col === 'string') return {key: col, label: col, align: 'left' as const};
				if (col && typeof col === 'object') {
					const rec = col as Record<string, unknown>;
					const key = typeof rec.key === 'string' && rec.key ? rec.key : String(idx);
					const label = typeof rec.label === 'string' && rec.label ? rec.label : key;
					const align = rec.align === 'right' || rec.align === 'center' ? rec.align : 'left';
					return {key, label, align};
				}
				return {key: String(idx), label: String(idx), align: 'left' as const};
			});
		}
		const first = normalizedRows.value[0];
		if (first && typeof first === 'object' && !Array.isArray(first)) {
			return Object.keys(first as Record<string, unknown>).map(key => ({key, label: key, align: 'left' as const}));
		}
		return [];
	});

	function cellValue(row: unknown, key: string, idx: number): unknown {
		if (Array.isArray(row)) return row[idx];
		if (row && typeof row === 'object' && Object.hasOwn(row, key)) {
			return (row as Record<string, unknown>)[key];
		}
		return '';
	}

	function formatCell(val: unknown): string {
		if (val === null || val === undefined) return '';
		if (typeof val === 'boolean') return val ? '✓' : '—';
		if (typeof val === 'number') return Number.isFinite(val) ? val.toLocaleString() : '';
		return String(val);
	}

	function toggleSort(key: string) {
		if (sortKey.value === key) {
			sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc';
		} else {
			sortKey.value = key;
			sortDir.value = 'asc';
		}
	}

	const filteredRows = computed<unknown[]>(() => {
		const needle = query.value.trim().toLowerCase();
		if (!needle) return normalizedRows.value;
		return normalizedRows.value.filter(row =>
			normalizedColumns.value.some((col, idx) =>
				formatCell(cellValue(row, col.key, idx))
					.toLowerCase()
					.includes(needle)
			)
		);
	});

	const sortedRows = computed<unknown[]>(() => {
		const list = [...filteredRows.value];
		if (!props.sortable || !sortKey.value) return list;
		const colIdx = normalizedColumns.value.findIndex(c => c.key === sortKey.value);
		const key = sortKey.value;
		const dir = sortDir.value === 'asc' ? 1 : -1;
		return list.sort((a, b) => {
			const va = cellValue(a, key, colIdx);
			const vb = cellValue(b, key, colIdx);
			if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
			return String(va ?? '').localeCompare(String(vb ?? ''), undefined, {numeric: true}) * dir;
		});
	});

	function exportCsv() {
		const headers = normalizedColumns.value.map(c => c.label);
		const data = sortedRows.value.map(row => normalizedColumns.value.map((col, idx) => cellValue(row, col.key, idx)));
		downloadCsv(props.caption || 'table', headers, data);
	}

	function alignClass(align: 'left' | 'center' | 'right'): string {
		if (align === 'right') return 'text-right';
		if (align === 'center') return 'text-center';
		return 'text-left';
	}

	return (
		<View class='shrink min-w-auto block overflow-hidden rounded-lg border border-border bg-card' testID='interactive-table'>
			<If when={props.caption || showSearch.value || normalizedRows.value.length > 0}>
				<View class='flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2'>
					<If when={props.caption}>
						<Text class='shrink min-w-0 truncate text-xs font-medium text-muted-foreground'>{props.caption}</Text>
					</If>
					<View class='shrink min-w-auto ml-auto flex flex-wrap items-center gap-1.5'>
						<If when={showSearch.value}>
							<View class='shrink min-w-auto relative flex items-center'>
								<Search class='pointer-events-none absolute left-2 h-3.5 w-3.5 text-muted-foreground' />
								<ShadInput
									class='h-7 w-40 pl-7 pr-7 text-xs sm:w-48'
									modelValue={query.value}
									onUpdateModelValue={($value: any) => {
										query.value = $value;
									}}
									type='text'
									placeholder={store.getTranslation('chat.interactive_ui.search_placeholder')}
									testID='interactive-table-search'
								/>
								<If when={query.value}>
									<HtmlButton
										class='shrink min-w-auto absolute right-2 text-muted-foreground hover:text-foreground'
										type='button'
										onClick={() => {
											query.value = '';
										}}
									>
										<Text>
											<X class='h-3 w-3' />
										</Text>
									</HtmlButton>
								</If>
							</View>
						</If>
						<If when={sortedRows.value.length > 0}>
							<ShadButton
								class='h-7 w-7'
								type='button'
								variant='ghost'
								size='icon'
								accessibilityHint={store.getTranslation('chat.interactive_ui.download_csv')}
								accessibilityLabel={store.getTranslation('chat.interactive_ui.download_csv')}
								testID='interactive-table-csv'
								onClick={exportCsv}
							>
								<Download class='h-3.5 w-3.5' />
							</ShadButton>
						</If>
						<If when={!props.expanded && normalizedRows.value.length > 0}>
							<ShadButton
								class='h-7 w-7'
								type='button'
								variant='ghost'
								size='icon'
								accessibilityHint={store.getTranslation('chat.interactive_ui.expand')}
								accessibilityLabel={store.getTranslation('chat.interactive_ui.expand')}
								testID='interactive-table-expand'
								onClick={() => {
									isExpanded.value = true;
								}}
							>
								<Maximize2 class='h-3.5 w-3.5' />
							</ShadButton>
						</If>
					</View>
				</View>
			</If>
			<WideScroll class={cx(props.expanded ? 'max-h-[68vh] overflow-y-auto' : '')} contentClass='block'>
				<ShadTable>
					<If when={normalizedColumns.value.length > 0}>
						<ShadTableHeader>
							<ShadTableRow>
								<Each of={each(normalizedColumns.value)} key={col => col.key}>
									{col => (
										<ShadTableHead
											class={cx([alignClass(col().align), props.sortable ? 'cursor-pointer select-none hover:text-foreground' : ''])}
											onClick={() => {
												props.sortable && toggleSort(col().key);
											}}
										>
											<Text>
												<View class='w-fit inline-flex items-center gap-1'>
													<Text class='shrink min-w-auto'>{col().label}</Text>
													<If
														when={props.sortable && sortKey.value !== col().key}
														else={
															<If
																when={props.sortable && sortDir.value === 'asc'}
																else={
																	<If when={props.sortable}>
																		<ArrowDown class='h-3 w-3 text-primary' />
																	</If>
																}
															>
																<ArrowUp class='h-3 w-3 text-primary' />
															</If>
														}
													>
														<ArrowUpDown class='h-3 w-3 opacity-45' />
													</If>
												</View>
											</Text>
										</ShadTableHead>
									)}
								</Each>
							</ShadTableRow>
						</ShadTableHeader>
					</If>
					<ShadTableBody>
						<If when={sortedRows.value.length === 0}>
							<ShadTableRow>
								<ShadTableCell class='py-6 text-center text-xs text-muted-foreground' colspan={Math.max(1, normalizedColumns.value.length)}>
									<Text>
										{query.value.trim() && normalizedRows.value.length > 0
											? store.getTranslation('chat.interactive_ui.no_matches')
											: store.getTranslation('chat.interactive_ui.empty_table')}
									</Text>
								</ShadTableCell>
							</ShadTableRow>
						</If>
						<Each of={each(sortedRows.value)} key={(row, rIdx) => rIdx}>
							{(row, rIdx) => (
								<ShadTableRow>
									<Each of={each(normalizedColumns.value)} key={(col, cIdx) => col.key}>
										{(col, cIdx) => (
											<ShadTableCell class={cx([alignClass(col().align), 'tabular-nums'])}>
												<Text>{formatCell(cellValue(row(), col().key, cIdx()))}</Text>
											</ShadTableCell>
										)}
									</Each>
								</ShadTableRow>
							)}
						</Each>
					</ShadTableBody>
				</ShadTable>
			</WideScroll>
			<If when={!props.expanded}>
				<ShadDialog
					open={isExpanded.value}
					onUpdateOpen={($value: any) => {
						isExpanded.value = $value;
					}}
				>
					<ShadDialogContent class='flex max-h-[85vh] max-w-5xl flex-col gap-3'>
						<ShadDialogHeader>
							<ShadDialogTitle class='text-sm font-semibold'>
								<Text>{props.caption || store.getTranslation('chat.interactive_ui.table_title')}</Text>
							</ShadDialogTitle>
						</ShadDialogHeader>
						<Scroll keyboardShouldPersistTaps='handled' class='min-h-0 flex-1' contentClass='block'>
							<InteractiveTable
								columns={props.columns}
								rows={props.rows}
								sortable={props.sortable}
								searchable={props.searchable}
								caption={props.caption}
								expanded
							/>
						</Scroll>
					</ShadDialogContent>
				</ShadDialog>
			</If>
		</View>
	);
}
