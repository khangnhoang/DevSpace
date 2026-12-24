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
const path = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.value }));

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
  path.value = "/learn/c/one";
});

describe("SidebarContent marks (TM-U13 AC6, AC9)", () => {
  it("marks the completed lessons from the server's props with no data call", () => {
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11] }}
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
        initialProgress={{ completedIds: null }}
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
        initialProgress={{ completedIds: [11] }}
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
        initialProgress={{ completedIds: [] }}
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
        initialProgress={{ completedIds: [] }}
      />,
    );
    // Lesson 12 is filed under this course's chapter but belongs to another course (plan section 3).
    act(() => announceProgressSaved({ courseSlug: "other", lessonId: 12 }));
    await waitFor(() => expect(marked()).toEqual(["Bài hai"]));
    expect(getCourseProgress).toHaveBeenCalledWith("c");
  });

  it("[R1] an answer asked for before the server rendered new marks cannot hide a mark they carry", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    // A router.refresh() renders the layout again with marks newer than the pending answer.
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11, 12] }}
      />,
    );
    await act(async () => resolvers[0]({ completedLessonIds: [] }));
    expect(marked()).toEqual(["Bài một", "Bài hai"]);
  });

  it("[R7] replaces a refetch pending when new server marks arrive with exactly one new call, whose answer applies", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    // Another tab's completion starts a refetch; this tab's own router.refresh() then lands with its own completion.
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 12 }));
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11] }}
      />,
    );
    await waitFor(() => expect(getCourseProgress).toHaveBeenCalledTimes(2));
    // The first answer was asked before the new marks, so it does not apply even when it carries both.
    await act(async () => resolvers[0]({ completedLessonIds: [11, 12] }));
    expect(marked()).toEqual(["Bài một"]);
    await act(async () => resolvers[1]({ completedLessonIds: [11, 12] }));
    expect(marked()).toEqual(["Bài một", "Bài hai"]);
    expect(getCourseProgress).toHaveBeenCalledTimes(2);
  });

  it("makes no call when new server marks arrive with no refetch pending", async () => {
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11] }}
      />,
    );
    expect(marked()).toEqual(["Bài một"]);
    expect(getCourseProgress).not.toHaveBeenCalled();
  });

  it("a refetch replaces the server's marks: after an account switch the new learner's empty answer shows none", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [] });
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11] }}
      />,
    );
    expect(marked()).toEqual(["Bài một"]);
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(marked()).toEqual([]));
  });

  it("shows the refetched marks when the server read had failed", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [12] });
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: null }}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 12 }));
    await waitFor(() => expect(marked()).toEqual(["Bài hai"]));
  });

  it("[R8] drops the refetched marks when the layout's read then fails, and one read follows", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    await act(async () => resolvers[0]({ completedLessonIds: [11] }));
    expect(marked()).toEqual(["Bài một"]);

    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: null }}
      />,
    );
    expect(marked()).toEqual([]);
    // A refetch was asked under the previous snapshot, so one read follows the new one and restores the marks.
    await waitFor(() => expect(getCourseProgress).toHaveBeenCalledTimes(2));
    await act(async () => resolvers[1]({ completedLessonIds: [11] }));
    expect(marked()).toEqual(["Bài một"]);
  });

  it("drops the refetched marks again when a later layout read fails too", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: null }}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    await act(async () => resolvers[0]({ completedLessonIds: [11] }));
    expect(marked()).toEqual(["Bài một"]);

    // A second server render whose read failed again: the same value, a new snapshot.
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: null }}
      />,
    );
    expect(marked()).toEqual([]);
    await waitFor(() => expect(getCourseProgress).toHaveBeenCalledTimes(2));
    expect(marked()).toEqual([]);
  });

  it("[R9] a refetch that settled before older server marks arrive is followed by one read, whose answer applies", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    // A router.refresh() has read [11]; another tab's completion of 12 is refetched and answers first.
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 12 }));
    await act(async () => resolvers[0]({ completedLessonIds: [11, 12] }));
    expect(marked()).toEqual(["Bài một", "Bài hai"]);

    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11] }}
      />,
    );
    await waitFor(() => expect(getCourseProgress).toHaveBeenCalledTimes(2));
    await act(async () => resolvers[1]({ completedLessonIds: [11, 12] }));
    expect(marked()).toEqual(["Bài một", "Bài hai"]);
    expect(getCourseProgress).toHaveBeenCalledTimes(2);
  });

  it("[R10] a course change with the mobile list open starts exactly one read, for the new course", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
        refetchOnMount
      />,
    );
    await waitFor(() => expect(getCourseProgress).toHaveBeenCalledTimes(1));
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="d"
        initialProgress={{ completedIds: [] }}
        refetchOnMount
      />,
    );
    await waitFor(() => expect(getCourseProgress).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(getCourseProgress).toHaveBeenCalledTimes(2);
    expect(getCourseProgress).toHaveBeenLastCalledWith("d");
  });

  it("[R8] does not apply an answer that was pending when the layout's read failed", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: null }}
      />,
    );
    await act(async () => resolvers[0]({ completedLessonIds: [11] }));
    expect(marked()).toEqual([]);
  });

  it("[R8] does not carry one course's refetched marks into another course kept in the same instance", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    await act(async () => resolvers[0]({ completedLessonIds: [11] }));
    expect(marked()).toEqual(["Bài một"]);

    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="d"
        initialProgress={{ completedIds: [] }}
      />,
    );
    // Course D's chapter is not the open path's, so it renders closed.
    act(() => screen.getByRole("button", { name: /Chương 1/ }).click());
    expect(marked()).toEqual([]);
    // The read that follows is course D's, still unanswered here.
    await waitFor(() =>
      expect(getCourseProgress).toHaveBeenLastCalledWith("d"),
    );
    expect(marked()).toEqual([]);
  });

  it("asks one read for the new course when the course changes in the same instance with a refetch pending", async () => {
    const resolvers: ((value: unknown) => void)[] = [];
    getCourseProgress.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    const { rerender } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [] }}
      />,
    );
    act(() => announceProgressSaved({ courseSlug: "c", lessonId: 11 }));
    rerender(
      <SidebarContent
        chapters={chapters}
        courseSlug="d"
        initialProgress={{ completedIds: [] }}
      />,
    );
    await waitFor(() => expect(getCourseProgress).toHaveBeenCalledTimes(2));
    expect(getCourseProgress).toHaveBeenLastCalledWith("d");
  });

  it("reads the marks when mounted with refetchOnMount (the mobile menu opening), and not without it", async () => {
    getCourseProgress.mockResolvedValue({ completedLessonIds: [11, 12] });
    const { unmount } = render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11] }}
      />,
    );
    expect(getCourseProgress).not.toHaveBeenCalled();
    unmount();

    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialProgress={{ completedIds: [11] }}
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
        initialProgress={{ completedIds: [] }}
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
        initialProgress={{ completedIds: [11] }}
      />,
    );
    await act(async () =>
      announceProgressSaved({ courseSlug: "c", lessonId: 11 }),
    );
    expect(marked()).toEqual(["Bài một"]);
  });
});

it("links to and highlights a lesson whose stored slug needs encoding", () => {
  path.value = "/learn/c/one%0A/quiz";
  render(
    <SidebarContent
      chapters={
        [
          {
            id: 1,
            title: "Chương 1",
            lessons: [
              { id: 11, title: "Bài một", slug: "one\n", has_exercise: true },
            ],
          },
        ] as unknown as Chapter[]
      }
      courseSlug="c"
      initialProgress={{ completedIds: [] }}
    />,
  );
  expect(screen.getByText("Bài một").closest("a")).toHaveAttribute(
    "href",
    "/learn/c/one%0A",
  );
  const quiz = screen.getByText("Bài tập thực hành").closest("a")!;
  expect(quiz).toHaveAttribute("href", "/learn/c/one%0A/quiz");
  expect(quiz).toHaveClass("bg-purple-100");
});
