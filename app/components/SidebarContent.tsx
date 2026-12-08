"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { type Chapter } from "@/lib/supabase";
import { getCourseProgress } from "@/app/action/progress";
import { listenProgressSaved } from "@/lib/progress-events";
import { ChevronDown, ChevronRight, Check, FileQuestion } from "lucide-react";

type SidebarContentProps = {
  chapters: Chapter[];
  courseSlug: string;
  // The caller's completed lessons from the layout's server read; null when that read failed, so the outline renders
  // without marks (TM-U13 AC9).
  initialCompletedIds: number[] | null;
  // Reads the marks once when mounted: the mobile sidebar mounts only while its menu is open, after completions it
  // could not hear, so the layout's marks may be stale by then (TM-U13 AC6). The desktop one renders with the page.
  refetchOnMount?: boolean;
  onLinkClick?: () => void;
};

export default function SidebarContent({
  chapters,
  courseSlug,
  initialCompletedIds,
  refetchOnMount = false,
  onLinkClick,
}: SidebarContentProps) {
  const pathName = usePathname();

  // The marks are the server's render plus the latest refetch answer. A learner's progress only grows (no flow deletes a
  // progress row), so the union is safe: an older answer cannot hide a mark the props carry, and a newer answer is not
  // dropped when the layout renders new props (a router.refresh()) while it is in flight.
  const [fetchedIds, setFetchedIds] = useState<number[] | null>(null);
  // A refetch answer belongs to the course and the server read it followed: when the course changes (the router can
  // keep this instance across courses) or the layout's read fails (AC9), it is dropped until the next refetch.
  const [readContext, setReadContext] = useState({
    courseSlug,
    initialCompletedIds,
  });
  if (
    readContext.courseSlug !== courseSlug ||
    readContext.initialCompletedIds !== initialCompletedIds
  ) {
    setReadContext({ courseSlug, initialCompletedIds });
    if (readContext.courseSlug !== courseSlug || initialCompletedIds === null)
      setFetchedIds(null);
  }
  const completedIds = [
    ...new Set([...(initialCompletedIds ?? []), ...(fetchedIds ?? [])]),
  ];
  const [openChapters, setOpenChapters] = useState<Record<number, boolean>>({});
  const allLessons = chapters.flatMap((c) => c.lessons || []);

  const nextLessonIndex = allLessons.findIndex(
    (lesson) => !completedIds.includes(lesson.id),
  );

  const activeLessonId =
    nextLessonIndex !== -1 ? allLessons[nextLessonIndex]?.id : null;

  // Toggle mở/đóng chapter
  const toggleChapter = (id: number) => {
    setOpenChapters((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  // No Realtime (TM-U13 AC6): the marks are read again through the server after a completion in this tab or another
  // one, and when the tab regains focus or visibility. Only the answer of the latest request is applied.
  const latestRequest = useRef(0);
  const lessonIdsRef = useRef(new Set<number>());
  // An answer still pending when the layout's read fails is dropped too (a course change ends it in the cleanup below).
  useEffect(() => {
    if (initialCompletedIds === null) latestRequest.current += 1;
  }, [initialCompletedIds]);
  useEffect(() => {
    lessonIdsRef.current = new Set(
      chapters.flatMap((chapter) => chapter.lessons ?? []).map((l) => l.id),
    );
  }, [chapters]);
  useEffect(() => {
    const refetch = async () => {
      const request = ++latestRequest.current;
      try {
        const result = await getCourseProgress(courseSlug);
        if (request !== latestRequest.current || "error" in result) return;
        setFetchedIds(result.completedLessonIds);
      } catch {
        // A failed refetch keeps the marks the sidebar has.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refetch();
    };
    const onFocus = () => void refetch();
    // A completion of this course, or of a lesson its outline lists under another course (plan section 3).
    const stop = listenProgressSaved((signal) => {
      if (
        signal.courseSlug === courseSlug ||
        lessonIdsRef.current.has(signal.lessonId)
      )
        void refetch();
    });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    if (refetchOnMount) void refetch();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      // An answer that arrives after cleanup is ignored.
      latestRequest.current += 1;
    };
  }, [courseSlug, refetchOnMount]);

  return (
    <div className="flex flex-col bg-gray-100 w-full rounded-xl overflow-hidden h-full">
      {/* Tên khóa học */}
      <h1 className="p-4 text-2xl text-black font-bold uppercase tracking-wide border-b border-gray-200">
        {courseSlug.replace("-", " ")}
      </h1>

      {/* Danh sách chương + bài */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {chapters.map((chapter) => {
          const isActiveChapter =
            chapter.lessons?.some((l) => {
              const lessonUrl = `/learn/${courseSlug}/${l.slug}`;
              return pathName.startsWith(lessonUrl);
            }) ?? false;

          const isOpen = openChapters[chapter.id] ?? isActiveChapter;

          return (
            <div key={chapter.id} className="select-none">
              {/* Header chương */}
              <button
                type="button"
                onClick={() => toggleChapter(chapter.id)}
                className="w-full flex items-center justify-between px-3 py-3 cursor-pointer hover:bg-white hover:shadow-sm rounded-lg transition-all group"
              >
                <span className="font-bold text-sm text-gray-700 group-hover:text-blue-700">
                  {chapter.title}
                </span>
                {isOpen ? (
                  <ChevronDown size={16} className="text-gray-500" />
                ) : (
                  <ChevronRight size={16} className="text-gray-500" />
                )}
              </button>

              {/* Danh sách bài trong chương */}
              {isOpen && (
                <div className="mt-1 ml-2 pl-2 border-l-2 border-gray-300 space-y-1 animate-in slide-in-from-top-2 duration-200">
                  {chapter.lessons?.map((lesson) => {
                    const isActive =
                      pathName === `/learn/${courseSlug}/${lesson.slug}`;
                    const quizUrl = `/learn/${courseSlug}/${lesson.slug}/quiz`;
                    const isQuizActive = pathName === quizUrl;
                    const isCompleted = completedIds.includes(lesson.id);

                    // Logic khóa bài học

                    const isUnlocked =
                      isCompleted || lesson.id === activeLessonId;
                    // Logic check hoàn thành Quiz (Optional - nếu bạn có bảng riêng cho quiz progress)
                    // Hiện tại đang dùng chung completedIds

                    return (
                      <div key={lesson.id} className="flex flex-col mb-1">
                        <Link
                          onClick={onLinkClick}
                          href={`/learn/${courseSlug}/${lesson.slug}`}
                          className={`flex items-center justify-between px-3 py-2 rounded-md text-sm transition-all ${
                            isActive
                              ? "bg-blue-100 text-blue-700 font-semibold shadow-sm"
                              : "text-gray-600 hover:bg-gray-200 hover:text-black"
                          } ${
                            isUnlocked
                              ? ""
                              : `cursor-not-allowed opacity-50 pointer-events-none select-none grayscale`
                          }`}
                        >
                          <span className="truncate mr-2 flex-1">
                            {lesson.title}
                          </span>

                          {isCompleted && (
                            <div className="bg-green-100 rounded-full p-0.5">
                              <Check
                                size={14}
                                className="text-green-600 shrink-0"
                                strokeWidth={3}
                              />
                            </div>
                          )}
                        </Link>

                        {/* Link Quiz */}
                        {lesson.has_exercise && (
                          <Link
                            href={quizUrl}
                            onClick={onLinkClick}
                            className={`flex items-center gap-2 px-3 py-1.5 ml-4 mt-0.5 rounded-md text-xs transition-all duration-200 ${
                              isQuizActive
                                ? "bg-purple-100 text-purple-800 font-medium border border-purple-200"
                                : "text-gray-500 hover:bg-white hover:shadow-sm"
                            } ${
                              isUnlocked
                                ? ""
                                : "cursor-not-allowed opacity-50 pointer-events-none"
                            }`}
                          >
                            <FileQuestion
                              size={12}
                              className={
                                isQuizActive
                                  ? "text-purple-600"
                                  : "text-gray-400"
                              }
                            />
                            <span>Bài tập thực hành</span>
                          </Link>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
