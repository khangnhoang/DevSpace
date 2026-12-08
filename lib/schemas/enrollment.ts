import { z } from "zod";

export const courseIdSchema = z.number().int().positive();

export type CourseId = z.input<typeof courseIdSchema>;

// POST /api/enrollments (TM-U13). The user is the session's: any other key, a user id included, is stripped.
export const enrollmentBody = z.object({ courseId: courseIdSchema });

// A course id in a path, `/api/courses/<id>/me` and `/continue`: digits only, as the reviews query reads it.
export const courseIdParam = z.object({
  id: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().positive()),
});

export type EnrollmentBody = z.output<typeof enrollmentBody>;
export type CourseIdParam = z.output<typeof courseIdParam>;
