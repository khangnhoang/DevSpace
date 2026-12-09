import { z } from "zod";

// A slug as the /learn URLs carry it. It has no upper bound because the admin lesson form sets none, so any stored
// slug must still be found; a slug that matches no row is a 404 from the lookup, not a validation failure.
const slug = z
  .string()
  .min(1)
  .refine((value) => !value.includes("\0"));

export const learnOutlineQuery = z.object({ course: slug });

export const learnLessonQuery = z.object({ course: slug, lesson: slug });

export type LearnOutlineQuery = z.output<typeof learnOutlineQuery>;
export type LearnLessonQuery = z.output<typeof learnLessonQuery>;

// GET /api/learn/progress (TM-U13): the course of the sidebar and the lesson page.
export const learnProgressQuery = learnOutlineQuery;

// POST /api/learn/progress (TM-U13). `lesson` is the complete button of a lesson without exercises, `quiz` the end of a
// lesson's quiz. The user is the session's and the lesson's course is read from the database: any other key is stripped.
export const progressWrite = z.object({
  lessonId: z.number().int().positive(),
  via: z.enum(["lesson", "quiz"]),
});

export type LearnProgressQuery = z.output<typeof learnProgressQuery>;
export type ProgressWrite = z.output<typeof progressWrite>;
