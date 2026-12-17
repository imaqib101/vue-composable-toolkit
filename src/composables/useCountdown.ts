import {
  ref,
  computed,
  getCurrentScope,
  onScopeDispose,
  type Ref,
  type ComputedRef,
} from "vue";

export interface UseCountdownOptions {
  /**
   * Tick interval in milliseconds.
   * Defaults to 1000.
   */
  intervalMs?: number;

  /**
   * Automatically start the countdown when the composable is created.
   * Defaults to true.
   */
  autoStart?: boolean;

  /**
   * Invoked once when remaining time reaches zero.
   */
  onComplete?: () => void;

  /**
   * Invoked on every tick with the remaining milliseconds.
   */
  onTick?: (remainingMs: number) => void;

  /**
   * Optional clock provider for deterministic testing (defaults to Date.now).
   */
  now?: () => number;
}

export interface UseCountdownReturn {
  remainingMs: Ref<number>;
  remainingSeconds: ComputedRef<number>;
  isRunning: Ref<boolean>;
  isPaused: Ref<boolean>;
  isCompleted: Ref<boolean>;
  progress: ComputedRef<number>;
  start: (durationMs?: number) => void;
  pause: () => void;
  resume: () => void;
  reset: (durationMs?: number) => void;
  stop: () => void;
}

/**
 * Enterprise Vue 3 countdown timer composable.
 * Supports pause/resume, progress tracking, completion callbacks,
 * deterministic clock injection, and automatic scope cleanup.
 */
export function useCountdown(
  initialDurationMs: number,
  options: UseCountdownOptions = {}
): UseCountdownReturn {
  if (!Number.isFinite(initialDurationMs) || initialDurationMs < 0) {
    throw new RangeError("initialDurationMs must be a non-negative finite number");
  }

  const {
    intervalMs = 1000,
    autoStart = true,
    onComplete,
    onTick,
    now: nowFn,
  } = options;

  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError("intervalMs must be a positive finite number");
  }

  const getNow = nowFn ?? (() => Date.now());

  let totalDurationMs = initialDurationMs;
  let deadlineAt: number | null = null;
  let pausedRemainingMs = initialDurationMs;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let completedFired = false;

  const remainingMs = ref(initialDurationMs);
  const isRunning = ref(false);
  const isPaused = ref(false);
  const isCompleted = ref(initialDurationMs === 0);

  const remainingSeconds = computed(() => Math.ceil(remainingMs.value / 1000));
  const progress = computed(() => {
    if (totalDurationMs <= 0) {
      return 1;
    }
    return Math.min(1, Math.max(0, 1 - remainingMs.value / totalDurationMs));
  });

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const syncRemaining = (): number => {
    if (deadlineAt === null) {
      return remainingMs.value;
    }
    const left = Math.max(0, deadlineAt - getNow());
    remainingMs.value = left;
    return left;
  };

  const fireCompleteIfNeeded = () => {
    if (completedFired) {
      return;
    }
    completedFired = true;
    isCompleted.value = true;
    isRunning.value = false;
    isPaused.value = false;
    deadlineAt = null;
    remainingMs.value = 0;
    onComplete?.();
  };

  const scheduleTick = () => {
    clearTimer();
    if (!isRunning.value || isPaused.value || deadlineAt === null) {
      return;
    }

    const left = syncRemaining();
    if (left <= 0) {
      fireCompleteIfNeeded();
      return;
    }

    const delay = Math.min(intervalMs, left);
    timer = setTimeout(() => {
      timer = null;
      if (!isRunning.value || isPaused.value) {
        return;
      }

      const nextLeft = syncRemaining();
      onTick?.(nextLeft);

      if (nextLeft <= 0) {
        fireCompleteIfNeeded();
        return;
      }

      scheduleTick();
    }, delay);
  };

  const start = (durationMs?: number) => {
    const nextDuration =
      durationMs !== undefined ? durationMs : totalDurationMs;

    if (!Number.isFinite(nextDuration) || nextDuration < 0) {
      throw new RangeError("durationMs must be a non-negative finite number");
    }

    clearTimer();
    totalDurationMs = nextDuration;
    pausedRemainingMs = nextDuration;
    completedFired = false;
    isCompleted.value = nextDuration === 0;
    isPaused.value = false;
    remainingMs.value = nextDuration;

    if (nextDuration === 0) {
      isRunning.value = false;
      deadlineAt = null;
      fireCompleteIfNeeded();
      return;
    }

    deadlineAt = getNow() + nextDuration;
    isRunning.value = true;
    scheduleTick();
  };

  const pause = () => {
    if (!isRunning.value || isPaused.value || isCompleted.value) {
      return;
    }

    const left = syncRemaining();
    pausedRemainingMs = left;
    deadlineAt = null;
    clearTimer();
    isPaused.value = true;
    remainingMs.value = left;
  };

  const resume = () => {
    if (!isRunning.value || !isPaused.value || isCompleted.value) {
      return;
    }

    if (pausedRemainingMs <= 0) {
      fireCompleteIfNeeded();
      return;
    }

    deadlineAt = getNow() + pausedRemainingMs;
    isPaused.value = false;
    scheduleTick();
  };

  const reset = (durationMs?: number) => {
    const nextDuration =
      durationMs !== undefined ? durationMs : initialDurationMs;

    if (!Number.isFinite(nextDuration) || nextDuration < 0) {
      throw new RangeError("durationMs must be a non-negative finite number");
    }

    const wasRunning = isRunning.value && !isPaused.value;
    clearTimer();
    totalDurationMs = nextDuration;
    pausedRemainingMs = nextDuration;
    deadlineAt = null;
    completedFired = false;
    isCompleted.value = nextDuration === 0;
    isPaused.value = false;
    remainingMs.value = nextDuration;

    if (wasRunning && nextDuration > 0) {
      deadlineAt = getNow() + nextDuration;
      isRunning.value = true;
      scheduleTick();
      return;
    }

    isRunning.value = false;
    if (nextDuration === 0) {
      fireCompleteIfNeeded();
    }
  };

  const stop = () => {
    clearTimer();
    deadlineAt = null;
    isRunning.value = false;
    isPaused.value = false;
    pausedRemainingMs = remainingMs.value;
  };

  if (autoStart) {
    start(initialDurationMs);
  }

  if (getCurrentScope()) {
    onScopeDispose(stop);
  }

  return {
    remainingMs,
    remainingSeconds,
    isRunning,
    isPaused,
    isCompleted,
    progress,
    start,
    pause,
    resume,
    reset,
    stop,
  };
}
