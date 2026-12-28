<script setup lang="ts">
import {BarChart3, Table2} from 'lucide-vue-next';

export interface AccessibleChartColumn {
	key: string;
	label: string;
	align?: 'left' | 'right';
}

const props = defineProps<{
	title: string;
	summary?: string;
	columns: AccessibleChartColumn[];
	rows: Record<string, string | number>[];
	emptyText?: string;
}>();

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
</script>

<template>
	<figure class="space-y-2" :aria-labelledby="titleId" :aria-describedby="summary ? summaryId : undefined">
		<div class="flex items-center justify-between gap-2">
			<figcaption :id="titleId" class="sr-only">{{ title }}</figcaption>
			<p v-if="summary" :id="summaryId" class="sr-only">{{ summary }}</p>
			<div class="ml-auto">
				<ShadButton
					type="button"
					variant="ghost"
					size="sm"
					class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
					:aria-pressed="showTable"
					@click="showTable = !showTable"
				>
					<BarChart3 v-if="showTable" class="size-3.5" aria-hidden="true" />
					<Table2 v-else class="size-3.5" aria-hidden="true" />
					<span>{{ toggleLabel }}</span>
				</ShadButton>
			</div>
		</div>

		<div v-if="!showTable">
			<slot :title-id="titleId" :summary-id="summaryId" />
		</div>
		<div v-else class="max-h-64 overflow-auto rounded-md border">
			<ShadTable v-if="rows.length">
				<ShadTableCaption class="sr-only">{{ title }}</ShadTableCaption>
				<ShadTableHeader>
					<ShadTableRow>
						<ShadTableHead
							v-for="col in columns"
							:key="col.key"
							scope="col"
							:class="col.align === 'right' ? 'text-right' : 'text-left'"
						>
							{{ col.label }}
						</ShadTableHead>
					</ShadTableRow>
				</ShadTableHeader>
				<ShadTableBody>
					<ShadTableRow v-for="(row, idx) in rows" :key="idx">
						<ShadTableCell
							v-for="col in columns"
							:key="col.key"
							:class="col.align === 'right' ? 'text-right tabular-nums' : ''"
						>
							{{ row[col.key] }}
						</ShadTableCell>
					</ShadTableRow>
				</ShadTableBody>
			</ShadTable>
			<p v-else class="p-4 text-center text-sm text-muted-foreground">{{ emptyText || 'No data' }}</p>
		</div>
	</figure>
</template>
