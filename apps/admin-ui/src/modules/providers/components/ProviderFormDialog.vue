<script setup lang="ts">
import { Form } from "@primevue/forms";
import { zodResolver } from "@primevue/forms/resolvers/zod";
import type { Provider } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputNumber from "primevue/inputnumber";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import MultiSelect from "primevue/multiselect";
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
	adapterId: null as number | null,
	supportsAsyncOperations: false,
	supportsTextualAddress: false,
	maxSyncWaypoints: 1,
	maxAsyncWaypoints: 0,
	sla: 99.9,
	priceTypeId: null as number | null,
	price: 0,
	securityCertificateIds: [] as number[],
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
		initialValues.adapterId = props.provider?.adapterId ?? null;
		initialValues.supportsAsyncOperations =
			props.provider?.supportsAsyncOperations ?? false;
		initialValues.supportsTextualAddress =
			props.provider?.supportsTextualAddress ?? false;
		initialValues.maxSyncWaypoints = props.provider?.maxSyncWaypoints ?? 1;
		initialValues.maxAsyncWaypoints = props.provider?.maxAsyncWaypoints ?? 0;
		initialValues.sla = props.provider?.sla ?? 99.9;
		initialValues.priceTypeId = props.provider?.priceTypeId ?? null;
		initialValues.price = props.provider?.price ?? 0;
		initialValues.securityCertificateIds = [
			...(props.provider?.securityCertificateIds ?? []),
		];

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

	submitting.value = true;

	try {
		// The resolver IS providerFormSchema, so event.valid already implies
		// this parses. Going through the schema instead of casting each field
		// keeps a newly added field from being silently dropped here.
		const input = toProviderInput(
			providerFormSchema.parse(event.values),
			rows.value,
		);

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
		:style="{ width: '48rem' }"
		@update:visible="emit('update:visible', $event)"
	>
		<Form
			:initial-values="initialValues"
			:resolver="resolver"
			data-testid="provider-form"
			@submit="onSubmit"
		>
			<template #default="$form">
				<div class="flex flex-col gap-6">
					<section class="flex flex-col gap-3">
						<h3 class="text-sm font-semibold uppercase text-surface-500">
							Identificação
						</h3>

						<div class="grid grid-cols-2 gap-4">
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

							<div class="flex flex-col gap-1">
								<label for="adapterId">Adapter</label>
								<Select
									input-id="adapterId"
									name="adapterId"
									:options="store.adapters"
									option-label="label"
									option-value="id"
									placeholder="Selecione o adapter"
									data-testid="field-adapter"
								/>
								<Message
									v-if="$form.adapterId?.invalid"
									severity="error"
									size="small"
									variant="simple"
								>
									{{ $form.adapterId.error?.message }}
								</Message>
							</div>
						</div>
					</section>

					<section class="flex flex-col gap-3">
						<h3 class="text-sm font-semibold uppercase text-surface-500">
							Capacidades
						</h3>

						<div class="flex flex-wrap gap-6">
							<div class="flex items-center gap-2">
								<ToggleSwitch
									input-id="supportsAsyncOperations"
									name="supportsAsyncOperations"
									data-testid="field-async"
								/>
								<label for="supportsAsyncOperations">Suporta operações assíncronas</label>
							</div>

							<div class="flex items-center gap-2">
								<ToggleSwitch
									input-id="supportsTextualAddress"
									name="supportsTextualAddress"
									data-testid="field-textual-address"
								/>
								<label for="supportsTextualAddress">Aceita endereço textual</label>
							</div>
						</div>
					</section>

					<section class="flex flex-col gap-3">
						<h3 class="text-sm font-semibold uppercase text-surface-500">
							Limites
						</h3>

						<div class="grid grid-cols-3 gap-4">
							<div class="flex flex-col gap-1">
								<label for="maxSyncWaypoints">Máx. waypoints (sync)</label>
								<InputNumber
									input-id="maxSyncWaypoints"
									name="maxSyncWaypoints"
									:min="1"
									:use-grouping="false"
									data-testid="field-max-sync"
								/>
								<Message
									v-if="$form.maxSyncWaypoints?.invalid"
									severity="error"
									size="small"
									variant="simple"
								>
									{{ $form.maxSyncWaypoints.error?.message }}
								</Message>
							</div>

							<div class="flex flex-col gap-1">
								<label for="maxAsyncWaypoints">Máx. waypoints (async)</label>
								<InputNumber
									input-id="maxAsyncWaypoints"
									name="maxAsyncWaypoints"
									:min="0"
									:use-grouping="false"
									data-testid="field-max-async"
								/>
								<Message
									v-if="$form.maxAsyncWaypoints?.invalid"
									severity="error"
									size="small"
									variant="simple"
								>
									{{ $form.maxAsyncWaypoints.error?.message }}
								</Message>
							</div>

							<div class="flex flex-col gap-1">
								<label for="sla">SLA (%)</label>
								<InputNumber
									input-id="sla"
									name="sla"
									:min="0"
									:max="100"
									:min-fraction-digits="0"
									:max-fraction-digits="2"
									:use-grouping="false"
									data-testid="field-sla"
								/>
								<Message
									v-if="$form.sla?.invalid"
									severity="error"
									size="small"
									variant="simple"
								>
									{{ $form.sla.error?.message }}
								</Message>
							</div>
						</div>
					</section>

					<section class="flex flex-col gap-3">
						<h3 class="text-sm font-semibold uppercase text-surface-500">
							Comercial
						</h3>

						<div class="grid grid-cols-2 gap-4">
							<div class="flex flex-col gap-1">
								<label for="priceTypeId">Forma de cobrança</label>
								<Select
									input-id="priceTypeId"
									name="priceTypeId"
									:options="store.priceTypes"
									option-label="label"
									option-value="id"
									placeholder="Selecione a cobrança"
									data-testid="field-price-type"
								/>
								<Message
									v-if="$form.priceTypeId?.invalid"
									severity="error"
									size="small"
									variant="simple"
								>
									{{ $form.priceTypeId.error?.message }}
								</Message>
							</div>

							<div class="flex flex-col gap-1">
								<label for="price">Preço</label>
								<!-- Six fraction digits: the PrimeVue default of 2 would
									round 0.005 up to 0.01, doubling the price with no
									error anywhere. -->
								<InputNumber
									input-id="price"
									name="price"
									:min="0"
									:min-fraction-digits="0"
									:max-fraction-digits="6"
									:use-grouping="false"
									data-testid="field-price"
								/>
								<Message
									v-if="$form.price?.invalid"
									severity="error"
									size="small"
									variant="simple"
								>
									{{ $form.price.error?.message }}
								</Message>
							</div>
						</div>
					</section>

					<section class="flex flex-col gap-1">
						<label for="securityCertificateIds">Certificados de segurança</label>
						<MultiSelect
							input-id="securityCertificateIds"
							name="securityCertificateIds"
							:options="store.securityCertificates"
							option-label="label"
							option-value="id"
							display="chip"
							placeholder="Nenhum certificado"
							data-testid="field-certificates"
						/>
					</section>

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
