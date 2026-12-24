// TM-U14 AC6–AC8: the profile page never shows, saves or announces one account's data under another, and an
// unconfirmed save stays unconfirmed. Persistence and the refusals themselves are proven in api and e2e.
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePage from "@/app/(main)/profile/page";

const mocks = vi.hoisted(() => ({
  useSession: vi.fn(),
  readProfile: vi.fn(),
  saveProfile: vi.fn(),
  getMyDashboard: vi.fn(),
  uploadUserAvatar: vi.fn(),
  push: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: mocks.push }));
vi.mock("@/lib/use-session", () => ({ useSession: mocks.useSession }));
vi.mock("@/app/action/profile", () => ({
  readProfile: mocks.readProfile,
  saveProfile: mocks.saveProfile,
}));
vi.mock("@/app/action/my-courses", () => ({
  getMyDashboard: mocks.getMyDashboard,
}));
vi.mock("@/lib/supabase", () => ({
  uploadUserAvatar: mocks.uploadUserAvatar,
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ order: async () => ({ data: [], error: null }) }),
      }),
    }),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("sonner", () => ({
  toast: { success: mocks.success, error: mocks.error },
}));

const session = (name: string) => ({
  key: name,
  userId: name,
  user: { id: name, email: `${name}@devspace.test`, user_metadata: {} },
});
const profile = (full_name: string) => ({
  full_name,
  gender: null,
  province: "Hà Nội",
  dob: null,
  avatar_url: null,
});
const ok = (full_name: string) => ({
  status: "ok" as const,
  data: profile(full_name),
});
const signIn = (name: string) =>
  mocks.useSession.mockReturnValue(session(name));
const nameField = () => screen.getByLabelText("Họ và tên");
const submit = () => fireEvent.submit(nameField().closest("form")!);
const onSaved = vi.fn();

async function openDialog(typed: string) {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Chỉnh sửa hồ sơ" }),
  );
  await user.clear(nameField());
  await user.type(nameField(), typed);
  return user;
}

beforeEach(() => {
  vi.resetAllMocks();
  signIn("first");
  mocks.readProfile.mockImplementation(async (key: string) =>
    ok(`Name of ${key}`),
  );
  mocks.getMyDashboard.mockResolvedValue({ courses: [] });
  window.addEventListener("profile-saved", onSaved);
});
afterEach(() => window.removeEventListener("profile-saved", onSaved));

describe("account changes", () => {
  it("drops the loaded profile and the open form at once when another account signs in", async () => {
    const ui = render(<ProfilePage />);
    await screen.findByRole("heading", { name: "Name of first" });
    await openDialog("typed by first");
    const second = Promise.withResolvers<unknown>();
    mocks.readProfile.mockReturnValueOnce(second.promise);
    signIn("second");
    ui.rerender(<ProfilePage />);
    await screen.findByText("Đang tải hồ sơ…");
    expect(screen.queryByText("Name of first")).toBeNull();
    expect(screen.queryByText("Hà Nội")).toBeNull();
    expect(screen.queryByLabelText("Họ và tên")).toBeNull();
    expect(mocks.readProfile).toHaveBeenLastCalledWith("second");
    await act(async () => second.resolve(ok("Name of second")));
    expect(
      screen.getByRole("heading", { name: "Name of second" }),
    ).toBeVisible();
  });

  it("ignores a read that answers after another account signed in", async () => {
    const first = Promise.withResolvers<unknown>();
    mocks.readProfile.mockReturnValueOnce(first.promise);
    const ui = render(<ProfilePage />);
    await screen.findByText("Đang tải hồ sơ…");
    signIn("second");
    ui.rerender(<ProfilePage />);
    await screen.findByRole("heading", { name: "Name of second" });
    await act(async () => first.resolve(ok("Name of first")));
    expect(
      screen.getByRole("heading", { name: "Name of second" }),
    ).toBeVisible();
    expect(screen.queryByText("Name of first")).toBeNull();
  });

  it.each([
    ["confirmed", ok("typed by first")],
    ["unconfirmed", { status: "unavailable" as const }],
  ])(
    "announces nothing when a save is %s after another account signed in",
    async (_name, answer) => {
      const save = Promise.withResolvers<unknown>();
      mocks.saveProfile.mockReturnValueOnce(save.promise);
      const ui = render(<ProfilePage />);
      await openDialog("typed by first");
      submit();
      await waitFor(() =>
        expect(mocks.saveProfile).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ full_name: "typed by first" }),
          "first",
        ),
      );
      signIn("second");
      ui.rerender(<ProfilePage />);
      await screen.findByRole("heading", { name: "Name of second" });
      const reads = mocks.readProfile.mock.calls.length;
      await act(async () => save.resolve(answer));
      expect(
        screen.getByRole("heading", { name: "Name of second" }),
      ).toBeVisible();
      expect(mocks.success).not.toHaveBeenCalled();
      expect(mocks.error).not.toHaveBeenCalled();
      expect(onSaved).not.toHaveBeenCalled();
      expect(mocks.readProfile).toHaveBeenCalledTimes(reads);
    },
  );

  it("does not save when the avatar upload finishes after another account signed in", async () => {
    const upload = Promise.withResolvers<string>();
    mocks.uploadUserAvatar.mockReturnValueOnce(upload.promise);
    URL.createObjectURL = vi.fn(() => "blob:avatar");
    const ui = render(<ProfilePage />);
    const user = await openDialog("typed by first");
    const file = new File(["x"], "a.png", { type: "image/png" });
    await user.upload(
      ui.container.querySelector<HTMLInputElement>('input[type="file"]')!,
      file,
    );
    submit();
    await waitFor(() =>
      expect(mocks.uploadUserAvatar).toHaveBeenCalledExactlyOnceWith(
        file,
        "first",
      ),
    );
    signIn("second");
    ui.rerender(<ProfilePage />);
    await screen.findByRole("heading", { name: "Name of second" });
    await act(async () => upload.resolve("first/avatar_1_a.png"));
    expect(mocks.saveProfile).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("clears private data, goes to login and stays silent about a pending save on sign-out", async () => {
    const save = Promise.withResolvers<unknown>();
    mocks.saveProfile.mockReturnValueOnce(save.promise);
    const ui = render(<ProfilePage />);
    await openDialog("typed by first");
    submit();
    await waitFor(() => expect(mocks.saveProfile).toHaveBeenCalledOnce());
    mocks.useSession.mockReturnValue(null);
    ui.rerender(<ProfilePage />);
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/login");
    await act(async () => save.resolve(ok("typed by first")));
    expect(ui.container).toHaveTextContent(/^$/);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });
});

it("tells a visitor without a session to sign in and goes to login", () => {
  mocks.useSession.mockReturnValue(null);
  render(<ProfilePage />);
  expect(mocks.error).toHaveBeenCalledExactlyOnceWith("Bạn chưa đăng nhập!");
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/login");
  expect(mocks.readProfile).not.toHaveBeenCalled();
});

describe("saving", () => {
  it("writes once for a repeated submit, then shows the saved profile and tells the header", async () => {
    const save = Promise.withResolvers<unknown>();
    mocks.saveProfile.mockReturnValue(save.promise);
    render(<ProfilePage />);
    await openDialog("New name");
    submit();
    submit();
    await waitFor(() => expect(mocks.saveProfile).toHaveBeenCalled());
    await act(async () => save.resolve(ok("New name")));
    expect(mocks.saveProfile).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: "New name" })).toBeVisible();
    expect(screen.queryByLabelText("Họ và tên")).toBeNull();
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("keeps the typed text and blocks another save when neither the save nor the reload is confirmed", async () => {
    mocks.saveProfile.mockRejectedValueOnce(new Error());
    render(<ProfilePage />);
    await openDialog("New name");
    mocks.readProfile.mockResolvedValueOnce({ status: "unavailable" });
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Không thể tải lại hồ sơ",
    );
    expect(nameField()).toHaveValue("New name");
    expect(screen.getByRole("button", { name: /Lưu thay đổi/ })).toBeDisabled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.saveProfile).toHaveBeenCalledOnce();
  });

  it("closes the form and asks for a sign-in when the save is refused with 401", async () => {
    mocks.saveProfile.mockResolvedValueOnce({ status: "refused", code: 401 });
    render(<ProfilePage />);
    await openDialog("New name");
    submit();
    await screen.findByText("Vui lòng đăng nhập lại.");
    expect(screen.queryByLabelText("Họ và tên")).toBeNull();
    expect(screen.queryByText("Name of first")).toBeNull();
    expect(mocks.success).not.toHaveBeenCalled();
  });
});

it("cannot edit an unavailable profile, keeps the course section usable and recovers on retry", async () => {
  mocks.readProfile.mockResolvedValueOnce({ status: "unavailable" });
  render(<ProfilePage />);
  await screen.findByText("Không thể tải hồ sơ.");
  expect(
    screen.getByRole("button", { name: "Chỉnh sửa hồ sơ" }),
  ).toBeDisabled();
  expect(screen.getByText("Bạn chưa tham gia khóa học nào.")).toBeVisible();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Tải lại" }));
  await screen.findByRole("heading", { name: "Name of first" });
  expect(screen.getByRole("button", { name: "Chỉnh sửa hồ sơ" })).toBeEnabled();
});
