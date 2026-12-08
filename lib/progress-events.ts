// The sidebar's refetch signal after a completion (TM-U13 AC6, ADR 0008 D8): an in-page event for the tab that saved,
// and a BroadcastChannel message for the other open tabs of the same browser. It carries no progress data, only the
// course, so a listener always reads its marks from the server.
const EVENT = "devspace:progress-saved";
const CHANNEL = "devspace-progress";
// A channel also delivers to other channel objects of the same tab, which the in-page event already reached.
const TAB = Math.random().toString(36).slice(2);

type Message = { courseSlug: string; tab: string };

export function announceProgressSaved(courseSlug: string) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: courseSlug }));
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ courseSlug, tab: TAB } satisfies Message);
  channel.close();
}

// Calls `onSaved` when a completion of `courseSlug` was announced in this tab or another one; returns the cleanup.
export function listenProgressSaved(courseSlug: string, onSaved: () => void) {
  const onEvent = (event: Event) => {
    if ((event as CustomEvent<string>).detail === courseSlug) onSaved();
  };
  window.addEventListener(EVENT, onEvent);
  const channel =
    typeof BroadcastChannel === "undefined"
      ? null
      : new BroadcastChannel(CHANNEL);
  if (channel)
    channel.onmessage = (message: MessageEvent<Message>) => {
      if (message.data?.tab !== TAB && message.data?.courseSlug === courseSlug)
        onSaved();
    };
  return () => {
    window.removeEventListener(EVENT, onEvent);
    channel?.close();
  };
}
