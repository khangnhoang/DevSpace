import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { eq, sql } from "drizzle-orm";
import { databaseError } from "../db/database-error";
import { DbService } from "../db/db.service";
import { courses, profiles } from "../db/schema";

const NOTIFICATION_TITLE = "Đăng ký khóa học mới";
const NOTIFICATION_LINK = "/admin";

@Injectable()
export class EnrollmentsService {
  private readonly logger = new Logger(EnrollmentsService.name);

  constructor(private readonly db: DbService) {}

  // A free enrollment and the notification of every admin, in one transaction (AC2, G2): a failed notification insert
  // leaves no enrollment, so a retry succeeds. The user is the session's, the price is the course row's (G1). The
  // insert conflicts on (user_id, course_id), which two unique constraints cover, so a repeat or a competing request
  // inserts nothing, notifies nobody and answers 409, as the 23505 of the old insert did.
  async enroll(userId: string, courseId: number): Promise<{ slug: string }> {
    try {
      return await this.db.transaction(async (tx) => {
        const [course] = await tx
          .select({
            name: courses.name,
            slug: courses.slug,
            price: courses.price,
          })
          .from(courses)
          .where(eq(courses.id, courseId))
          .limit(1);
        if (!course) throw new NotFoundException();
        // Paid courses are enrolled only through approve_payment (admin); a null price is not free either.
        if (course.price !== 0) throw new ForbiddenException();

        // Plain SQL for the writes: the query builder would list every column with DEFAULT, and this role may insert
        // only the columns it names (supabase-migration, the API role).
        const inserted = await tx.execute(
          sql`insert into public.enrollments (user_id, course_id)
              values (${userId}::uuid, ${courseId})
              on conflict (user_id, course_id) do nothing
              returning course_id`,
        );
        if (inserted.rows.length === 0) throw new ConflictException();

        // One after the other: a transaction holds one connection, which runs one query at a time.
        const admins = await tx
          .select({ id: profiles.id })
          .from(profiles)
          .where(eq(profiles.role, "admin"))
          .orderBy(profiles.id);
        const learner = await tx
          .select({ fullName: profiles.fullName })
          .from(profiles)
          .where(eq(profiles.id, userId))
          .limit(1);
        if (admins.length > 0) {
          const message = `${learner[0]?.fullName || "Một học viên"} đã đăng ký khóa học ${course.name}`;
          await tx.execute(
            sql`insert into public.notifications (receiver_id, actor_id, title, message, link, type)
                values ${sql.join(
                  admins.map(
                    (admin) =>
                      sql`(${admin.id}::uuid, ${userId}::uuid, ${NOTIFICATION_TITLE}, ${message}, ${NOTIFICATION_LINK}, 'enrollment')`,
                  ),
                  sql`, `,
                )}`,
          );
        }
        return { slug: course.slug };
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // The code alone: never a row, a name or the query.
      this.logger.error(
        `enrollment write failed (${databaseError(error).code ?? "no code"})`,
      );
      throw new ServiceUnavailableException();
    }
  }
}
