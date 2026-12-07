import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { effectScope } from "vue";
import { usePolling } from "../src/composables/usePolling";

describe("usePolling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("executes immediately by default and polls on interval", async () => {
    let count = 0;
    const fn = vi.fn(async () => {
      count += 1;
      return `tick-${count}`;
    });

    const { data, pollCount, isPolling, stop } = usePolling(fn, {
      intervalMs: 1000,
    });

    expect(isPolling.value).toBe(true);
    await vi.advanceTimersByTimeAsync(0);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(data.value).toBe("tick-1");
    expect(pollCount.value).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(data.value).toBe("tick-2");

    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(data.value).toBe("tick-3");

    stop();
    expect(isPolling.value).toBe(false);

    await vi.advanceTimersByTimeAsync(2000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("respects autoStart: false and immediate: false", async () => {
    const fn = vi.fn(async () => 42);
    const { data, isPolling, start, stop } = usePolling(fn, {
      autoStart: false,
      immediate: false,
      intervalMs: 500,
    });

    expect(isPolling.value).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).not.toHaveBeenCalled();

    start();
    expect(isPolling.value).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(500);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(data.value).toBe(42);

    stop();
  });

  it("supports pause and resume", async () => {
    const fn = vi.fn(async () => "ok");
    const { isPaused, pause, resume, stop } = usePolling(fn, {
      intervalMs: 1000,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);

    pause();
    expect(isPaused.value).toBe(true);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fn).toHaveBeenCalledTimes(1);

    resume();
    expect(isPaused.value).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(3);

    stop();
  });

  it("guards against overlapping concurrent executions", async () => {
    let resolvePending: ((v: string) => void) | null = null;
    const fn = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvePending = resolve;
        })
    );

    const { execute, isLoading, data, stop } = usePolling(fn, {
      autoStart: false,
      intervalMs: 1000,
    });

    const p1 = execute();
    expect(isLoading.value).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);

    // Concurrent call while still loading should be skipped
    const p2 = execute();
    expect(fn).toHaveBeenCalledTimes(1);
    await p2;

    resolvePending!("done");
    await p1;
    expect(isLoading.value).toBe(false);
    expect(data.value).toBe("done");

    stop();
  });

  it("tracks consecutive errors, applies backoff, and stops at maxConsecutiveErrors", async () => {
    const onError = vi.fn();
    const fn = vi.fn(async () => {
      throw new Error("network down");
    });

    const { error, consecutiveErrors, isPolling } = usePolling(fn, {
      intervalMs: 100,
      backoffMultiplier: 2,
      maxIntervalMs: 500,
      maxConsecutiveErrors: 3,
      onError,
    });

    // Immediate call -> error 1 -> next interval = 100 * 2^1 = 200ms
    await vi.advanceTimersByTimeAsync(0);
    expect(consecutiveErrors.value).toBe(1);
    expect(error.value?.message).toBe("network down");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(isPolling.value).toBe(true);

    // At +100ms, should not have fired yet due to 200ms backoff
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(1);

    // At +200ms, error 2 -> next interval = 100 * 2^2 = 400ms
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(consecutiveErrors.value).toBe(2);

    // At +400ms, error 3 -> reaches maxConsecutiveErrors (3) -> stops
    await vi.advanceTimersByTimeAsync(400);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(consecutiveErrors.value).toBe(3);
    expect(isPolling.value).toBe(false);

    await vi.advanceTimersByTimeAsync(2000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("resets consecutiveErrors on subsequent success", async () => {
    let shouldFail = true;
    const onSuccess = vi.fn();
    const fn = vi.fn(async () => {
      if (shouldFail) throw new Error("fail");
      return "recovered";
    });

    const { consecutiveErrors, error, data, stop } = usePolling(fn, {
      intervalMs: 100,
      onSuccess,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(consecutiveErrors.value).toBe(1);
    expect(error.value?.message).toBe("fail");

    shouldFail = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(consecutiveErrors.value).toBe(0);
    expect(error.value).toBeNull();
    expect(data.value).toBe("recovered");
    expect(onSuccess).toHaveBeenCalledWith("recovered");

    stop();
  });

  it("aborts in-flight AbortSignal when stop() is called", async () => {
    let capturedSignal: AbortSignal | undefined;
    const fn = vi.fn(
      (signal: AbortSignal) =>
        new Promise<string>((resolve) => {
          capturedSignal = signal;
          setTimeout(() => resolve("late"), 5000);
        })
    );

    const { stop } = usePolling(fn, { intervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(0);

    expect(capturedSignal?.aborted).toBe(false);
    stop();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("pauses when document becomes hidden and resumes when visible", async () => {
    const listeners: Record<string, Array<() => void>> = {};
    let visibilityState = "visible";

    const mockDoc = {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: vi.fn((ev: string, cb: () => void) => {
        listeners[ev] = listeners[ev] || [];
        listeners[ev].push(cb);
      }),
      removeEventListener: vi.fn((ev: string, cb: () => void) => {
        if (listeners[ev]) {
          listeners[ev] = listeners[ev].filter((fn) => fn !== cb);
        }
      }),
    };

    vi.stubGlobal("document", mockDoc);

    const fn = vi.fn(async () => "ping");
    const { isPaused, stop } = usePolling(fn, {
      intervalMs: 1000,
      pauseOnHidden: true,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);

    // Simulate tab hidden
    visibilityState = "hidden";
    listeners["visibilitychange"]?.forEach((cb) => cb());
    expect(isPaused.value).toBe(true);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fn).toHaveBeenCalledTimes(1);

    // Simulate tab visible again
    visibilityState = "visible";
    listeners["visibilitychange"]?.forEach((cb) => cb());
    expect(isPaused.value).toBe(false);

    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(2);

    stop();
    expect(mockDoc.removeEventListener).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function)
    );
    vi.unstubAllGlobals();
  });

  it("automatically stops polling when effectScope is disposed", async () => {
    const fn = vi.fn(async () => "scoped");
    const scope = effectScope();

    let pollingState!: ReturnType<typeof usePolling<string>>;
    scope.run(() => {
      pollingState = usePolling(fn, { intervalMs: 500 });
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(pollingState.isPolling.value).toBe(true);

    scope.stop();
    expect(pollingState.isPolling.value).toBe(false);

    await vi.advanceTimersByTimeAsync(2000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
