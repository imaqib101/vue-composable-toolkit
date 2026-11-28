import {
  ref,
  readonly,
  getCurrentScope,
  onScopeDispose,
  type Ref,
  type DeepReadonly,
} from "vue";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface UseBroadcastChannelOptions<D = unknown> {
  /** Channel name shared across same-origin browsing contexts. */
  name: string;
  /**
   * Open the BroadcastChannel immediately upon calling the composable.
   * Set to `false` to defer opening until `open()` is called.
   * Default: `true`.
   */
  immediate?: boolean;
  /** Optional callback invoked whenever a message arrives on the channel. */
  onMessage?: (data: D, event: MessageEvent<D>) => void;
  /** Optional callback invoked when a `messageerror` event fires. */
  onMessageError?: (event: MessageEvent) => void;
}

export interface UseBroadcastChannelReturn<D = unknown, P = D> {
  /** Whether `BroadcastChannel` is supported in the current runtime. */
  isSupported: DeepReadonly<Ref<boolean>>;
  /** Whether the channel is currently closed (or not yet opened). */
  isClosed: DeepReadonly<Ref<boolean>>;
  /** Latest payload received from another context. */
  data: DeepReadonly<Ref<D | undefined>>;
  /** Latest error event or thrown error from `post()`, if any. */
  error: DeepReadonly<Ref<Event | Error | null>>;
  /** Broadcast a message to all other contexts listening on the same channel. */
  post: (message: P) => boolean;
  /** Open (or re-open) the underlying `BroadcastChannel`. */
  open: () => void;
  /** Close the underlying `BroadcastChannel` and detach listeners. */
  close: () => void;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function detectBroadcastChannel(): typeof BroadcastChannel | undefined {
  if (
    typeof globalThis !== "undefined" &&
    typeof (globalThis as Record<string, unknown>).BroadcastChannel === "function"
  ) {
    return (globalThis as unknown as { BroadcastChannel: typeof BroadcastChannel })
      .BroadcastChannel;
  }
  return undefined;
}

// ── Composable ────────────────────────────────────────────────────────────────

/**
 * Reactive wrapper around the Web `BroadcastChannel` API for typed cross-tab
 * and cross-worker state synchronization.
 *
 * Gracefully degrades in SSR / unsupported environments (`isSupported = false`)
 * and automatically closes the channel on Vue effect scope disposal.
 */
export function useBroadcastChannel<D = unknown, P = D>(
  options: UseBroadcastChannelOptions<D>
): UseBroadcastChannelReturn<D, P> {
  const { name, immediate = true, onMessage, onMessageError } = options;

  if (!name || typeof name !== "string") {
    throw new Error("useBroadcastChannel requires a non-empty channel name");
  }

  const BroadcastChannelCtor = detectBroadcastChannel();
  const isSupported = ref(Boolean(BroadcastChannelCtor));
  const isClosed = ref(true);
  const data = ref<D | undefined>(undefined) as Ref<D | undefined>;
  const error = ref<Event | Error | null>(null);

  let channel: BroadcastChannel | null = null;

  const handleMessage = (event: MessageEvent<D>) => {
    data.value = event.data;
    error.value = null;
    onMessage?.(event.data, event);
  };

  const handleMessageError = (event: MessageEvent) => {
    error.value = event;
    onMessageError?.(event);
  };

  const close = () => {
    if (channel) {
      channel.removeEventListener("message", handleMessage as EventListener);
      channel.removeEventListener(
        "messageerror",
        handleMessageError as EventListener
      );
      channel.close();
      channel = null;
    }
    isClosed.value = true;
  };

  const open = () => {
    const Ctor = detectBroadcastChannel();
    isSupported.value = Boolean(Ctor);
    if (!Ctor) {
      isClosed.value = true;
      return;
    }
    if (channel) {
      close();
    }
    channel = new Ctor(name);
    channel.addEventListener("message", handleMessage as EventListener);
    channel.addEventListener(
      "messageerror",
      handleMessageError as EventListener
    );
    isClosed.value = false;
    error.value = null;
  };

  const post = (message: P): boolean => {
    if (!channel || isClosed.value) {
      return false;
    }
    try {
      channel.postMessage(message);
      error.value = null;
      return true;
    } catch (err) {
      error.value = err instanceof Error ? err : new Error(String(err));
      return false;
    }
  };

  if (immediate) {
    open();
  }

  if (getCurrentScope()) {
    onScopeDispose(close);
  }

  return {
    isSupported: readonly(isSupported),
    isClosed: readonly(isClosed),
    data: readonly(data) as DeepReadonly<Ref<D | undefined>>,
    error: readonly(error),
    post,
    open,
    close,
  };
}
