<template>
	<SettingsPage :title="store.getTranslation('settings.providers.title')" :description="store.getTranslation('settings.providers.description')">
		<template #actions>
			<ShadDropdownMenu>
				<ShadDropdownMenuTrigger as-child>
					<ShadButton variant="default" size="sm" class="gap-2" data-testid="provider-add">
						<Plus class="h-4 w-4" />
						<span>{{ store.getTranslation('settings.providers.add_provider') }}</span>
						<ChevronDown class="h-4 w-4 opacity-70" />
					</ShadButton>
				</ShadDropdownMenuTrigger>
				<ShadDropdownMenuContent align="end" class="w-64">
					<ShadDropdownMenuItem data-testid="provider-add-custom" @select="addCustomProvider()">
						<Server class="h-4 w-4" />
						{{ store.getTranslation('settings.providers.add_custom') }}
					</ShadDropdownMenuItem>
					<ShadDropdownMenuSeparator />
					<ShadDropdownMenuLabel class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.cloud.group') }}</ShadDropdownMenuLabel>
					<ShadDropdownMenuItem v-for="cloud in CLOUD_TEMPLATES" :key="cloud.key" :data-testid="`provider-add-${cloud.key}`" @select="addCustomProvider(cloud)">
						<span
							v-if="iconsStore.getProviderIcon(cloud.icon)?.type === 'svg'"
							v-html="sanitizeSvg(iconsStore.getProviderIcon(cloud.icon).icon)"
							class="h-4 w-4 text-foreground [&>svg]:h-full [&>svg]:w-full"
						></span>
						<Cloud v-else class="h-4 w-4" />
						<span class="flex-1">{{ store.getTranslation(`settings.providers.cloud.${cloud.key}`) }}</span>
						<ShadBadge v-if="cloud.preview" variant="secondary">{{ store.getTranslation('settings.providers.cloud.preview') }}</ShadBadge>
					</ShadDropdownMenuItem>
				</ShadDropdownMenuContent>
			</ShadDropdownMenu>
		</template>

		<section v-if="billingProviders.length > 0" class="mb-6 space-y-3">
			<div class="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h3 class="text-base font-semibold text-foreground">{{ store.getTranslation('settings.providers.billing.tab') }}</h3>
					<p class="text-sm text-muted-foreground">{{ store.getTranslation('settings.providers.billing.local_tracked') }}</p>
				</div>
				<ShadButton variant="outline" size="sm" :disabled="isRefreshingBilling" @click="refreshAllBilling">
					<Loader2 v-if="isRefreshingBilling" class="h-4 w-4 animate-spin" />
					<RotateCw v-else class="h-4 w-4" />
					{{ store.getTranslation('settings.providers.billing.refresh') }}
				</ShadButton>
			</div>

			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
				<div v-for="item in billingProviders" :key="item.id" class="rounded-lg border border-border bg-card p-4">
					<div class="flex items-start justify-between gap-3">
						<div class="flex min-w-0 items-center gap-2.5">
							<div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted/60">
								<div
									v-if="item.template?.icon && item.template.icon.type === 'svg'"
									v-html="sanitizeSvg(item.template.icon.icon)"
									class="h-4 w-4 text-foreground [&>svg]:h-full [&>svg]:w-full"
								></div>
								<img v-else-if="item.template?.icon?.type === 'png'" :src="item.template.icon.icon" :alt="item.name" class="h-4 w-4" />
								<BrainCircuit v-else class="h-4 w-4 text-primary" />
							</div>
							<div class="min-w-0">
								<p class="truncate text-sm font-medium text-foreground">{{ item.name }}</p>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation(billingStatusKey(item.billing)) }}</p>
							</div>
						</div>
						<div class="flex shrink-0 items-center gap-1">
							<span v-if="item.billing.is_stale" class="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
								{{ store.getTranslation('settings.providers.billing.stale') }}
							</span>
							<ShadButton
								v-if="item.billing.is_enabled"
								variant="ghost"
								size="icon"
								class="h-7 w-7"
								:disabled="billingStore.states[item.id]?.loading"
								@click="refreshBilling(item.id)"
							>
								<Loader2 v-if="billingStore.states[item.id]?.loading" class="h-3.5 w-3.5 animate-spin" />
								<RotateCw v-else class="h-3.5 w-3.5" />
								<span class="sr-only">{{ store.getTranslation('settings.providers.billing.refresh') }}</span>
							</ShadButton>
						</div>
					</div>

					<div v-if="item.billing.upstream" class="mt-4 space-y-2">
						<p class="text-sm font-medium text-foreground">{{ upstreamSummary(item.billing) }}</p>
						<p v-if="upstreamDetail(item.billing)" class="text-xs text-muted-foreground">{{ upstreamDetail(item.billing) }}</p>
						<div v-if="item.billing.upstream.limit_amount != null" class="h-1.5 overflow-hidden rounded-full bg-muted">
							<div class="h-full rounded-full bg-primary transition-all" :style="{width: billingProgress(item.billing) + '%'}"></div>
						</div>
					</div>
					<p v-else class="mt-4 text-sm text-muted-foreground">{{ store.getTranslation(billingStatusKey(item.billing)) }}</p>

					<div class="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
						<span class="shrink-0">{{ updatedLabel(item.billing.last_synced_at) }}</span>
						<span class="truncate text-right">{{ store.getTranslation('settings.providers.billing.local_spent', {amount: formatCurrency(item.billing.local.spent_amount, item.billing.local.currency)}) }}</span>
					</div>
				</div>
			</div>
		</section>

		<div v-if="!providersLoaded" class="space-y-3">
			<ShadSkeleton v-for="index in 6" :key="index" class="h-[74px] rounded-lg" />
		</div>
		<div v-else class="space-y-3">
			<div
				v-for="item in displayProviders"
				:key="item.id || item.kind + item.name"
				:data-testid="`provider-card-${item.kind}`"
				class="rounded-lg border border-border bg-card p-4 transition-all hover:border-border/80"
			>
				<div class="flex items-center justify-between gap-3">
					<div class="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
						<div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg">
							<div
								v-if="item.template?.icon && item.template.icon.type === 'svg'"
								v-html="sanitizeSvg(item.template.icon.icon)"
								class="flex h-5 w-5 items-center justify-center text-foreground [&>svg]:h-full [&>svg]:w-full"
							></div>
							<div v-else-if="item.template?.icon && item.template.icon.type === 'png'" class="h-5 w-5">
								<img :src="item.template.icon.icon" :alt="item.name" />
							</div>
							<BrainCircuit v-else class="h-5 w-5 text-primary" />
						</div>
						<div class="min-w-0">
							<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
								<h3 class="truncate font-medium text-foreground">{{ item.name }}</h3>
								<span v-if="item.isConfigured" class="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
									{{ store.getTranslation('settings.providers.configured') }}
								</span>
							</div>
							<p class="text-sm text-muted-foreground truncate">{{ item.description || item.base_url }}</p>
						</div>
					</div>
					<div class="shrink-0 flex items-center gap-2">
						<ShadButton variant="outline" size="sm" class="gap-2" @click="openConfigDialog(item)">
							<Settings2 class="h-4 w-4" />
							<span v-if="!item.isConfigured">{{ store.getTranslation('settings.providers.configure') }}</span>
						</ShadButton>
						<ShadButton v-if="item.isConfigured" variant="outline" size="sm" class="gap-2" @click="syncProviderModels(item)">
							<RotateCw class="h-4 w-4" />
						</ShadButton>
						<ShadSwitch :modelValue="item.is_enabled || false" :disabled="!item.isConfigured" @update:modelValue="(val: boolean) => toggleProvider(item, val)" />
					</div>
				</div>
			</div>
		</div>

		<ShadDialog v-model:open="dialogOpen">
			<ShadDialogContent class="max-h-[90dvh] overflow-y-auto sm:max-w-[500px]">
				<ShadDialogHeader>
					<ShadDialogTitle class="flex items-center gap-3">
						<div
							v-if="selectedProvider"
							class="flex h-8 w-8 items-center justify-center rounded-lg bg-muted"
						>
							<div
								v-if="selectedProvider.icon?.type === 'svg'"
								v-html="sanitizeSvg(selectedProvider.icon.icon)"
								class="h-5 w-5 text-foreground [&>svg]:h-full [&>svg]:w-full"
							></div>
							<div v-else-if="selectedProvider.icon?.type === 'png'" class="h-5 w-5">
								<img :src="selectedProvider.icon?.icon" :alt="selectedProvider.name" />
							</div>
						</div>
						<span>{{ store.getTranslation('settings.providers.configure') }} {{ selectedProvider?.name }}</span>
					</ShadDialogTitle>
					<ShadDialogDescription>
						{{ store.getTranslation('settings.providers.configure_description') }}
					</ShadDialogDescription>
				</ShadDialogHeader>

				<ShadTabs v-model="activeProviderTab" default-value="settings" class="w-full">
					<ShadTabsList v-if="configForm.existingProvider" class="grid w-full mt-2" :class="showCatalogTab ? 'grid-cols-3' : 'grid-cols-2'">
						<ShadTabsTrigger value="settings">{{ store.getTranslation('settings.providers.tab_settings') }}</ShadTabsTrigger>
						<ShadTabsTrigger value="billing">{{ store.getTranslation('settings.providers.billing.tab') }}</ShadTabsTrigger>
						<ShadTabsTrigger v-if="showCatalogTab" value="catalog">{{ store.getTranslation('settings.providers.tab_catalog') }}</ShadTabsTrigger>
					</ShadTabsList>

					<ShadTabsContent value="settings">
						<div class="space-y-4 py-4">
							<div v-if="!selectedProvider?.isPreConfigured" class="space-y-2">
								<ShadLabel for="provider-name">{{ store.getTranslation('settings.providers.name') }}</ShadLabel>
								<ShadInput id="provider-name" v-model="configForm.name" type="text" :placeholder="selectedProvider?.name" />
							</div>

							<div v-if="cloudTemplate" class="space-y-3 rounded-md border border-border bg-muted/30 p-3" data-testid="provider-cloud-fields">
								<p class="text-xs text-muted-foreground">{{ store.getTranslation(`settings.providers.cloud.${cloudTemplate.key}_hint`) }}</p>
								<div v-for="field in cloudTemplate.fields" :key="field.key" class="space-y-1">
									<ShadLabel :for="`provider-cloud-${field.key}`">{{ store.getTranslation(`settings.providers.cloud.field_${field.key}`) }}</ShadLabel>
									<ShadSelect v-if="field.options" v-model="cloudValues[field.key]">
										<ShadSelectTrigger :id="`provider-cloud-${field.key}`" class="w-full" :data-testid="`provider-cloud-${field.key}`">
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem v-for="option in field.options" :key="option" :value="option">
												{{ store.getTranslation(`settings.providers.cloud.${field.key}_${option}`) }}
											</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
									<ShadInput
										v-else
										:id="`provider-cloud-${field.key}`"
										v-model="cloudValues[field.key]"
										type="text"
										class="font-mono text-xs"
										:placeholder="field.placeholder"
										:data-testid="`provider-cloud-${field.key}`"
									/>
								</div>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.cloud.fields_hint') }}</p>
							</div>

							<div v-if="!selectedProvider?.isPreConfigured && configForm.kind && CUSTOM_KINDS.includes(configForm.kind)" class="space-y-2">
								<ShadLabel for="provider-kind">{{ store.getTranslation('settings.providers.kind') }}</ShadLabel>
								<ShadSelect v-model="configForm.kind">
									<ShadSelectTrigger id="provider-kind" class="w-full" data-testid="provider-kind">
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectItem v-for="kind in CUSTOM_KINDS" :key="kind" :value="kind">{{ store.getTranslation(`settings.providers.kind_${kind}`) }}</ShadSelectItem>
									</ShadSelectContent>
								</ShadSelect>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.kind_hint') }}</p>
							</div>

							<div v-if="!selectedProvider?.isPreConfigured" class="space-y-2">
								<div class="flex items-center justify-between gap-3">
									<ShadLabel for="provider-google-auth">{{ store.getTranslation('settings.providers.google_auth') }}</ShadLabel>
									<ShadSwitch id="provider-google-auth" v-model="configForm.googleAuth" data-testid="provider-google-auth" />
								</div>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.google_auth_hint') }}</p>
							</div>

							<div v-if="!configForm.googleAuth" class="space-y-2">
								<ShadLabel for="api-key">{{ store.getTranslation('settings.providers.api_key') }}</ShadLabel>
								<ShadInput
									id="api-key"
									v-model="configForm.apiKey"
									type="password"
									:placeholder="configForm.existingProvider ? '••••••••' : store.getTranslation('settings.providers.api_key_placeholder')"
								/>
								<p class="text-xs text-muted-foreground">
									{{ store.getTranslation('settings.providers.api_key_hint') }}
								</p>
							</div>

							<div v-if="selectedProvider?.regions" class="space-y-2">
								<ShadLabel>{{ store.getTranslation('settings.providers.region') }}</ShadLabel>
								<ShadSelect v-model="configForm.baseUrl">
									<ShadSelectTrigger class="w-full" data-testid="provider-region">
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectItem v-for="region in selectedProvider.regions" :key="region.key" :value="region.baseUrl">
											{{ store.getTranslation(`settings.providers.region_${region.key}`) }}
										</ShadSelectItem>
									</ShadSelectContent>
								</ShadSelect>
							</div>

							<div v-if="!selectedProvider?.isPreConfigured" class="space-y-2">
								<ShadLabel for="base-url">{{ store.getTranslation('settings.providers.base_url') }}</ShadLabel>
								<ShadInput id="base-url" v-model="configForm.baseUrl" type="text" :placeholder="selectedProvider?.defaultBaseUrl || 'https://api.example.com'" />
							</div>

							<div v-if="!selectedProvider?.isPreConfigured" class="space-y-2">
								<ShadLabel for="provider-vendor">{{ store.getTranslation('settings.providers.vendor') }}</ShadLabel>
								<ShadInput
									id="provider-vendor"
									v-model="configForm.vendor"
									type="text"
									class="font-mono"
									:placeholder="store.getTranslation('settings.providers.vendor_placeholder')"
									data-testid="provider-vendor"
								/>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.vendor_hint') }}</p>
							</div>

							<div class="space-y-2">
								<div class="flex items-center justify-between gap-3">
									<ShadLabel for="provider-models-fixed">{{ store.getTranslation('settings.providers.models_fixed') }}</ShadLabel>
									<ShadSwitch id="provider-models-fixed" v-model="configForm.fixedModels" data-testid="provider-models-fixed" />
								</div>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.models_fixed_hint') }}</p>
								<SettingsProviderModelsEditor v-if="configForm.fixedModels" v-model="configForm.models" />
							</div>

							<div v-if="ownProtocol !== undefined" class="space-y-2">
								<ShadLabel>{{ store.getTranslation('settings.providers.protocols') }}</ShadLabel>
								<ShadDropdownMenu>
									<ShadDropdownMenuTrigger as-child>
										<ShadButton variant="outline" class="h-auto min-h-9 w-full justify-between font-normal" data-testid="provider-protocols">
											<span class="flex flex-wrap gap-1">
												<ShadBadge v-for="protocol in servedProtocols" :key="protocol" variant="secondary">{{ store.getTranslation(`developer.protocol.${protocol}`) }}</ShadBadge>
												<span v-if="!servedProtocols.length" class="text-muted-foreground">{{ store.getTranslation('settings.providers.protocols_none') }}</span>
											</span>
											<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
										</ShadButton>
									</ShadDropdownMenuTrigger>
									<ShadDropdownMenuContent class="w-(--reka-dropdown-menu-trigger-width)" align="start">
										<template v-for="(group, index) in PROTOCOL_GROUPS" :key="group.label">
											<ShadDropdownMenuSeparator v-if="index" />
											<ShadDropdownMenuLabel class="text-xs text-muted-foreground">{{ store.getTranslation(group.label) }}</ShadDropdownMenuLabel>
											<ShadDropdownMenuCheckboxItem
												v-for="protocol in group.protocols"
												:key="protocol"
												:model-value="servedProtocols.includes(protocol)"
												:disabled="locked(protocol)"
												:data-testid="`provider-protocol-${protocol}`"
												@select.prevent
												@update:model-value="checked => toggleProtocol(protocol, checked === true)"
											>
												<span class="flex min-w-0 flex-col">
													<span>
														{{ store.getTranslation(`developer.protocol.${protocol}`) }}
														<span v-if="ownProtocols.includes(protocol)" class="text-muted-foreground">· {{ store.getTranslation('settings.providers.protocols_own') }}</span>
														<span v-else-if="ownApi.includes(protocol)" class="text-muted-foreground">· {{ store.getTranslation('settings.providers.protocols_own_api') }}</span>
														<button
															v-else-if="dynamicOwn && CHAT_PROTOCOLS.includes(protocol) && servedProtocols.includes(protocol)"
															type="button"
															class="ml-1 text-xs text-primary hover:underline"
															:data-testid="`provider-protocol-own-${protocol}`"
															@pointerdown.stop
															@pointerup.stop
															@click.stop.prevent="makeOwn(protocol)"
														>
															{{ store.getTranslation('settings.providers.protocols_make_own') }}
														</button>
													</span>
													<span v-if="!ownApi.includes(protocol)" class="truncate font-mono text-xs text-muted-foreground">{{ upstreamUrl(protocol) }}</span>
												</span>
											</ShadDropdownMenuCheckboxItem>
										</template>
									</ShadDropdownMenuContent>
								</ShadDropdownMenu>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.protocols_hint') }}</p>
							</div>

							<ShadCollapsible v-if="ownProtocol !== undefined && !selectedProvider?.isPreConfigured">
								<ShadCollapsibleTrigger as-child>
									<ShadButton variant="link" size="sm" class="h-auto p-0" data-testid="provider-paths">{{ store.getTranslation('settings.providers.paths') }}</ShadButton>
								</ShadCollapsibleTrigger>
								<ShadCollapsibleContent class="space-y-2 pt-2">
									<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.paths_hint') }}</p>
									<div v-for="route in pathRoutes" :key="route.path" class="flex items-center gap-2">
										<ShadLabel :for="`provider-path-${route.key}`" class="w-40 shrink-0 font-normal">{{ route.label }}</ShadLabel>
										<ShadInput :id="`provider-path-${route.key}`" v-model="configForm.paths[route.path]" type="text" class="font-mono text-xs" :placeholder="route.path" :data-testid="`provider-path-${route.key}`" />
									</div>
								</ShadCollapsibleContent>
							</ShadCollapsible>

							<div class="space-y-2">
								<ShadLabel>{{ store.getTranslation('settings.providers.reported_cost') }}</ShadLabel>
								<ShadSelect v-model="configForm.reportedUnit">
									<ShadSelectTrigger class="w-full" data-testid="provider-reported-cost-unit">
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectItem v-for="unit in reportedCostUnits" :key="unit" :value="unit">
											{{ store.getTranslation(`settings.providers.reported_cost_${unit}`) }}
										</ShadSelectItem>
									</ShadSelectContent>
								</ShadSelect>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.reported_cost_hint') }}</p>
							</div>

							<div v-if="configForm.reportedUnit === 'currency'" class="space-y-2">
								<ShadLabel>{{ store.getTranslation('settings.providers.reported_cost_currency_code') }}</ShadLabel>
								<ShadSelect v-model="configForm.reportedCurrency">
									<ShadSelectTrigger class="w-full" data-testid="provider-reported-cost-currency">
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectItem v-for="code in currencyOptions" :key="code" :value="code">{{ code }}</ShadSelectItem>
									</ShadSelectContent>
								</ShadSelect>
								<p class="text-xs text-muted-foreground" data-testid="provider-reported-cost-rate">
									{{
										selectedRate
											? store.getTranslation('settings.providers.reported_cost_rate', {currency: selectedRate.currency, rate: selectedRate.usd_per_unit, date: selectedRate.rate_date})
											: store.getTranslation('settings.providers.reported_cost_no_rate')
									}}
								</p>
							</div>

							<div v-if="configForm.reportedUnit === 'credits'" class="space-y-2">
								<ShadLabel for="reported-cost-credit">{{ store.getTranslation('settings.providers.reported_cost_usd_per_credit') }}</ShadLabel>
								<ShadInput id="reported-cost-credit" v-model="configForm.reportedCredit" type="number" min="0" step="any" data-testid="provider-reported-cost-credit" />
							</div>

							<div v-if="configForm.reportedUnit !== 'off'" class="space-y-2">
								<ShadLabel for="reported-cost-source">{{ store.getTranslation('settings.providers.reported_cost_source') }}</ShadLabel>
								<ShadInput
									id="reported-cost-source"
									v-model="configForm.reportedSource"
									type="text"
									class="font-mono"
									:placeholder="store.getTranslation('settings.providers.reported_cost_source_placeholder')"
									data-testid="provider-reported-cost-source"
								/>
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.reported_cost_source_hint') }}</p>
							</div>

							<div v-if="configForm.reportedUnit !== 'off'" class="space-y-2">
								<ShadLabel for="reported-cost-scale">{{ store.getTranslation('settings.providers.reported_cost_scale') }}</ShadLabel>
								<ShadInput id="reported-cost-scale" v-model="configForm.reportedScale" type="number" min="0" step="any" placeholder="1" data-testid="provider-reported-cost-scale" />
								<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.reported_cost_scale_hint') }}</p>
							</div>

							<ShadButton variant="outline" size="sm" class="gap-2" :disabled="!canTestConnection || testing" data-testid="provider-test" @click="testConnection">
								<Loader2 v-if="testing" class="h-4 w-4 animate-spin" />
								<PlugZap v-else class="h-4 w-4" />
								{{ store.getTranslation('settings.providers.test') }}
							</ShadButton>
						</div>
					</ShadTabsContent>

					<ShadTabsContent v-if="configForm.existingProvider" value="billing">
						<div class="space-y-4 py-4">
							<div v-if="supportsUpstreamBilling" class="space-y-4">
								<div class="space-y-2">
									<ShadLabel for="billing-key">{{ store.getTranslation('settings.providers.billing.management_key') }}</ShadLabel>
									<ShadInput id="billing-key" v-model="billingForm.credential" type="password" :placeholder="billingForm.hasCredential ? '••••••••' : ''" />
									<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.billing.management_key_hint') }}</p>
								</div>
								<div class="flex flex-wrap gap-2">
									<ShadButton variant="outline" :disabled="billingStore.states[configForm.existingProvider.id]?.loading" @click="testBillingAccess">
										<RotateCw class="h-4 w-4" />{{ store.getTranslation('settings.providers.billing.refresh') }}
									</ShadButton>
									<ShadButton v-if="billingForm.hasConnection" variant="destructive" @click="removeBilling">
										{{ store.getTranslation('settings.providers.billing.remove') }}
									</ShadButton>
								</div>
							</div>
							<p v-else class="rounded-md bg-muted p-3 text-sm text-muted-foreground">
								{{ store.getTranslation('settings.providers.billing.local_only') }}
							</p>
						</div>
					</ShadTabsContent>

					<ShadTabsContent v-if="showCatalogTab" value="catalog">
						<div class="space-y-3 py-3">
							<ShadInput v-model="catalogSearch" type="text" :placeholder="store.getTranslation('settings.providers.catalog_search')" />

							<div v-if="catalogLoading" class="flex items-center justify-center py-8 text-muted-foreground">
								<Loader2 class="h-5 w-5 animate-spin" />
							</div>
							<div v-else-if="catalogModels.length === 0" class="py-8 text-center text-sm text-muted-foreground">
								{{ store.getTranslation('settings.providers.catalog_empty') }}
							</div>
							<div v-else class="max-h-[320px] overflow-y-auto space-y-1.5">
								<div
									v-for="m in catalogModels"
									:key="m.id"
									class="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
									:class="m.availability_state === 'USER_UNAVAILABLE' ? 'opacity-60' : ''"
								>
									<div class="min-w-0">
										<div class="text-sm font-medium text-foreground truncate">{{ m.display_name }}</div>
										<div class="text-xs text-muted-foreground truncate">{{ m.gateway_model_id }}</div>
									</div>
									<span
										v-if="m.availability_state === 'USER_UNAVAILABLE'"
										class="shrink-0 inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
									>
										{{ store.getTranslation('settings.providers.catalog_disabled_key') }}
									</span>
									<span v-else class="shrink-0 inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
										{{ store.getTranslation('settings.providers.catalog_available') }}
									</span>
								</div>
							</div>
						</div>
					</ShadTabsContent>
				</ShadTabs>

				<ShadDialogFooter class="gap-2 sm:gap-0">
					<ShadButton v-if="configForm.existingProvider && activeProviderTab === 'settings'" variant="destructive" @click="deleteConfig" :disabled="saving" class="mr-auto">
						<Trash2 class="h-4 w-4" />
						{{ store.getTranslation('common.delete') }}
					</ShadButton>
					<div class="flex flex-row gap-2">
						<ShadButton variant="outline" @click="dialogOpen = false">
							{{ store.getTranslation('common.cancel') }}
						</ShadButton>
						<ShadButton v-if="activeProviderTab !== 'catalog'" @click="saveActiveTab" :disabled="saving || (activeProviderTab === 'billing' && !supportsUpstreamBilling)">
							<Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
							{{ store.getTranslation('common.save') }}
						</ShadButton>
					</div>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</SettingsPage>
</template>

<script setup lang="ts">
import {ref, reactive, onMounted, computed, watch} from 'vue';
import {Server, Plus, Settings2, Loader2, BrainCircuit, Trash2, RotateCw, PlugZap, ChevronDown, Cloud} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {useIconsStore} from '@/stores/icons';
import {sanitizeSvg} from '@/composables/useMarkdown';
import {useProviderBillingStore} from '@/stores/providerBillingStore';
import type {ProviderBillingOverview} from '@/types/providers';
import type {ProviderResponse as ConfiguredProvider} from '~/types/chat';
import type {TestProviderResponse} from '~/types/generated/TestProviderResponse';
import type {ExchangeRate} from '~/types/generated/ExchangeRate';
import type {ProviderReportedCost} from '~/types/generated/ProviderReportedCost';
import type {Protocol} from '~/types/generated/Protocol';
import type {ProviderKind} from '~/types/generated/ProviderKind';
import type {FixedModel} from '~/types/generated/FixedModel';
import {CLOUD_TEMPLATES, type CloudFieldKey, type CloudTemplate} from '~/utils/cloudProviders';
import {CHAT_PROTOCOLS, DECISION_PROTOCOLS, KIND_CHAT_PROTOCOL, KIND_OWN_API, KIND_OWN_PROTOCOLS, MEDIA_PROTOCOLS, UPSTREAM_PATHS} from '~/types/generated/protocols';

interface ProviderConfig {
	kind: string;
	name: string;
	description: string;
	icon: any;
	defaultBaseUrl?: string;
	isPreConfigured: boolean;
	keyFormat?: string;
	defaultReportedCost?: ProviderReportedCost;
	defaultProtocols?: Protocol[];
	regions?: {key: string; baseUrl: string}[];
}

const store = useMainStore();
const iconsStore = useIconsStore();
const billingStore = useProviderBillingStore();
const dialogOpen = ref(false);
const selectedProvider = ref<ProviderConfig | null>(null);
const saving = ref(false);
const testing = ref(false);
const configuredProviders = ref<ConfiguredProvider[]>([]);
const providersLoaded = ref(false);

// Provider modal catalog tab (OpenRouter only): browse the gateway catalog, including
// models the configured key cannot run (USER_UNAVAILABLE).
const activeProviderTab = ref('settings');
const catalogModels = ref<any[]>([]);
const catalogLoading = ref(false);
const catalogLoaded = ref(false);
const catalogSearch = ref('');
let catalogDebounce: ReturnType<typeof setTimeout>;

const showCatalogTab = computed(() => configForm.existingProvider?.kind === 'OPENROUTER');
const selectedProviderKind = computed(() => configForm.kind || undefined);
const CUSTOM_KINDS: ProviderKind[] = ['OPENAI_COMPAT', 'OPENAI', 'ANTHROPIC', 'GOOGLE'];
const cloudTemplate = ref<CloudTemplate | null>(null);
const cloudValues = reactive({} as Record<CloudFieldKey, string>);

watch(cloudValues, () => applyCloud(false));

function applyCloud(start: boolean) {
	if (!cloudTemplate.value) return;
	const setup = cloudTemplate.value.build(cloudValues);
	configForm.kind = setup.kind;
	configForm.baseUrl = setup.baseUrl;
	configForm.paths = {...setup.paths};
	configForm.chatProtocol = setup.chatProtocol;
	configForm.vendor = setup.vendor;
	configForm.protocols = [];
	if (!start) return;
	configForm.googleAuth = setup.googleAuth;
	configForm.fixedModels = setup.fixedModels;
}

function matchesTemplate(conf: ConfiguredProvider, template: ProviderConfig): boolean {
	if (conf.kind !== template.kind) return false;
	const urls = template.regions?.map(region => region.baseUrl) ?? [template.defaultBaseUrl ?? ''];
	return urls.some(url => sameHost(url, conf.base_url));
}

function sameHost(first: string, second: string): boolean {
	try {
		return new URL(first).host === new URL(second).host;
	} catch {
		return false;
	}
}
const supportsUpstreamBilling = computed(() => selectedProviderKind.value === 'OPENROUTER');

const billingForm = reactive({
	credential: '',
	hasCredential: false,
	hasConnection: false,
});

async function loadCatalog() {
	if (!configForm.existingProvider) return;
	catalogLoading.value = true;
	try {
		const res = await providerCatalog(configForm.existingProvider.id, {page: '1', size: '50', query: catalogSearch.value});
		catalogModels.value = res?.items || [];
		catalogLoaded.value = true;
	} catch (e) {
		console.error('Failed to load catalog:', e);
	} finally {
		catalogLoading.value = false;
	}
}

watch(activeProviderTab, tab => {
	if (tab === 'catalog' && !catalogLoaded.value) loadCatalog();
});

watch(catalogSearch, () => {
	if (activeProviderTab.value !== 'catalog') return;
	clearTimeout(catalogDebounce);
	catalogDebounce = setTimeout(() => loadCatalog(), 500);
});

const displayProviders = computed(() => {
	const result: any[] = [];

	// 1. Add all configured providers
	for (const conf of configuredProviders.value) {
		const provider_template = providers.find(p => matchesTemplate(conf, p));

		result.push({
			...conf,
			billing: billingStore.overviews[conf.id],
			isConfigured: true,
			template: provider_template || {
				name: conf.name,
						isPreConfigured: false,
				get icon() {
					return iconsStore.getProviderIcon(conf.name);
				},
			},
		});
	}

	// 2. Add templates that aren't configured yet
	for (const template of providers) {
		const isAlreadyAdded = configuredProviders.value.some(p => matchesTemplate(p, template));

		if (!isAlreadyAdded) {
			result.push({
				kind: template.kind,
				name: template.name,
				description: template.description,
				template,
				isConfigured: false,
				is_enabled: false,
			});
		}
	}

	return result;
});

const billingProviders = computed(() => displayProviders.value.filter(provider => provider.isConfigured && provider.billing));
const isRefreshingBilling = computed(() => billingProviders.value.some(provider => billingStore.states[provider.id]?.loading));

type ReportedUnitOption = 'off' | ProviderReportedCost['unit'];
const reportedCostUnits: ReportedUnitOption[] = ['off', 'usd', 'currency', 'credits'];
const rates = ref<ExchangeRate[]>([]);
const currencyOptions = computed(() => {
	const codes = rates.value.map(rate => rate.currency).filter(code => code !== 'USD');
	return codes.length > 0 ? codes : ['EUR'];
});
const selectedRate = computed(() => rates.value.find(rate => rate.currency === configForm.reportedCurrency) ?? null);

function applyReportedCost(cost: ProviderReportedCost | null) {
	configForm.reportedUnit = cost?.unit ?? 'off';
	configForm.reportedCurrency = cost?.currency ?? 'EUR';
	configForm.reportedCredit = cost?.usd_per_credit ?? '';
	configForm.reportedSource = cost?.source ?? '';
	configForm.reportedScale = cost?.scale ?? '';
}

function buildReportedCost(): ProviderReportedCost | null | undefined {
	if (configForm.reportedUnit === 'off') return null;
	const cost: ProviderReportedCost = {unit: configForm.reportedUnit};
	const source = configForm.reportedSource.trim();
	if (source) cost.source = source;
	if (configForm.reportedUnit === 'currency') cost.currency = configForm.reportedCurrency;
	const scale = String(configForm.reportedScale ?? '').trim();
	if (scale) {
		if (!(Number(scale) > 0)) return undefined;
		cost.scale = scale;
	}
	if (configForm.reportedUnit === 'credits') {
		const credit = String(configForm.reportedCredit ?? '').trim();
		if (!(Number(credit) > 0)) return undefined;
		cost.usd_per_credit = credit;
	}
	return cost;
}

async function loadExchangeRates() {
	try {
		rates.value = await exchangeRates();
	} catch (e) {
		console.error('Failed to load exchange rates:', e);
	}
}

const configForm = reactive({
	name: '',
	apiKey: '',
	baseUrl: '',
	isEnabled: true,
	reportedUnit: 'off' as ReportedUnitOption,
	reportedCurrency: 'EUR',
	reportedCredit: '',
	reportedSource: '',
	reportedScale: '',
	protocols: [] as Protocol[],
	chatProtocol: null as Protocol | null,
	paths: {} as Record<string, string>,
	kind: '' as ProviderKind | '',
	vendor: '',
	googleAuth: false,
	fixedModels: false,
	models: [] as FixedModel[],
	existingProvider: null as ConfiguredProvider | null,
});

watch(
	() => configForm.fixedModels,
	fixed => {
		if (fixed && !configForm.models.length) configForm.models = [{id: '', alias: '', capabilities: [], input_modalities: [], output_modalities: []}];
	},
);

function applySettings(item: {kind?: ProviderKind; vendor?: string | null; google_auth?: boolean; models?: FixedModel[] | null}) {
	configForm.kind = item.kind ?? '';
	configForm.vendor = item.vendor ?? '';
	configForm.googleAuth = item.google_auth ?? false;
	configForm.fixedModels = Boolean(item.models);
	configForm.models = (item.models ?? []).map(model => ({...model, alias: model.alias ?? ''}));
}

function fixedModels(): FixedModel[] | null | undefined {
	if (!configForm.fixedModels) return null;
	const models = configForm.models.map(model => ({...model, id: model.id.trim(), alias: model.alias?.trim() || null}));
	const names = models.map(model => (model.alias ?? model.id).toLowerCase());
	if (!models.length || models.some(model => !model.id) || new Set(models.map(model => model.id)).size !== models.length || new Set(names).size !== names.length) return undefined;
	return models;
}

function providerSettings(models: FixedModel[] | null) {
	return {
		protocols: configForm.protocols.filter(protocol => !ownProtocols.value.includes(protocol)),
		paths: customPaths(),
		chat_protocol: chatProtocolOverride(),
		vendor: configForm.vendor.trim() || null,
		models,
		google_auth: configForm.googleAuth,
	};
}

const PROTOCOL_GROUPS = [
	{label: 'settings.providers.protocols_group_chat', protocols: CHAT_PROTOCOLS},
	{label: 'settings.providers.protocols_group_decisions', protocols: DECISION_PROTOCOLS},
	{label: 'settings.providers.protocols_group_other', protocols: MEDIA_PROTOCOLS},
];
const ALL_PROTOCOLS = PROTOCOL_GROUPS.flatMap(group => group.protocols);
const ownProtocol = computed(() => (selectedProviderKind.value ? KIND_CHAT_PROTOCOL[selectedProviderKind.value] : undefined));
const mainProtocol = computed(() => configForm.chatProtocol ?? ownProtocol.value ?? null);
const ownProtocols = computed(() => {
	const own = selectedProviderKind.value ? (KIND_OWN_PROTOCOLS[selectedProviderKind.value] ?? []) : [];
	return mainProtocol.value ? [...own.filter(protocol => !CHAT_PROTOCOLS.includes(protocol)), mainProtocol.value] : own;
});
const chatProtocolOverride = () => (configForm.chatProtocol && configForm.chatProtocol !== ownProtocol.value ? configForm.chatProtocol : null);
const ownApi = computed(() => (selectedProviderKind.value ? (KIND_OWN_API[selectedProviderKind.value] ?? []) : []).filter(protocol => !configForm.protocols.includes(protocol)));
const nativeProtocols = computed(() => ALL_PROTOCOLS.filter(protocol => ownProtocols.value.includes(protocol) || configForm.protocols.includes(protocol)));
const servedProtocols = computed(() => ALL_PROTOCOLS.filter(protocol => nativeProtocols.value.includes(protocol) || ownApi.value.includes(protocol)));

const dynamicOwn = computed(() => selectedProviderKind.value === 'OPENAI_COMPAT');

function locked(protocol: Protocol): boolean {
	if (ownApi.value.includes(protocol)) return true;
	if (!ownProtocols.value.includes(protocol)) return false;
	return !dynamicOwn.value || !CHAT_PROTOCOLS.includes(protocol) || !configForm.protocols.some(entry => CHAT_PROTOCOLS.includes(entry));
}

function makeOwn(protocol: Protocol) {
	const previous = mainProtocol.value;
	configForm.chatProtocol = protocol;
	configForm.protocols = [...configForm.protocols.filter(entry => entry !== protocol && entry !== previous), ...(previous ? [previous] : [])];
}

function toggleProtocol(protocol: Protocol, checked: boolean) {
	if (!checked && protocol === mainProtocol.value) {
		const next = configForm.protocols.find(entry => CHAT_PROTOCOLS.includes(entry));
		if (!next) return;
		configForm.chatProtocol = next;
		configForm.protocols = configForm.protocols.filter(entry => entry !== next);
		return;
	}
	const rest = configForm.protocols.filter(entry => entry !== protocol);
	configForm.protocols = checked ? [...rest, protocol] : rest;
}

const MODELS_PATH = '/v1/models';
const pathRoutes = computed(() => {
	const routes = [
		...nativeProtocols.value.map(protocol => ({key: protocol as string, path: UPSTREAM_PATHS[protocol], label: store.getTranslation(`developer.protocol.${protocol}`)})),
		{key: 'models', path: MODELS_PATH, label: store.getTranslation('settings.providers.paths_models')},
	];
	const extra = Object.keys(configForm.paths).filter(path => !routes.some(route => route.path === path));
	return [...routes, ...extra.map(path => ({key: path.replace(/\W+/g, '-'), path, label: path}))];
});

function customPaths(): Record<string, string> {
	return Object.fromEntries(
		Object.entries(configForm.paths)
			.map(([usual, custom]) => [usual, custom.trim()])
			.filter(([, custom]) => custom),
	);
}

function upstreamUrl(protocol: Protocol): string {
	const base = (configForm.baseUrl || selectedProvider.value?.defaultBaseUrl || '').replace(/\/+$/, '');
	return `${base}${configForm.paths[UPSTREAM_PATHS[protocol]]?.trim() || UPSTREAM_PATHS[protocol]}`;
}

const providers: ProviderConfig[] = [
	{
		kind: 'OPENROUTER',
		name: 'OpenRouter',
		description: store.getTranslation('settings.providers.openrouter_description'),
		get icon() {
			return iconsStore.getProviderIcon('openrouter');
		},
		defaultBaseUrl: 'https://openrouter.ai/api',
		isPreConfigured: true,
		keyFormat: 'sk-or-v1-',
		defaultProtocols: ['chat', 'messages'],
	},
	{
		kind: 'CORTECS',
		name: 'Cortecs',
		description: store.getTranslation('settings.providers.cortecs_description'),
		get icon() {
			return iconsStore.getProviderIcon('cortecs');
		},
		defaultBaseUrl: 'https://api.cortecs.ai',
		isPreConfigured: true,
		defaultReportedCost: {unit: 'currency', currency: 'EUR', source: 'usage.cost', scale: '0.000001'},
		defaultProtocols: ['chat', 'messages'],
	},
	{
		kind: 'OPENAI',
		name: 'OpenAI',
		description: store.getTranslation('settings.providers.openai_description'),
		get icon() {
			return iconsStore.getProviderIcon('openai');
		},
		defaultBaseUrl: 'https://api.openai.com',
		isPreConfigured: true,
		keyFormat: 'sk-proj-',
		defaultProtocols: ['chat'],
	},
	{
		kind: 'ANTHROPIC',
		name: 'Anthropic',
		description: store.getTranslation('settings.providers.anthropic_description'),
		get icon() {
			return iconsStore.getProviderIcon('anthropic');
		},
		defaultBaseUrl: 'https://api.anthropic.com',
		isPreConfigured: true,
		keyFormat: 'sk-ant-',
	},
	{
		kind: 'GOOGLE',
		name: 'Google',
		description: store.getTranslation('settings.providers.google_description'),
		get icon() {
			return iconsStore.getProviderIcon('google');
		},
		defaultBaseUrl: 'https://generativelanguage.googleapis.com',
		isPreConfigured: true,
		keyFormat: 'AIza',
	},
	{
		kind: 'MISTRAL',
		name: 'Mistral',
		description: store.getTranslation('settings.providers.mistral_description'),
		get icon() {
			return iconsStore.getProviderIcon('mistral');
		},
		defaultBaseUrl: 'https://api.mistral.ai',
		isPreConfigured: true,
		defaultProtocols: ['chat'],
		regions: [
			{key: 'global', baseUrl: 'https://api.mistral.ai'},
			{key: 'eu', baseUrl: 'https://api.eu.mistral.ai'},
			{key: 'us', baseUrl: 'https://api.us.mistral.ai'},
		],
	},
];

async function loadProviders() {
	try {
		const result = await adminProviders();
		if (Array.isArray(result)) {
			configuredProviders.value = result;
		}
	} catch (e: any) {
		console.error('Failed to load providers:', e);
	} finally {
		providersLoaded.value = true;
	}
}

async function toggleProvider(item: any, enabled: boolean) {
	if (item.isConfigured) {
		const toast = store.toast(store.getTranslation('settings.providers.toggling_provider'), {
			description: store.getTranslation('settings.providers.toggling_provider_description'),
			type: 'loading',
			duration: Infinity,
		});
		await updateProvider(item.id, {is_enabled: enabled});
		store.dismissToast(toast);
		store.toast(store.getTranslation('settings.providers.toggling_provider_success'), {type: 'success'});
	}
}

function openConfigDialog(item: any) {
	selectedProvider.value = item.template || {
		kind: item.kind,
		name: item.name,
		isPreConfigured: false,
	};
	cloudTemplate.value = null;
	applySettings(item.isConfigured ? item : {kind: item.kind});

	if (item.isConfigured) {
		configForm.name = item.name;
		configForm.apiKey = '';
		configForm.baseUrl = item.base_url;
		configForm.isEnabled = item.is_enabled;
		applyReportedCost(item.reported_cost ?? null);
		configForm.protocols = [...(item.protocols ?? [])];
		configForm.chatProtocol = item.chat_protocol ?? null;
		configForm.paths = {...(item.paths ?? {})};
		configForm.existingProvider = item;
	} else {
		configForm.name = item.name;
		configForm.apiKey = '';
		configForm.baseUrl = item.template?.defaultBaseUrl || '';
		configForm.isEnabled = true;
		applyReportedCost(item.template?.defaultReportedCost ?? null);
		configForm.protocols = [...(item.template?.defaultProtocols ?? [])];
		configForm.chatProtocol = null;
		configForm.paths = {};
		configForm.existingProvider = null;
	}

	// Reset the catalog tab for the newly opened provider.
	activeProviderTab.value = 'settings';
	catalogLoaded.value = false;
	catalogModels.value = [];
	catalogSearch.value = '';

	dialogOpen.value = true;
	if (item.isConfigured) loadBillingForm(item.id);
}

async function loadBillingForm(providerId: string) {
	billingForm.credential = '';
	billingForm.hasCredential = false;
	billingForm.hasConnection = false;
	try {
		const billing = await billingStore.fetchProviderBilling(providerId);
		billingForm.hasCredential = billing.has_billing_credential;
		billingForm.hasConnection = billing.has_billing_credential;
	} catch (error: any) {
		if (error?.status !== 404) console.error('Failed to load billing configuration:', error);
	}
}

function billingStatusKey(billing: ProviderBillingOverview) {
	if ((billing.status === 'UPSTREAM_ERROR' || billing.status === 'UNAUTHORIZED') && billing.upstream) return 'settings.providers.billing.failed';
	if (billing.status === 'AVAILABLE' && billing.upstream) return 'settings.providers.billing.provider_reported';
	if (billing.status === 'UNSUPPORTED') return 'settings.providers.billing.unsupported';
	if (billing.status === 'NOT_CONFIGURED' || billing.status === 'UNAUTHORIZED') return 'settings.providers.billing.setup_required';
	return 'settings.providers.billing.failed';
}

function decimalValue(value: string | number | null | undefined) {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) ? parsed : 0;
}

function upstreamSummary(billing: ProviderBillingOverview) {
	const metric = billing.upstream;
	if (!metric) return '';
	if (metric.metric_kind === 'CREDIT_BALANCE') {
		return store.getTranslation('settings.providers.billing.credits_remaining', {amount: formatCurrency(metric.remaining_amount, metric.currency)});
	}
	return store.getTranslation('settings.providers.billing.spent_month', {amount: formatCurrency(metric.spent_amount, metric.currency)});
}

function upstreamDetail(billing: ProviderBillingOverview) {
	const metric = billing.upstream;
	if (!metric) return '';
	if (metric.limit_amount == null) return '';
	if (metric.metric_kind === 'KEY_LIMIT') {
		return store.getTranslation('settings.providers.billing.key_limit', {amount: formatCurrency(metric.limit_amount, metric.currency)});
	}
	if (metric.metric_kind === 'SPEND_THRESHOLD' && decimalValue(metric.spent_amount) > decimalValue(metric.limit_amount)) {
		return store.getTranslation('settings.providers.billing.over_threshold', {
			amount: formatCurrency(decimalValue(metric.spent_amount) - decimalValue(metric.limit_amount), metric.currency),
		});
	}
	if (metric.metric_kind === 'SPEND_THRESHOLD') {
		return store.getTranslation('settings.providers.billing.remaining_threshold', {
			amount: formatCurrency(metric.remaining_amount, metric.currency),
			threshold: formatCurrency(metric.limit_amount, metric.currency),
		});
	}
	return '';
}

function billingProgress(billing: ProviderBillingOverview) {
	const metric = billing.upstream;
	const limit = decimalValue(metric?.limit_amount);
	if (!metric || limit <= 0) return 0;
	return Math.min(100, Math.max(0, (decimalValue(metric.spent_amount) / limit) * 100));
}

function updatedLabel(value: string | null) {
	if (!value) return store.getTranslation('settings.providers.billing.never_updated');
	return store.getTranslation('settings.providers.billing.updated', {time: store.formatDate(value, 'L LT')});
}

async function refreshBilling(providerId: string) {
	try {
		const billing = await billingStore.refreshProviderBilling(providerId);
		if (billing.status === 'UPSTREAM_ERROR' || billing.status === 'UNAUTHORIZED' || billing.status === 'NOT_CONFIGURED') {
			store.toast(store.getTranslation('settings.providers.billing.refresh_failed'), {type: 'error'});
		}
	} catch (error: any) {
		store.toast(store.getTranslation('settings.providers.billing.refresh_failed'), {type: 'error', description: error?.message});
	}
}

async function refreshAllBilling() {
	await Promise.all(
		billingProviders.value
			.filter(provider => provider.billing.is_enabled)
			.map(provider => refreshBilling(provider.id)),
	);
}

async function saveBilling() {
	const provider = configForm.existingProvider;
	if (!provider) return false;
	saving.value = true;
	try {
		const suppliedCredential = billingForm.credential.length > 0;
		await billingStore.updateProviderBilling(provider.id, {
			...(billingForm.credential ? {credential: billingForm.credential} : {}),
		});
		billingForm.credential = '';
		billingForm.hasCredential = billingForm.hasCredential || suppliedCredential;
		billingForm.hasConnection = true;
		store.toast(store.getTranslation('settings.providers.billing.saved'), {type: 'success'});
		return true;
	} catch (error: any) {
		store.toast(store.getTranslation('settings.providers.save_error'), {type: 'error', description: error?.message});
		return false;
	} finally {
		saving.value = false;
	}
}

async function testBillingAccess() {
	const saved = await saveBilling();
	if (saved && configForm.existingProvider) await refreshBilling(configForm.existingProvider.id);
}

async function removeBilling() {
	if (!configForm.existingProvider) return;
	try {
		await billingStore.removeProviderBilling(configForm.existingProvider.id);
		await billingStore.fetchBillingOverviews();
		billingForm.credential = '';
		billingForm.hasCredential = false;
		billingForm.hasConnection = false;
		store.toast(store.getTranslation('settings.providers.billing.removed'), {type: 'success'});
	} catch (error: any) {
		store.toast(store.getTranslation('settings.providers.save_error'), {type: 'error', description: error?.message});
	}
}

function saveActiveTab() {
	if (activeProviderTab.value === 'billing') return saveBilling();
	return saveConfig();
}

function addCustomProvider(cloud?: CloudTemplate) {
	selectedProvider.value = {
		kind: 'OPENAI_COMPAT',
		name: cloud?.name ?? '',
		description: '',
		icon: cloud ? iconsStore.getProviderIcon(cloud.icon) : null,
		isPreConfigured: false,
	};
	configForm.name = cloud?.name ?? '';
	configForm.apiKey = '';
	configForm.baseUrl = '';
	configForm.isEnabled = true;
	configForm.protocols = [];
	configForm.chatProtocol = null;
	configForm.paths = {};
	configForm.existingProvider = null;
	applyReportedCost(null);
	applySettings({kind: 'OPENAI_COMPAT'});
	cloudTemplate.value = cloud ?? null;
	for (const key of Object.keys(cloudValues) as CloudFieldKey[]) delete cloudValues[key];
	for (const field of cloud?.fields ?? []) cloudValues[field.key] = field.initial ?? '';
	applyCloud(true);
	activeProviderTab.value = 'settings';
	dialogOpen.value = true;
}

async function updateProvider(id: string, data: Object) {
	const provider = configuredProviders.value.find(p => p.id === id);
	if (!provider) return;

	try {
		await saveProvider(id, data);
	} catch (e: any) {
		store.toast(store.getTranslation('settings.providers.save_error'), {
			type: 'error',
			description: e.message || e.toString(),
		});
		console.error('Failed to update provider:', e);
	}
	await loadProviders();
}

async function syncProviderModels(provider: any) {
	if (!provider || !provider.id) {
		console.error('Invalid provider:', provider);
		return;
	}
	const toast = store.toast(store.getTranslation('settings.providers.syncing_provider'), {
		description: store.getTranslation('settings.providers.syncing_provider_description'),
		type: 'loading',
		duration: Infinity,
	});
	try {
		const result = (await syncProvider(provider.id)) as {success: boolean; message: string};
		if (!result.success) throw new Error(result.message);
		store.toast(store.getTranslation('settings.providers.syncing_provider_success'), {type: 'success'});
	} catch (e: any) {
		store.toast(store.getTranslation('settings.providers.syncing_provider_failed'), {type: 'error', description: e?.message});
	} finally {
		store.dismissToast(toast);
	}
}

const canTestConnection = computed(() => {
	if (configForm.existingProvider) return true;
	return (configForm.apiKey.length > 0 || configForm.googleAuth) && Boolean(configForm.baseUrl || selectedProvider.value?.defaultBaseUrl);
});

async function testConnection() {
	if (!selectedProvider.value) return;
	const models = fixedModels();
	if (models === undefined) {
		store.toast(store.getTranslation('settings.providers.models_invalid'), {type: 'error'});
		return;
	}
	testing.value = true;
	try {
		const result =
			configForm.existingProvider && !configForm.apiKey && configForm.googleAuth === configForm.existingProvider.google_auth
				? await testSavedProvider<TestProviderResponse>(configForm.existingProvider.id)
				: await testProviderConfig<TestProviderResponse>({
						kind: selectedProviderKind.value,
						base_url: configForm.baseUrl || selectedProvider.value.defaultBaseUrl || '',
						...(configForm.googleAuth ? {} : {api_key: configForm.apiKey}),
						...providerSettings(models),
					});
		if (result.success && !result.endpoint_checked) {
			store.toast(store.getTranslation('settings.providers.test_fixed', {count: result.models_found}), {type: 'info'});
		} else if (result.success) {
			store.toast(store.getTranslation('settings.providers.test_success', {count: result.models_found}), {type: 'success'});
		} else {
			store.toast(store.getTranslation('settings.providers.test_failed'), {type: 'error', description: result.message});
		}
	} catch (e: any) {
		store.toast(store.getTranslation('settings.providers.test_failed'), {type: 'error', description: e?.message});
	} finally {
		testing.value = false;
	}
}

async function saveConfig() {
	if (!selectedProvider.value) return;
	const reportedCost = buildReportedCost();
	if (reportedCost === undefined) {
		store.toast(store.getTranslation('settings.providers.reported_cost_invalid'), {type: 'error'});
		return;
	}
	const models = fixedModels();
	if (models === undefined) {
		store.toast(store.getTranslation('settings.providers.models_invalid'), {type: 'error'});
		return;
	}

	saving.value = true;
	try {
		const body: any = {
			kind: configForm.kind || selectedProvider.value.kind,
			name: configForm.name || selectedProvider.value.name,
			base_url: configForm.baseUrl || selectedProvider.value.defaultBaseUrl || '',
			is_enabled: configForm.isEnabled,
			reported_cost: reportedCost,
			...providerSettings(models),
		};

		if (configForm.apiKey && !configForm.googleAuth) {
			body.api_key = configForm.apiKey;
		}

		await saveProvider(configForm.existingProvider?.id, body);

		store.toast(store.getTranslation('settings.providers.save_success'), {type: 'success'});
		dialogOpen.value = false;
		await loadProviders();
	} catch (e: any) {
		store.toast(store.getTranslation('settings.providers.save_error'), {
			type: 'error',
			description: e.message || e.toString(),
		});
	} finally {
		saving.value = false;
	}
}

async function deleteConfig() {
	if (!configForm.existingProvider) return;

	saving.value = true;
	try {
		await deleteProvider(configForm.existingProvider.id);
		store.toast(store.getTranslation('settings.providers.delete_success'), {type: 'success'});
		dialogOpen.value = false;
		await loadProviders();
	} catch (e: any) {
		store.toast(store.getTranslation('settings.providers.delete_error'), {
			type: 'error',
			description: e.message || e.toString(),
		});
	} finally {
		saving.value = false;
	}
}

onMounted(() => {
	Promise.all([loadProviders(), billingStore.fetchBillingOverviews(), loadExchangeRates()]);
});
</script>
