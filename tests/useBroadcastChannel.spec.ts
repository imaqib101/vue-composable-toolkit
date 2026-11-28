import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { effectScope } from "vue";
import { useBroadcastChannel } from "../src/composables/useBroadcastChannel";

// ── Mock BroadcastChannel ─────────────────────────────────────────────────────

class MockBroadcastChannel {
  static instances: MockBroadcastChannel[] = [];
  readonly name: string;
  closed = false;
  private listeners = new Map<string, Set<EventListener>>();

  constructor(name: string) {
    this.name = name;
    MockBroadcastChannel.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener): void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  postMessage(message: unknown): void {
    if (this.closed) {
      throw new Error("Channel is closed");
    }
    for (const peer of MockBroadcastChannel.instances) {
      if (peer !== this && peer.name === this.name && !peer.closed) {
        const event = { data: message } as MessageEvent;
        for (const fn of peer.listeners.get("message") ?? []) {
          fn(event);
        }
      }
    }
  }

  emitMessageError(): void {
    const event = { type: "messageerror" } as MessageEvent;
    for (const fn of this.listeners.get("messageerror") ?? []) {
      fn(event);
    }
  }

  close(): void {
    this.closed = true;
  }
}

describe("useBroadcastChannel", () => {
  const originalBC = (globalThis as Record<string, unknown>).BroadcastChannel;

  beforeEach(() => {
    MockBroadcastChannel.instances = [];
    (globalThis as Record<string, unknown>).BroadcastChannel = MockBroadcastChannel;
  });

  afterEach(() => {
    if (originalBC === undefined) {
      delete (globalThis as Record<string, unknown>).BroadcastChannel;
    } else {
      (globalThis as Record<string, unknown>).BroadcastChannel = originalBC;
    }
    vi.restoreAllMocks();
  });

  it("opens channel immediately and syncs messages between two instances", () => {
    const onMessage = vi.fn();
    const sender = useBroadcastChannel<{ count: number }>({ name: "sync-channel" });
    const receiver = useBroadcastChannel<{ count: number }>({
      name: "sync-channel",
      onMessage,
    });

    expect(sender.isSupported.value).toBe(true);
    expect(sender.isClosed.value).toBe(false);
    expect(receiver.data.value).toBeUndefined();

    const sent = sender.post({ count: 7 });
    expect(sent).toBe(true);
    expect(receiver.data.value).toEqual({ count: 7 });
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage).toHaveBeenCalledWith({ count: 7 }, { data: { count: 7 } });
  });

  it("supports deferred opening when immediate is false", () => {
    const ch = useBroadcastChannel<string>({
      name: "deferred",
      immediate: false,
    });

    expect(ch.isClosed.value).toBe(true);
    expect(ch.post("hello")).toBe(false);

    ch.open();
    expect(ch.isClosed.value).toBe(false);
    expect(ch.post("hello")).toBe(true);
  });

  it("closes channel and stops sending after close()", () => {
    const ch = useBroadcastChannel<string>({ name: "closable" });
    expect(ch.isClosed.value).toBe(false);

    ch.close();
    expect(ch.isClosed.value).toBe(true);
    expect(ch.post("after-close")).toBe(false);
  });

  it("handles messageerror events and postMessage exceptions", () => {
    const onMessageError = vi.fn();
    const ch = useBroadcastChannel<string>({
      name: "err-channel",
      onMessageError,
    });

    const mockInstance = MockBroadcastChannel.instances[0];
    mockInstance.emitMessageError();
    expect(onMessageError).toHaveBeenCalledTimes(1);
    expect(ch.error.value).toEqual({ type: "messageerror" });

    vi.spyOn(mockInstance, "postMessage").mockImplementation(() => {
      throw new Error("DataCloneError");
    });
    expect(ch.post("bad")).toBe(false);
    expect(ch.error.value).toBeInstanceOf(Error);
    expect((ch.error.value as Error).message).toBe("DataCloneError");
  });

  it("degrades gracefully when BroadcastChannel is unavailable (SSR)", () => {
    delete (globalThis as Record<string, unknown>).BroadcastChannel;
    const ch = useBroadcastChannel<string>({ name: "ssr-channel" });

    expect(ch.isSupported.value).toBe(false);
    expect(ch.isClosed.value).toBe(true);
    expect(ch.post("ignored")).toBe(false);
  });

  it("automatically closes when the Vue effect scope is disposed", () => {
    const scope = effectScope();
    let ch!: ReturnType<typeof useBroadcastChannel<string>>;

    scope.run(() => {
      ch = useBroadcastChannel<string>({ name: "scoped" });
    });

    expect(ch.isClosed.value).toBe(false);
    scope.stop();
    expect(ch.isClosed.value).toBe(true);
  });

  it("throws when channel name is empty", () => {
    expect(() => useBroadcastChannel({ name: "" })).toThrow();
  });
});
