<template>
	<div class="overflow-hidden rounded-lg border border-border bg-card" data-testid="interactive-table">
		<div v-if="caption" class="border-b border-border px-3.5 py-2 text-xs font-medium text-muted-foreground">
			{{ caption }}
		</div>
		<div class="overflow-x-auto">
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
							{{ store.getTranslation('chat.interactive_ui.empty_table') }}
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
	</div>
</template>

<script setup lang="ts">
import {ArrowDown, ArrowUp, ArrowUpDown} from 'lucide-vue-next';
import {useMainStore} from '~/stores';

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
	caption?: string;
}>();

const sortKey = ref<string | null>(null);
const sortDir = ref<'asc' | 'desc'>('asc');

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
	const first = Array.isArray(props.rows) ? props.rows[0] : undefined;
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

const sortedRows = computed<unknown[]>(() => {
	const list = Array.isArray(props.rows) ? [...props.rows] : [];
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

function alignClass(align: 'left' | 'center' | 'right'): string {
	if (align === 'right') return 'text-right';
	if (align === 'center') return 'text-center';
	return 'text-left';
}
</script>
