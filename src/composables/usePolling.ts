import {
  ref,
  getCurrentScope,
  onScopeDispose,
  type Ref,
} from "vue";

export interface UsePollingOptions<T> {
  /**
   * Polling interval in milliseconds.
   * Defaults to 5000.
   */
  intervalMs?: number;

  /**
   * Execute immediately when polling starts.
   * Defaults to true.
   */
  immediate?: boolean;

  /**
   * Automatically start polling when the composable is created.
   * Defaults to true.
   */
  autoStart?: boolean;

  /**
   * Pause polling when document.visibilityState is 'hidden' and resume when visible.
   * Defaults to true.
   */
  pauseOnHidden?: boolean;

  /**
   * Maximum consecutive errors before automatically stopping polling.
   * Defaults to Infinity (never auto-stop on errors).
   */
  maxConsecutiveErrors?: number;

  /**
   * Multiplier applied to intervalMs on consecutive errors (e.g., 2 for exponential backoff).
   * Defaults to 1 (no backoff).
   */
  backoffMultiplier?: number;

  /**
   * Upper bound for backed-off interval in milliseconds.
   * Defaults to 60000.
   */
  maxIntervalMs?: number;

  /**
   * Callback invoked on each successful poll.
   */
  onSuccess?: (data: T) => void;

  /**
   * Callback invoked when a poll throws or rejects.
   */
  onError?: (error: Error, consecutiveErrors: number) => void;
}

export interface UsePollingReturn<T> {
  data: Ref<T | undefined>;
  error: Ref<Error | null>;
  isLoading: Ref<boolean>;
  isPolling: Ref<boolean>;
  isPaused: Ref<boolean>;
  consecutiveErrors: Ref<number>;
  pollCount: Ref<number>;
  execute: () => Promise<T | undefined>;
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
}

/**
 * Enterprise Vue 3 composable for resilient interval polling.
 * Includes in-flight concurrency guards, AbortController cancellation,
 * visibility-aware pausing, error backoff, and automatic scope cleanup.
 */
export function usePolling<T = unknown>(
  fn: (signal: AbortSignal) => Promise<T> | T,
  options: UsePollingOptions<T> = {}
): UsePollingReturn<T> {
  const {
    intervalMs = 5000,
    immediate = true,
    autoStart = true,
    pauseOnHidden = true,
    maxConsecutiveErrors = Infinity,
    backoffMultiplier = 1,
    maxIntervalMs = 60000,
    onSuccess,
    onError,
  } = options;

  const data = ref<T | undefined>(undefined) as Ref<T | undefined>;
  const error = ref<Error | null>(null);
  const isLoading = ref(false);
  const isPolling = ref(false);
  const isPaused = ref(false);
  const consecutiveErrors = ref(0);
  const pollCount = ref(0);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let abortController: AbortController | null = null;
  let pausedByVisibility = false;
  let visibilityListenerAttached = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const abortInFlight = () => {
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
  };

  const getNextInterval = (): number => {
    if (consecutiveErrors.value <= 0 || backoffMultiplier <= 1) {
      return intervalMs;
    }
    const scaled = intervalMs * Math.pow(backoffMultiplier, consecutiveErrors.value);
    return Math.min(scaled, maxIntervalMs);
  };

  const scheduleNext = () => {
    clearTimer();
    if (!isPolling.value || isPaused.value) {
      return;
    }

    timer = setTimeout(async () => {
      timer = null;
      if (!isPolling.value || isPaused.value) {
        return;
      }
      await execute();
      scheduleNext();
    }, getNextInterval());
  };

  const execute = async (): Promise<T | undefined> => {
    if (isLoading.value) {
      return data.value;
    }

    abortInFlight();
    const controller = new AbortController();
    abortController = controller;

    isLoading.value = true;
    error.value = null;

    try {
      const result = await fn(controller.signal);
      if (controller.signal.aborted) {
        return data.value;
      }

      data.value = result;
      consecutiveErrors.value = 0;
      pollCount.value += 1;
      onSuccess?.(result);
      return result;
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        return data.value;
      }

      const normalizedError = err instanceof Error ? err : new Error(String(err));
      error.value = normalizedError;
      consecutiveErrors.value += 1;
      pollCount.value += 1;
      onError?.(normalizedError, consecutiveErrors.value);

      if (consecutiveErrors.value >= maxConsecutiveErrors) {
        stop();
      }
      return undefined;
    } finally {
      if (abortController === controller) {
        abortController = null;
      }
      isLoading.value = false;
    }
  };

  const handleVisibilityChange = () => {
    if (typeof document === "undefined") return;

    if (document.visibilityState === "hidden") {
      if (isPolling.value && !isPaused.value) {
        pausedByVisibility = true;
        isPaused.value = true;
        clearTimer();
      }
    } else if (document.visibilityState === "visible") {
      if (pausedByVisibility && isPolling.value) {
        pausedByVisibility = false;
        isPaused.value = false;
        void execute().then(() => {
          scheduleNext();
        });
      }
    }
  };

  const attachVisibilityListener = () => {
    if (
      pauseOnHidden &&
      !visibilityListenerAttached &&
      typeof document !== "undefined" &&
      typeof document.addEventListener === "function"
    ) {
      document.addEventListener("visibilitychange", handleVisibilityChange);
      visibilityListenerAttached = true;
    }
  };

  const detachVisibilityListener = () => {
    if (
      visibilityListenerAttached &&
      typeof document !== "undefined" &&
      typeof document.removeEventListener === "function"
    ) {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      visibilityListenerAttached = false;
    }
  };

  const start = () => {
    if (isPolling.value && !isPaused.value) {
      return;
    }

    isPolling.value = true;
    isPaused.value = false;
    pausedByVisibility = false;
    attachVisibilityListener();

    if (
      pauseOnHidden &&
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      pausedByVisibility = true;
      isPaused.value = true;
      return;
    }

    if (immediate) {
      void execute().then(() => {
        scheduleNext();
      });
    } else {
      scheduleNext();
    }
  };

  const pause = () => {
    if (!isPolling.value || isPaused.value) {
      return;
    }
    pausedByVisibility = false;
    isPaused.value = true;
    clearTimer();
  };

  const resume = () => {
    if (!isPolling.value || !isPaused.value) {
      return;
    }
    pausedByVisibility = false;
    isPaused.value = false;
    void execute().then(() => {
      scheduleNext();
    });
  };

  const stop = () => {
    isPolling.value = false;
    isPaused.value = false;
    pausedByVisibility = false;
    clearTimer();
    abortInFlight();
    detachVisibilityListener();
  };

  if (autoStart) {
    start();
  }

  if (getCurrentScope()) {
    onScopeDispose(stop);
  }

  return {
    data,
    error,
    isLoading,
    isPolling,
    isPaused,
    consecutiveErrors,
    pollCount,
    execute,
    start,
    pause,
    resume,
    stop,
  };
}
