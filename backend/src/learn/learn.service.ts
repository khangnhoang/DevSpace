import {
  type NoteCreate,
  type NoteRemove,
} from "../../../lib/schemas/learner-forms";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { Db } from "../db/db.service";
import { DbService } from "../db/db.service";
import {
  chapters,
  courses,
  enrollments,
  exercises,
  lessons,
  profiles,
  userProgress,
} from "../db/schema";
import { pickNextLesson } from "./lesson-order";

export type LearnAccess = {
  user: { id: string };
  course: { id: number; slug: string };
  isAdmin: boolean;
};

export type OutlineLesson = {
  id: number;
  title: string;
  slug: string;
  has_video: boolean;
  has_exercise: boolean;
};

export type OutlineChapter = {
  id: number;
  title: string;
  order_index: number | null;
  lessons: OutlineLesson[];
};

// Every statement resolves access anew, including the read after a conflicting insert.
function accessibleLesson(actor: string, lessonId: number) {
  return sql`select l.id from public.lessons l where l.id=${lessonId} and
 (exists (select 1 from public.enrollments e where e.course_id=l.course_id and e.user_id=${actor})
 or exists (select 1 from public.profiles p where p.id=${actor} and p.role='admin'))`;
}

type NoteRow = { id: number | null; content: string; timestamp: number };
@Injectable()
export class LearnService {
  private readonly logger = new Logger(LearnService.name);

  constructor(private readonly db: DbService) {}

  // The access verdict, in the order the pages always decided it: the course (404), then the caller's role and
  // enrollment (403). The user id is the session's, the course comes from the path and is looked up (G1). The caller
  // reads the lesson or the outline only after this returned, and a refusal carries no body of its own (G2).
  private async access(
    db: Db,
    userId: string,
    courseSlug: string,
  ): Promise<LearnAccess> {
    // Slugs are not unique in legacy data: more than one match is no course, as the public detail route treats it.
    const matches = await db
      .select({ id: courses.id, slug: courses.slug })
      .from(courses)
      .where(eq(courses.slug, courseSlug))
      .limit(2);
    if (matches.length !== 1) throw new NotFoundException();
    const course = matches[0];
    const { isAdmin, enrolled } = await this.standing(db, userId, course.id);
    if (!isAdmin && !enrolled) throw new ForbiddenException();
    return { user: { id: userId }, course, isAdmin };
  }

  // The caller's role, read from profiles, and their own enrollment row in the course.
  private async standing(db: Db, userId: string, courseId: number) {
    const [profile, enrollment] = await Promise.all([
      db
        .select({ role: profiles.role })
        .from(profiles)
        .where(eq(profiles.id, userId))
        .limit(1),
      db
        .select({ courseId: enrollments.courseId })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.userId, userId),
            eq(enrollments.courseId, courseId),
          ),
        )
        .limit(1),
    ]);
    return {
      isAdmin: profile[0]?.role === "admin",
      enrolled: enrollment.length > 0,
    };
  }

  // Chapters and their lessons in the order of the page: chapter order, then lesson order with nulls last, then
  // creation. Lessons nest by chapter_id as before, but the exercise marker needs the lesson's own course_id to be
  // the authorized course (G8): the exercises policy authorizes on that column, and this role bypasses RLS.
  private async outline(db: Db, courseId: number): Promise<OutlineChapter[]> {
    const rows = await db
      .select({
        chapterId: chapters.id,
        chapterTitle: chapters.title,
        chapterOrder: chapters.orderIndex,
        lesson: {
          id: lessons.id,
          title: lessons.title,
          slug: lessons.slug,
          hasVideo: lessons.hasVideo,
        },
        // Written with explicit table names: Drizzle prints a bare column name inside a subquery otherwise.
        hasExercise: sql<
          boolean | null
        >`(lessons.course_id = ${courseId} and exists (select 1 from exercises x where x.lesson_id = lessons.id))`,
      })
      .from(chapters)
      .leftJoin(lessons, eq(lessons.chapterId, chapters.id))
      .where(eq(chapters.courseId, courseId))
      .orderBy(
        asc(chapters.orderIndex),
        asc(chapters.id),
        asc(lessons.orderIndex),
        asc(lessons.createdAt),
        asc(lessons.id),
      );
    const result = new Map<number, OutlineChapter>();
    for (const row of rows) {
      let chapter = result.get(row.chapterId);
      if (!chapter) {
        chapter = {
          id: row.chapterId,
          title: row.chapterTitle,
          order_index: row.chapterOrder,
          lessons: [],
        };
        result.set(row.chapterId, chapter);
      }
      if (!row.lesson) continue;
      chapter.lessons.push({
        id: row.lesson.id,
        title: row.lesson.title,
        slug: row.lesson.slug,
        has_video: row.lesson.hasVideo === true,
        has_exercise: row.hasExercise === true,
      });
    }
    return [...result.values()];
  }

  async outlineFor(userId: string, courseSlug: string) {
    return this.guarded("learn outline", async (db) => {
      const access = await this.access(db, userId, courseSlug);
      return { ...access, chapters: await this.outline(db, access.course.id) };
    });
  }

  async lessonFor(userId: string, courseSlug: string, lessonSlug: string) {
    return this.guarded("learn lesson", async (db) => {
      const access = await this.access(db, userId, courseSlug);
      // Selected here and only here, after the verdict, and bound to the authorized course on the lesson's own
      // course_id (G2, G8). Legacy duplicates of a slug inside one course are no lesson.
      const found = await db
        .select({
          id: lessons.id,
          title: lessons.title,
          slug: lessons.slug,
          course_id: lessons.courseId,
          chapter_id: lessons.chapterId,
          order_index: lessons.orderIndex,
          created_at: lessons.createdAt,
          has_video: lessons.hasVideo,
          content: lessons.content,
          video_url: lessons.videoUrl,
        })
        .from(lessons)
        .where(
          and(
            eq(lessons.slug, lessonSlug),
            eq(lessons.courseId, access.course.id),
          ),
        )
        .limit(2);
      if (found.length !== 1) throw new NotFoundException();
      const { content, video_url, ...lesson } = found[0];
      return {
        ...access,
        lesson: { ...lesson, has_video: lesson.has_video === true },
        content,
        video_url,
        chapters: await this.outline(db, access.course.id),
      };
    });
  }

  async quizFor(userId: string, courseSlug: string, lessonSlug: string) {
    return this.guarded("learn quiz", async (db) => {
      const access = await this.access(db, userId, courseSlug);
      const found = await db
        .select({ id: lessons.id, title: lessons.title, slug: lessons.slug })
        .from(lessons)
        .where(
          and(
            eq(lessons.slug, lessonSlug),
            eq(lessons.courseId, access.course.id),
          ),
        )
        .limit(2);
      if (found.length !== 1) throw new NotFoundException();
      return {
        ...access,
        lesson: found[0],
        chapters: await this.outline(db, access.course.id),
      };
    });
  }

  // The caller's progress in a course for the sidebar and the lesson page (TM-U13), behind the same verdict as the
  // outline (404, then 403). `completedLessonIds` holds the caller's completed lessons among those the outline lists
  // (by chapter) and those whose own course_id is the course, as the sidebar marked them. `allowedLesson` is the
  // learning-order target of getLastAccessedLessonId: among the lessons whose course_id is the course and that have a
  // chapter, the first not completed, or the last one; null when there is none.
  async progressFor(userId: string, courseSlug: string) {
    return this.guarded("learn progress", async (db) => {
      const access = await this.access(db, userId, courseSlug);
      const courseId = access.course.id;
      const [completed, candidates] = await Promise.all([
        db
          .select({ lessonId: userProgress.lessonId })
          .from(userProgress)
          .innerJoin(lessons, eq(lessons.id, userProgress.lessonId))
          .leftJoin(chapters, eq(chapters.id, lessons.chapterId))
          .where(
            and(
              eq(userProgress.userId, userId),
              or(
                eq(lessons.courseId, courseId),
                eq(chapters.courseId, courseId),
              ),
            ),
          )
          .orderBy(asc(userProgress.lessonId)),
        db
          .select({
            id: lessons.id,
            slug: lessons.slug,
            orderIndex: lessons.orderIndex,
            createdAt: lessons.createdAt,
            chapterOrder: chapters.orderIndex,
          })
          .from(lessons)
          .innerJoin(chapters, eq(chapters.id, lessons.chapterId))
          .where(eq(lessons.courseId, courseId))
          .orderBy(asc(lessons.id)),
      ]);
      const completedLessonIds = completed.map((row) => row.lessonId);
      const allowed = pickNextLesson(candidates, new Set(completedLessonIds));
      return {
        completedLessonIds,
        allowedLesson: allowed ? { id: allowed.id, slug: allowed.slug } : null,
      };
    });
  }

  // A completion (TM-U13, unit decision 1): the lesson is looked up (404), its own course_id is the course the caller
  // must be enrolled in or administer (403), and the user is the session's (G1). `lesson` saves only a lesson without
  // exercises and reports the exercises otherwise, as checkAndSaveProgress did; `quiz` saves only a lesson with
  // exercises (409 otherwise), ungraded until TM-U15 replaces it (TM-P6). The insert conflicts on (user_id, lesson_id),
  // so a repeat saves nothing new and still answers saved (G2).
  async recordProgress(
    userId: string,
    lessonId: number,
    via: "lesson" | "quiz",
  ) {
    return this.guarded("learn progress write", async (db) => {
      const [lesson] = await db
        .select({ courseId: lessons.courseId })
        .from(lessons)
        .where(eq(lessons.id, lessonId))
        .limit(1);
      if (!lesson) throw new NotFoundException();
      const { isAdmin, enrolled } = await this.standing(
        db,
        userId,
        lesson.courseId,
      );
      if (!isAdmin && !enrolled) throw new ForbiddenException();
      const exercise = await db
        .select({ lessonId: exercises.lessonId })
        .from(exercises)
        .where(eq(exercises.lessonId, lessonId))
        .limit(1);
      const hasExercise = exercise.length > 0;
      if (via === "lesson" && hasExercise) return { saved: false, hasExercise };
      if (via === "quiz" && !hasExercise) throw new ConflictException();
      // Plain SQL: the query builder would list every column with DEFAULT, and this role inserts only the two it names.
      await db.execute(
        sql`insert into public.user_progress (user_id, lesson_id)
            values (${userId}::uuid, ${lessonId})
            on conflict (user_id, lesson_id) do nothing`,
      );
      return { saved: true, hasExercise };
    });
  }

  notesFor(actor: string, lessonId: number) {
    return this.guarded("notes", async (db) => {
      const { rows } = await db.execute<NoteRow>(sql`
 select n.id::float8, n.content, coalesce(n.timestamp,0) as timestamp
 from (${accessibleLesson(actor, lessonId)}) l
 left join public.notes n on n.lesson_id=l.id and n.user_id=${actor}
 order by coalesce(n.timestamp,0), n.id`);
      if (!rows.length) throw new ForbiddenException();
      return { notes: rows[0].id === null ? [] : rows };
    });
  }

  createNote(actor: string, input: NoteCreate) {
    return this.guarded("note create", async (db) => {
      const { lessonId, content, timestamp, requestId } = input;
      const access = accessibleLesson(actor, lessonId);
      const created = await db.execute<NoteRow>(sql`
 insert into public.notes(user_id,lesson_id,content,timestamp,request_id)
 select ${actor},l.id,${content},${timestamp},${requestId} from (${access}) l
 on conflict(user_id,request_id) do nothing returning id::float8,content,timestamp`);
      if (created.rows.length) return created.rows[0];
      // A competing transaction may commit after the INSERT snapshot. Read in a new statement.
      const { rows } = await db.execute<NoteRow>(sql`
 select n.id::float8,n.content,n.timestamp from (${access}) l
 left join public.notes n on n.lesson_id=l.id and n.user_id=${actor} and n.request_id=${requestId}`);
      if (!rows.length) throw new ForbiddenException();
      const note = rows[0];
      if (
        note.id === null ||
        note.content !== content ||
        note.timestamp !== timestamp
      )
        throw new ConflictException();
      return note;
    });
  }

  deleteNote(actor: string, { lessonId, id }: NoteRemove) {
    return this.guarded("note delete", async (db) => {
      const { rows } = await db.execute<{ id: number | null }>(sql`
 with allowed as (${accessibleLesson(actor, lessonId)}), removed as (
 delete from public.notes n using allowed l
 where n.lesson_id=l.id and n.user_id=${actor} and n.id=${id} returning n.id)
 select removed.id::float8 from allowed left join removed on true`);
      if (!rows.length) throw new ForbiddenException();
      if (rows[0].id === null) throw new NotFoundException();
      return rows[0];
    });
  }

  // A refusal is an HttpException and passes through; anything else is a database failure, logged by its code alone
  // (never a row, a query or a lesson column) and answered as 503 with no detail.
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
