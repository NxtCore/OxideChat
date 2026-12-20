<template>
	<div class="overflow-hidden rounded-lg border border-border bg-card" data-testid="interactive-table">
		<div v-if="caption || showSearch || normalizedRows.length > 0" class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2">
			<span v-if="caption" class="min-w-0 truncate text-xs font-medium text-muted-foreground">{{ caption }}</span>
			<div class="ml-auto flex flex-wrap items-center gap-1.5">
				<div v-if="showSearch" class="relative flex items-center">
					<Search class="pointer-events-none absolute left-2 h-3.5 w-3.5 text-muted-foreground" />
					<ShadInput
						v-model="query"
						type="text"
						:placeholder="store.getTranslation('chat.interactive_ui.search_placeholder')"
						class="h-7 w-40 pl-7 pr-7 text-xs sm:w-48"
						data-testid="interactive-table-search"
					/>
					<button
						v-if="query"
						type="button"
						class="absolute right-2 text-muted-foreground hover:text-foreground"
						@click="query = ''"
					>
						<X class="h-3 w-3" />
					</button>
				</div>
				<ShadButton
					v-if="sortedRows.length > 0"
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7"
					:title="store.getTranslation('chat.interactive_ui.download_csv')"
					:aria-label="store.getTranslation('chat.interactive_ui.download_csv')"
					data-testid="interactive-table-csv"
					@click="exportCsv"
				>
					<Download class="h-3.5 w-3.5" />
				</ShadButton>
				<ShadButton
					v-if="!expanded && normalizedRows.length > 0"
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7"
					:title="store.getTranslation('chat.interactive_ui.expand')"
					:aria-label="store.getTranslation('chat.interactive_ui.expand')"
					data-testid="interactive-table-expand"
					@click="isExpanded = true"
				>
					<Maximize2 class="h-3.5 w-3.5" />
				</ShadButton>
			</div>
		</div>

		<div class="overflow-x-auto" :class="expanded ? 'max-h-[68vh] overflow-y-auto' : ''">
			<ShadTable>
				<ShadTableHeader v-if="normalizedColumns.length > 0">
					<ShadTableRow>
						<ShadTableHead
							v-for="col in normalizedColumns"
							:key="col.key"
							:class="[alignClass(col.align), sortable ? 'cursor-pointer select-none hover:text-foreground' : '']"
							@click="sortable && toggleSort(col.key)"
						>
							<span class="inline-flex items-center gap-1">
								<span>{{ col.label }}</span>
								<ArrowUpDown v-if="sortable && sortKey !== col.key" class="h-3 w-3 opacity-45" />
								<ArrowUp v-else-if="sortable && sortDir === 'asc'" class="h-3 w-3 text-primary" />
								<ArrowDown v-else-if="sortable" class="h-3 w-3 text-primary" />
							</span>
						</ShadTableHead>
					</ShadTableRow>
				</ShadTableHeader>
				<ShadTableBody>
					<ShadTableRow v-if="sortedRows.length === 0">
						<ShadTableCell :colspan="Math.max(1, normalizedColumns.length)" class="py-6 text-center text-xs text-muted-foreground">
							{{ query.trim() && normalizedRows.length > 0 ? store.getTranslation('chat.interactive_ui.no_matches') : store.getTranslation('chat.interactive_ui.empty_table') }}
						</ShadTableCell>
					</ShadTableRow>
					<ShadTableRow v-for="(row, rIdx) in sortedRows" :key="rIdx">
						<ShadTableCell
							v-for="(col, cIdx) in normalizedColumns"
							:key="col.key"
							:class="[alignClass(col.align), 'tabular-nums']"
						>
							{{ formatCell(cellValue(row, col.key, cIdx)) }}
						</ShadTableCell>
					</ShadTableRow>
				</ShadTableBody>
			</ShadTable>
		</div>

		<ShadDialog v-if="!expanded" v-model:open="isExpanded">
			<ShadDialogContent class="flex max-h-[85vh] max-w-5xl flex-col gap-3">
				<ShadDialogHeader>
					<ShadDialogTitle class="text-sm font-semibold">{{ caption || store.getTranslation('chat.interactive_ui.table_title') }}</ShadDialogTitle>
				</ShadDialogHeader>
				<div class="min-h-0 flex-1 overflow-auto">
					<InteractiveTable :columns="columns" :rows="rows" :sortable="sortable" :searchable="searchable" :caption="caption" expanded />
				</div>
			</ShadDialogContent>
		</ShadDialog>
	</div>
</template>

<script setup lang="ts">
import {ArrowDown, ArrowUp, ArrowUpDown, Download, Maximize2, Search, X} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {downloadCsv} from '~/utils/interactiveUi/export';

const store = useMainStore();

interface ColumnDef {
	key: string;
	label: string;
	align: 'left' | 'center' | 'right';
}

const props = defineProps<{
	columns?: unknown[];
	rows?: unknown[];
	sortable?: boolean;
	searchable?: boolean;
	caption?: string;
	expanded?: boolean;
}>();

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
		normalizedColumns.value.some((col, idx) => formatCell(cellValue(row, col.key, idx)).toLowerCase().includes(needle))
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
</script>
