// The sidebar's refetch signal after a completion (TM-U13 AC6, ADR 0008 D8): an in-page event for the tab that saved,
// and a BroadcastChannel message for the other open tabs of the same browser. It carries no progress data, only the
// course and the lesson saved, so a listener always reads its marks from the server. The lesson id matters because a
// course's outline can list a lesson of another course filed under its chapters, whose completion it marks too.
const EVENT = "devspace:progress-saved";
const CHANNEL = "devspace-progress";
// A channel also delivers to other channel objects of the same tab, which the in-page event already reached.
const TAB = Math.random().toString(36).slice(2);

export type ProgressSignal = { courseSlug: string; lessonId: number };

type Message = ProgressSignal & { tab: string };

export function announceProgressSaved(signal: ProgressSignal) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: signal }));
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ ...signal, tab: TAB } satisfies Message);
  channel.close();
}

// Calls `onSaved` with every completion announced in this tab or another one; the listener decides whether it concerns
// it. Returns the cleanup.
export function listenProgressSaved(onSaved: (signal: ProgressSignal) => void) {
  const onEvent = (event: Event) =>
    onSaved((event as CustomEvent<ProgressSignal>).detail);
  window.addEventListener(EVENT, onEvent);
  const channel =
    typeof BroadcastChannel === "undefined"
      ? null
      : new BroadcastChannel(CHANNEL);
  if (channel)
    channel.onmessage = (message: MessageEvent<Message>) => {
      const { tab, courseSlug, lessonId } = message.data ?? {};
      if (tab !== TAB && typeof courseSlug === "string")
        onSaved({ courseSlug, lessonId });
    };
  return () => {
    window.removeEventListener(EVENT, onEvent);
    channel?.close();
  };
}
