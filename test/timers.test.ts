import { describe, it, expect, vi, afterEach } from 'vitest';
import { TimerRegistry } from '../src/timers';

const nodeTimers = () =>
	new TimerRegistry(
		(fn, ms) => setTimeout(fn, ms) as unknown as number,
		(id) => clearTimeout(id as unknown as NodeJS.Timeout),
	);

describe('TimerRegistry', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('runs scheduled callbacks and forgets them afterwards', () => {
		vi.useFakeTimers();
		const t = nodeTimers();
		const fn = vi.fn();
		t.schedule(fn, 100);
		expect(t.pending).toBe(1);
		vi.advanceTimersByTime(100);
		expect(fn).toHaveBeenCalledOnce();
		expect(t.pending).toBe(0);
	});

	it('dispose() cancels pending timers so nothing runs after unload', () => {
		vi.useFakeTimers();
		const t = nodeTimers();
		const fn = vi.fn();
		t.schedule(fn, 100);
		t.dispose();
		vi.advanceTimersByTime(1000);
		expect(fn).not.toHaveBeenCalled();
		expect(t.pending).toBe(0);
		expect(t.isDisposed).toBe(true);
	});

	it('ignores schedule() after dispose()', () => {
		vi.useFakeTimers();
		const t = nodeTimers();
		t.dispose();
		const fn = vi.fn();
		t.schedule(fn, 10);
		vi.advanceTimersByTime(100);
		expect(fn).not.toHaveBeenCalled();
		expect(t.pending).toBe(0);
	});

	it('a timer that fires despite clearing (e.g. already queued) is still a no-op once disposed', () => {
		const queued: (() => void)[] = [];
		const t = new TimerRegistry(
			(fn) => queued.push(fn),
			() => {}, // clearing fails to stop the queued callback
		);
		const fn = vi.fn();
		t.schedule(fn, 100);
		t.dispose();
		queued.forEach((q) => q());
		expect(fn).not.toHaveBeenCalled();
	});
});
