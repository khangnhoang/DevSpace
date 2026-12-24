import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { eq } from "drizzle-orm";
import type {
  ProfileUpdate,
  ProfileQuery,
} from "../../../lib/schemas/own-profile";
import type { ServerEnv } from "../common/env";
import { SERVER_ENV } from "../common/tokens";
import { DbService, type Db } from "../db/db.service";
import { profiles } from "../db/schema";

const details = {
  full_name: profiles.fullName,
  gender: profiles.gender,
  province: profiles.province,
  dob: profiles.dob,
  avatar_url: profiles.avatarUrl,
};
const projections = {
  details,
  header: { role: profiles.role, avatar_url: profiles.avatarUrl },
  finish: { full_name: profiles.fullName },
};

@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);
  constructor(
    private readonly database: DbService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}
  read(actor: string, view: ProfileQuery["view"]) {
    return this.one((db) =>
      db.select(projections[view]).from(profiles).where(eq(profiles.id, actor)),
    );
  }
  save(actor: string, input: ProfileUpdate) {
    const { full_name, gender, province, dob, avatarPath } = input;
    if (avatarPath && !avatarPath.startsWith(actor + "/"))
      throw new BadRequestException();
    // Omitting the column preserves a newer avatar even when this form was opened before it changed.
    return this.one((db) =>
      db
        .update(profiles)
        .set({
          fullName: full_name,
          gender,
          province,
          dob,
          ...(avatarPath
            ? {
                avatarUrl:
                  this.env.supabaseUrl +
                  "/storage/v1/object/public/avatars/" +
                  avatarPath,
              }
            : {}),
        })
        .where(eq(profiles.id, actor))
        .returning(details),
    );
  }
  private async one(run: (db: Db) => Promise<unknown[]>) {
    const db = await this.database.connection();
    try {
      const rows = await run(db);
      if (!rows.length) throw new NotFoundException();
      return rows[0];
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error("Own profile query failed");
      throw new ServiceUnavailableException();
    }
  }
}
