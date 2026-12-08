import { render, screen, waitFor } from "@testing-library/react";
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
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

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
});
