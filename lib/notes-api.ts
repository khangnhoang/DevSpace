import { z } from "zod";
import type { NoteCreate } from "./schemas/learner-forms";
const note = z.strictObject({
  id: z.int().positive(),
  content: z.string(),
  timestamp: z.int().nonnegative().max(2147483647),
});
export type NoteItem = z.output<typeof note>;
export const notesAnswer = z.strictObject({ notes: z.array(note) });
export const createdAnswer = (input: NoteCreate) =>
  note.refine(
    (n) => n.content === input.content && n.timestamp === input.timestamp,
  );
export const deletedAnswer = (id: number) =>
  z.strictObject({ id: z.literal(id) });
