import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CompleteLessonBtn from "@/app/components/CompleteLessonButton";

// Only modules outside the component are replaced (the progress action, the progress announcement, router, toast,
// confetti); the component's own handler runs for real.
const { completeLesson, announceProgressSaved, refresh, push, toast } =
  vi.hoisted(() => ({
    completeLesson: vi.fn(),
    announceProgressSaved: vi.fn(),
    refresh: vi.fn(),
    push: vi.fn(),
    toast: Object.assign(vi.fn(), {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    }),
  }));

vi.mock("@/app/action/progress", () => ({ completeLesson }));
vi.mock("@/lib/progress-events", () => ({ announceProgressSaved }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push }),
}));
vi.mock("sonner", () => ({ toast }));
const { confetti } = vi.hoisted(() => ({ confetti: vi.fn() }));
vi.mock("canvas-confetti", () => ({ default: confetti }));

beforeEach(() => {
  vi.clearAllMocks();
});

const renderButton = (nextLessonSlug: string | null = "next") =>
  render(
    <CompleteLessonBtn
      lessonId={7}
      nextLessonSlug={nextLessonSlug}
      courseSlug="c"
      currentLessonSlug="this"
    />,
  );
const press = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: /Hoàn thành/ }));

describe("CompleteLessonBtn (TM-U13 AC3, AC9)", () => {
  it("a saved completion announces it and moves to the next lesson", async () => {
    const user = userEvent.setup();
    completeLesson.mockResolvedValue({ saved: true, hasExercise: false });
    renderButton();
    await press(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/learn/c/next"));
    expect(completeLesson).toHaveBeenCalledWith(7);
    expect(announceProgressSaved).toHaveBeenCalledWith({
      courseSlug: "c",
      lessonId: 7,
    });
    expect(toast.success).toHaveBeenCalledWith("Đã hoàn thành bài học!");
  });

  it("a lesson with exercises saves nothing and opens its quiz", async () => {
    const user = userEvent.setup();
    completeLesson.mockResolvedValue({ saved: false, hasExercise: true });
    renderButton();
    await press(user);
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/learn/c/this/quiz"),
    );
    expect(toast.info).toHaveBeenCalledWith(
      "Bạn cần hoàn thành bài tập trước!",
    );
    expect(announceProgressSaved).not.toHaveBeenCalled();
  });

  it("a failed save shows the error toast, stays on the page and can be pressed again", async () => {
    const user = userEvent.setup();
    completeLesson.mockResolvedValueOnce({ error: "Không thể lưu tiến độ." });
    renderButton();
    await press(user);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Có lỗi khi lưu tiến độ"),
    );
    expect(push).not.toHaveBeenCalled();
    expect(announceProgressSaved).not.toHaveBeenCalled();
    completeLesson.mockResolvedValueOnce({ saved: true, hasExercise: false });
    await press(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/learn/c/next"));
  });

  it("a second press while the first is pending sends nothing", async () => {
    let release: (value: unknown) => void = () => {};
    completeLesson.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    renderButton();
    const button = screen.getByRole("button");
    button.click();
    button.click();
    expect(completeLesson).toHaveBeenCalledTimes(1);
    release({ saved: true, hasExercise: false });
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it("[BUG-01] on the last lesson, presses before the finish page opens save once, toast once and fire confetti once", async () => {
    vi.useFakeTimers();
    try {
      completeLesson.mockResolvedValue({ saved: true, hasExercise: false });
      renderButton(null);
      const button = screen.getByRole("button");
      await act(async () => button.click());
      expect(completeLesson).toHaveBeenCalledTimes(1);
      // Still on the page for 1.5 s: more presses change nothing.
      for (let i = 0; i < 3; i += 1) await act(async () => button.click());
      expect(button).toBeDisabled();
      expect(push).not.toHaveBeenCalled();
      // One burst calls confetti twice per 250 ms tick, 6 ticks in the 1.5 s before the finish page: 12 calls, where none
      // means no burst and 24 or more a second one.
      await act(async () => vi.advanceTimersByTime(1500));
      expect(completeLesson).toHaveBeenCalledTimes(1);
      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith("/learn/c/finish");
      expect(confetti).toHaveBeenCalledTimes(2 * (1500 / 250));
    } finally {
      vi.useRealTimers();
    }
  });

  it("[BUG-01] a saved completion keeps the button locked until the next lesson opens", async () => {
    completeLesson.mockResolvedValue({ saved: true, hasExercise: false });
    renderButton();
    const button = screen.getByRole("button");
    await act(async () => button.click());
    await act(async () => button.click());
    expect(button).toBeDisabled();
    expect(completeLesson).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("[BUG-01] a lesson with exercises keeps the button locked until its quiz opens", async () => {
    completeLesson.mockResolvedValue({ saved: false, hasExercise: true });
    renderButton();
    const button = screen.getByRole("button");
    await act(async () => button.click());
    await act(async () => button.click());
    expect(completeLesson).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it("a thrown save shows the system error and can be pressed again", async () => {
    completeLesson.mockRejectedValueOnce(new Error("network"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderButton(null);
    const button = screen.getByRole("button");
    await act(async () => button.click());
    expect(toast.error).toHaveBeenCalledWith("Lỗi hệ thống");
    expect(button).toBeEnabled();
    completeLesson.mockResolvedValueOnce({ saved: true, hasExercise: false });
    await act(async () => button.click());
    expect(completeLesson).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["intro#practice", "/learn/c/intro%23practice"],
    ["a b?x=1", "/learn/c/a%20b%3Fx%3D1"],
  ])(
    "[R13a] a next lesson slug %s is pushed encoded, as %s",
    async (slug, path) => {
      completeLesson.mockResolvedValue({ saved: true, hasExercise: false });
      renderButton(slug);
      await act(async () => screen.getByRole("button").click());
      expect(push).toHaveBeenCalledWith(path);
    },
  );

  it("[R14] the quiz path keeps the already-encoded course param and encodes the stored lesson slug", async () => {
    completeLesson.mockResolvedValue({ saved: false, hasExercise: true });
    render(
      <CompleteLessonBtn
        lessonId={7}
        nextLessonSlug={null}
        courseSlug="c%20d"
        currentLessonSlug="intro#practice"
      />,
    );
    await act(async () => screen.getByRole("button").click());
    expect(push).toHaveBeenCalledWith("/learn/c%20d/intro%23practice/quiz");
  });

  it("[BUG-02] marks the button busy while a save is pending, and not busy again after a failure", async () => {
    let release: (value: unknown) => void = () => {};
    completeLesson.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    renderButton();
    const button = screen.getByRole("button");
    expect(button).toHaveAttribute("aria-busy", "false");
    await act(async () => button.click());
    expect(button).toHaveAttribute("aria-busy", "true");
    await act(async () => release({ error: "Không thể lưu tiến độ." }));
    expect(button).toHaveAttribute("aria-busy", "false");
  });
});
