import { vi } from "vitest";

if (!window.matchMedia) {
	window.matchMedia = vi.fn().mockImplementation((query: string) => ({
		matches: false,
		media: query,
		onchange: null,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		addListener: vi.fn(),
		removeListener: vi.fn(),
		dispatchEvent: vi.fn(),
	}));
}

if (!("ResizeObserver" in window)) {
	(window as Record<string, unknown>).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
}

// Node ships an experimental global `localStorage` that is unavailable without
// --localstorage-file and shadows jsdom's; install a working in-memory one.
const memoryStore = new Map<string, string>();
const memoryStorage = {
	get length() {
		return memoryStore.size;
	},
	clear: () => memoryStore.clear(),
	getItem: (key: string) => memoryStore.get(key) ?? null,
	key: (index: number) => [...memoryStore.keys()][index] ?? null,
	removeItem: (key: string) => {
		memoryStore.delete(key);
	},
	setItem: (key: string, value: string) => {
		memoryStore.set(key, String(value));
	},
} as Storage;

Object.defineProperty(globalThis, "localStorage", {
	configurable: true,
	value: memoryStorage,
});
Object.defineProperty(window, "localStorage", {
	configurable: true,
	value: memoryStorage,
});
