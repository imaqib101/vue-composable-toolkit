import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ref, effectScope } from "vue";
import { useInfiniteScroll } from "../src/composables/useInfiniteScroll";

function createMockElement(scrollTop = 0, scrollHeight = 1000, clientHeight = 500) {
  const listeners: Record<string, Function[]> = {};
  return {
    scrollTop,
    scrollHeight,
    clientHeight,
    addEventListener: vi.fn((event: string, handler: Function) => {
      listeners[event] = listeners[event] || [];
      listeners[event].push(handler);
    }),
    removeEventListener: vi.fn((event: string, handler: Function) => {
      listeners[event] = (listeners[event] || []).filter((h) => h !== handler);
    }),
    dispatchScroll() {
      const fns = [...(listeners["scroll"] || [])];
      for (const fn of fns) {
        fn();
      }
    },
  };
}

describe("useInfiniteScroll", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      scrollY: 0,
      innerHeight: 500,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", {
      documentElement: {
        scrollTop: 0,
        scrollHeight: 1000,
        clientHeight: 500,
      },
      body: {
        scrollHeight: 1000,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("initializes with default state", () => {
    const el = createMockElement() as unknown as HTMLElement;
    const onLoadMore = vi.fn();

    const { isLoading, isPaused, error, page } = useInfiniteScroll(el, onLoadMore);

    expect(isLoading.value).toBe(false);
    expect(isPaused.value).toBe(false);
    expect(error.value).toBeNull();
    expect(page.value).toBe(1);
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it("triggers onLoadMore when scrolled near bottom", async () => {
    // scrollHeight: 1000, clientHeight: 500, scrollTop: 450 -> remaining 50 <= distance 100
    const el = createMockElement(450, 1000, 500);
    const onLoadMore = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const { page, isLoading } = useInfiniteScroll(
      el as unknown as HTMLElement,
      onLoadMore,
      { distance: 100 }
    );

    el.dispatchScroll();
    expect(isLoading.value).toBe(true);

    await new Promise((r) => setTimeout(r, 30));

    expect(onLoadMore).toHaveBeenCalledTimes(1);
    expect(onLoadMore).toHaveBeenCalledWith({ page: 1 });
    expect(page.value).toBe(2);
    expect(isLoading.value).toBe(false);
  });

  it("does not trigger when scroll position is outside threshold", async () => {
    // scrollHeight: 1000, clientHeight: 500, scrollTop: 100 -> remaining 400 > 100
    const el = createMockElement(100, 1000, 500);
    const onLoadMore = vi.fn();

    useInfiniteScroll(el as unknown as HTMLElement, onLoadMore, { distance: 100 });

    el.dispatchScroll();
    await new Promise((r) => setTimeout(r, 20));

    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it("supports 'top' direction for reverse scroll feeds (e.g. chat)", async () => {
    // scrollTop: 50 <= distance 100
    const el = createMockElement(50, 1000, 500);
    const onLoadMore = vi.fn().mockResolvedValue(undefined);

    useInfiniteScroll(el as unknown as HTMLElement, onLoadMore, {
      direction: "top",
      distance: 100,
    });

    el.dispatchScroll();
    await new Promise((r) => setTimeout(r, 20));

    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("respects canLoadMore boolean guard and Ref guard", async () => {
    const el = createMockElement(450, 1000, 500);
    const onLoadMore = vi.fn().mockResolvedValue(undefined);
    const canLoad = ref(false);

    useInfiniteScroll(el as unknown as HTMLElement, onLoadMore, {
      canLoadMore: canLoad,
      throttleMs: 0,
    });

    el.dispatchScroll();
    await new Promise((r) => setTimeout(r, 20));
    expect(onLoadMore).not.toHaveBeenCalled();

    // Enable canLoad
    canLoad.value = true;
    el.dispatchScroll();
    await new Promise((r) => setTimeout(r, 20));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("handles pause and resume controls", async () => {
    const el = createMockElement(450, 1000, 500);
    const onLoadMore = vi.fn().mockResolvedValue(undefined);

    const { pause, resume, isPaused } = useInfiniteScroll(
      el as unknown as HTMLElement,
      onLoadMore
    );

    pause();
    expect(isPaused.value).toBe(true);

    el.dispatchScroll();
    await new Promise((r) => setTimeout(r, 20));
    expect(onLoadMore).not.toHaveBeenCalled();

    resume();
    expect(isPaused.value).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("handles errors during onLoadMore gracefully and records them", async () => {
    const el = createMockElement(450, 1000, 500);
    const testError = new Error("Network timeout");
    const onLoadMore = vi.fn().mockRejectedValue(testError);

    const { error, isLoading, page } = useInfiniteScroll(
      el as unknown as HTMLElement,
      onLoadMore
    );

    el.dispatchScroll();
    await new Promise((r) => setTimeout(r, 20));

    expect(error.value).toBe(testError);
    expect(isLoading.value).toBe(false);
    expect(page.value).toBe(1); // Page does not increment on failure
  });

  it("supports manual trigger and reset", async () => {
    const el = createMockElement(0, 1000, 500);
    const onLoadMore = vi.fn().mockResolvedValue(undefined);

    const { trigger, reset, page } = useInfiniteScroll(
      el as unknown as HTMLElement,
      onLoadMore,
      { initialPage: 5 }
    );

    expect(page.value).toBe(5);

    await trigger();
    expect(onLoadMore).toHaveBeenCalledWith({ page: 5 });
    expect(page.value).toBe(6);

    reset(1);
    expect(page.value).toBe(1);
  });

  it("binds dynamically via targetRef when target is omitted", async () => {
    const el = createMockElement(450, 1000, 500);
    const onLoadMore = vi.fn().mockResolvedValue(undefined);

    const { targetRef } = useInfiniteScroll(null, onLoadMore);
    expect(el.addEventListener).not.toHaveBeenCalled();

    targetRef.value = el as unknown as HTMLElement;
    // Allow Vue watcher to run
    await new Promise((r) => setTimeout(r, 10));

    el.dispatchScroll();
    await new Promise((r) => setTimeout(r, 20));

    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("cleans up event listeners on stop and effectScope disposal", () => {
    const el = createMockElement(0, 1000, 500);
    const onLoadMore = vi.fn();

    const scope = effectScope();
    let controls: any;

    scope.run(() => {
      controls = useInfiniteScroll(el as unknown as HTMLElement, onLoadMore);
    });

    expect(el.addEventListener).toHaveBeenCalledWith("scroll", expect.any(Function), {
      passive: true,
    });

    scope.stop();
    expect(el.removeEventListener).toHaveBeenCalledWith("scroll", expect.any(Function));
  });
});
