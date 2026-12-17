import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { effectScope } from "vue";
import { useCountdown } from "../src/composables/useCountdown";

describe("useCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("counts down on interval and completes", async () => {
    let now = 0;
    const onComplete = vi.fn();
    const onTick = vi.fn();

    const { remainingMs, remainingSeconds, isRunning, isCompleted, progress, stop } =
      useCountdown(3000, {
        intervalMs: 1000,
        onComplete,
        onTick,
        now: () => now,
      });

    expect(isRunning.value).toBe(true);
    expect(remainingMs.value).toBe(3000);
    expect(remainingSeconds.value).toBe(3);
    expect(progress.value).toBe(0);

    now = 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(remainingMs.value).toBe(2000);
    expect(onTick).toHaveBeenCalledWith(2000);
    expect(progress.value).toBeCloseTo(1 / 3, 5);

    now = 2000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(remainingMs.value).toBe(1000);

    now = 3000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(remainingMs.value).toBe(0);
    expect(isCompleted.value).toBe(true);
    expect(isRunning.value).toBe(false);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(progress.value).toBe(1);

    stop();
  });

  it("supports pause and resume without losing remaining time", async () => {
    let now = 0;
    const { remainingMs, isPaused, pause, resume, stop } = useCountdown(5000, {
      intervalMs: 1000,
      now: () => now,
    });

    now = 2000;
    await vi.advanceTimersByTimeAsync(2000);
    expect(remainingMs.value).toBe(3000);

    pause();
    expect(isPaused.value).toBe(true);

    now = 10000;
    await vi.advanceTimersByTimeAsync(8000);
    expect(remainingMs.value).toBe(3000);

    resume();
    expect(isPaused.value).toBe(false);

    now = 11500;
    await vi.advanceTimersByTimeAsync(1500);
    expect(remainingMs.value).toBe(1500);

    stop();
  });

  it("respects autoStart: false and start(duration)", async () => {
    let now = 0;
    const onComplete = vi.fn();
    const { remainingMs, isRunning, start, stop } = useCountdown(9000, {
      autoStart: false,
      intervalMs: 500,
      onComplete,
      now: () => now,
    });

    expect(isRunning.value).toBe(false);
    expect(remainingMs.value).toBe(9000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(remainingMs.value).toBe(9000);

    start(1000);
    expect(isRunning.value).toBe(true);
    expect(remainingMs.value).toBe(1000);

    now = 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(remainingMs.value).toBe(0);
    expect(onComplete).toHaveBeenCalledTimes(1);

    stop();
  });

  it("reset restarts from the provided duration", async () => {
    let now = 0;
    const { remainingMs, isCompleted, reset, stop } = useCountdown(2000, {
      intervalMs: 500,
      now: () => now,
    });

    now = 1000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(remainingMs.value).toBe(1000);

    reset(4000);
    expect(isCompleted.value).toBe(false);
    expect(remainingMs.value).toBe(4000);

    now = 3000;
    await vi.advanceTimersByTimeAsync(2000);
    expect(remainingMs.value).toBe(2000);

    stop();
  });

  it("cleans up timers on scope dispose", async () => {
    let now = 0;
    const scope = effectScope();
    let api: ReturnType<typeof useCountdown> | null = null;

    scope.run(() => {
      api = useCountdown(5000, {
        intervalMs: 1000,
        now: () => now,
      });
    });

    expect(api!.isRunning.value).toBe(true);
    scope.stop();

    expect(api!.isRunning.value).toBe(false);

    now = 5000;
    await vi.advanceTimersByTimeAsync(5000);
    expect(api!.remainingMs.value).toBe(5000);
    expect(api!.isCompleted.value).toBe(false);
  });

  it("validates invalid durations and intervals", () => {
    expect(() => useCountdown(-1)).toThrow(RangeError);
    expect(() =>
      useCountdown(1000, { intervalMs: 0, autoStart: false })
    ).toThrow(RangeError);
  });
});
