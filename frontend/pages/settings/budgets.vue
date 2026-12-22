<template>
	<SettingsPage :title="store.getTranslation('settings.tabs.budgets')" :description="store.getTranslation('settings.budgets.description')" :form="settingsForm">
		<template #actions>
			<ShadButton variant="outline" size="sm" class="gap-2" @click="refreshActiveTab">
				<RefreshCcw class="h-4 w-4" />
				<span>{{ store.getTranslation('common.refresh') }}</span>
			</ShadButton>
			<ShadButton v-if="canEdit" variant="default" size="sm" class="gap-2" data-testid="budget-create" @click="openCreate">
				<Plus class="h-4 w-4" />
				<span>{{ store.getTranslation('settings.budgets.create') }}</span>
			</ShadButton>
		</template>

		<ShadTabs v-model="activeTab" class="w-full">
			<ShadTabsList class="mb-4 grid w-full grid-cols-4 md:w-[34rem]">
				<ShadTabsTrigger value="users">{{ store.getTranslation('settings.budgets.tab_users') }}</ShadTabsTrigger>
				<ShadTabsTrigger value="teams">{{ store.getTranslation('settings.budgets.tab_teams') }}</ShadTabsTrigger>
				<ShadTabsTrigger value="budgets">{{ store.getTranslation('settings.budgets.tab_budgets') }}</ShadTabsTrigger>
				<ShadTabsTrigger value="history">{{ store.getTranslation('settings.budgets.tab_history') }}</ShadTabsTrigger>
			</ShadTabsList>

			<ShadTabsContent value="users" class="mt-0 space-y-4">
				<div class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
					<ShadInput
						v-model="userOverviewSearch"
						class="md:max-w-sm"
						:aria-label="store.getTranslation('settings.budgets.search_users')"
						:placeholder="store.getTranslation('settings.budgets.search_users')"
					/>
					<span class="text-sm text-muted-foreground">{{ store.getTranslation('settings.budgets.user_count', {count: filteredUserOverview.length}) }}</span>
				</div>

				<div v-if="!tabReady.users" class="space-y-2">
					<ShadSkeleton v-for="i in 4" :key="i" class="h-14 w-full rounded-lg" />
				</div>
				<div v-else class="overflow-x-auto rounded-lg border border-border bg-card">
					<div v-if="filteredUserOverview.length === 0" class="p-6 text-center text-sm text-muted-foreground">
						{{ store.getTranslation('settings.budgets.no_user_budgets') }}
					</div>
					<ShadTable v-else class="min-w-[55rem]">
						<ShadTableCaption class="sr-only">{{ store.getTranslation('settings.budgets.tab_users') }}</ShadTableCaption>
						<ShadTableHeader>
							<ShadTableRow>
								<ShadTableHead scope="col">{{ store.getTranslation('settings.budgets.user') }}</ShadTableHead>
								<ShadTableHead scope="col">{{ store.getTranslation('settings.budgets.teams') }}</ShadTableHead>
								<ShadTableHead scope="col">{{ store.getTranslation('settings.budgets.effective_budgets') }}</ShadTableHead>
								<ShadTableHead scope="col">{{ store.getTranslation('settings.budgets.used') }}</ShadTableHead>
								<ShadTableHead scope="col">{{ store.getTranslation('settings.budgets.remaining') }}</ShadTableHead>
								<ShadTableHead scope="col">{{ store.getTranslation('settings.budgets.actions') }}</ShadTableHead>
							</ShadTableRow>
						</ShadTableHeader>
						<ShadTableBody>
							<template v-for="row in filteredUserOverview" :key="row.user_id">
								<ShadTableRow>
									<ShadTableCell class="min-w-0">
										<div class="truncate font-medium text-foreground">{{ row.user_label }}</div>
										<div class="text-xs text-muted-foreground">{{ store.getTranslation('settings.budgets.budget_count_label', {count: row.budgets.length}) }}</div>
									</ShadTableCell>
									<ShadTableCell>
										<div class="flex min-w-0 flex-wrap gap-1">
											<span v-for="team in row.teams.slice(0, 2)" :key="team.id" class="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{{ team.name }}</span>
											<span v-if="row.teams.length > 2" class="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">+{{ row.teams.length - 2 }}</span>
										</div>
									</ShadTableCell>
									<ShadTableCell class="min-w-0 space-y-1">
										<div v-for="budget in row.budgets.slice(0, 2)" :key="budget.assignment_id" class="flex items-center gap-2">
											<span class="truncate">{{ budget.budget.name }}</span>
											<span class="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{{ budget.budget.kind }}</span>
										</div>
										<div v-if="row.budgets.length > 2" class="text-xs text-muted-foreground">+{{ row.budgets.length - 2 }}</div>
										<span v-if="row.budgets.length === 0" class="text-muted-foreground">—</span>
									</ShadTableCell>
									<ShadTableCell>{{ formatMoney(row.spent) }}</ShadTableCell>
									<ShadTableCell>
										<span v-if="row.budgets.length === 0" class="text-muted-foreground">{{ store.getTranslation('settings.budgets.no_limit') }}</span>
										<span v-else :class="Number(row.remaining) <= 0 ? 'text-destructive' : 'text-foreground'">{{ formatMoney(row.remaining) }}</span>
									</ShadTableCell>
									<ShadTableCell>
										<div v-if="row.budgets.length" class="flex items-center gap-1">
											<ShadButton v-if="canEdit" variant="outline" size="sm" class="gap-2" @click="resetUserRow(row)">
												<RotateCcw class="h-4 w-4" aria-hidden="true" />
												<span>{{ store.getTranslation('settings.budgets.reset') }}</span>
											</ShadButton>
											<ShadButton
												variant="ghost"
												size="icon"
												class="h-8 w-8"
												:aria-expanded="expandedUsers.has(row.user_id)"
												:aria-label="`Toggle budget details for ${row.user_label}`"
												@click="toggleUser(row.user_id)"
											>
												<ChevronDown class="h-4 w-4 transition-transform" :class="expandedUsers.has(row.user_id) ? 'rotate-180' : ''" aria-hidden="true" />
											</ShadButton>
										</div>
									</ShadTableCell>
								</ShadTableRow>
								<ShadTableRow v-if="expandedUsers.has(row.user_id)" class="bg-muted/20">
									<ShadTableCell colspan="6" class="px-4 py-3">
										<div class="grid gap-2">
											<div v-for="budget in row.budgets" :key="budget.assignment_id" class="grid gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm md:grid-cols-[1.4fr_7rem_7rem_7rem_9rem_4rem] md:items-center">
												<div class="min-w-0">
													<div class="truncate font-medium">{{ budget.budget.name }}</div>
													<div class="text-xs text-muted-foreground">{{ budget.budget.kind }} · {{ budget.budget.interval }} · {{ sourceLabel(budget) }}</div>
												</div>
												<span>{{ formatMoney(budget.spent) }}</span>
												<span>{{ formatMoney(budget.amount) }}</span>
												<span>{{ formatMoney(budget.remaining) }}</span>
												<span class="text-xs text-muted-foreground">{{ resetText(budget) }}</span>
												<ShadButton
													v-if="canEdit"
													variant="outline"
													size="sm"
													class="gap-2"
													:aria-label="`${store.getTranslation('settings.budgets.reset')} ${budget.budget.name}`"
													@click="openReset({assignment_id: budget.assignment_id, user_id: row.user_id}, `${row.user_label} · ${budget.budget.name}`)"
												>
													<RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />
												</ShadButton>
											</div>
										</div>
									</ShadTableCell>
								</ShadTableRow>
							</template>
						</ShadTableBody>
					</ShadTable>
					<div v-if="budgetStore.userOverviewPage > 1 || budgetStore.userOverviewHasMore" class="flex items-center justify-between px-4 py-2 text-sm text-muted-foreground">
						<span>{{ budgetStore.userOverviewPage }}</span>
						<div class="flex items-center gap-2">
							<ShadButton variant="outline" size="sm" :disabled="budgetStore.userOverviewPage <= 1" @click="goToUserOverviewPage(budgetStore.userOverviewPage - 1)">
								{{ store.getTranslation('common.previous') }}
							</ShadButton>
							<ShadButton variant="outline" size="sm" :disabled="!budgetStore.userOverviewHasMore" @click="goToUserOverviewPage(budgetStore.userOverviewPage + 1)">
								{{ store.getTranslation('common.next') }}
							</ShadButton>
						</div>
					</div>
				</div>
			</ShadTabsContent>

			<ShadTabsContent value="teams" class="mt-0 space-y-4">
				<ShadInput
					v-model="teamOverviewSearch"
					class="md:max-w-sm"
					:aria-label="store.getTranslation('settings.budgets.search_teams')"
					:placeholder="store.getTranslation('settings.budgets.search_teams')"
				/>
				<div v-if="!tabReady.teams" class="space-y-2">
					<ShadSkeleton v-for="i in 3" :key="i" class="h-24 w-full rounded-lg" />
				</div>
				<div v-else class="grid gap-3">
					<div v-for="team in filteredTeamOverview" :key="team.team_id" class="rounded-lg border border-border bg-card p-4">
						<div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
							<div>
								<h3 class="font-semibold text-foreground">{{ team.team_name }}</h3>
								<p class="text-sm text-muted-foreground">{{ store.getTranslation('settings.budgets.member_count', {count: team.member_count}) }} · {{ store.getTranslation('settings.budgets.budget_count_label', {count: team.budgets.length}) }}</p>
							</div>
							<div class="flex flex-wrap items-center gap-2 text-sm">
								<span>{{ formatMoney(team.spent) }} {{ store.getTranslation('settings.budgets.used') }}</span>
								<span class="text-muted-foreground">·</span>
								<span>{{ formatMoney(team.remaining) }} {{ store.getTranslation('settings.budgets.remaining') }}</span>
								<ShadButton v-if="canEdit" variant="outline" size="sm" class="gap-2" @click="openReset({team_id: team.team_id}, team.team_name)">
									<RotateCcw class="h-4 w-4" aria-hidden="true" />
									<span>{{ store.getTranslation('settings.budgets.reset') }}</span>
								</ShadButton>
							</div>
						</div>
						<div class="mt-3 grid gap-2">
							<div v-for="budget in team.budgets" :key="budget.assignment_id" class="grid gap-2 rounded-md border border-border px-3 py-2 text-sm md:grid-cols-[1.4fr_7rem_7rem_8rem_6rem] md:items-center">
								<div>
									<div class="font-medium">{{ budget.budget.name }}</div>
									<div class="text-xs text-muted-foreground">{{ budget.budget.kind }} · {{ budget.budget.interval }} · {{ budget.affected_users }} {{ store.getTranslation('settings.budgets.affected_users') }}</div>
								</div>
								<span>{{ formatMoney(budget.spent) }}</span>
								<span>{{ formatMoney(budget.remaining) }}</span>
								<span class="text-xs text-muted-foreground">{{ resetText(budget) }}</span>
								<ShadButton
									v-if="canEdit"
									variant="ghost"
									size="sm"
									class="gap-2"
									:aria-label="`${store.getTranslation('settings.budgets.reset')} ${budget.budget.name}`"
									@click="openReset({assignment_id: budget.assignment_id}, budget.budget.name)"
								>
									<RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />
								</ShadButton>
							</div>
						</div>
					</div>
					<div v-if="filteredTeamOverview.length === 0" class="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
						{{ store.getTranslation('settings.budgets.no_team_budgets') }}
					</div>
				</div>
			</ShadTabsContent>

			<ShadTabsContent value="budgets" class="mt-0">
				<div v-if="tabReady.budgets && budgetStore.budgets.length === 0" class="flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center" data-testid="budgets-empty">
					<Wallet class="mb-4 h-10 w-10 text-primary" aria-hidden="true" />
					<p class="font-medium text-foreground">{{ store.getTranslation('settings.budgets.empty_title') }}</p>
					<p class="mt-1 max-w-md text-sm text-muted-foreground">{{ store.getTranslation('settings.budgets.empty_description') }}</p>
				</div>
				<div v-else class="grid gap-4 lg:grid-cols-[19rem_1fr]">
					<div class="space-y-3">
						<div v-if="!tabReady.budgets" class="space-y-2">
							<ShadSkeleton v-for="i in 4" :key="i" class="h-16 w-full rounded-lg" />
						</div>
						<div v-else class="space-y-2">
							<button
								v-for="budget in budgetStore.budgets"
								:key="budget.id"
								type="button"
								class="w-full rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								:class="selected?.id === budget.id ? 'border-primary/60 bg-accent/40' : 'border-border bg-card hover:border-primary/40 hover:bg-accent/10'"
								@click="selectBudget(budget)"
							>
								<div class="flex items-center justify-between gap-2">
									<span class="truncate font-medium text-foreground">{{ budget.name }}</span>
									<span class="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium" :class="decisionClass(budget.on_exceed)">
										{{ budget.on_exceed }}
									</span>
								</div>
								<div class="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
									<span class="font-medium text-foreground">{{ formatMoney(budget.amount) }}</span>
									<span>·</span>
									<span>{{ budget.kind }}</span>
									<span>·</span>
									<span>{{ budget.interval }}</span>
								</div>
							</button>
						</div>
					</div>

					<div v-if="selected" class="space-y-4">
						<div class="rounded-lg border border-border bg-card p-4">
							<div class="mb-4 flex items-center justify-between gap-2">
								<h3 class="text-sm font-semibold text-foreground">{{ store.getTranslation('settings.budgets.settings') }}</h3>
								<div v-if="canEdit" class="flex items-center gap-2">
									<ShadButton
										variant="outline"
										size="sm"
										class="text-destructive hover:text-destructive"
										:aria-label="store.getTranslation('common.delete')"
										@click="deleteBudget"
									>
										<Trash2 class="h-4 w-4" aria-hidden="true" />
									</ShadButton>
								</div>
							</div>
							<div class="grid gap-4 md:grid-cols-2">
								<ShadFormField>
									<ShadLabel>{{ store.getTranslation('settings.budgets.name') }}</ShadLabel>
									<ShadInput v-model="form.name" :disabled="!canEdit" data-testid="budget-name" />
								</ShadFormField>
								<ShadFormField>
									<ShadLabel>{{ store.getTranslation('settings.budgets.amount') }}</ShadLabel>
									<ShadInput v-model="form.amount" :disabled="!canEdit" type="number" step="0.0001" />
								</ShadFormField>
								<ShadFormField class="md:col-span-2">
									<ShadLabel>{{ store.getTranslation('settings.budgets.notes') }}</ShadLabel>
									<ShadTextarea :model-value="form.description ?? ''" :disabled="!canEdit" rows="2" @update:model-value="form.description = $event || null" />
								</ShadFormField>
								<ShadFormField>
									<ShadLabel>{{ store.getTranslation('settings.budgets.kind') }}</ShadLabel>
									<ShadSelect v-model="form.kind" :disabled="!canEdit">
										<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem value="pooled">pooled</ShadSelectItem>
											<ShadSelectItem value="per_user">per_user</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
								</ShadFormField>
								<ShadFormField>
									<ShadLabel>{{ store.getTranslation('settings.budgets.interval') }}</ShadLabel>
									<ShadSelect v-model="form.interval" :disabled="!canEdit">
										<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem value="daily">daily</ShadSelectItem>
											<ShadSelectItem value="weekly">weekly</ShadSelectItem>
											<ShadSelectItem value="monthly">monthly</ShadSelectItem>
											<ShadSelectItem value="total">total</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
								</ShadFormField>
								<ShadFormField>
									<ShadLabel>{{ store.getTranslation('settings.budgets.reset_strategy') }}</ShadLabel>
									<ShadSelect v-model="form.reset_strategy" :disabled="!canEdit">
										<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem value="calendar">calendar</ShadSelectItem>
											<ShadSelectItem value="rolling">rolling</ShadSelectItem>
											<ShadSelectItem value="anchored">anchored</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
								</ShadFormField>
								<ShadFormField>
									<ShadLabel>{{ store.getTranslation('settings.budgets.on_exceed') }}</ShadLabel>
									<ShadSelect v-model="form.on_exceed" :disabled="!canEdit">
										<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem value="block">block</ShadSelectItem>
											<ShadSelectItem value="warn">warn</ShadSelectItem>
											<ShadSelectItem value="allow">allow</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
								</ShadFormField>
							</div>
							<ShadFormField class="mt-4 flex items-center gap-2 space-y-0 border-t border-border pt-4">
								<ShadCheckbox
									:model-value="form.is_enabled"
									:disabled="!canEdit"
									@update:model-value="checked => form.is_enabled = Boolean(checked)"
								/>
								<ShadLabel>{{ store.getTranslation('settings.budgets.enabled') }}</ShadLabel>
							</ShadFormField>
						</div>

						<div class="rounded-lg border border-border bg-card p-4">
							<h3 class="mb-3 text-sm font-semibold text-foreground">{{ store.getTranslation('settings.budgets.assignments') }}</h3>
							<SettingsAssignmentPicker
								v-if="assignmentData"
								:model-value="assignmentTargets"
								context="budgets"
								:disabled="!canEdit"
								:description="store.getTranslation(`settings.budgets.assign.description_${selected.kind}`)"
								:describe="describeAssignment"
								:empty-title="store.getTranslation('settings.budgets.assign.empty_title')"
								:empty-hint="store.getTranslation('settings.budgets.assign.empty_hint')"
								:note="store.getTranslation(`settings.budgets.assign.note_${selected.kind}`)"
								test-id="budget-assignments"
								@update:model-value="stageAssignments"
							/>
							<div v-else class="space-y-2">
								<ShadSkeleton class="h-4 w-2/3" />
								<ShadSkeleton class="h-12 w-full" />
							</div>
						</div>
					</div>
				</div>
			</ShadTabsContent>

			<ShadTabsContent value="history" class="mt-0">
				<div class="overflow-x-auto rounded-lg border border-border bg-card">
					<div class="grid min-w-[52rem] grid-cols-[10rem_1fr_1fr_1fr_8rem_10rem] gap-3 border-b border-border px-4 py-2 text-xs font-medium text-muted-foreground">
						<span>{{ store.getTranslation('settings.budgets.reset_at') }}</span>
						<span>{{ store.getTranslation('settings.budgets.scope') }}</span>
						<span>{{ store.getTranslation('settings.budgets.budget') }}</span>
						<span>{{ store.getTranslation('settings.budgets.reason') }}</span>
						<span>{{ store.getTranslation('settings.budgets.kind') }}</span>
						<span>{{ store.getTranslation('settings.budgets.reset_by') }}</span>
					</div>
					<div v-if="!tabReady.history" class="space-y-2 p-4">
						<ShadSkeleton v-for="i in 3" :key="i" class="h-8 w-full" />
					</div>
					<div v-else-if="budgetStore.resetHistory.length === 0" class="p-6 text-center text-sm text-muted-foreground">
						{{ store.getTranslation('settings.budgets.no_reset_history') }}
					</div>
					<div v-for="event in budgetStore.resetHistory" v-else :key="event.id" class="grid min-w-[52rem] grid-cols-[10rem_1fr_1fr_1fr_8rem_10rem] gap-3 border-b border-border px-4 py-3 text-sm last:border-b-0">
						<span class="text-xs text-muted-foreground">{{ formatDateTime(event.reset_at) }}</span>
						<span class="truncate">{{ resetScopeLabel(event) }}</span>
						<span class="truncate">{{ event.budget_name ?? '-' }}</span>
						<span class="truncate text-muted-foreground">{{ event.reason ?? '-' }}</span>
						<span>{{ event.kind ?? '-' }}</span>
						<span class="truncate">{{ event.created_by_label ?? '-' }}</span>
					</div>
				</div>
			</ShadTabsContent>
		</ShadTabs>

		<ShadDialog v-model:open="resetOpen">
			<ShadDialogContent class="sm:max-w-[460px]">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('settings.budgets.reset_budget') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ resetLabel }}</ShadDialogDescription>
				</ShadDialogHeader>
				<div class="space-y-4">
					<div class="space-y-1.5">
						<ShadLabel>{{ store.getTranslation('settings.budgets.kind_scope') }}</ShadLabel>
						<ShadSelect v-model="resetKind">
							<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value="all">{{ store.getTranslation('settings.budgets.all_kinds') }}</ShadSelectItem>
								<ShadSelectItem value="pooled">pooled</ShadSelectItem>
								<ShadSelectItem value="per_user">per_user</ShadSelectItem>
							</ShadSelectContent>
						</ShadSelect>
					</div>
					<div class="space-y-1.5">
						<ShadLabel>{{ store.getTranslation('settings.budgets.reason') }}</ShadLabel>
						<ShadTextarea v-model="resetReason" rows="3" :placeholder="store.getTranslation('settings.budgets.reason_placeholder')" />
					</div>
					<p class="text-sm text-muted-foreground">{{ store.getTranslation('settings.budgets.reset_keeps_history') }}</p>
				</div>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="resetOpen = false">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton variant="destructive" class="gap-2" @click="confirmReset">
						<RotateCcw class="h-4 w-4" />
						<span>{{ store.getTranslation('settings.budgets.reset') }}</span>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>

		<ShadDialog v-model:open="createOpen">
			<ShadDialogContent class="sm:max-w-[460px]">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('settings.budgets.create') }}</ShadDialogTitle>
				</ShadDialogHeader>
				<div class="grid gap-4 py-2 md:grid-cols-2">
					<div class="space-y-1.5">
						<ShadLabel>{{ store.getTranslation('settings.budgets.name') }}</ShadLabel>
						<ShadInput v-model="createForm.name" data-testid="budget-create-name" />
					</div>
					<div class="space-y-1.5">
						<ShadLabel>{{ store.getTranslation('settings.budgets.amount') }}</ShadLabel>
						<ShadInput v-model="createForm.amount" type="number" step="0.0001" />
					</div>
					<div class="space-y-1.5">
						<ShadLabel>{{ store.getTranslation('settings.budgets.kind') }}</ShadLabel>
						<ShadSelect v-model="createForm.kind">
							<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value="pooled">pooled</ShadSelectItem>
								<ShadSelectItem value="per_user">per_user</ShadSelectItem>
							</ShadSelectContent>
						</ShadSelect>
					</div>
					<div class="space-y-1.5">
						<ShadLabel>{{ store.getTranslation('settings.budgets.interval') }}</ShadLabel>
						<ShadSelect v-model="createForm.interval">
							<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value="daily">daily</ShadSelectItem>
								<ShadSelectItem value="weekly">weekly</ShadSelectItem>
								<ShadSelectItem value="monthly">monthly</ShadSelectItem>
								<ShadSelectItem value="total">total</ShadSelectItem>
							</ShadSelectContent>
						</ShadSelect>
					</div>
				</div>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="createOpen = false">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton :disabled="creating || !createForm.name.trim() || !createForm.amount" data-testid="budget-create-submit" @click="createBudget">
						<Loader2 v-if="creating" class="h-4 w-4 animate-spin" />
						{{ store.getTranslation('common.create') }}
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.budgets', titleFallback: 'Budgets'});

import {ADMIN_BUDGETS_EDIT} from '~/types/generated/permissions';
import {ChevronDown, Loader2, Plus, RefreshCcw, RotateCcw, Trash2, Wallet} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {useBudgetStore} from '@/stores/budgetStore';
import type {Budget, BudgetPayload, BudgetResetEvent, BudgetResetPayload, EffectiveBudget, UserBudgetOverview} from '~/types/budgets';
import type {AssignmentOption} from '~/types/assignments';

const store = useMainStore();
const route = useRoute();
const budgetStore = useBudgetStore();

type BudgetsTab = 'users' | 'teams' | 'budgets' | 'history';

const tabLoading = reactive<Record<BudgetsTab, boolean>>({
	users: false,
	teams: false,
	budgets: false,
	history: false,
});
const tabReady = reactive<Record<BudgetsTab, boolean>>({
	users: false,
	teams: false,
	budgets: false,
	history: false,
});
const staleTabs = new Set<BudgetsTab>(['users', 'teams', 'budgets', 'history']);
const activeTab = ref<BudgetsTab>('users');
const selected = ref<Budget | null>(null);
const expandedUsers = ref(new Set<string>());

const {data: assignmentData, targets: assignmentTargets, load: loadAssignments, stage: stageAssignments, reset: resetAssignments, part: assignmentsPart} = useAssignments({saved: onAssignmentsSaved});
const userOverviewSearch = ref('');
const teamOverviewSearch = ref('');
const resetOpen = ref(false);
const resetPayload = ref<BudgetResetPayload>({});
const resetLabel = ref('');
const resetReason = ref('');
const resetKind = ref<'all' | 'pooled' | 'per_user'>('all');
const createOpen = ref(false);
const creating = ref(false);
const createForm = reactive({name: '', amount: '10.0000', kind: 'pooled' as BudgetPayload['kind'], interval: 'monthly' as BudgetPayload['interval']});

const form = reactive<BudgetPayload & {description: string | null}>({
	name: '',
	description: null,
	amount: '10.0000',
	kind: 'pooled',
	interval: 'monthly',
	reset_strategy: 'calendar',
	on_exceed: 'block',
	is_enabled: true,
});

const canEdit = computed(() => store.hasPermission(ADMIN_BUDGETS_EDIT));

const settingsForm = useSettingsForm({
	value: () => form,
	restore: saved => Object.assign(form, saved),
	canEdit: () => canEdit.value && selected.value !== null,
	savedKey: 'settings.budgets.save_success',
	errorKey: 'settings.budgets.save_error',
	save: saveBudget,
});
settingsForm.register(assignmentsPart);

const filteredUserOverview = computed(() => budgetStore.userOverview);

let userSearchTimer: ReturnType<typeof setTimeout> | null = null;
watch(userOverviewSearch, value => {
	if (userSearchTimer) clearTimeout(userSearchTimer);
	userSearchTimer = setTimeout(() => {
		budgetStore.fetchUserOverview({page: 1, search: value}).catch(console.error);
	}, 250);
});

onScopeDispose(() => {
	if (userSearchTimer) clearTimeout(userSearchTimer);
});

async function goToUserOverviewPage(page: number) {
	if (page < 1) return;
	await budgetStore.fetchUserOverview({page, search: userOverviewSearch.value});
}

const filteredTeamOverview = computed(() => {
	const q = teamOverviewSearch.value.trim().toLowerCase();
	return q ? budgetStore.teamOverview.filter(row => row.team_name.toLowerCase().includes(q)) : budgetStore.teamOverview;
});

function fillForm(budget: Budget) {
	form.name = budget.name;
	form.description = budget.description;
	form.amount = budget.amount;
	form.kind = budget.kind;
	form.interval = budget.interval;
	form.reset_strategy = budget.reset_strategy;
	form.on_exceed = budget.on_exceed;
	form.is_enabled = budget.is_enabled;
}

async function selectBudget(budget: Budget) {
	if (budget.id === selected.value?.id || !(await settingsForm.confirmDiscard())) return;
	await loadBudget(budget);
}

async function loadBudget(budget: Budget) {
	selected.value = budget;
	fillForm(budget);
	settingsForm.markSaved();
	await loadAssignments(assignmentsPath(budget.id));
}

function decisionClass(decision: string) {
	if (decision === 'block') return 'bg-destructive/10 text-destructive';
	if (decision === 'warn') return 'bg-warning/10 text-warning';
	return 'bg-success/10 text-success';
}

function sourceLabel(budget: EffectiveBudget) {
	return budget.team_id ? store.getTranslation('settings.budgets.team_budget') : store.getTranslation('settings.budgets.user_budget');
}

function resetText(budget: {resets_at: string | null; budget: Budget}) {
	if (budget.resets_at) return formatDateTime(budget.resets_at);
	return store.getTranslation(budget.budget.reset_strategy === 'rolling' ? 'settings.budgets.rolling_window' : 'settings.budgets.no_reset');
}

function toggleUser(userId: string) {
	const next = new Set(expandedUsers.value);
	if (next.has(userId)) next.delete(userId);
	else next.add(userId);
	expandedUsers.value = next;
}

function openReset(payload: BudgetResetPayload, label: string) {
	resetPayload.value = payload;
	resetLabel.value = label;
	resetReason.value = '';
	resetKind.value = 'all';
	resetOpen.value = true;
}

function resetUserRow(row: UserBudgetOverview) {
	if (row.budgets.length === 1) {
		const budget = row.budgets[0];
		openReset({assignment_id: budget.assignment_id, user_id: row.user_id}, `${row.user_label} · ${budget.budget.name}`);
		return;
	}
	openReset({user_id: row.user_id}, row.user_label);
}

async function confirmReset() {
	try {
		await budgetStore.resetBudget({
			...resetPayload.value,
			kind: resetKind.value === 'all' ? null : resetKind.value,
			reason: resetReason.value || null,
		});
		resetOpen.value = false;
		await refreshAfterWrite(['users', 'teams', 'history']).catch(console.error);
		store.toast(store.getTranslation('settings.budgets.reset_success'), {type: 'success'});
	} catch {
		store.toast(store.getTranslation('settings.budgets.reset_error'), {type: 'error'});
	}
}

function resetScopeLabel(event: BudgetResetEvent) {
	if (event.assignment_id) return store.getTranslation('settings.budgets.assignment');
	if (event.user_label) return event.user_label;
	if (event.team_name) return event.team_name;
	return store.getTranslation('settings.budgets.budget');
}

async function openCreate() {
	if (!(await settingsForm.confirmDiscard())) return;
	Object.assign(createForm, {name: '', amount: '10.0000', kind: 'pooled', interval: 'monthly'});
	createOpen.value = true;
}

async function createBudget() {
	creating.value = true;
	try {
		const budget = await budgetStore.createBudget({...createForm, name: createForm.name.trim(), description: null, reset_strategy: 'calendar', on_exceed: 'block', is_enabled: true});
		createOpen.value = false;
		tabReady.budgets = true;
		staleTabs.delete('budgets');
		activeTab.value = 'budgets';
		await loadBudget(budget);
		await refreshAfterWrite(['users', 'teams']);
		store.toast(store.getTranslation('settings.budgets.create_success'), {type: 'success'});
	} catch {
		store.toast(store.getTranslation('settings.budgets.create_error'), {type: 'error'});
	} finally {
		creating.value = false;
	}
}

async function saveBudget() {
	if (!selected.value) return;
	const budget = await budgetStore.updateBudget(selected.value.id, {...form});
	selected.value = budget;
	fillForm(budget);
	await refreshAfterWrite(['users', 'teams']).catch(console.error);
}

async function deleteBudget() {
	if (!selected.value) return;
	try {
		await budgetStore.deleteBudget(selected.value.id);
		selected.value = budgetStore.budgets[0] ?? null;
		if (selected.value) await loadBudget(selected.value);
		resetAssignments();
		settingsForm.markSaved();
		await refreshAfterWrite(['users', 'teams', 'history']).catch(console.error);
		store.toast(store.getTranslation('settings.budgets.delete_success'), {type: 'success'});
	} catch {
		store.toast(store.getTranslation('settings.budgets.delete_error'), {type: 'error'});
	}
}

function describeAssignment(target: AssignmentOption) {
	const key = target.kind === 'team' ? `team_${selected.value?.kind}` : 'user';
	return store.getTranslation(`settings.budgets.assign.effect_${key}`);
}

function assignmentsPath(budgetId: string) {
	return `/api/v1/admin/budgets/${budgetId}/assignments`;
}

async function refreshAfterWrite(tabs: BudgetsTab[]) {
	for (const tab of tabs) staleTabs.add(tab);
	const tab = activeTab.value;
	if (!tabs.includes(tab)) return;
	if (tabLoading[tab]) {
		await loadTab(tab).catch(() => {});
	}
	await loadTab(tab);
}

async function onAssignmentsSaved() {
	await refreshAfterWrite(['users', 'teams']).catch(console.error);
}

async function loadTab(tab: BudgetsTab, opts: {resetPage?: boolean; initialQuery?: boolean} = {}) {
	return inflight(`budgets-${tab}`, async () => {
		staleTabs.delete(tab);
		tabLoading[tab] = true;
		try {
			if (tab === 'users') {
				const page = opts.resetPage || !tabReady.users ? 1 : budgetStore.userOverviewPage;
				await budgetStore.fetchUserOverview({page, search: userOverviewSearch.value});
			} else if (tab === 'teams') {
				await budgetStore.fetchTeamOverview();
			} else if (tab === 'history') {
				await budgetStore.fetchResetHistory();
			} else if (tab === 'budgets') {
				await budgetStore.fetchBudgets();
				const wanted = opts.initialQuery
					? budgetStore.budgets.find(budget => budget.id === route.query.budget)
					: selected.value
						? budgetStore.budgets.find(budget => budget.id === selected.value?.id)
						: undefined;
				const target = opts.initialQuery ? wanted ?? null : wanted ?? budgetStore.budgets[0] ?? null;
				if (target) {
					await loadBudget(target);
				} else {
					selected.value = null;
					resetAssignments();
					settingsForm.markSaved();
				}
			}
		} catch (error) {
			staleTabs.add(tab);
			throw error;
		} finally {
			tabLoading[tab] = false;
			tabReady[tab] = true;
		}
	});
}

async function ensureTabLoaded(tab: BudgetsTab, opts: {resetPage?: boolean; initialQuery?: boolean} = {}) {
	if (staleTabs.has(tab)) {
		await loadTab(tab, opts);
	}
}

async function refreshActiveTab() {
	if (activeTab.value === 'budgets' && !(await settingsForm.confirmDiscard())) return;
	await loadTab(activeTab.value);
}

watch(activeTab, tab => {
	ensureTabLoaded(tab).catch(console.error);
});

onMounted(async () => {
	if (!route.query.budget) {
		await ensureTabLoaded('users', {resetPage: true});
		return;
	}
	await loadTab('budgets', {initialQuery: true}).catch(console.error);
	if (budgetStore.budgets.some(budget => budget.id === route.query.budget)) {
		activeTab.value = 'budgets';
	} else {
		await ensureTabLoaded('users', {resetPage: true}).catch(console.error);
	}
});
</script>
