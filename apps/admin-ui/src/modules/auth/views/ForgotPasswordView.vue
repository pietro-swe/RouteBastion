<script setup lang="ts">
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import { ref } from "vue";
import { useAuthStore } from "@/shared/stores/auth";

const auth = useAuthStore();

const email = ref("");
const sent = ref(false);
const loading = ref(false);

async function submit() {
	loading.value = true;

	try {
		await auth.requestReset(email.value);
	} finally {
		loading.value = false;
		// Neutral confirmation regardless of whether the account exists.
		sent.value = true;
	}
}
</script>

<template>
	<form class="mx-auto flex max-w-sm flex-col gap-4 p-8" @submit.prevent="submit">
		<h1 class="text-xl font-bold">Recuperar senha</h1>
		<Message v-if="sent" severity="success" data-testid="reset-sent">
			Se existir uma conta com esse e-mail, enviamos um link de recuperação.
		</Message>
		<template v-else>
			<InputText
				v-model="email"
				type="email"
				placeholder="E-mail"
				data-testid="email"
			/>
			<Button
				type="submit"
				label="Enviar link"
				:loading="loading"
				data-testid="submit"
			/>
		</template>
	</form>
</template>
