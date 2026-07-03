<script setup lang="ts">
import type { ApiKey, CreatedApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Tag from "primevue/tag";
import { onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import ApiKeyFormDialog from "@/modules/api-keys/components/ApiKeyFormDialog.vue";
import RevealApiKeyDialog from "@/modules/api-keys/components/RevealApiKeyDialog.vue";
import RevokeApiKeyDialog from "@/modules/api-keys/components/RevokeApiKeyDialog.vue";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";
import { formatApiKey } from "@/shared/format/api-key";
import { formatDateBR } from "@/shared/format/date";

const route = useRoute();
const store = useApiKeysStore();

const formVisible = ref(false);
const formMode = ref<"create" | "edit">("create");
const selectedKey = ref<ApiKey | null>(null);
const revokeVisible = ref(false);
const revealVisible = ref(false);
const createdKey = ref<CreatedApiKey | null>(null);

onMounted(() => {
	store.setCustomer(route.params.customerId as string);
	store.fetchFirstPage();
});

function openCreate() {
	formMode.value = "create";
	selectedKey.value = null;
	formVisible.value = true;
}

function openEdit(apiKey: ApiKey) {
	formMode.value = "edit";
	selectedKey.value = apiKey;
	formVisible.value = true;
}

function openRevoke(apiKey: ApiKey) {
	selectedKey.value = apiKey;
	revokeVisible.value = true;
}

function onCreated(apiKey: CreatedApiKey) {
	createdKey.value = apiKey;
	revealVisible.value = true;
}
</script>

<template>
	<section>
		<div class="mb-6 flex items-center justify-between">
			<div>
				<h2 class="text-xl font-bold">Chaves de API</h2>
				<p class="text-surface-500" data-testid="customer-name">
					{{ store.customerName }}
				</p>
			</div>
			<Button
				label="Criar chave"
				icon="pi pi-plus"
				data-testid="new-api-key"
				@click="openCreate"
			/>
		</div>

		<DataTable
			:value="store.items"
			:loading="store.loading"
			data-testid="api-key-table"
			data-key="id"
		>
			<template #empty>
				<p class="p-8 text-center text-surface-500" data-testid="empty">
					Nenhuma chave de API encontrada.
				</p>
			</template>

			<Column header="Nome">
				<template #body="{ data }">
					<span class="font-semibold">{{ data.name }}</span>
				</template>
			</Column>

			<Column header="Chave">
				<template #body="{ data }">
					<code>{{ formatApiKey(data.last4) }}</code>
				</template>
			</Column>

			<Column header="Status">
				<template #body="{ data }">
					<Tag
						v-if="data.status === 'active'"
						value="Ativa"
						severity="success"
					/>
					<Tag v-else value="Revogada" severity="danger" />
				</template>
			</Column>

			<Column header="Último uso">
				<template #body="{ data }">
					{{ data.lastUsedAt ? formatDateBR(data.lastUsedAt) : "—" }}
				</template>
			</Column>

			<Column header="Criada em">
				<template #body="{ data }">
					{{ formatDateBR(data.createdAt) }}
				</template>
			</Column>

			<Column header="">
				<template #body="{ data }">
					<div class="flex justify-end gap-2">
						<Button
							icon="pi pi-pencil"
							severity="secondary"
							text
							rounded
							aria-label="Editar"
							data-testid="edit"
							@click="openEdit(data)"
						/>
						<Button
							icon="pi pi-ban"
							severity="danger"
							text
							rounded
							aria-label="Revogar"
							data-testid="revoke"
							:disabled="data.status === 'revoked'"
							@click="openRevoke(data)"
						/>
					</div>
				</template>
			</Column>
		</DataTable>

		<div class="mt-4 flex justify-end gap-2">
			<Button
				label="Anterior"
				icon="pi pi-chevron-left"
				severity="secondary"
				:disabled="!store.hasPrev"
				data-testid="prev"
				@click="store.fetchPrev()"
			/>
			<Button
				label="Próxima"
				icon="pi pi-chevron-right"
				icon-pos="right"
				severity="secondary"
				:disabled="!store.hasNext"
				data-testid="next"
				@click="store.fetchNext()"
			/>
		</div>

		<ApiKeyFormDialog
			v-model:visible="formVisible"
			:mode="formMode"
			:api-key="selectedKey"
			@created="onCreated"
		/>
		<RevealApiKeyDialog v-model:visible="revealVisible" :api-key="createdKey" />
		<RevokeApiKeyDialog v-model:visible="revokeVisible" :api-key="selectedKey" />
	</section>
</template>
