import type {
	CreateProviderInput,
	LookupItem,
	Provider,
	ReferenceDataOutput,
	UpdateProviderInput,
} from "@route-bastion/contracts";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { ProvidersService } from "@/modules/providers/services/providers.service";

const EMPTY_REFERENCE_DATA: ReferenceDataOutput = {
	communicationMethods: [],
	adapters: [],
	priceTypes: [],
	securityCertificates: [],
};

/**
 * Ids come back from the API; labels live in the reference data. Every
 * lookup renders through the same id → label resolution, falling back to
 * `#id` so a row referencing something the lookup no longer carries stays
 * visible instead of rendering blank.
 */
function labelResolver(items: LookupItem[]): (id: number) => string {
	const byId = new Map(items.map((item) => [item.id, item.label]));

	return (id: number): string => byId.get(id) ?? `#${id}`;
}

export const useProvidersStore = defineStore("Providers", () => {
	const items = ref<Provider[]>([]);
	const search = ref("");
	const loading = ref(false);
	const error = ref<string | null>(null);

	const cursorStack = ref<(string | undefined)[]>([undefined]);
	const nextCursor = ref<string | null>(null);

	const hasPrev = computed(() => cursorStack.value.length > 1);
	const hasNext = computed(() => nextCursor.value !== null);

	const referenceData = ref<ReferenceDataOutput>({ ...EMPTY_REFERENCE_DATA });
	let referenceDataPromise: Promise<void> | null = null;

	const communicationMethods = computed(
		() => referenceData.value.communicationMethods,
	);
	const adapters = computed(() => referenceData.value.adapters);
	const priceTypes = computed(() => referenceData.value.priceTypes);
	const securityCertificates = computed(
		() => referenceData.value.securityCertificates,
	);

	const methodLabel = computed(() =>
		labelResolver(referenceData.value.communicationMethods),
	);
	const adapterLabel = computed(() =>
		labelResolver(referenceData.value.adapters),
	);
	const priceTypeLabel = computed(() =>
		labelResolver(referenceData.value.priceTypes),
	);
	const certificateLabel = computed(() =>
		labelResolver(referenceData.value.securityCertificates),
	);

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

	async function loadReferenceData() {
		if (!referenceDataPromise) {
			referenceDataPromise = ProvidersService.listReferenceData().then(
				(result) => {
					referenceData.value = result;
				},
			);
		}

		await referenceDataPromise;
	}

	return {
		items,
		search,
		loading,
		error,
		hasPrev,
		hasNext,
		referenceData,
		communicationMethods,
		adapters,
		priceTypes,
		securityCertificates,
		methodLabel,
		adapterLabel,
		priceTypeLabel,
		certificateLabel,
		loadReferenceData,
		fetchFirstPage,
		fetchNext,
		fetchPrev,
		setSearch,
		create,
		update,
		remove,
	};
});
