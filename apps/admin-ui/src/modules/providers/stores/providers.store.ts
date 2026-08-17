import type {
	CommunicationMethod,
	CreateProviderInput,
	Provider,
	UpdateProviderInput,
} from "@route-bastion/contracts";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { ProvidersService } from "@/modules/providers/services/providers.service";

export const useProvidersStore = defineStore("Providers", () => {
	const items = ref<Provider[]>([]);
	const search = ref("");
	const loading = ref(false);
	const error = ref<string | null>(null);

	const cursorStack = ref<(string | undefined)[]>([undefined]);
	const nextCursor = ref<string | null>(null);

	const hasPrev = computed(() => cursorStack.value.length > 1);
	const hasNext = computed(() => nextCursor.value !== null);

	const communicationMethods = ref<CommunicationMethod[]>([]);
	let communicationMethodsPromise: Promise<void> | null = null;

	const methodLabel = computed(() => {
		const byId = new Map(
			communicationMethods.value.map((method) => [method.id, method.label]),
		);

		return (id: number): string => byId.get(id) ?? `#${id}`;
	});

	async function load(cursor: string | undefined) {
		loading.value = true;
		error.value = null;

		try {
			const result = await ProvidersService.list({
				cursor,
				search: search.value ?? undefined,
			});
			items.value = result.items;
			nextCursor.value = result.nextCursor;
		} catch {
			error.value = "Falha ao carregar providers";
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

	async function setSearch(term: string) {
		search.value = term.trim();
		await refetch();
	}

	async function create(input: CreateProviderInput) {
		await ProvidersService.create(input);
		await refetch();
	}

	async function update(id: string, input: UpdateProviderInput) {
		await ProvidersService.update(id, input);
		await refetch();
	}

	async function remove(id: string) {
		await ProvidersService.remove(id);
		await refetch();
	}

	async function loadCommunicationMethods() {
		if (!communicationMethodsPromise) {
			communicationMethodsPromise =
				ProvidersService.listCommunicationMethods().then((result) => {
					communicationMethods.value = result.items;
				});
		}

		await communicationMethodsPromise;
	}

	return {
		items,
		search,
		loading,
		error,
		hasPrev,
		hasNext,
		communicationMethods,
		methodLabel,
		loadCommunicationMethods,
		fetchFirstPage,
		fetchNext,
		fetchPrev,
		setSearch,
		create,
		update,
		remove,
	};
});
