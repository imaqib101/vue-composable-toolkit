import {
  ref,
  readonly,
  watch,
  toValue,
  getCurrentScope,
  onScopeDispose,
  type Ref,
  type DeepReadonly,
  type MaybeRefOrGetter,
} from "vue";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface UseMutationObserverOptions extends MutationObserverInit {
  /**
   * Start observing immediately when a valid target is available.
   * Default: `true`.
   */
  immediate?: boolean;
}

export interface UseMutationObserverReturn {
  /** Whether `MutationObserver` is supported in the current runtime. */
  isSupported: DeepReadonly<Ref<boolean>>;
  /** Whether the observer is currently attached and actively observing. */
  isActive: DeepReadonly<Ref<boolean>>;
  /** Pause observation by disconnecting without tearing down the target watcher. */
  pause: () => void;
  /** Resume observation on the current target. */
  resume: () => void;
  /** Permanently stop observation and unwatch the target. */
  stop: () => void;
  /** Drain and return any pending `MutationRecord` entries not yet delivered. */
  takeRecords: () => MutationRecord[];
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function detectMutationObserver(): typeof MutationObserver | undefined {
  if (
    typeof globalThis !== "undefined" &&
    typeof (globalThis as { MutationObserver?: unknown }).MutationObserver === "function"
  ) {
    return (globalThis as { MutationObserver: typeof MutationObserver }).MutationObserver;
  }
  return undefined;
}

// ── Composable ────────────────────────────────────────────────────────────────

/**
 * Reactive wrapper around the DOM `MutationObserver` API with SSR fallback,
 * `pause`/`resume` controls, `takeRecords()`, and automatic `effectScope` cleanup.
 */
export function useMutationObserver(
  target: MaybeRefOrGetter<Node | null | undefined>,
  callback: MutationCallback,
  options: UseMutationObserverOptions = {}
): UseMutationObserverReturn {
  const { immediate = true, ...observerInit } = options;

  const ObserverCtor = detectMutationObserver();
  const isSupported = ref(Boolean(ObserverCtor));
  const isActive = ref(false);

  let observer: MutationObserver | null = null;
  let isPaused = !immediate;
  let isStopped = false;

  const disconnect = () => {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    isActive.value = false;
  };

  const observeTarget = (el: Node | null | undefined) => {
    disconnect();
    if (isStopped || isPaused || !el || !ObserverCtor) {
      return;
    }

    observer = new ObserverCtor(callback);
    observer.observe(el, observerInit);
    isActive.value = true;
  };

  const stopWatch = watch(
    () => toValue(target),
    (el) => {
      observeTarget(el);
    },
    { immediate: true, flush: "post" }
  );

  const pause = () => {
    isPaused = true;
    disconnect();
  };

  const resume = () => {
    if (isStopped) return;
    isPaused = false;
    observeTarget(toValue(target));
  };

  const stop = () => {
    isStopped = true;
    stopWatch();
    disconnect();
  };

  const takeRecords = (): MutationRecord[] => {
    if (!observer) return [];
    return observer.takeRecords();
  };

  if (getCurrentScope()) {
    onScopeDispose(stop);
  }

  return {
    isSupported: readonly(isSupported),
    isActive: readonly(isActive),
    pause,
    resume,
    stop,
    takeRecords,
  };
}
