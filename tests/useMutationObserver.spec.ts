import { describe, it, expect, vi, afterEach, type Mock } from "vitest";
import { ref, nextTick, effectScope } from "vue";
import { useMutationObserver } from "../src/composables/useMutationObserver";

interface MockObserverInstance {
  callback: MutationCallback;
  observe: Mock;
  disconnect: Mock;
  takeRecords: Mock<[], MutationRecord[]>;
  trigger: (records: MutationRecord[]) => void;
}

describe("useMutationObserver", () => {
  const originalMutationObserver = (globalThis as { MutationObserver?: unknown }).MutationObserver;

  afterEach(() => {
    if (originalMutationObserver === undefined) {
      delete (globalThis as { MutationObserver?: unknown }).MutationObserver;
    } else {
      (globalThis as { MutationObserver?: unknown }).MutationObserver = originalMutationObserver;
    }
  });

  function installMockObserver() {
    const instances: MockObserverInstance[] = [];
    const MockMutationObserver = vi.fn().mockImplementation((cb: MutationCallback) => {
      const instance: MockObserverInstance = {
        callback: cb,
        observe: vi.fn(),
        disconnect: vi.fn(),
        takeRecords: vi.fn((): MutationRecord[] => []),
        trigger(records: MutationRecord[]) {
          cb(records, instance as unknown as MutationObserver);
        },
      };
      instances.push(instance);
      return instance;
    });

    (globalThis as { MutationObserver?: unknown }).MutationObserver = MockMutationObserver;
    return { MockMutationObserver, instances };
  }

  it("handles SSR / unsupported environments gracefully", () => {
    delete (globalThis as { MutationObserver?: unknown }).MutationObserver;
    const target = ref<Node | null>({} as Node);
    const cb = vi.fn();

    const { isSupported, isActive, takeRecords, pause, resume, stop } = useMutationObserver(
      target,
      cb,
      { childList: true }
    );

    expect(isSupported.value).toBe(false);
    expect(isActive.value).toBe(false);
    expect(takeRecords()).toEqual([]);
    pause();
    resume();
    stop();
    expect(cb).not.toHaveBeenCalled();
  });

  it("observes target with MutationObserverInit options and delivers mutations", () => {
    const { instances } = installMockObserver();
    const node = {} as Node;
    const target = ref<Node | null>(node);
    const cb = vi.fn();

    const { isSupported, isActive, takeRecords } = useMutationObserver(target, cb, {
      childList: true,
      attributes: true,
      subtree: true,
    });

    expect(isSupported.value).toBe(true);
    expect(isActive.value).toBe(true);
    expect(instances).toHaveLength(1);
    expect(instances[0].observe).toHaveBeenCalledWith(node, {
      childList: true,
      attributes: true,
      subtree: true,
    });

    const fakeRecord = { type: "childList" } as MutationRecord;
    instances[0].trigger([fakeRecord]);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0]).toEqual([fakeRecord]);

    instances[0].takeRecords.mockReturnValue([fakeRecord]);
    expect(takeRecords()).toEqual([fakeRecord]);
  });

  it("supports immediate: false, pause(), resume(), and stop()", () => {
    const { instances } = installMockObserver();
    const node = {} as Node;
    const target = ref<Node | null>(node);
    const cb = vi.fn();

    const { isActive, pause, resume, stop } = useMutationObserver(target, cb, {
      immediate: false,
      attributes: true,
    });

    expect(isActive.value).toBe(false);
    expect(instances).toHaveLength(0);

    resume();
    expect(isActive.value).toBe(true);
    expect(instances).toHaveLength(1);

    pause();
    expect(isActive.value).toBe(false);
    expect(instances[0].disconnect).toHaveBeenCalledTimes(1);

    resume();
    expect(isActive.value).toBe(true);
    expect(instances).toHaveLength(2);

    stop();
    expect(isActive.value).toBe(false);
    expect(instances[1].disconnect).toHaveBeenCalledTimes(1);

    // resume() after stop() is a no-op
    resume();
    expect(isActive.value).toBe(false);
    expect(instances).toHaveLength(2);
  });

  it("re-attaches when reactive target changes and disconnects on null", async () => {
    const { instances } = installMockObserver();
    const nodeA = { id: "a" } as unknown as Node;
    const nodeB = { id: "b" } as unknown as Node;
    const target = ref<Node | null>(nodeA);

    const { isActive } = useMutationObserver(() => target.value, vi.fn(), { childList: true });
    expect(isActive.value).toBe(true);
    expect(instances[0].observe).toHaveBeenCalledWith(nodeA, { childList: true });

    target.value = nodeB;
    await nextTick();
    expect(instances[0].disconnect).toHaveBeenCalledTimes(1);
    expect(instances).toHaveLength(2);
    expect(instances[1].observe).toHaveBeenCalledWith(nodeB, { childList: true });

    target.value = null;
    await nextTick();
    expect(instances[1].disconnect).toHaveBeenCalledTimes(1);
    expect(isActive.value).toBe(false);
  });

  it("auto-cleans up when enclosing effectScope is disposed", () => {
    const { instances } = installMockObserver();
    const scope = effectScope();
    let activeRef!: { value: boolean };

    scope.run(() => {
      const target = ref<Node | null>({} as Node);
      const { isActive } = useMutationObserver(target, vi.fn(), { characterData: true });
      activeRef = isActive;
    });

    expect(activeRef.value).toBe(true);
    expect(instances).toHaveLength(1);

    scope.stop();
    expect(activeRef.value).toBe(false);
    expect(instances[0].disconnect).toHaveBeenCalledTimes(1);
  });
});
