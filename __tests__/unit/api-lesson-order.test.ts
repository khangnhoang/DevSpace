import { describe, expect, it } from "vitest";
import {
  pickNextLesson,
  sortInCourseOrder,
  type OrderedLesson,
} from "../../backend/src/learn/lesson-order";
import {
  pickContinueLessonSlug,
  sortLessonsInCourseOrder,
  type OrderableLesson,
} from "../../lib/lesson-order";

// The API keeps its own copy of the product's lesson order (backend/src/learn/lesson-order.ts says why). These rows
// state the rule once and hold both copies to it, on the same inputs, so a change to one fails here until the other
// follows.

const lesson = (
  id: number,
  chapterOrder: number | null,
  orderIndex: number | null,
  createdAt = "2026-01-01T00:00:00Z",
): OrderedLesson => ({
  id,
  slug: `l${id}`,
  orderIndex,
  createdAt,
  chapterOrder,
});

// The page's shape of the same lesson: the chapter embedded as Supabase returns it (an object, an array or nothing).
const asPageLesson = (
  row: OrderedLesson,
  embed: "object" | "array",
): OrderableLesson => ({
  id: row.id,
  slug: row.slug,
  order_index: row.orderIndex,
  created_at: row.createdAt,
  chapters:
    row.chapterOrder === null
      ? null
      : embed === "object"
        ? { order_index: row.chapterOrder }
        : [{ order_index: row.chapterOrder }],
});

const slugs = (rows: readonly { slug: string }[]) =>
  rows.map((row) => row.slug);

describe("the lesson order of the API", () => {
  it("orders by chapter, then lesson order, then creation date, with nulls last in each", () => {
    const rows = [
      lesson(1, null, 1),
      lesson(2, 2, 1),
      lesson(3, 1, null, "2026-02-01T00:00:00Z"),
      lesson(4, 1, null, "2026-01-01T00:00:00Z"),
      lesson(5, 1, 2),
      lesson(6, 1, 1),
    ];
    expect(slugs(sortInCourseOrder(rows))).toEqual([
      "l6",
      "l5",
      "l4",
      "l3",
      "l2",
      "l1",
    ]);
  });

  it("keeps the input order on a full tie and does not change its input", () => {
    const rows = [lesson(9, 1, 1), lesson(3, 1, 1)];
    expect(slugs(sortInCourseOrder(rows))).toEqual(["l9", "l3"]);
    expect(slugs(rows)).toEqual(["l9", "l3"]);
  });

  it("picks the first lesson not completed, the last one when all are, and nothing for no lesson", () => {
    const rows = [lesson(1, 1, 2), lesson(2, 1, 1), lesson(3, 2, 1)];
    expect(pickNextLesson(rows, new Set())?.slug).toBe("l2");
    expect(pickNextLesson(rows, new Set([2]))?.slug).toBe("l1");
    expect(pickNextLesson(rows, new Set([1, 2, 3]))?.slug).toBe("l3");
    expect(pickNextLesson([], new Set())).toBeNull();
  });
});

describe("the API's copy agrees with lib/lesson-order", () => {
  // A small deterministic generator: many orders, ties and nulls, with no randomness between runs.
  function* cases() {
    const chapters = [null, 1, 2];
    const orders = [null, 1, 2];
    const dates = ["2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z"];
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    };
    for (let round = 0; round < 200; round += 1) {
      const size = next() % 7;
      const rows: OrderedLesson[] = [];
      for (let id = 1; id <= size; id += 1) {
        rows.push(
          lesson(
            id * 10 + (next() % 10),
            chapters[next() % 3],
            orders[next() % 3],
            dates[next() % 2],
          ),
        );
      }
      const completed = new Set(
        rows.filter(() => next() % 2 === 0).map((row) => row.id),
      );
      yield { rows, completed };
    }
  }

  it("sorts every case the same way and picks the same lesson", () => {
    for (const { rows, completed } of cases()) {
      for (const embed of ["object", "array"] as const) {
        const page = rows.map((row) => asPageLesson(row, embed));
        expect(slugs(sortInCourseOrder(rows))).toEqual(
          slugs(sortLessonsInCourseOrder(page)),
        );
        expect(pickNextLesson(rows, completed)?.slug ?? null).toBe(
          pickContinueLessonSlug(page, completed),
        );
      }
    }
  });
});
