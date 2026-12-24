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
  // The caller's completed lessons from the layout's server read, as one object per server render, so every render
  // (a router.refresh() included) is a new snapshot even when its value repeats; completedIds is null when that read
  // failed, so the outline renders without marks (TM-U13 AC9).
  initialProgress: { completedIds: number[] | null };
  // Reads the marks once when mounted: the mobile sidebar mounts only while its menu is open, after completions it
  // could not hear, so the layout's marks may be stale by then (TM-U13 AC6). The desktop one renders with the page.
  refetchOnMount?: boolean;
  onLinkClick?: () => void;
};

export default function SidebarContent({
  chapters,
  courseSlug,
  initialProgress,
  refetchOnMount = false,
  onLinkClick,
}: SidebarContentProps) {
  const pathName = usePathname();

  // The newest information wins: a refetch answer replaces the server's marks only while the snapshot it was asked
  // under is still the props. A new snapshot is newer than any answer asked before it, and when a refetch was asked
  // under the previous one, one read asked after it follows (below), so a completion that refetch saw is not lost.
  const [fetched, setFetched] = useState<{
    from: SidebarContentProps["initialProgress"];
    ids: number[];
  } | null>(null);
  const completedIds =
    fetched && fetched.from === initialProgress
      ? fetched.ids
      : (initialProgress.completedIds ?? []);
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
  // Set by every refetch since the current snapshot arrived, whether it is pending, applied, failed or superseded:
  // the layout's read may have started before that refetch and answer after it (a router.refresh() does not wait
  // for the layout).
  const requestedSinceSnapshot = useRef(false);
  const snapshotRef = useRef(initialProgress);
  const lastSnapshot = useRef<{
    initialProgress: SidebarContentProps["initialProgress"];
    courseSlug: string;
  } | null>(null);
  const refetchRef = useRef<() => Promise<void>>(async () => {});
  const lessonIdsRef = useRef(new Set<number>());
  useEffect(() => {
    lessonIdsRef.current = new Set(
      chapters.flatMap((chapter) => chapter.lessons ?? []).map((l) => l.id),
    );
  }, [chapters]);
  useEffect(() => {
    const refetch = async () => {
      const request = ++latestRequest.current;
      const from = snapshotRef.current;
      requestedSinceSnapshot.current = true;
      try {
        const result = await getCourseProgress(courseSlug);
        if (request !== latestRequest.current || "error" in result) return;
        setFetched({ from, ids: result.completedLessonIds });
      } catch {
        // A failed refetch keeps the marks the sidebar has.
      }
    };
    refetchRef.current = refetch;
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
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      // An answer that arrives after cleanup is ignored.
      latestRequest.current += 1;
    };
  }, [courseSlug]);
  // The one owner of the reads a render starts, at most one per change: the mount read of the mobile list, and on a
  // new snapshot (a router.refresh() or another course in this instance) one read when a refetch was asked under the
  // previous snapshot, since its answer may be newer than the new props. With none asked, the props are current.
  // Declared after the effect above, so the read uses the new course's refetch and is tagged with the new snapshot.
  useEffect(() => {
    const last = lastSnapshot.current;
    if (
      last?.initialProgress === initialProgress &&
      last.courseSlug === courseSlug
    )
      return;
    lastSnapshot.current = { initialProgress, courseSlug };
    snapshotRef.current = initialProgress;
    const read = last ? requestedSinceSnapshot.current : refetchOnMount;
    requestedSinceSnapshot.current = false;
    if (read) void refetchRef.current();
  }, [initialProgress, courseSlug, refetchOnMount]);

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
              const lessonUrl = `/learn/${courseSlug}/${encodeURIComponent(l.slug)}`;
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
                    const lessonUrl = `/learn/${courseSlug}/${encodeURIComponent(lesson.slug)}`;
                    const isActive = pathName === lessonUrl;
                    const quizUrl = `${lessonUrl}/quiz`;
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
                          href={lessonUrl}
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
