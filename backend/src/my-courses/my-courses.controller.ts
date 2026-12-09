import { Controller, Get, Param } from "@nestjs/common";
import {
  courseIdParam,
  type CourseIdParam,
} from "../../../lib/schemas/enrollment";
import { CurrentUser, type SessionUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { MyCoursesService } from "./my-courses.service";

// The caller's own enrollment and progress for the course page and the profile page (TM-U13). Session routes, none
// @Public() and none @Sensitive(); the Next server is the only caller (techstack-migration decision 20), and each
// answer holds only the caller's own rows besides public course and lesson order data (G1).
@Controller()
export class MyCoursesController {
  constructor(private readonly myCourses: MyCoursesService) {}

  // { enrolled }: the enroll or continue button of the course page.
  @Get("courses/:id/me")
  me(
    @CurrentUser() user: SessionUser,
    @Param(new ZodPipe(courseIdParam)) { id }: CourseIdParam,
  ) {
    return this.myCourses.enrollmentOf(user.id, id);
  }

  // { lessonSlug }: where "Tiếp tục học" goes, read when it is pressed.
  @Get("courses/:id/continue")
  continueLesson(
    @CurrentUser() user: SessionUser,
    @Param(new ZodPipe(courseIdParam)) { id }: CourseIdParam,
  ) {
    return this.myCourses.continueLessonOf(user.id, id);
  }

  // The rows the profile page's course dashboard is built from (buildDashboardCourses runs in Next).
  @Get("profile/courses")
  dashboard(@CurrentUser() user: SessionUser) {
    return this.myCourses.dashboardOf(user.id);
  }
}
