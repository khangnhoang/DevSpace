import { Body, Controller, Post } from "@nestjs/common";
import {
  enrollmentBody,
  type EnrollmentBody,
} from "../../../lib/schemas/enrollment";
import { CurrentUser, type SessionUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { EnrollmentsService } from "./enrollments.service";

// Not @Public() (a session is the default) and not @Sensitive(): a free enrollment moves no money and is repeat-safe,
// so the cached session check applies. The Next server is the only caller (techstack-migration decision 20).
@Controller("enrollments")
export class EnrollmentsController {
  constructor(private readonly enrollments: EnrollmentsService) {}

  // 201 { slug } once enrolled; 404 unknown course, 403 paid course, 409 already enrolled.
  @Post()
  enroll(
    @CurrentUser() user: SessionUser,
    @Body(new ZodPipe(enrollmentBody)) { courseId }: EnrollmentBody,
  ) {
    return this.enrollments.enroll(user.id, courseId);
  }
}
