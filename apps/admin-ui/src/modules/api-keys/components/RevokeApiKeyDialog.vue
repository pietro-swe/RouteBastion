<script setup lang="ts">
import type { ApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import { useToast } from "primevue/usetoast";
import { ref } from "vue";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";
import { formatApiKey } from "@/shared/format/api-key";

const props = defineProps<{ visible: boolean; apiKey: ApiKey | null }>();
const emit = defineEmits<{ "update:visible": [value: boolean] }>();

const store = useApiKeysStore();
const toast = useToast();
const revoking = ref(false);

async function confirm() {
	if (!props.apiKey || revoking.value) {
		return;
	}

	revoking.value = true;

	try {
		await store.remove(props.apiKey.id);
		toast.add({
			severity: "success",
			summary: "Sucesso",
			detail: "Chave revogada",
			life: 3000,
		});
		emit("update:visible", false);
	} catch {
		toast.add({
			severity: "error",
			summary: "Erro",
			detail: "Não foi possível revogar a chave",
			life: 4000,
		});
	} finally {
		revoking.value = false;
	}
}
</script>

<template>
	<Dialog
		:visible="visible"
		modal
		header="Revogar chave de API"
		:style="{ width: '24rem' }"
		@update:visible="emit('update:visible', $event)"
	>
		<p data-testid="revoke-message">
			Tem certeza que deseja revogar <b>{{ apiKey?.name }}</b> ({{
				apiKey ? formatApiKey(apiKey.last4) : ""
			}})? Esta ação não pode ser desfeita.
		</p>
		<div class="mt-6 flex justify-end gap-2">
			<Button
				label="Cancelar"
				severity="secondary"
				type="button"
				data-testid="revoke-cancel"
				@click="emit('update:visible', false)"
			/>
			<Button
				label="Revogar"
				severity="danger"
				:loading="revoking"
				data-testid="revoke-confirm"
				@click="confirm"
			/>
		</div>
	</Dialog>
</template>
