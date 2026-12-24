import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import {
  noQuery,
  noteQuery,
  noteCreate,
  noteRemove,
  type NoteList,
  type NoteCreate,
  type NoteRemove,
} from "../../../lib/schemas/learner-forms";
import { CurrentUser, type SessionUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { LearnService } from "./learn.service";

@Controller("learn/notes")
export class NotesController {
  constructor(private readonly learn: LearnService) {}
  @Get()
  list(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(noteQuery)) input: NoteList,
  ) {
    return this.learn.notesFor(user.id, input.lessonId);
  }
  @Post()
  @HttpCode(200)
  create(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(noQuery)) _query: unknown,
    @Body(new ZodPipe(noteCreate)) input: NoteCreate,
  ) {
    return this.learn.createNote(user.id, input);
  }
  @Post("delete")
  @HttpCode(200)
  remove(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(noQuery)) _query: unknown,
    @Body(new ZodPipe(noteRemove)) input: NoteRemove,
  ) {
    return this.learn.deleteNote(user.id, input);
  }
}
