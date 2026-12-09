// The lesson order of the product as the API applies it (TM-U13). It mirrors lib/lesson-order.ts, which the pages use:
// that file is not on a Railway watch path, so the API keeps its own copy instead of importing it, and
// __tests__/unit/api-lesson-order.test.ts compares the two on the same inputs, so a change to one rule fails there
// until the other follows.

export type OrderedLesson = {
  id: number;
  slug: string;
  orderIndex: number | null;
  createdAt: string;
  // The order of the chapter the lesson is filed under (by its chapter_id), null for a lesson with no chapter.
  chapterOrder: number | null;
};

const nullsLast = (a: number | null, b: number | null) => {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
};

// Chapter order, then lesson order, then creation, nulls last; the input order breaks a full tie (a stable sort).
export function sortInCourseOrder<T extends OrderedLesson>(
  lessons: readonly T[],
): T[] {
  return [...lessons].sort(
    (a, b) =>
      nullsLast(a.chapterOrder, b.chapterOrder) ||
      nullsLast(a.orderIndex, b.orderIndex) ||
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
}

// The first unfinished lesson in course order, the last one when every lesson is done, null when there is none. The
// continue link (every lesson of the course) and the learning-order check (only the lessons with a chapter) both use
// it, each on its own list, as getLastAccessedLessonSlug and getLastAccessedLessonId did.
export function pickNextLesson<T extends OrderedLesson>(
  lessons: readonly T[],
  completed: ReadonlySet<number>,
): T | null {
  const ordered = sortInCourseOrder(lessons);
  if (ordered.length === 0) return null;
  return (
    ordered.find((lesson) => !completed.has(lesson.id)) ??
    ordered[ordered.length - 1]
  );
}
