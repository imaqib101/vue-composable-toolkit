import {
  ref,
  watch,
  unref,
  getCurrentScope,
  onScopeDispose,
  type Ref,
  type MaybeRefOrGetter,
} from "vue";

export type InfiniteScrollDirection = "bottom" | "top";

export interface UseInfiniteScrollOptions {
  /**
   * Distance threshold in pixels from the edge to trigger onLoadMore.
   * Defaults to 100.
   */
  distance?: number;

  /**
   * Direction of the infinite scroll.
   * 'bottom' for standard feeds, 'top' for chat / reverse chronologies.
   * Defaults to 'bottom'.
   */
  direction?: InfiniteScrollDirection;

  /**
   * Guard condition. When false, scroll events will not trigger onLoadMore.
   * Can be a boolean, a Ref<boolean>, or a getter function.
   * Defaults to true.
   */
  canLoadMore?: MaybeRefOrGetter<boolean>;

  /**
   * Whether to check and invoke onLoadMore immediately upon mounting/binding.
   * Defaults to false.
   */
  immediate?: boolean;

  /**
   * Throttle delay in milliseconds for scroll event evaluation.
   * Defaults to 100.
   */
  throttleMs?: number;

  /**
   * Initial page index value.
   * Defaults to 1.
   */
  initialPage?: number;
}

export interface InfiniteScrollState {
  page: number;
}

export interface UseInfiniteScrollReturn {
  /** Whether an async load operation is currently in flight */
  isLoading: Ref<boolean>;
  /** Whether automatic scroll triggering is paused */
  isPaused: Ref<boolean>;
  /** Error encountered during the most recent onLoadMore execution */
  error: Ref<Error | null>;
  /** Current page index counter */
  page: Ref<number>;
  /** Ref to bind to a scrollable container element if target wasn't provided directly */
  targetRef: Ref<HTMLElement | null>;
  /** Manually invoke onLoadMore */
  trigger: () => Promise<void>;
  /** Pause listening to scroll events */
  pause: () => void;
  /** Resume listening to scroll events */
  resume: () => void;
  /** Reset page to initial value and clear error */
  reset: (newInitialPage?: number) => void;
  /** Teardown all event listeners and disconnect */
  stop: () => void;
}

export type InfiniteScrollTarget =
  | HTMLElement
  | Window
  | Document
  | null
  | undefined
  | Ref<HTMLElement | null | undefined>;

/**
 * Enterprise Vue 3 composable for high-performance infinite scrolling.
 * Supports container elements or Window, bidirectional scrolling (bottom/top),
 * scroll throttling, async concurrency guards, manual triggers, and SSR-safe cleanup.
 */
export function useInfiniteScroll(
  target: InfiniteScrollTarget,
  onLoadMore: (state: InfiniteScrollState) => Promise<void> | void,
  options: UseInfiniteScrollOptions = {}
): UseInfiniteScrollReturn {
  const {
    distance = 100,
    direction = "bottom",
    canLoadMore = true,
    immediate = false,
    throttleMs = 100,
    initialPage = 1,
  } = options;

  const isLoading = ref(false);
  const isPaused = ref(false);
  const error = ref<Error | null>(null);
  const page = ref(initialPage);
  const internalTargetRef = ref<HTMLElement | null>(null);

  let cleanupListener: (() => void) | null = null;
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingCheck = false;

  const resolveCanLoadMore = (): boolean => {
    if (typeof canLoadMore === "function") {
      return canLoadMore();
    }
    return Boolean(unref(canLoadMore));
  };

  const getElementMetrics = (el: HTMLElement | Window | Document) => {
    if (typeof window !== "undefined" && (el === window || (typeof document !== "undefined" && el === document))) {
      const doc = document.documentElement;
      const scrollTop = window.scrollY || doc?.scrollTop || 0;
      const scrollHeight = Math.max(doc?.scrollHeight || 0, document.body?.scrollHeight || 0);
      const clientHeight = window.innerHeight || doc?.clientHeight || 0;
      return { scrollTop, scrollHeight, clientHeight };
    }

    const htmlEl = el as HTMLElement;
    return {
      scrollTop: htmlEl.scrollTop || 0,
      scrollHeight: htmlEl.scrollHeight || 0,
      clientHeight: htmlEl.clientHeight || 0,
    };
  };

  const trigger = async (): Promise<void> => {
    if (isLoading.value) return;

    isLoading.value = true;
    error.value = null;

    try {
      await onLoadMore({ page: page.value });
      page.value += 1;
    } catch (err: unknown) {
      error.value = err instanceof Error ? err : new Error(String(err));
    } finally {
      isLoading.value = false;
    }
  };

  const checkScroll = async () => {
    if (isLoading.value || isPaused.value || !resolveCanLoadMore()) {
      return;
    }

    const activeEl = resolveElement();
    if (!activeEl) return;

    const { scrollTop, scrollHeight, clientHeight } = getElementMetrics(activeEl);

    let isNearEdge = false;
    if (direction === "bottom") {
      isNearEdge = scrollHeight - scrollTop - clientHeight <= distance;
    } else {
      isNearEdge = scrollTop <= distance;
    }

    if (isNearEdge) {
      await trigger();
    }
  };

  const handleScroll = () => {
    if (throttleTimer) {
      pendingCheck = true;
      return;
    }

    checkScroll();

    throttleTimer = setTimeout(() => {
      throttleTimer = null;
      if (pendingCheck) {
        pendingCheck = false;
        checkScroll();
      }
    }, throttleMs);
  };

  const resolveElement = (): HTMLElement | Window | Document | null => {
    if (target && typeof target === "object" && "value" in target) {
      return (target as Ref<HTMLElement | null | undefined>).value ?? null;
    }
    if (target) {
      return target as HTMLElement | Window | Document;
    }
    return internalTargetRef.value;
  };

  const attachListener = (el: HTMLElement | Window | Document | null) => {
    detachListener();
    if (!el) return;

    const eventTarget =
      typeof document !== "undefined" && el === document && typeof window !== "undefined"
        ? window
        : el;

    if (typeof (eventTarget as any).addEventListener !== "function") return;

    (eventTarget as any).addEventListener("scroll", handleScroll, { passive: true });

    cleanupListener = () => {
      if (typeof (eventTarget as any).removeEventListener === "function") {
        (eventTarget as any).removeEventListener("scroll", handleScroll);
      }
    };

    if (immediate) {
      checkScroll();
    }
  };

  const detachListener = () => {
    if (cleanupListener) {
      cleanupListener();
      cleanupListener = null;
    }
    if (throttleTimer) {
      clearTimeout(throttleTimer);
      throttleTimer = null;
    }
    pendingCheck = false;
  };

  const pause = () => {
    isPaused.value = true;
  };

  const resume = () => {
    isPaused.value = false;
    checkScroll();
  };

  const reset = (newInitialPage = initialPage) => {
    page.value = newInitialPage;
    error.value = null;
    isLoading.value = false;
  };

  const stop = () => {
    detachListener();
    isPaused.value = true;
  };

  // Watch for reactive target changes
  if (target && typeof target === "object" && "value" in target) {
    watch(
      () => (target as Ref<HTMLElement | null | undefined>).value,
      (newEl) => {
        attachListener(newEl ?? null);
      },
      { immediate: true, flush: "post" }
    );
  } else if (!target) {
    watch(
      internalTargetRef,
      (newEl) => {
        attachListener(newEl);
      },
      { immediate: true, flush: "post" }
    );
  } else {
    attachListener(target as HTMLElement | Window | Document);
  }

  if (getCurrentScope()) {
    onScopeDispose(stop);
  }

  return {
    isLoading,
    isPaused,
    error,
    page,
    targetRef: internalTargetRef,
    trigger,
    pause,
    resume,
    reset,
    stop,
  };
}
