import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Quiz, { type QuizQuestion } from "@/app/components/Quiz";

// Only modules outside the component are replaced (the progress action, the progress announcement, router, toast); the
// answer check and the component's own handlers run for real.
const { completeQuiz, announceProgressSaved, refresh, push, toast } =
  vi.hoisted(() => ({
    completeQuiz: vi.fn(),
    announceProgressSaved: vi.fn(),
    refresh: vi.fn(),
    push: vi.fn(),
    toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  }));

vi.mock("@/app/action/progress", () => ({ completeQuiz }));
vi.mock("@/lib/progress-events", () => ({ announceProgressSaved }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push, back: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast }));

const questions: QuizQuestion[] = [
  {
    id: 1,
    question: "Thẻ nào tạo tiêu đề?",
    options: ["h1", "p"],
    correctAnswer: "a",
  },
  {
    id: 2,
    question: "Thẻ nào tạo đoạn văn?",
    options: ["h1", "p"],
    correctAnswer: "b",
  },
];

beforeEach(() => {
  completeQuiz.mockReset().mockResolvedValue({ success: true });
  announceProgressSaved.mockReset();
  toast.error.mockReset();
  refresh.mockReset();
  push.mockReset();
});

async function answerCorrectly(
  user: ReturnType<typeof userEvent.setup>,
  question: string,
  option: string,
  next: string,
) {
  expect(screen.getByText(question)).toBeInTheDocument();
  await user.click(screen.getByText(option));
  await user.click(screen.getByRole("button", { name: "Kiểm tra" }));
  await user.click(screen.getByRole("button", { name: next }));
}

describe("Quiz completion", () => {
  it("shows the completion screen with the next-lesson note after the last correct answer", async () => {
    const user = userEvent.setup();
    render(
      <Quiz
        questions={questions}
        lessonId={5}
        courseSlug="c"
        nextLessonPath="/learn/c/next"
      />,
    );

    await answerCorrectly(user, "Thẻ nào tạo tiêu đề?", "h1", "Câu tiếp theo");
    expect(screen.queryByText("Xuất sắc!")).not.toBeInTheDocument();
    await answerCorrectly(
      user,
      "Thẻ nào tạo đoạn văn?",
      "p",
      "Hoàn thành bài học",
    );

    expect(await screen.findByText("Xuất sắc!")).toBeInTheDocument();
    expect(
      screen.getByText("Đang chuyển sang bài tiếp theo..."),
    ).toBeInTheDocument();
    // The answer controls are gone, so the last step cannot be submitted a second time.
    expect(
      screen.queryByRole("button", { name: "Hoàn thành bài học" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Kiểm tra" }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(completeQuiz).toHaveBeenCalledTimes(1));
    expect(completeQuiz).toHaveBeenCalledWith(5);
    expect(announceProgressSaved).toHaveBeenCalledWith({
      courseSlug: "c",
      lessonId: 5,
    });
  });

  it("omits the next-lesson note on the last lesson", async () => {
    const user = userEvent.setup();
    render(
      <Quiz
        questions={[questions[0]]}
        lessonId={5}
        courseSlug="c"
        nextLessonPath={null}
      />,
    );

    await answerCorrectly(
      user,
      "Thẻ nào tạo tiêu đề?",
      "h1",
      "Hoàn thành bài học",
    );

    expect(await screen.findByText("Xuất sắc!")).toBeInTheDocument();
    expect(
      screen.queryByText("Đang chuyển sang bài tiếp theo..."),
    ).not.toBeInTheDocument();
  });
});

describe("a failed quiz completion (TM-U13 AC9)", () => {
  it("shows the error, keeps the last question and its button, does not navigate, and a second press saves", async () => {
    const user = userEvent.setup();
    completeQuiz.mockResolvedValueOnce({ error: "Không thể lưu tiến độ." });
    render(
      <Quiz
        questions={[questions[0]]}
        lessonId={5}
        courseSlug="c"
        nextLessonPath="/learn/c/next"
      />,
    );
    await answerCorrectly(
      user,
      "Thẻ nào tạo tiêu đề?",
      "h1",
      "Hoàn thành bài học",
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Có lỗi khi lưu tiến độ"),
    );
    expect(screen.queryByText("Xuất sắc!")).not.toBeInTheDocument();
    expect(screen.getByText("Thẻ nào tạo tiêu đề?")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(announceProgressSaved).not.toHaveBeenCalled();

    await user.click(
      await screen.findByRole("button", { name: "Hoàn thành bài học" }),
    );
    expect(await screen.findByText("Xuất sắc!")).toBeInTheDocument();
    expect(completeQuiz).toHaveBeenCalledTimes(2);
    expect(announceProgressSaved).toHaveBeenCalledWith({
      courseSlug: "c",
      lessonId: 5,
    });
  });

  it("a second press while the completion is pending sends nothing", async () => {
    const user = userEvent.setup();
    let release: (value: unknown) => void = () => {};
    completeQuiz.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    render(
      <Quiz
        questions={[questions[0]]}
        lessonId={5}
        courseSlug="c"
        nextLessonPath={null}
      />,
    );
    await answerCorrectly(
      user,
      "Thẻ nào tạo tiêu đề?",
      "h1",
      "Hoàn thành bài học",
    );
    const button = screen.getByRole("button", { name: "Hoàn thành bài học" });
    expect(button).toBeDisabled();
    button.click();
    expect(completeQuiz).toHaveBeenCalledTimes(1);
    release({ success: true });
    expect(await screen.findByText("Xuất sắc!")).toBeInTheDocument();
  });

  it("a rejected call is a failure: the error shows and the question stays", async () => {
    const user = userEvent.setup();
    completeQuiz.mockRejectedValueOnce(new Error("network"));
    render(
      <Quiz
        questions={[questions[0]]}
        lessonId={5}
        courseSlug="c"
        nextLessonPath={null}
      />,
    );
    await answerCorrectly(
      user,
      "Thẻ nào tạo tiêu đề?",
      "h1",
      "Hoàn thành bài học",
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Có lỗi khi lưu tiến độ"),
    );
    expect(screen.queryByText("Xuất sắc!")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Hoàn thành bài học" }),
    ).toBeEnabled();
  });
});
