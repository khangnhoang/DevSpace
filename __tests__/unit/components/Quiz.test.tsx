import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Quiz, { type QuizQuestion } from "@/app/components/Quiz";

// Only modules outside the component are replaced (the grading action, the progress announcement, router, toast). The
// API's grading has its own rows in __tests__/api/quiz.test.ts; here each answer of the action is given, and the rows
// check what the component does with it. The fake router's refresh brings nothing by itself: a row that needs new
// questions rerenders with them, as Next does.
const { submitQuizAnswer, announceProgressSaved, refresh, push, toast } =
  vi.hoisted(() => ({
    submitQuizAnswer: vi.fn(),
    announceProgressSaved: vi.fn(),
    refresh: vi.fn(),
    push: vi.fn(),
    toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  }));

vi.mock("@/app/action/progress", () => ({ submitQuizAnswer }));
vi.mock("@/lib/progress-events", () => ({ announceProgressSaved }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push }),
}));
vi.mock("sonner", () => ({ toast }));

const question = (id: number, solved = false): QuizQuestion => ({
  id,
  question: `Câu hỏi ${id}?`,
  options: ["a", "b", "c", "d"].map((letter) => `Đáp án ${id}${letter}`),
  solved,
});

type Props = Partial<Parameters<typeof Quiz>[0]>;

const quiz = (props: Props) => (
  <Quiz
    questions={[question(1), question(2)]}
    completed={false}
    lessonId={5}
    courseSlug="c"
    nextLessonPath="/learn/c/next"
    {...props}
  />
);

const RIGHT = { correct: true, completed: false };
const WRONG = { correct: false, completed: false };
const DONE = { correct: true, completed: true };

const button = (name: string) => screen.getByRole("button", { name });
const shown = (id: number, position: string) => {
  expect(screen.getByText(`Câu hỏi ${id}?`)).toBeInTheDocument();
  expect(screen.getByText(position)).toBeInTheDocument();
};

// Picks option b of a question and sends it; the action's next answer decides what follows.
async function answer(
  user: ReturnType<typeof userEvent.setup>,
  id: number,
  result: unknown,
) {
  submitQuizAnswer.mockResolvedValueOnce(result);
  await user.click(screen.getByText(`Đáp án ${id}b`));
  await user.click(button("Kiểm tra"));
}

beforeEach(() => {
  submitQuizAnswer.mockReset();
  announceProgressSaved.mockReset();
  toast.mockReset();
  toast.error.mockReset();
  toast.success.mockReset();
  refresh.mockReset();
  push.mockReset();
});

describe("position in an unfinished quiz (TM-U15 AC5)", () => {
  it("opens at the first unsolved question, and the next button skips a solved one", async () => {
    const user = userEvent.setup();
    render(
      quiz({
        questions: [
          question(1, true),
          question(2),
          question(3, true),
          question(4),
        ],
      }),
    );
    shown(2, "Câu 2 / 4");

    await answer(user, 2, RIGHT);
    expect(submitQuizAnswer).toHaveBeenCalledWith(2, "b");
    await user.click(button("Câu tiếp theo"));
    shown(4, "Câu 4 / 4");
    expect(announceProgressSaved).not.toHaveBeenCalled();
  });

  it("with every question solved but no completion, opens the last question, and a right answer completes the lesson", async () => {
    const user = userEvent.setup();
    render(quiz({ questions: [question(1, true), question(2, true)] }));
    shown(2, "Câu 2 / 2");

    await answer(user, 2, DONE);
    await user.click(button("Hoàn thành bài học"));
    expect(screen.getByText("Xuất sắc!")).toBeInTheDocument();
    expect(announceProgressSaved).toHaveBeenCalledTimes(1);
  });

  it("keeps the question and the choice when the page renders again without being asked to", async () => {
    const user = userEvent.setup();
    const { rerender } = render(quiz({}));
    await answer(user, 1, RIGHT);
    await user.click(button("Câu tiếp theo"));
    await user.click(screen.getByText("Đáp án 2b"));

    rerender(quiz({ questions: [question(1, true), question(2)] }));
    shown(2, "Câu 2 / 2");
    expect(button("Kiểm tra")).toBeEnabled();
  });
});

describe("the page behind the quiz after an answer (TM-U15 AC5)", () => {
  it("a right answer refreshes it once without holding the learner, and a wrong one does not", async () => {
    const user = userEvent.setup();
    // The refresh never ends in this row.
    refresh.mockReturnValue(new Promise(() => {}));
    const { rerender } = render(quiz({}));
    await answer(user, 1, WRONG);
    expect(refresh).not.toHaveBeenCalled();
    await user.click(button("Làm lại"));

    await answer(user, 1, RIGHT);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(button("Câu tiếp theo")).toBeEnabled();
    // Its render arrives while the feedback is on screen.
    rerender(quiz({ questions: [question(1, true), question(2)] }));
    shown(1, "Câu 1 / 2");
    await user.click(button("Câu tiếp theo"));
    shown(2, "Câu 2 / 2");
    await user.click(screen.getByText("Đáp án 2b"));
    expect(button("Kiểm tra")).toBeEnabled();
  });
});

describe("feedback of an answer (TM-U15 AC8)", () => {
  it("a wrong answer says so and offers another try, and the right one then offers the next question", async () => {
    const user = userEvent.setup();
    render(quiz({}));

    await answer(user, 1, WRONG);
    expect(toast.error).toHaveBeenCalledWith("Sai rồi, thử lại nhé");
    expect(
      screen.queryByRole("button", { name: "Câu tiếp theo" }),
    ).not.toBeInTheDocument();
    await user.click(button("Làm lại"));
    expect(button("Kiểm tra")).toBeDisabled();

    await answer(user, 1, RIGHT);
    expect(toast.success).toHaveBeenCalledWith("Chính xác!");
    expect(button("Câu tiếp theo")).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Hoàn thành bài học" }),
    ).not.toBeInTheDocument();
  });

  it("the last right answer announces the completion once, and the finish button shows the screen and moves on after 1.5 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(quiz({ questions: [question(1)] }));
      await answer(user, 1, DONE);
      // The sidebar is told as soon as the completion exists, not when the learner presses the button.
      expect(announceProgressSaved).toHaveBeenCalledWith({
        courseSlug: "c",
        lessonId: 5,
      });

      expect(refresh).toHaveBeenCalledTimes(1);

      await user.click(button("Hoàn thành bài học"));
      expect(screen.getByText("Xuất sắc!")).toBeInTheDocument();
      expect(
        screen.getByText("Đang chuyển sang bài tiếp theo..."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      // The last right answer refreshed the page already.
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(push).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1500);
      expect(push).toHaveBeenCalledWith("/learn/c/next");
      expect(announceProgressSaved).toHaveBeenCalledTimes(1);
      expect(submitQuizAnswer).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("omits the next-lesson note on the last lesson", async () => {
    const user = userEvent.setup();
    render(quiz({ questions: [question(1)], nextLessonPath: null }));
    await answer(user, 1, DONE);
    await user.click(button("Hoàn thành bài học"));
    expect(screen.getByText("Xuất sắc!")).toBeInTheDocument();
    expect(
      screen.queryByText("Đang chuyển sang bài tiếp theo..."),
    ).not.toBeInTheDocument();
  });
});

describe("the quiz of a completed lesson (TM-U15 AC6)", () => {
  // Completions from before TM-U15 have no solved question.
  it.each([
    ["with its questions solved", true],
    ["with no stored answer", false],
  ])(
    "%s shows the completed state with the next lesson and a redo",
    (_name, solved) => {
      render(
        quiz({
          questions: [question(1, solved), question(2, solved)],
          completed: true,
        }),
      );
      expect(screen.getByText("Xuất sắc!")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Bài tiếp theo" }),
      ).toHaveAttribute("href", "/learn/c/next");
      expect(button("Làm lại")).toBeEnabled();
      expect(
        screen.queryByText("Đang chuyển sang bài tiếp theo..."),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Câu hỏi 1?")).not.toBeInTheDocument();
    },
  );

  it("has no next-lesson link on the last lesson", () => {
    render(quiz({ completed: true, nextLessonPath: null }));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(button("Làm lại")).toBeEnabled();
  });

  it("a redo starts at question 1, sends every answer, finishes only after the last question and announces nothing again", async () => {
    const user = userEvent.setup();
    render(
      quiz({
        questions: [question(1, true), question(2, true)],
        completed: true,
      }),
    );
    await user.click(button("Làm lại"));
    shown(1, "Câu 1 / 2");

    // The completion exists all along, so the API reports it with every answer.
    await answer(user, 1, { correct: false, completed: true });
    await user.click(button("Làm lại"));
    await answer(user, 1, DONE);
    expect(
      screen.queryByRole("button", { name: "Hoàn thành bài học" }),
    ).not.toBeInTheDocument();
    await user.click(button("Câu tiếp theo"));
    shown(2, "Câu 2 / 2");
    await answer(user, 2, DONE);
    await user.click(button("Hoàn thành bài học"));

    expect(screen.getByText("Xuất sắc!")).toBeInTheDocument();
    expect(submitQuizAnswer.mock.calls).toEqual([
      [1, "b"],
      [1, "b"],
      [2, "b"],
    ]);
    expect(announceProgressSaved).not.toHaveBeenCalled();
  });
});

describe("an answer that was not graded (TM-U15 AC7)", () => {
  it.each([
    [
      "an error result",
      () =>
        submitQuizAnswer.mockResolvedValueOnce({
          error: "Không thể chấm câu trả lời. Vui lòng thử lại.",
        }),
    ],
    [
      "a rejected call",
      () => submitQuizAnswer.mockRejectedValueOnce(new Error("network")),
    ],
  ])(
    "%s shows the error, keeps the question and the choice, says neither right nor wrong, and a second press sends it again",
    async (_name, fail) => {
      const user = userEvent.setup();
      render(quiz({}));
      fail();
      await user.click(screen.getByText("Đáp án 1b"));
      await user.click(button("Kiểm tra"));

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Không thể chấm câu trả lời. Vui lòng thử lại.",
        ),
      );
      shown(1, "Câu 1 / 2");
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalledWith("Sai rồi, thử lại nhé");
      expect(
        screen.queryByRole("button", { name: /Làm lại|Câu tiếp theo/ }),
      ).not.toBeInTheDocument();
      expect(refresh).not.toHaveBeenCalled();

      submitQuizAnswer.mockResolvedValueOnce(RIGHT);
      await user.click(button("Kiểm tra"));
      expect(submitQuizAnswer.mock.calls).toEqual([
        [1, "b"],
        [1, "b"],
      ]);
      expect(button("Câu tiếp theo")).toBeEnabled();
    },
  );

  it("while an answer is pending the button says so, a second press sends nothing and the choice cannot change", async () => {
    const user = userEvent.setup();
    let release: (value: unknown) => void = () => {};
    submitQuizAnswer.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    render(quiz({}));
    await user.click(screen.getByText("Đáp án 1b"));
    const check = button("Kiểm tra");
    // Two presses in one task: the second comes before React can disable the button.
    check.click();
    check.click();

    expect(
      await screen.findByRole("button", { name: "Đang kiểm tra..." }),
    ).toBeDisabled();
    await user.click(screen.getByText("Đáp án 1c"));
    expect(submitQuizAnswer).toHaveBeenCalledTimes(1);

    release({ error: "x" });
    expect(
      await screen.findByRole("button", { name: "Kiểm tra" }),
    ).toBeEnabled();
    submitQuizAnswer.mockResolvedValueOnce(RIGHT);
    await user.click(button("Kiểm tra"));
    expect(submitQuizAnswer).toHaveBeenLastCalledWith(1, "b");
  });
});

describe("questions changed by an admin meanwhile (TM-U15 AC7, G2)", () => {
  it("a question that no longer exists refreshes the quiz, which then opens the first unsolved question that is left", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      quiz({ questions: [question(1), question(2), question(3)] }),
    );
    await answer(user, 1, RIGHT);
    await user.click(button("Câu tiếp theo"));
    refresh.mockClear();
    await answer(user, 2, { missing: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();

    rerender(quiz({ questions: [question(1, true), question(3)] }));
    shown(3, "Câu 2 / 2");
    expect(button("Kiểm tra")).toBeDisabled();
    await answer(user, 3, DONE);
    expect(submitQuizAnswer).toHaveBeenLastCalledWith(3, "b");
    expect(button("Hoàn thành bài học")).toBeEnabled();
  });

  it("while the questions reload the button says so, and a render from the refresh of an earlier answer does not end the wait", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      quiz({ questions: [question(1), question(2), question(3)] }),
    );
    await answer(user, 1, RIGHT);
    await user.click(button("Câu tiếp theo"));
    let arrive: () => void = () => {};
    refresh.mockReturnValueOnce(
      new Promise<void>((resolve) => (arrive = resolve)),
    );
    await answer(user, 2, { missing: true });
    expect(button("Đang tải lại...")).toBeDisabled();

    // Rendered before the question was deleted.
    rerender(
      quiz({ questions: [question(1, true), question(2), question(3)] }),
    );
    expect(button("Đang tải lại...")).toBeDisabled();
    rerender(quiz({ questions: [question(1, true), question(3)] }));
    arrive();
    expect(await screen.findByText("Câu hỏi 3?")).toBeInTheDocument();
    shown(3, "Câu 2 / 2");
    expect(button("Kiểm tra")).toBeDisabled();
  });

  it("when the deleted question was the last unsolved one, the last question opens and completes the lesson", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      quiz({ questions: [question(1, true), question(2)] }),
    );
    await answer(user, 2, { missing: true });
    rerender(quiz({ questions: [question(1, true)] }));
    shown(1, "Câu 1 / 1");
    await answer(user, 1, DONE);
    expect(button("Hoàn thành bài học")).toBeEnabled();
  });

  it("when nothing is left to solve and the lesson is not completed, the quiz refreshes and opens the added question", async () => {
    const user = userEvent.setup();
    const { rerender } = render(quiz({ questions: [question(1)] }));
    await answer(user, 1, RIGHT);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Hoàn thành bài học" }),
    ).not.toBeInTheDocument();
    expect(announceProgressSaved).not.toHaveBeenCalled();

    rerender(quiz({ questions: [question(1, true), question(2)] }));
    shown(2, "Câu 2 / 2");
  });

  it("a redo goes on with the questions it has not asked yet", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      quiz({
        questions: [question(1, true), question(2, true), question(3, true)],
        completed: true,
      }),
    );
    await user.click(button("Làm lại"));
    await answer(user, 1, DONE);
    await user.click(button("Câu tiếp theo"));
    await answer(user, 2, { missing: true });

    rerender(
      quiz({
        questions: [question(1, true), question(3, true)],
        completed: true,
      }),
    );
    shown(3, "Câu 2 / 2");
    await answer(user, 3, DONE);
    expect(button("Hoàn thành bài học")).toBeEnabled();
  });
});
