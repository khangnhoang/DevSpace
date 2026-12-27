import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import {
  learnLessonQuery,
  learnOutlineQuery,
  learnProgressQuery,
  progressWrite,
  quizAnswerWrite,
  type LearnLessonQuery,
  type LearnOutlineQuery,
  type LearnProgressQuery,
  type ProgressWrite,
  type QuizAnswerWrite,
} from "../../../lib/schemas/learn";
import { CurrentUser, type SessionUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { LearnService } from "./learn.service";

// No route here is @Public() (a session is the default) and none is @Sensitive(): a lesson load takes the cached
// session check (30 seconds, ADR 0008 D6), not an Auth call each time. Access is decided inside the service.
@Controller("learn")
export class LearnController {
  constructor(private readonly learn: LearnService) {}

  @Get("outline")
  outline(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(learnOutlineQuery)) { course }: LearnOutlineQuery,
  ) {
    return this.learn.outlineFor(user.id, course);
  }

  @Get("lesson")
  lesson(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(learnLessonQuery)) { course, lesson }: LearnLessonQuery,
  ) {
    return this.learn.lessonFor(user.id, course, lesson);
  }

  @Get("quiz")
  quiz(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(learnLessonQuery)) { course, lesson }: LearnLessonQuery,
  ) {
    return this.learn.quizFor(user.id, course, lesson);
  }

  // TM-U13: the caller's completed lessons and the learning-order target, for the sidebar and the lesson page.
  @Get("progress")
  progress(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(learnProgressQuery)) { course }: LearnProgressQuery,
  ) {
    return this.learn.progressFor(user.id, course);
  }

  // TM-U13: a lesson or quiz completion, 200 { saved, hasExercise }; 404 unknown lesson, 403 no access to its course,
  // 409 a quiz completion of a lesson without exercises. The Next server is the only caller (decision 20).
  @Post("progress")
  @HttpCode(200)
  recordProgress(
    @CurrentUser() user: SessionUser,
    @Body(new ZodPipe(progressWrite)) { lessonId, via }: ProgressWrite,
  ) {
    return this.learn.recordProgress(user.id, lessonId, via);
  }

  // TM-U15: one graded answer, 200 { correct, completed }; 404 unknown question, 403 no access to its lesson's course.
  @Post("quiz/answer")
  @HttpCode(200)
  answerQuiz(
    @CurrentUser() user: SessionUser,
    @Body(new ZodPipe(quizAnswerWrite)) { exerciseId, answer }: QuizAnswerWrite,
  ) {
    return this.learn.gradeAnswer(user.id, exerciseId, answer);
  }
}
