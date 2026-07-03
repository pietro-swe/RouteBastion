<script setup lang="ts">
import type { CreatedApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Message from "primevue/message";
import { useToast } from "primevue/usetoast";

const props = defineProps<{ visible: boolean; apiKey: CreatedApiKey | null }>();
const emit = defineEmits<{ "update:visible": [value: boolean] }>();

const toast = useToast();

async function copyKey() {
	if (!props.apiKey) {
		return;
	}

	await navigator.clipboard.writeText(props.apiKey.secret);
	toast.add({
		severity: "success",
		summary: "Copiado",
		detail: "Chave copiada para a área de transferência",
		life: 2000,
	});
}
</script>

<template>
	<Dialog
		:visible="visible"
		modal
		header="Chave de API criada"
		:style="{ width: '32rem' }"
		@update:visible="emit('update:visible', $event)"
	>
		<Message severity="warn" :closable="false" class="mb-4">
			Copie a chave agora. Por segurança, ela não será exibida novamente.
		</Message>

		<div class="flex items-center gap-2">
			<code
				class="flex-1 break-all rounded bg-surface-100 p-3 text-sm"
				data-testid="reveal-secret"
			>{{ apiKey?.secret }}</code>
			<Button
				icon="pi pi-copy"
				aria-label="Copiar"
				data-testid="copy"
				@click="copyKey"
			/>
		</div>

		<div class="mt-6 flex justify-end">
			<Button
				label="Concluir"
				data-testid="reveal-done"
				@click="emit('update:visible', false)"
			/>
		</div>
	</Dialog>
</template>
