"use client";
import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { submitQuizAnswer } from "@/app/action/progress";
import { announceProgressSaved } from "@/lib/progress-events";
import { Check, ArrowRight, Loader2, X, RotateCcw } from "lucide-react";
import { toast } from "sonner";

// A question as the page may show it: never its answer, which only the API knows (TM-U15).
export type QuizQuestion = {
  id: number;
  question: string;
  options: string[];
  solved: boolean;
};

type Props = {
  questions: QuizQuestion[];
  completed: boolean;
  lessonId: number;
  courseSlug: string;
  nextLessonPath: string | null;
};

const LETTERS = ["a", "b", "c", "d"] as const;
type Letter = (typeof LETTERS)[number];

// One pass through the quiz. It keeps its own copy of the questions: the page renders again after each right answer and
// whenever Next decides to, and that must not move the learner off the question on screen.
type Run = {
  questions: QuizQuestion[];
  // What this pass no longer asks: the solved questions, or in a redo the ones answered right since it started.
  done: ReadonlySet<number>;
  index: number;
  redo: boolean;
  view: "question" | "completed" | "leaving";
};

// The first question that is not done, -1 when every one is. A pass always stands on it, so it is the next one too.
function firstOpen(questions: QuizQuestion[], done: ReadonlySet<number>) {
  return questions.findIndex((question) => !done.has(question.id));
}

// With every question solved and the lesson not completed (an admin deleted the last unsolved one), the last question
// opens, and a right answer to it completes the lesson.
function startRun(questions: QuizQuestion[], completed: boolean): Run {
  const done = new Set(questions.filter((q) => q.solved).map((q) => q.id));
  const next = firstOpen(questions, done);
  return {
    questions,
    done,
    index: next === -1 ? questions.length - 1 : next,
    redo: false,
    view: completed ? "completed" : "question",
  };
}

// The pass after the questions changed on the server. A redo goes on with the questions it has not asked yet.
function resumeRun(
  run: Run,
  questions: QuizQuestion[],
  completed: boolean,
): Run {
  if (!run.redo || !completed) return startRun(questions, completed);
  const next = firstOpen(questions, run.done);
  return next === -1
    ? { ...run, questions, view: "completed" }
    : { ...run, questions, index: next };
}

export default function Quiz({
  questions,
  completed,
  lessonId,
  courseSlug,
  nextLessonPath,
}: Props) {
  const router = useRouter();

  const [run, setRun] = useState(() => startRun(questions, completed));
  const [selectedOption, setSelectedOption] = useState<Letter | null>(null);
  const [result, setResult] = useState<{
    correct: boolean;
    completed: boolean;
  } | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  // State only disables the button at the next render; the ref stops a second press before that.
  const checking = useRef(false);
  const announced = useRef(completed);
  const [isRefreshing, startRefresh] = useTransition();
  // The questions on screen when a refresh was asked for. router.refresh() keeps this component's state, so the pass is
  // rebuilt once other questions arrive. It waits for that refresh to end: one asked for earlier may arrive before it,
  // with the questions as they were.
  const [refreshedFrom, setRefreshedFrom] = useState<QuizQuestion[] | null>(
    null,
  );
  if (refreshedFrom && !isRefreshing && questions !== refreshedFrom) {
    setRefreshedFrom(null);
    setRun(resumeRun(run, questions, completed));
    setSelectedOption(null);
    setResult(null);
  }

  const isBusy = isChecking || isRefreshing;
  const currentQuestion = run.questions[run.index];
  const correct = result?.correct ?? null;
  // The API decides the completion. A redo also has to reach its own last question.
  const isFinished =
    result?.correct === true &&
    result.completed &&
    (!run.redo || firstOpen(run.questions, run.done) === -1);

  // --- 1. LOGIC NÚT BẤM ---

  const refreshQuestions = () => {
    setRefreshedFrom(questions);
    startRefresh(() => router.refresh());
  };

  const showQuestion = (next: Run) => {
    setRun(next);
    setResult(null); // Ẩn bảng kết quả
    setSelectedOption(null); // Reset lựa chọn
  };

  const handleTryAgain = () => {
    setResult(null); // Ẩn bảng kết quả
    setSelectedOption(null); // Reset lựa chọn để user chọn lại
  };

  const handleRedo = () =>
    showQuestion({
      questions,
      done: new Set(),
      index: 0,
      redo: true,
      view: "question",
    });

  const handleNextQuestion = () => {
    if (isFinished) {
      // The completion was saved with the last right answer; this only shows it and moves on.
      setRun({ ...run, view: "leaving" });
      toast("Chúc mừng! Bạn đã hoàn thành tất cả bài tập 🎉");
      setTimeout(() => {
        router.push(nextLessonPath || "/");
      }, 1500);
      return;
    }
    const next = firstOpen(run.questions, run.done);
    // Nothing left here but no completion: a question was added since the page loaded.
    if (next === -1) refreshQuestions();
    else showQuestion({ ...run, index: next });
  };

  const handleSubmit = async () => {
    if (selectedOption === null) {
      toast("Vui lòng chọn đáp án trước khi gửi!");
      return;
    }
    if (checking.current) return;
    checking.current = true;
    // A refresh that brought nothing must not rebuild the pass while this answer is on its way.
    setRefreshedFrom(null);
    setIsChecking(true);
    let answer: Awaited<ReturnType<typeof submitQuizAnswer>>;
    try {
      answer = await submitQuizAnswer(currentQuestion.id, selectedOption);
    } catch {
      answer = { error: "Không thể chấm câu trả lời. Vui lòng thử lại." };
    } finally {
      checking.current = false;
      setIsChecking(false);
    }

    // A failure is neither right nor wrong: the question and the choice stay, so the learner can press again.
    if ("error" in answer) {
      toast.error(answer.error);
      return;
    }
    if ("missing" in answer) {
      toast("Câu hỏi này không còn nữa, đang tải lại bài tập...");
      refreshQuestions();
      return;
    }

    if (answer.completed && !announced.current) {
      announced.current = true;
      announceProgressSaved({ courseSlug, lessonId });
    }
    setResult(answer);
    if (!answer.correct) {
      toast.error("Sai rồi, thử lại nhé");
      return;
    }
    toast.success("Chính xác!");
    const done = new Set(run.done).add(currentQuestion.id);
    setRun({ ...run, done });
    if (!answer.completed && firstOpen(run.questions, done) === -1) {
      refreshQuestions();
      return;
    }
    // Back and forward show the page Next cached, whatever its age. A refresh replaces it, so a learner who leaves now
    // and comes back resumes after this answer. Nothing on screen waits for it.
    router.refresh();
  };

  if (run.view !== "question") {
    return (
      <div className="p-8 bg-green-50 border border-green-200 rounded-xl text-center animate-in fade-in zoom-in">
        <div className="flex justify-center mb-4">
          <div className="bg-green-100 p-4 rounded-full">
            <Check size={48} className="text-green-600" />
          </div>
        </div>
        <h2 className="text-2xl font-bold text-green-800 mb-2">Xuất sắc!</h2>
        <p className="text-green-700">
          Bạn đã hoàn thành bài tập của bài học này.
        </p>
        {run.view === "leaving" && nextLessonPath && (
          <p className="text-sm text-green-600 mt-2">
            Đang chuyển sang bài tiếp theo...
          </p>
        )}
        {run.view === "completed" && (
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              onClick={handleRedo}
              className="flex items-center gap-2 px-6 py-2.5 rounded-lg font-semibold text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 transition-all cursor-pointer"
            >
              <RotateCcw size={18} />
              Làm lại
            </button>
            {nextLessonPath && (
              <Link
                href={nextLessonPath}
                className="flex items-center gap-2 px-6 py-2.5 rounded-lg font-semibold text-white bg-green-700 hover:bg-green-800 shadow-md transition-all"
              >
                Bài tiếp theo
                <ArrowRight size={18} />
              </Link>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!currentQuestion) return null;

  return (
    <div className="mt-12 pt-8 border-t border-gray-200">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-gray-900">Bài tập thực hành</h2>
        <span className="text-sm font-medium px-3 py-1 bg-gray-100 rounded-full text-gray-600">
          Câu {run.index + 1} / {run.questions.length}
        </span>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
        {/* Câu hỏi */}
        <div className="p-6 bg-gray-50 border-b border-gray-200">
          <p className="text-lg font-medium text-gray-800 leading-relaxed">
            {currentQuestion.question}
          </p>
        </div>

        {/* Các lựa chọn */}
        <div className="p-6 flex flex-col gap-3">
          {currentQuestion.options.map((opt, i) => {
            const value = LETTERS[i];
            const isSelected = selectedOption === value;

            // Logic màu sắc:
            // - Mặc định: xám/trắng
            // - Đang chọn: xanh dương
            // - Đã nộp + Đúng: xanh lá
            // - Đã nộp + Sai + Đang chọn: đỏ
            let containerClass =
              "border-gray-200 hover:bg-gray-50 hover:border-gray-300";
            if (isSelected)
              containerClass =
                "border-blue-500 bg-blue-50 text-blue-700 ring-1 ring-blue-500";

            if (correct === true && isSelected)
              containerClass =
                "border-green-500 bg-green-50 text-green-700 ring-1 ring-green-500";
            if (correct === false && isSelected)
              containerClass =
                "border-red-500 bg-red-50 text-red-700 ring-1 ring-red-500";

            return (
              <div
                key={i}
                onClick={() =>
                  correct === null && !isBusy && setSelectedOption(value)
                }
                className={`
                  relative flex items-center p-4 border rounded-lg cursor-pointer transition-all duration-200
                  ${containerClass}
                  ${correct !== null ? "cursor-default" : ""}
                `}
              >
                <div
                  className={`
                  w-6 h-6 rounded-full border flex items-center justify-center mr-4 text-xs font-bold
                  ${
                    isSelected
                      ? correct === true
                        ? "bg-green-500 border-green-500 text-white"
                        : correct === false
                          ? "bg-red-500 border-red-500 text-white"
                          : "bg-blue-500 border-blue-500 text-white"
                      : "border-gray-300 text-gray-500 bg-white"
                  }
                `}
                >
                  {["A", "B", "C", "D"][i]}
                </div>
                <span className="flex-1 text-black">{opt}</span>

                {/* Icon kết quả */}
                {isSelected && correct === true && (
                  <Check size={20} className="text-green-600" />
                )}
                {isSelected && correct === false && (
                  <X size={20} className="text-red-600" />
                )}
              </div>
            );
          })}
        </div>

        {/* Footer buttons */}
        <div className="p-4 bg-gray-50 border-t border-gray-200 flex justify-end gap-3">
          {correct === null ? (
            <button
              onClick={handleSubmit}
              disabled={!selectedOption || isBusy}
              className={`flex items-center gap-2 px-6 py-2.5 rounded-lg font-semibold transition-all ${
                isBusy
                  ? "bg-blue-600 text-white opacity-60"
                  : selectedOption
                    ? "bg-blue-600 text-white hover:bg-blue-700 shadow-md hover:shadow-lg transform hover:-translate-y-0.5"
                    : "bg-gray-200 text-gray-400 cursor-not-allowed"
              } ${!selectedOption || isBusy ? "" : "cursor-pointer"}`}
            >
              {isBusy && (
                <Loader2
                  size={18}
                  className="animate-spin motion-reduce:animate-none"
                />
              )}
              {isRefreshing
                ? "Đang tải lại..."
                : isChecking
                  ? "Đang kiểm tra..."
                  : "Kiểm tra"}
            </button>
          ) : (
            <>
              {!correct && (
                <button
                  onClick={handleTryAgain}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-lg font-semibold text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 transition-all"
                >
                  <RotateCcw size={18} />
                  Làm lại
                </button>
              )}

              {correct && (
                <button
                  onClick={handleNextQuestion}
                  disabled={isRefreshing}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-lg font-semibold text-white bg-green-600 enabled:hover:bg-green-700 disabled:cursor-default disabled:opacity-60 shadow-md transition-all animate-in fade-in slide-in-from-right-2"
                >
                  {isFinished ? "Hoàn thành bài học" : "Câu tiếp theo"}
                  <ArrowRight size={18} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
