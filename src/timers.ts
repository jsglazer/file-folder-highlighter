/**
 * Tracks one-shot timers so they can all be cleared on unload. After
 * dispose(), pending callbacks are cancelled and new schedule() calls are
 * ignored, so nothing runs against an unloaded plugin.
 */
export class TimerRegistry {
	private readonly ids = new Set<number>();
	private disposed = false;

	constructor(
		private readonly setTimer: (fn: () => void, ms: number) => number = (fn, ms) =>
			window.setTimeout(fn, ms),
		private readonly clearTimer: (id: number) => void = (id) => window.clearTimeout(id),
	) {}

	schedule(fn: () => void, ms: number): void {
		if (this.disposed) return;
		const id = this.setTimer(() => {
			this.ids.delete(id);
			if (!this.disposed) fn();
		}, ms);
		this.ids.add(id);
	}

	get pending(): number {
		return this.ids.size;
	}

	get isDisposed(): boolean {
		return this.disposed;
	}

	dispose(): void {
		this.disposed = true;
		for (const id of this.ids) this.clearTimer(id);
		this.ids.clear();
	}
}
