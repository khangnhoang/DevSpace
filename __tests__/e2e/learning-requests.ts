import type { BrowserContext, Page } from "@playwright/test";

// TM-U13 to TM-U15: the browser accesses private learning data only through server actions and Server
// Components, so it sends nothing to the corresponding REST paths or session API routes, and opens no socket
// (the Realtime subscription of the sidebar is gone). Server action POSTs go to the page's own path and are not
// listed. The watch covers every page of the context, including pages opened after it starts.
const WATCHED = [
  /^\/rest\/v1\/(enrollments|user_progress|notes|profiles|exercises)(\/|$)/,
  /^\/api\/enrollments(\/|$)/,
  /^\/api\/learn\/(progress|notes|quiz)(\/|$)/,
  /^\/api\/courses\/[^/]+\/(me|continue)(\/|$)/,
  /^\/api\/profile\/(courses|me)(\/|$)/,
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
