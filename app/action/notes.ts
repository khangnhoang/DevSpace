"use server";
import { privateCall } from "@/lib/private-api.server";
import { notesAnswer, createdAnswer, deletedAnswer } from "@/lib/notes-api";
import {
  noteList,
  noteCreate,
  noteRemove,
  type NoteList,
  type NoteCreate,
  type NoteRemove,
} from "@/lib/schemas/learner-forms";
const invalid = { status: "refused", code: 400 } as const;
export async function getLessonNotes(input: NoteList, key: string) {
  const parsed = noteList.safeParse(input);
  if (!parsed.success) return invalid;
  return privateCall(
    key,
    `/api/learn/notes?lessonId=${parsed.data.lessonId}`,
    notesAnswer,
  );
}
export async function createNote(input: NoteCreate, key: string) {
  const parsed = noteCreate.safeParse(input);
  if (!parsed.success) return invalid;
  return privateCall(
    key,
    "/api/learn/notes",
    createdAnswer(parsed.data),
    parsed.data,
  );
}
export async function deleteNote(input: NoteRemove, key: string) {
  const parsed = noteRemove.safeParse(input);
  if (!parsed.success) return invalid;
  return privateCall(
    key,
    "/api/learn/notes/delete",
    deletedAnswer(parsed.data.id),
    parsed.data,
  );
}
