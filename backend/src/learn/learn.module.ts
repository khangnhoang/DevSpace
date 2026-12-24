import { NotesController } from "./notes.controller";
import { Module } from "@nestjs/common";
import { LearnController } from "./learn.controller";
import { LearnService } from "./learn.service";

@Module({
  controllers: [LearnController, NotesController],
  providers: [LearnService],
})
export class LearnModule {}
