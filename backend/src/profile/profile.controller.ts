import { Body, Controller, Get, Post, HttpCode, Query } from "@nestjs/common";
import { noQuery } from "../../../lib/schemas/learner-forms";
import {
  profileQuery,
  profileUpdate,
  type ProfileQuery,
  type ProfileUpdate,
} from "../../../lib/schemas/own-profile";
import { CurrentUser, type SessionUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { ProfileService } from "./profile.service";

@Controller("profile/me")
export class ProfileController {
  constructor(private readonly profiles: ProfileService) {}
  @Get()
  read(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(profileQuery)) query: ProfileQuery,
  ) {
    return this.profiles.read(user.id, query.view);
  }
  @Post()
  @HttpCode(200)
  save(
    @CurrentUser() user: SessionUser,
    @Query(new ZodPipe(noQuery)) _query: unknown,
    @Body(new ZodPipe(profileUpdate)) input: ProfileUpdate,
  ) {
    return this.profiles.save(user.id, input);
  }
}
