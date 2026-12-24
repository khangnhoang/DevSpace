import {
  act,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi, beforeEach } from "vitest";
import type { YouTubePlayer } from "react-youtube";
import NoteManager from "@/app/components/NoteManager";
const mocks = vi.hoisted(() => ({
  getLessonNotes: vi.fn(),
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  useSession: vi.fn(),
}));
vi.mock("@/lib/use-session", () => mocks);
vi.mock("@/app/action/notes", () => mocks);
const player = {
  pauseVideo: vi.fn(),
  playVideo: vi.fn(),
  seekTo: vi.fn(),
  getCurrentTime: vi.fn(),
};
const view = (id = 1) => (
  <NoteManager
    userId="a"
    lessonId={id}
    player={player as unknown as YouTubePlayer}
  />
);
const saved = { id: 1, content: "memo", timestamp: 12 };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.useSession.mockReturnValue({ userId: "a", key: "one" });
  mocks.getLessonNotes.mockResolvedValue({ status: "ok", data: { notes: [] } });
  player.getCurrentTime.mockReturnValue(12.75);
});
it("freezes the clock and key across close and retry, merges the ID once and seeks", async () => {
  const user = userEvent.setup();
  render(view());
  await user.click(screen.getByTitle("Mở ghi chú"));
  expect(player.pauseVideo).toHaveBeenCalledOnce();
  const input = () => screen.getByLabelText("Nội dung ghi chú");
  await user.type(input(), "  memo  ");
  mocks.createNote
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ status: "ok", data: saved })
    .mockResolvedValueOnce({ status: "ok", data: { ...saved, id: 2 } });
  const form = input().closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await screen.findByRole("alert");
  expect(mocks.createNote).toHaveBeenCalledOnce();
  const [first] = mocks.createNote.mock.calls[0];
  expect(first).toEqual({
    content: "memo",
    lessonId: 1,
    timestamp: 12,
    requestId: expect.any(String),
  });
  await user.click(screen.getByLabelText("Đóng ghi chú"));
  expect(player.playVideo).toHaveBeenCalledOnce();
  player.getCurrentTime.mockReturnValue(48.25);
  mocks.getLessonNotes.mockResolvedValueOnce({
    status: "ok",
    data: { notes: [saved] },
  });
  await user.click(screen.getByTitle("Mở ghi chú"));
  expect(input()).toHaveValue("  memo  ");
  await user.click(screen.getByRole("button", { name: "Gửi lại" }));
  expect(mocks.createNote.mock.calls[1]).toEqual([first, "one"]);
  expect(screen.getAllByText("memo")).toHaveLength(1);
  player.getCurrentTime.mockReturnValue(12.75);
  await user.type(input(), "memo{Enter}");
  await waitFor(() => expect(screen.getAllByText("memo")).toHaveLength(2));
  expect(mocks.createNote.mock.calls[2][0].requestId).not.toBe(first.requestId);
  await user.click(screen.getAllByText("00:12", { selector: "button" })[0]);
  expect(player.seekTo).toHaveBeenCalledWith(12, true);
  expect(player.playVideo).toHaveBeenCalledTimes(2);
});
it("distinguishes a failed load, then drops private state on session change", async () => {
  const user = userEvent.setup();
  const ui = render(view());
  mocks.getLessonNotes
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ status: "ok", data: { notes: [saved] } });
  await user.click(screen.getByTitle("Mở ghi chú"));
  expect(screen.getByRole("alert")).toHaveTextContent("Không thể tải");
  await user.click(screen.getByText("Tải lại"));
  await screen.findByText("memo");
  mocks.useSession.mockReturnValue(null);
  ui.rerender(view());
  expect(screen.queryByText("memo")).toBeNull();
});
it("ignores a delayed list from another lesson", async () => {
  const user = userEvent.setup();
  const ui = render(view());
  const waiting = Promise.withResolvers<unknown>();
  mocks.getLessonNotes.mockReturnValueOnce(waiting.promise);
  await user.click(screen.getByTitle("Mở ghi chú"));
  ui.rerender(view(2));
  await user.click(screen.getByTitle("Mở ghi chú"));
  waiting.resolve({ status: "ok", data: { notes: [saved] } });
  await screen.findByText(/Chưa có ghi chú/);
  expect(screen.queryByText("memo")).toBeNull();
});
it("reloads after an uncertain delete and blocks changes until the read succeeds", async () => {
  const user = userEvent.setup();
  render(view());
  mocks.getLessonNotes
    .mockResolvedValueOnce({ status: "ok", data: { notes: [saved] } })
    .mockRejectedValueOnce(new Error());
  mocks.deleteNote.mockRejectedValueOnce(new Error());
  await user.click(screen.getByTitle("Mở ghi chú"));
  await user.click(await screen.findByLabelText("Xóa ghi chú"));
  await user.click(await screen.findByRole("button", { name: "Xóa" }));
  await screen.findByText(/Không thể tải/);
  expect(screen.getByLabelText("Thêm ghi chú")).toBeDisabled();
  await user.click(screen.getByText("Tải lại"));
  await screen.findByText(/Chưa có ghi chú/);
  expect(mocks.deleteNote).toHaveBeenCalledOnce();
});
it.each(["create", "delete"])(
  "clears the notes and the draft when access is lost on %s",
  async (operation) => {
    const user = userEvent.setup();
    mocks.getLessonNotes.mockResolvedValue({
      status: "ok",
      data: { notes: [saved] },
    });
    const refused = { status: "refused", code: 403 };
    mocks.createNote.mockResolvedValue(refused);
    mocks.deleteNote.mockResolvedValue(refused);
    render(view());
    await user.click(screen.getByTitle("Mở ghi chú"));
    await screen.findByText("memo");
    await user.type(screen.getByLabelText("Nội dung ghi chú"), "draft");
    if (operation === "create") await user.keyboard("{Enter}");
    else {
      await user.click(screen.getByLabelText("Xóa ghi chú"));
      await user.click(await screen.findByRole("button", { name: "Xóa" }));
    }
    await screen.findByText(/không còn quyền xem ghi chú/);
    expect(screen.queryByText("memo")).toBeNull();
    expect(screen.getByLabelText("Nội dung ghi chú")).toHaveValue("");
  },
);
it("shows the stored count before the panel is opened, without touching the player", async () => {
  mocks.getLessonNotes.mockResolvedValue({
    status: "ok",
    data: { notes: [saved, { ...saved, id: 2 }] },
  });
  render(view());
  expect(await screen.findByText("2")).toBeVisible();
  expect(screen.getByTitle("Mở ghi chú")).toHaveTextContent("2");
  expect(screen.queryByText("memo")).toBeNull();
  expect(player.pauseVideo).not.toHaveBeenCalled();
});
it("stays silent when the early read fails and reads again on opening", async () => {
  mocks.getLessonNotes
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ status: "ok", data: { notes: [saved] } });
  render(view());
  await waitFor(() => expect(mocks.getLessonNotes).toHaveBeenCalledOnce());
  await act(async () => {});
  expect(screen.queryByRole("alert")).toBeNull();
  await userEvent.click(screen.getByTitle("Mở ghi chú"));
  expect(await screen.findByText("memo")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});
