<script setup lang="ts">
import { Form } from "@primevue/forms";
import { zodResolver } from "@primevue/forms/resolvers/zod";
import type { Provider } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputNumber from "primevue/inputnumber";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import Select from "primevue/select";
import ToggleSwitch from "primevue/toggleswitch";
import { useToast } from "primevue/usetoast";
import { computed, reactive, ref, watch } from "vue";
import {
	type AccessMethodRow,
	accessMethodsSchema,
	mapIssuesByIndex,
	providerFormSchema,
	toProviderInput,
} from "@/modules/providers/form";
import { useProvidersStore } from "@/modules/providers/stores/providers.store";

const props = defineProps<{
	visible: boolean;
	mode: "create" | "edit";
	provider: Provider | null;
}>();

const emit = defineEmits<{
	"update:visible": [value: boolean];
	saved: [];
}>();

const store = useProvidersStore();
const toast = useToast();
const resolver = zodResolver(providerFormSchema);
const submitting = ref(false);

const initialValues = reactive({
	name: "",
	supportsAsyncOperations: false,
	maxWaypointsPerRequest: 1,
});

const rows = ref<AccessMethodRow[]>([]);
const rowErrors = ref<Record<number, string>>({});
let nextRowKey = 0;

function emptyRow(): AccessMethodRow {
	nextRowKey++;
	return { key: nextRowKey, id: null, communicationMethodId: null, url: "" };
}

function addRow() {
	rows.value.push(emptyRow());
}

function removeRow(index: number) {
	rows.value.splice(index, 1);

	const nextErrors: Record<number, string> = {};
	for (const [key, message] of Object.entries(rowErrors.value)) {
		const rowIndex = Number(key);
		if (rowIndex < index) {
			nextErrors[rowIndex] = message;
		} else if (rowIndex > index) {
			nextErrors[rowIndex - 1] = message;
		}
	}
	rowErrors.value = nextErrors;
}

watch(
	() => props.visible,
	(open) => {
		if (!open) {
			return;
		}

		nextRowKey = 0;
		rowErrors.value = {};

		initialValues.name = props.provider?.name ?? "";
		initialValues.supportsAsyncOperations =
			props.provider?.supportsAsyncOperations ?? false;
		initialValues.maxWaypointsPerRequest =
			props.provider?.maxWaypointsPerRequest ?? 1;

		rows.value = props.provider
			? props.provider.accessMethods.map((accessMethod) => {
					nextRowKey++;
					return {
						key: nextRowKey,
						id: accessMethod.id,
						communicationMethodId: accessMethod.communicationMethodId,
						url: accessMethod.url,
					};
				})
			: [emptyRow()];
	},
	{ immediate: true },
);

const title = computed(() =>
	props.mode === "create" ? "Novo provider" : "Editar provider",
);

async function onSubmit(event: {
	valid: boolean;
	values: Record<string, unknown>;
}) {
	const accessMethodsResult = accessMethodsSchema.safeParse(rows.value);

	rowErrors.value = accessMethodsResult.success
		? {}
		: mapIssuesByIndex(accessMethodsResult.error.issues);

	if (!(event.valid && accessMethodsResult.success) || submitting.value) {
		return;
	}

	const input = toProviderInput(
		{
			name: event.values.name as string,
			supportsAsyncOperations: event.values.supportsAsyncOperations as boolean,
			maxWaypointsPerRequest: event.values.maxWaypointsPerRequest as number,
		},
		rows.value,
	);

	submitting.value = true;

	try {
		if (props.mode === "create") {
			await store.create(input);
		} else if (props.provider) {
			await store.update(props.provider.id, input);
		}

		toast.add({
			severity: "success",
			summary: "Sucesso",
			detail: props.mode === "create" ? "Provider criado" : "Provider atualizado",
			life: 3000,
		});
		emit("saved");
		emit("update:visible", false);
	} catch {
		toast.add({
			severity: "error",
			summary: "Erro",
			detail: "Não foi possível salvar o provider",
			life: 4000,
		});
	} finally {
		submitting.value = false;
	}
}
</script>

<template>
	<Dialog
		:visible="visible"
		modal
		:header="title"
		:style="{ width: '32rem' }"
		@update:visible="emit('update:visible', $event)"
	>
		<Form
			:initial-values="initialValues"
			:resolver="resolver"
			data-testid="provider-form"
			@submit="onSubmit"
		>
			<template #default="$form">
				<div class="flex flex-col gap-4">
					<div class="flex flex-col gap-1">
						<label for="name">Nome</label>
						<InputText id="name" name="name" data-testid="field-name" />
						<Message
							v-if="$form.name?.invalid"
							severity="error"
							size="small"
							variant="simple"
						>
							{{ $form.name.error?.message }}
						</Message>
					</div>

					<div class="flex items-center gap-2">
						<ToggleSwitch
							input-id="supportsAsyncOperations"
							name="supportsAsyncOperations"
							data-testid="field-async"
						/>
						<label for="supportsAsyncOperations">Suporta operações assíncronas</label>
					</div>

					<div class="flex flex-col gap-1">
						<label for="maxWaypointsPerRequest">Máximo de waypoints por requisição</label>
						<InputNumber
							input-id="maxWaypointsPerRequest"
							name="maxWaypointsPerRequest"
							:min="1"
							:use-grouping="false"
							data-testid="field-waypoints"
						/>
						<Message
							v-if="$form.maxWaypointsPerRequest?.invalid"
							severity="error"
							size="small"
							variant="simple"
						>
							{{ $form.maxWaypointsPerRequest.error?.message }}
						</Message>
					</div>

					<div class="flex flex-col gap-2" data-testid="access-methods">
						<label>Métodos de acesso</label>

						<div
							v-for="(row, index) in rows"
							:key="row.key"
							class="flex items-start gap-2"
							:data-testid="`access-method-row-${index}`"
						>
							<Select
								v-model="row.communicationMethodId"
								:options="store.communicationMethods"
								option-label="label"
								option-value="id"
								placeholder="Método"
								:data-testid="`field-method-${index}`"
							/>
							<InputText
								v-model="row.url"
								placeholder="URL"
								:data-testid="`field-url-${index}`"
							/>
							<Button
								icon="pi pi-trash"
								severity="secondary"
								type="button"
								:data-testid="`remove-access-method-${index}`"
								@click="removeRow(index)"
							/>
						</div>

						<Message
							v-for="(message, index) in rowErrors"
							:key="index"
							severity="error"
							size="small"
							variant="simple"
							:data-testid="`row-error-${index}`"
						>
							{{ message }}
						</Message>

						<Button
							label="Adicionar método"
							icon="pi pi-plus"
							severity="secondary"
							type="button"
							data-testid="add-access-method"
							@click="addRow"
						/>
					</div>
				</div>

				<div class="mt-6 flex justify-end gap-2">
					<Button
						label="Cancelar"
						severity="secondary"
						type="button"
						data-testid="cancel"
						@click="emit('update:visible', false)"
					/>
					<Button
						label="Salvar"
						type="submit"
						:loading="submitting"
						data-testid="save"
					/>
				</div>
			</template>
		</Form>
	</Dialog>
</template>
