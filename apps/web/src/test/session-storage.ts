// Vitest runs in a plain Node environment; provide an in-memory sessionStorage for tests
// that exercise the admin token helpers (the browser runtime always has the real one).
class MemoryStorage implements Storage {
	private store = new Map<string, string>();

	get length(): number {
		return this.store.size;
	}

	clear(): void {
		this.store.clear();
	}

	getItem(key: string): string | null {
		return this.store.get(key) ?? null;
	}

	key(index: number): string | null {
		return [...this.store.keys()][index] ?? null;
	}

	removeItem(key: string): void {
		this.store.delete(key);
	}

	setItem(key: string, value: string): void {
		this.store.set(key, String(value));
	}
}

if (typeof globalThis.sessionStorage === 'undefined') {
	Object.defineProperty(globalThis, 'sessionStorage', {
		value: new MemoryStorage(),
		configurable: true
	});
}
