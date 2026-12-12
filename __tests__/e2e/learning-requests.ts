import type { BrowserContext, Page } from "@playwright/test";

// TM-U13 AC10: the browser reads and writes enrollments and progress only through server actions and Server
// Components, so it sends nothing to either table's REST path or to a TM-U13 API route, and opens no socket
// (the Realtime subscription of the sidebar is gone). Server action POSTs go to the page's own path and are not
// listed. The watch covers every page of the context, including pages opened after it starts.
const WATCHED = [
  /^\/rest\/v1\/(enrollments|user_progress|notes)(\/|$)/,
  /^\/api\/enrollments(\/|$)/,
  /^\/api\/learn\/(progress|notes)(\/|$)/,
  /^\/api\/courses\/[^/]+\/(me|continue)(\/|$)/,
  /^\/api\/profile\/courses(\/|$)/,
];

export function watchLearningRequests(context: BrowserContext) {
  const seen: string[] = [];
  const watchPage = (page: Page) =>
    page.on("websocket", (socket) =>
      seen.push(`websocket ${new URL(socket.url()).pathname}`),
    );
  context.pages().forEach(watchPage);
  context.on("page", watchPage);
  context.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (WATCHED.some((pattern) => pattern.test(pathname)))
      seen.push(`${request.method()} ${pathname}`);
  });
  return () => [...seen];
}
