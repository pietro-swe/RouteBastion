import type {
	ApiKey,
	CreateApiKeyInput,
	CreatedApiKey,
	UpdateApiKeyInput,
} from "@route-bastion/contracts";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { ApiKeysService } from "@/modules/api-keys/services/api-keys.service";

export const useApiKeysStore = defineStore("ApiKeys", () => {
	const customerId = ref<string | null>(null);
	const customerName = ref("");
	const items = ref<ApiKey[]>([]);
	const loading = ref(false);
	const error = ref<string | null>(null);

	const cursorStack = ref<(string | undefined)[]>([undefined]);
	const nextCursor = ref<string | null>(null);

	const hasPrev = computed(() => cursorStack.value.length > 1);
	const hasNext = computed(() => nextCursor.value !== null);

	async function load(cursor: string | undefined) {
		if (!customerId.value) {
			return;
		}

		loading.value = true;
		error.value = null;

		try {
			const result = await ApiKeysService.list(customerId.value, { cursor });
			items.value = result.items;
			customerName.value = result.customer.name;
			nextCursor.value = result.nextCursor;
		} catch {
			error.value = "Falha ao carregar chaves de API";
			items.value = [];
			nextCursor.value = null;
		} finally {
			loading.value = false;
		}
	}

	async function refetch() {
		cursorStack.value = [undefined];
		await load(undefined);
	}

	function setCustomer(id: string) {
		customerId.value = id;
		customerName.value = "";
		items.value = [];
		cursorStack.value = [undefined];
		nextCursor.value = null;
	}

	async function fetchFirstPage() {
		await refetch();
	}

	async function fetchNext() {
		if (!nextCursor.value) {
			return;
		}

		cursorStack.value.push(nextCursor.value);
		await load(nextCursor.value);
	}

	async function fetchPrev() {
		if (cursorStack.value.length <= 1) {
			return;
		}

		cursorStack.value.pop();
		await load(cursorStack.value[cursorStack.value.length - 1]);
	}

	async function create(
		input: CreateApiKeyInput,
	): Promise<CreatedApiKey | null> {
		if (!customerId.value) {
			return null;
		}

		const created = await ApiKeysService.create(customerId.value, input);
		await refetch();

		return created;
	}

	async function update(id: string, input: UpdateApiKeyInput) {
		if (!customerId.value) {
			return;
		}

		await ApiKeysService.update(customerId.value, id, input);
		await refetch();
	}

	async function remove(id: string) {
		if (!customerId.value) {
			return;
		}

		await ApiKeysService.remove(customerId.value, id);
		await refetch();
	}

	return {
		customerId,
		customerName,
		items,
		loading,
		error,
		hasPrev,
		hasNext,
		setCustomer,
		fetchFirstPage,
		fetchNext,
		fetchPrev,
		create,
		update,
		remove,
	};
});
