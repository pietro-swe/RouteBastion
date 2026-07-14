<script setup lang="ts">
import Button from "primevue/button";
import Message from "primevue/message";
import Password from "primevue/password";
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useAuthStore } from "@/shared/stores/auth";

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const token = String(route.query.token ?? "");
const password = ref("");
const error = ref<string | null>(null);
const loading = ref(false);

async function submit() {
	error.value = null;

	if (password.value.length < 12) {
		error.value = "A senha deve ter ao menos 12 caracteres";
		return;
	}

	loading.value = true;

	try {
		await auth.confirmReset(token, password.value);
		router.push("/auth");
	} catch {
		error.value = "Link inválido ou expirado";
	} finally {
		loading.value = false;
	}
}
</script>

<template>
	<form class="mx-auto flex max-w-sm flex-col gap-4 p-8" @submit.prevent="submit">
		<h1 class="text-xl font-bold">Redefinir senha</h1>
		<Message v-if="error" severity="error" data-testid="reset-password-error">
			{{ error }}
		</Message>
		<Password
			v-model="password"
			:feedback="false"
			placeholder="Nova senha"
			data-testid="pwd-field"
		/>
		<Button
			type="submit"
			label="Redefinir senha"
			:loading="loading"
			data-testid="submit"
		/>
	</form>
</template>
