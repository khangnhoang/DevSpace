import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Header from "@/app/components/Header";

import FinishCompletion from "@/app/(main)/learn/[course]/finish/_components/FinishCompletion";
const { signOut, push, useSession, readHeader, readFinish } = vi.hoisted(
  () => ({
    signOut: vi.fn(),
    push: vi.fn(),
    useSession: vi.fn(),
    readHeader: vi.fn(),
    readFinish: vi.fn(),
  }),
);
vi.mock("@/lib/supabase", () => ({
  searchLesson: vi.fn(),
  supabase: { auth: { signOut } },
}));
vi.mock("@/lib/use-session", () => ({ useSession }));
vi.mock("@/app/action/profile", () => ({ readHeader, readFinish }));
vi.mock("@/app/components/DownloadCertificateBtn", () => ({
  default: () => null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/image", () => ({
  default: () => <span data-testid="avatar-image" />,
}));

beforeEach(() => {
  signOut.mockReset().mockResolvedValue({ error: null });
  push.mockReset();
  useSession.mockReturnValue({
    key: "student",
    user: { email: "student@devspace.test" },
  });
  readHeader.mockResolvedValue({
    status: "ok",
    data: { role: "user", avatar_url: null },
  });
  readFinish.mockResolvedValue({ status: "ok", data: { full_name: null } });
});

describe("Header user menu", () => {
  it("closes the open menu when a signed-in user signs out", async () => {
    const user = userEvent.setup();
    render(<Header />);

    // The avatar button is the only button until the menu opens.
    await user.click(await screen.findByRole("button"));
    expect(screen.getByText("Hồ sơ cá nhân")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Đăng xuất" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Hồ sơ cá nhân")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Đăng xuất" }),
    ).not.toBeInTheDocument();
  });
});
it("drops late admin and certificate responses across account changes and sign-out", async () => {
  const header = Promise.withResolvers<unknown>(),
    finish = Promise.withResolvers<unknown>();
  readHeader
    .mockReturnValueOnce(header.promise)
    .mockResolvedValueOnce({ status: "unavailable" });
  readFinish.mockReturnValueOnce(finish.promise);
  const view = () => (
    <>
      <Header />
      <FinishCompletion course="demo" />
    </>
  );
  const ui = render(view());
  useSession.mockReturnValue({
    key: "second",
    user: { email: "new@devspace.test" },
  });
  ui.rerender(view());
  await screen.findByText("new");
  await act(async () => {
    header.resolve({
      status: "ok",
      data: { role: "admin", avatar_url: "old.png" },
    });
    finish.resolve({ status: "ok", data: { full_name: "Old" } });
  });
  await userEvent.setup().click(screen.getByRole("button"));
  expect(screen.getByText("new@devspace.test")).toBeInTheDocument();
  for (const text of ["Trang quản trị", "Old"])
    expect(screen.queryByText(text)).toBeNull();
  expect(screen.queryByTestId("avatar-image")).toBeNull();
  useSession.mockReturnValue(null);
  ui.rerender(view());
  expect(screen.queryByText("new")).toBeNull();
  expect(screen.getByText("Học viên")).toBeInTheDocument();
});
it("hides a loaded admin role, avatar and certificate name as soon as another account signs in", async () => {
  readHeader.mockResolvedValueOnce({
    status: "ok",
    data: { role: "admin", avatar_url: "old.png" },
  });
  readFinish.mockResolvedValueOnce({
    status: "ok",
    data: { full_name: "Old" },
  });
  const view = () => (
    <>
      <Header />
      <FinishCompletion course="demo" />
    </>
  );
  const ui = render(view());
  await screen.findByText("Old");
  await userEvent.setup().click(screen.getByRole("button"));
  expect(await screen.findByText("Trang quản trị")).toBeInTheDocument();
  expect(screen.getAllByTestId("avatar-image").length).toBeGreaterThan(0);
  // The new account's reads stay pending, so only the old answers could fill the screen.
  readHeader.mockReturnValue(new Promise(() => {}));
  readFinish.mockReturnValue(new Promise(() => {}));
  useSession.mockReturnValue({
    key: "second",
    user: { email: "new@devspace.test" },
  });
  ui.rerender(view());
  expect(screen.getByText("Đang tải...")).toBeInTheDocument();
  for (const text of ["Trang quản trị", "Old"])
    expect(screen.queryByText(text)).toBeNull();
  expect(screen.queryByTestId("avatar-image")).toBeNull();
});
it("shows the certificate name as loading until the session is known", () => {
  useSession.mockReturnValue(undefined);
  render(<FinishCompletion course="demo" />);
  expect(screen.getByText("Đang tải...")).toBeInTheDocument();
  expect(screen.queryByText("Học viên")).toBeNull();
});
