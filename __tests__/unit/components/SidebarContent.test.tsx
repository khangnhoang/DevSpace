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
      () => announceProgressSaved("c"),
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

  it("ignores a completion announced for another course", () => {
    render(
      <SidebarContent
        chapters={chapters}
        courseSlug="c"
        initialCompletedIds={[]}
      />,
    );
    act(() => announceProgressSaved("other"));
    expect(getCourseProgress).not.toHaveBeenCalled();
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
    act(() => announceProgressSaved("c"));
    act(() => announceProgressSaved("c"));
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
    await act(async () => announceProgressSaved("c"));
    expect(marked()).toEqual(["Bài một"]);
  });
});
