import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SidebarContent from "@/app/components/SidebarContent";
import type { Chapter } from "@/lib/supabase";

// The progress action and the router are replaced; the announcement helper and the component's refetch run for real,
// so a row drives the in-page event, focus and visibility themselves.
const { getCourseProgress } = vi.hoisted(() => ({
  getCourseProgress: vi.fn(),
}));
vi.mock("@/app/action/progress", () => ({ getCourseProgress }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/learn/c/one",
}));

import { announceProgressSaved } from "@/lib/progress-events";

const chapters = [
  {
    id: 1,
    title: "Chương 1",
    lessons: [
      { id: 11, title: "Bài một", slug: "one", has_exercise: false },
      { id: 12, title: "Bài hai", slug: "two", has_exercise: false },
    ],
  },
] as unknown as Chapter[];

// A completed lesson carries the check icon inside its link.
const marked = () =>
  ["Bài một", "Bài hai"].filter(
    (title) =>
      screen.getByText(title).closest("a")!.querySelector("svg") !== null,
  );

beforeEach(() => {
  getCourseProgress.mockReset();
});

describe("SidebarContent marks (TM-U13 AC6, AC9)", () => {
  it("marks the completed lessons from the server's props with no data call", () => {
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[11]}
      />,
    );
    expect(marked()).toEqual(["Bài một"]);
    expect(getCourseProgress).not.toHaveBeenCalled();
  });

  it("renders the outline without marks when the server read failed", () => {
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={null}
      />,
    );
    expect(screen.getByText("Bài hai")).toBeInTheDocument();
    expect(marked()).toEqual([]);
  });

  it.each([
    [
      "an announced completion of this course",
      () => announceProgressSaved({ courseSlug: "c", lessonId: 11 }),
    ],
    [
      "the window regaining focus",
      () => window.dispatchEvent(new Event("focus")),
    ],
    [
      "the tab becoming visible",
      () => document.dispatchEvent(new Event("visibilitychange")),
    ],
  ])("refetches the marks after %s", async (_label, trigger) => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [11, 12] });
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[11]}
      />,
    );
    act(() => trigger());
    await waitFor(() => expect(marked()).toEqual(["Bài một", "Bài hai"]));
    expect(getCourseProgress).toHaveBeenCalledWith("c");
  });

  it("ignores a completion of another course whose lesson its outline does not list", () => {
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "other", lessonId: 99 }));
    expect(getCourseProgress).not.toHaveBeenCalled();
  });

  it("refetches after a completion announced for another course when its outline lists that lesson", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [12] });
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    // Lesson 12 is filed under this course's chapter but belongs to another course (plan section 3).
    act(() => announceProgressSaved({ courseSlug: "other", lessonId: 12 }));
    await waitFor(() => expect(marked()).toEqual(["Bài hai"]));
    expect(getCourseProgress).toHaveBeenCalledWith("c");
  });

  it("[R1] an answer asked for before the server rendered new marks cannot hide a mark they carry", async () => {
    let resolveOld: (value: unknown) => void = () => {};
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => (resolveOld = resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    expect(getCourseProgress).toHaveBeenCalledTimes(1);
    // A router.refresh() renders the layout again with marks newer than the pending answer.
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[11, 12]}
      />,
    );
    await act(async () => resolveOld({ completedLessonIds: [] }));
    expect(marked()).toEqual(["Bài một", "Bài hai"]);
  });

  it("[R7] keeps an answer that arrives after the server rendered new marks, with the marks it adds", async () => {
    let resolvePending: (value: unknown) => void = () => {};
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => (resolvePending = resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    // Another tab's completion starts a refetch; this tab's own router.refresh() then lands with its own completion.
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 12 }));
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[11]}
      />,
    );
    await act(async () => resolvePending({ completedLessonIds: [11, 12] }));
    expect(marked()).toEqual(["Bài một", "Bài hai"]);
  });

  it("shows the refetched marks when the server read had failed", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [12] });
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={null}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 12 }));
    await waitFor(() => expect(marked()).toEqual(["Bài hai"]));
  });

  it("[R8] drops the refetched marks when the layout's read then fails, until the next refetch", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [11] });
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    await waitFor(() => expect(marked()).toEqual(["Bài một"]));

    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={null}
      />,
    );
    expect(marked()).toEqual([]);

    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    await waitFor(() => expect(marked()).toEqual(["Bài một"]));
  });

  it("[R8] drops an answer still pending when the layout's read fails", async () => {
    let resolvePending: (value: unknown) => void = () => {};
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => (resolvePending = resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={null}
      />,
    );
    await act(async () => resolvePending({ completedLessonIds: [11] }));
    expect(marked()).toEqual([]);
  });

  it("[R8] does not carry one course's refetched marks into another course kept in the same instance", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [11] });
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    await waitFor(() => expect(marked()).toEqual(["Bài một"]));

    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="d"
        initialCompletedIds={[]}
      />,
    );
    // Course D's chapter is not the open path's, so it renders closed.
    act(() => screen.getByRole("button", { name: /Chương 1/ }).click());
    expect(marked()).toEqual([]);
  });

  it("reads the marks when mounted with refetchOnMount (the mobile menu opening), and not without it", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [11, 12] });
    const { unmount } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[11]}
      />,
    );
    expect(getCourseProgress).not.toHaveBeenCalled();
    unmount();

    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[11]}
        refetchOnMount
      />,
    );
    await waitFor(() => expect(marked()).toEqual(["Bài một", "Bài hai"]));
    expect(getCourseProgress).toHaveBeenCalledTimes(1);
  });

  it("applies only the latest answer when an older one arrives after it", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    expect(resolvers).toHaveLength(2);
    await act(async () => resolvers[1]({ completedLessonIds: [11, 12] }));
    await act(async () => resolvers[0]({ completedLessonIds: [] }));
    expect(marked()).toEqual(["Bài một", "Bài hai"]);
  });

  it("keeps its marks when a refetch fails", async () => {
    getCourseProgress.mockResolvedValue({ error: "Không thể tải tiến độ." });
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[11]}
      />,
    );
    await act(async () =>
      announceProgressSaved({ courseSlug: "c", lessonId: 11 }),
    );
    expect(marked()).toEqual(["Bài một"]);
  });
});
