<script setup lang="ts">
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import Password from "primevue/password";
import { ref } from "vue";
import { useRouter } from "vue-router";
import { useAuthStore } from "@/shared/stores/auth";

const auth = useAuthStore();
const router = useRouter();

const email = ref("");
const password = ref("");
const error = ref<string | null>(null);
const loading = ref(false);

async function submit() {
	error.value = null;
	loading.value = true;

	try {
		await auth.login(email.value, password.value);
		router.push("/dashboard");
	} catch {
		error.value = "E-mail ou senha inválidos";
	} finally {
		loading.value = false;
	}
}
</script>

<template>
	<form class="mx-auto flex max-w-sm flex-col gap-4 p-8" @submit.prevent="submit">
		<h1 class="text-xl font-bold">Entrar</h1>
		<Message v-if="error" severity="error" data-testid="login-error">
			{{ error }}
		</Message>
		<InputText
			v-model="email"
			type="email"
			placeholder="E-mail"
			data-testid="email"
		/>
		<Password
			v-model="password"
			:feedback="false"
			placeholder="Senha"
			data-testid="pwd-field"
		/>
		<Button
			type="submit"
			label="Entrar"
			:loading="loading"
			data-testid="submit"
		/>
	</form>
</template>
