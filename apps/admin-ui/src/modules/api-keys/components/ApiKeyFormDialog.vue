<script setup lang="ts">
import { Form } from "@primevue/forms";
import { zodResolver } from "@primevue/forms/resolvers/zod";
import type { ApiKey, CreatedApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import { useToast } from "primevue/usetoast";
import { computed, reactive, ref, watch } from "vue";
import { apiKeyFormSchema, toApiKeyInput } from "@/modules/api-keys/form";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";

const props = defineProps<{
	visible: boolean;
	mode: "create" | "edit";
	apiKey: ApiKey | null;
}>();

const emit = defineEmits<{
	"update:visible": [value: boolean];
	created: [value: CreatedApiKey];
}>();

const store = useApiKeysStore();
const toast = useToast();
const resolver = zodResolver(apiKeyFormSchema);
const submitting = ref(false);

const initialValues = reactive({ name: "" });

watch(
	() => props.visible,
	(open) => {
		if (!open) {
			return;
		}

		initialValues.name = props.apiKey?.name ?? "";
	},
	{ immediate: true },
);

const title = computed(() =>
	props.mode === "create" ? "Nova chave de API" : "Editar chave",
);

async function onSubmit(event: {
	valid: boolean;
	values: Record<string, unknown>;
}) {
	if (!event.valid || submitting.value) {
		return;
	}

	const input = toApiKeyInput({ name: event.values.name as string });
	submitting.value = true;

	try {
		if (props.mode === "create") {
			const created = await store.create(input);
			emit("update:visible", false);

			if (created) {
				emit("created", created);
			}
		} else if (props.apiKey) {
			await store.update(props.apiKey.id, input);
			toast.add({
				severity: "success",
				summary: "Sucesso",
				detail: "Chave atualizada",
				life: 3000,
			});
			emit("update:visible", false);
		}
	} catch {
		toast.add({
			severity: "error",
			summary: "Erro",
			detail: "Não foi possível salvar a chave",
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
		:style="{ width: '28rem' }"
		@update:visible="emit('update:visible', $event)"
	>
		<Form
			:initial-values="initialValues"
			:resolver="resolver"
			data-testid="api-key-form"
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
