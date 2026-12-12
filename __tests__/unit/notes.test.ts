import { it, expect, vi } from "vitest";
import { noteCreate, noteQuery, noteRemove } from "@/lib/schemas/learner-forms";
import { createdAnswer, deletedAnswer, notesAnswer } from "@/lib/notes-api";
import { createNote, deleteNote, getLessonNotes } from "@/app/action/notes";
const call = vi.hoisted(() => vi.fn());
vi.mock("@/lib/private-api.server", () => ({ privateCall: call }));
const input = {
  lessonId: 1,
  timestamp: 0,
  content: "memo",
  requestId: crypto.randomUUID(),
};
it("rejects forged and malformed note inputs before forwarding", async () => {
  for (const fields of [
    { lessonId: 0 },
    { lessonId: 1.1 },
    { timestamp: -1 },
    { timestamp: 1.5 },
    { timestamp: 2147483648 },
    { content: " " },
    { content: "\0" },
    { requestId: "bad" },
    { userId: "x" },
  ]) {
    const bad = { ...input, ...fields };
    expect(noteCreate.safeParse(bad).success).toBe(false);
    expect(await createNote(bad, "key")).toEqual({
      status: "refused",
      code: 400,
    });
  }
  expect(await deleteNote({ lessonId: 1, id: 0 }, "key")).toEqual({
    status: "refused",
    code: 400,
  });
  expect(await getLessonNotes({ lessonId: -1 }, "key")).toEqual({
    status: "refused",
    code: 400,
  });
  expect(call).not.toHaveBeenCalled();
  expect(noteQuery.parse({ lessonId: "1" })).toEqual({ lessonId: 1 });
  expect(
    noteRemove.safeParse({ lessonId: 1, id: 2, role: "admin" }).success,
  ).toBe(false);
  expect(noteCreate.parse({ ...input, content: " 👍 " }).content).toBe("👍");
});
it("requires the acknowledged content, second and deleted ID and rejects extra fields", () => {
  const note = { id: 1, content: "memo", timestamp: 0 };
  expect(createdAnswer(input).safeParse(note).success).toBe(true);
  for (const bad of [
    { content: "wrong" },
    { timestamp: 1 },
    { id: 0 },
    { user_id: "other" },
  ])
    expect(createdAnswer(input).safeParse({ ...note, ...bad }).success).toBe(
      false,
    );
  expect(deletedAnswer(1).safeParse({ id: 2 }).success).toBe(false);
  expect(
    notesAnswer.safeParse({ notes: [{ ...note, timestamp: null }] }).success,
  ).toBe(false);
});
