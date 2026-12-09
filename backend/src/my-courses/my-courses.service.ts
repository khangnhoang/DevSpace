import {
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/db.service";
import { DbService } from "../db/db.service";
import {
  chapters,
  courses,
  enrollments,
  lessons,
  userProgress,
} from "../db/schema";
import { pickNextLesson } from "../learn/lesson-order";

export type DashboardRows = {
  courses: {
    id: number;
    name: string;
    slug: string;
    image_url: string | null;
  }[];
  lessons: {
    id: number;
    slug: string;
    course_id: number;
    order_index: number | null;
    created_at: string;
    chapters: { id: number; order_index: number | null } | null;
  }[];
  progress: { lesson_id: number; completed_at: string | null }[];
  enrollments: { course_id: number; created_at: string }[];
};

@Injectable()
export class MyCoursesService {
  private readonly logger = new Logger(MyCoursesService.name);

  constructor(private readonly db: DbService) {}

  // Whether the caller is enrolled, read from the caller's own row only (E4). An unknown course is simply not
  // enrolled: the course page asks only for a course it has just rendered.
  enrollmentOf(userId: string, courseId: number) {
    return this.guarded("course enrollment", async (db) => {
      const rows = await db
        .select({ courseId: enrollments.courseId })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.userId, userId),
            eq(enrollments.courseId, courseId),
          ),
        )
        .limit(1);
      return { enrolled: rows.length > 0 };
    });
  }

  // getLastAccessedLessonSlug's rule: every lesson whose course_id is the course, in course order (a lesson with no
  // chapter last), the first one the caller has not completed, or the last one; null when the course has no lesson.
  continueLessonOf(userId: string, courseId: number) {
    return this.guarded("continue lesson", async (db) => {
      const candidates = await db
        .select({
          id: lessons.id,
          slug: lessons.slug,
          orderIndex: lessons.orderIndex,
          createdAt: lessons.createdAt,
          chapterOrder: chapters.orderIndex,
        })
        .from(lessons)
        .leftJoin(chapters, eq(chapters.id, lessons.chapterId))
        .where(eq(lessons.courseId, courseId))
        .orderBy(asc(lessons.id));
      const completed = await this.completedAmong(
        db,
        userId,
        candidates.map((lesson) => lesson.id),
      );
      return {
        lessonSlug: pickNextLesson(candidates, completed)?.slug ?? null,
      };
    });
  }

  // The caller's enrollments and progress, and the public course and lesson rows of the courses those name: the
  // dashboard shows a course the caller is enrolled in or has completed a lesson of, and nothing else, so the other
  // courses are not sent. Courses go in id order, which breaks ties in the dashboard's activity order.
  dashboardOf(userId: string) {
    return this.guarded(
      "profile courses",
      async (db): Promise<DashboardRows> => {
        const [enrolled, progress] = await Promise.all([
          db
            .select({
              course_id: enrollments.courseId,
              created_at: enrollments.createdAt,
            })
            .from(enrollments)
            .where(eq(enrollments.userId, userId))
            .orderBy(asc(enrollments.courseId)),
          db
            .select({
              lesson_id: userProgress.lessonId,
              completed_at: userProgress.completedAt,
              course_id: lessons.courseId,
            })
            .from(userProgress)
            .innerJoin(lessons, eq(lessons.id, userProgress.lessonId))
            .where(eq(userProgress.userId, userId))
            .orderBy(asc(userProgress.lessonId)),
        ]);
        const courseIds = [
          ...new Set([
            ...enrolled.map((row) => row.course_id),
            ...progress.map((row) => row.course_id),
          ]),
        ];
        if (courseIds.length === 0) {
          return { courses: [], lessons: [], progress: [], enrollments: [] };
        }
        const [courseRows, lessonRows] = await Promise.all([
          db
            .select({
              id: courses.id,
              name: courses.name,
              slug: courses.slug,
              image_url: courses.imageUrl,
            })
            .from(courses)
            .where(inArray(courses.id, courseIds))
            .orderBy(asc(courses.id)),
          db
            .select({
              id: lessons.id,
              slug: lessons.slug,
              course_id: lessons.courseId,
              order_index: lessons.orderIndex,
              created_at: lessons.createdAt,
              chapterId: chapters.id,
              chapterOrder: chapters.orderIndex,
            })
            .from(lessons)
            .leftJoin(chapters, eq(chapters.id, lessons.chapterId))
            .where(inArray(lessons.courseId, courseIds))
            .orderBy(asc(lessons.id)),
        ]);
        return {
          courses: courseRows,
          lessons: lessonRows.map(({ chapterId, chapterOrder, ...lesson }) => ({
            ...lesson,
            chapters:
              chapterId === null
                ? null
                : { id: chapterId, order_index: chapterOrder },
          })),
          progress: progress.map(({ lesson_id, completed_at }) => ({
            lesson_id,
            completed_at,
          })),
          enrollments: enrolled,
        };
      },
    );
  }

  // The caller's completed lessons among the given ids, read from the caller's own rows only.
  private async completedAmong(
    db: Db,
    userId: string,
    lessonIds: number[],
  ): Promise<Set<number>> {
    if (lessonIds.length === 0) return new Set();
    const rows = await db
      .select({ lessonId: userProgress.lessonId })
      .from(userProgress)
      .where(
        and(
          eq(userProgress.userId, userId),
          inArray(userProgress.lessonId, lessonIds),
        ),
      );
    return new Set(rows.map((row) => row.lessonId));
  }

  private async guarded<T>(
    read: string,
    run: (db: Db) => Promise<T>,
  ): Promise<T> {
    const db = await this.db.connection();
    try {
      return await run(db);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `${read} read failed (${(error as { code?: string }).code ?? "no code"})`,
      );
      throw new ServiceUnavailableException();
    }
  }
}
