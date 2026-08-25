<script setup lang="ts">
import type { Provider } from "@route-bastion/contracts";
import { useDebounceFn } from "@vueuse/core";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import IconField from "primevue/iconfield";
import InputIcon from "primevue/inputicon";
import InputText from "primevue/inputtext";
import Tag from "primevue/tag";
import { onMounted, ref } from "vue";
import DeleteProviderDialog from "@/modules/providers/components/DeleteProviderDialog.vue";
import ProviderFormDialog from "@/modules/providers/components/ProviderFormDialog.vue";
import { useProvidersStore } from "@/modules/providers/stores/providers.store";
import { formatDateBR } from "@/shared/format/date";

const store = useProvidersStore();

const searchTerm = ref("");
const formVisible = ref(false);
const formMode = ref<"create" | "edit">("create");
const selectedProvider = ref<Provider | null>(null);
const deleteVisible = ref(false);

onMounted(() => {
	store.fetchFirstPage();
	store.loadReferenceData();
});

const onSearch = useDebounceFn(() => {
	store.setSearch(searchTerm.value);
}, 300);

function openCreate() {
	formMode.value = "create";
	selectedProvider.value = null;
	formVisible.value = true;
}

function openEdit(provider: Provider) {
	formMode.value = "edit";
	selectedProvider.value = provider;
	formVisible.value = true;
}

function openDelete(provider: Provider) {
	selectedProvider.value = provider;
	deleteVisible.value = true;
}
</script>

<template>
	<section>
		<div class="mb-6 flex items-center justify-between">
			<h2 class="text-xl font-bold">Providers</h2>
			<Button
				label="Novo provider"
				icon="pi pi-plus"
				data-testid="new-provider"
				@click="openCreate"
			/>
		</div>

		<IconField class="mb-4 block">
			<InputIcon class="pi pi-search" />
			<InputText
				v-model="searchTerm"
				placeholder="Buscar por nome…"
				class="w-full"
				data-testid="search"
				@input="onSearch"
			/>
		</IconField>

		<DataTable
			:value="store.items"
			:loading="store.loading"
			data-testid="provider-table"
			data-key="id"
		>
			<template #empty>
				<p class="p-8 text-center text-surface-500" data-testid="empty">
					Nenhum provider encontrado.
				</p>
			</template>

			<Column header="Nome">
				<template #body="{ data }">
					<div class="font-semibold" data-testid="provider-row">
						{{ data.name }}
					</div>
				</template>
			</Column>

			<Column header="Métodos de acesso">
				<template #body="{ data }">
					<div class="flex flex-wrap gap-1" data-testid="access-methods-cell">
						<Tag
							v-for="accessMethod in data.accessMethods"
							:key="accessMethod.id"
							:value="store.methodLabel(accessMethod.communicationMethodId)"
						/>
					</div>
				</template>
			</Column>

			<Column header="Adapter">
				<template #body="{ data }">
					<span data-testid="adapter-cell">
						{{ store.adapterLabel(data.adapterId) }}
					</span>
				</template>
			</Column>

			<Column header="Async">
				<template #body="{ data }">
					{{ data.supportsAsyncOperations ? "Sim" : "Não" }}
				</template>
			</Column>

			<Column header="Máx. waypoints">
				<template #body="{ data }">
					<span data-testid="waypoints-cell">
						{{ data.maxSyncWaypoints }} / {{ data.maxAsyncWaypoints }}
					</span>
				</template>
			</Column>

			<Column header="SLA">
				<template #body="{ data }">
					<span data-testid="sla-cell">{{ data.sla }}%</span>
				</template>
			</Column>

			<Column header="Criado em">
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
							icon="pi pi-trash"
							severity="danger"
							text
							rounded
							aria-label="Deletar"
							data-testid="delete"
							@click="openDelete(data)"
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

		<ProviderFormDialog
			v-model:visible="formVisible"
			:mode="formMode"
			:provider="selectedProvider"
		/>
		<DeleteProviderDialog
			v-model:visible="deleteVisible"
			:provider="selectedProvider"
		/>
	</section>
</template>
