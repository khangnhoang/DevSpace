"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BookCheck, Loader2 } from "lucide-react";
import { completeLesson } from "@/app/action/progress";
import { announceProgressSaved } from "@/lib/progress-events";
import { toast } from "sonner";
import confetti from "canvas-confetti";

interface Props {
  lessonId: number;
  nextLessonSlug: string | null;
  courseSlug: string;
  currentLessonSlug: string;
}

export default function CompleteLessonBtn({
  lessonId,
  nextLessonSlug,
  courseSlug,
  currentLessonSlug,
}: Props) {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  // A second press before the state update lands is ignored; the server is repeat-safe anyway. After an answer that
  // leaves the page the lock is kept until it does: the finish page opens 1.5 s later, and a press in between would
  // save again and repeat the toast and the confetti.
  const inFlight = useRef(false);

  const fireConfetti = () => {
    const duration = 3 * 1000;
    const animationEnd = Date.now() + duration;
    const defaults = { startVelocity: 30, spread: 360, ticks: 60, zIndex: 0 };

    const randomInRange = (min: number, max: number) =>
      Math.random() * (max - min) + min;

    const interval: ReturnType<typeof setInterval> = setInterval(function () {
      const timeLeft = animationEnd - Date.now();

      if (timeLeft <= 0) {
        return clearInterval(interval);
      }

      const particleCount = 50 * (timeLeft / duration);
      confetti({
        ...defaults,
        particleCount,
        origin: { x: randomInRange(0.1, 0.3), y: Math.random() - 0.2 },
      });
      confetti({
        ...defaults,
        particleCount,
        origin: { x: randomInRange(0.7, 0.9), y: Math.random() - 0.2 },
      });
    }, 250);
  };

  // courseSlug is the page's route param, which Next passes already encoded; the lesson slugs are stored text, raw,
  // so they are encoded here (a `#` or `?` would otherwise turn the push into a hash or query change on this page,
  // which the lock below would leave disabled).
  const coursePath = `/learn/${courseSlug}`;

  const handleFinishLesson = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsLoading(true);
    let leaving = false;

    try {
      // The user is the session's: the server action forwards to the API, which checks access to the lesson's course.
      const result = await completeLesson(lessonId);

      if ("error" in result) {
        toast.error("Có lỗi khi lưu tiến độ");
        return;
      }

      if (result.hasExercise) {
        toast.info("Bạn cần hoàn thành bài tập trước!");
        // Redirect sang trang làm bài tập (Quiz)
        // Giả sử đường dẫn quiz của bạn là /learn/[course]/[lesson]/quiz
        // Bạn thay đường dẫn bên dưới cho đúng với router của bạn nhé
        leaving = true;
        router.push(
          `${coursePath}/${encodeURIComponent(currentLessonSlug)}/quiz`,
        );
        return; // Dừng lại, không chạy logic bên dưới
      }

      if (result.saved) {
        leaving = true;
        announceProgressSaved({ courseSlug, lessonId });
        toast.success("Đã hoàn thành bài học!");
        router.refresh();
        if (nextLessonSlug) {
          router.push(`${coursePath}/${encodeURIComponent(nextLessonSlug)}`);
        } else {
          fireConfetti();
          setTimeout(() => {
            router.push(`${coursePath}/finish`);
          }, 1500);
        }
      }
    } catch (error) {
      console.error(error);
      toast.error("Lỗi hệ thống");
    } finally {
      if (!leaving) {
        inFlight.current = false;
        setIsLoading(false);
      }
    }
  };

  return (
    <button
      onClick={handleFinishLesson}
      disabled={isLoading}
      aria-busy={isLoading}
      className="cursor-pointer text-left border border-gray-300 text-black rounded-md p-4 enabled:hover:bg-blue-500 enabled:hover:text-white enabled:hover:border-blue-500 disabled:cursor-default disabled:opacity-60 flex items-center gap-2 transition-colors justify-center min-w-[140px]"
    >
      {isLoading ? (
        <Loader2 className="animate-spin" size={26} />
      ) : (
        <>
          <div>
            <div className="text-xs opacity-60">Hoàn thành</div>
            <div className="font-semibold">Đến bài sau</div>
          </div>
          <BookCheck size={26} />
        </>
      )}
    </button>
  );
}
