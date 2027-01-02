// Layer audit (QE-U6, AC11, 2026-11-07): the layer each row needs under the e2e rule of test-quality-strategy.
// Boundaries: persistence, refusal (server, database or Auth), failed request, permission, redirect, upload, layout
// (real browser: layout, engine or sandbox). A row that needs two names both; "guard client-only" marks a part a
// component test could cover. "client-only -> <file>" is a QE-F8 move candidate under __tests__/unit/components/.
// The audit changes no row, assertion or timeout.
//   [T1] permission: an enrolled student reads the lesson (server gate)
//   [T2] permission: an enrolled student sees the quiz, and the page holds no answer key or explanation (TM-U15 AC1)
//   [T3] persistence: a completed lesson's quiz shows its completed state, and its redo is graded by the server (TM-U15
//       AC6)
//   [T4] persistence: the comment is soft-deleted (cancel paths client-only)
//   [T5] layout: keyboard flow, 375px, stacking and dark scheme of the dialog
//   [T6] layout: Radix select, dark scheme and phone alignment (the filter logic is client-only ->
//       ProfilePage.test.tsx)
//   [T7] persistence, redirect: the profile card from stored progress leads to the next lesson
//   [T8] persistence: newest enrollment first (expand and collapse client-only -> ProfilePage.test.tsx)
//   [T11] layout: row height and no sideways scroll at 375px
//   [T9] layout: no sideways scroll at 375px
//   [T10] layout: the name and the edit button do not wrap at 768px
//   [T12] persistence, redirect: the complete button sends the student to the quiz and saves nothing
//   [T13] persistence: the server grades and stores each answer, a return resumes, and the last one saves the progress
//       and marks the sidebar of both tabs (TM-U15 AC2 to AC6, AC8, AC9)
//   [T14] persistence, redirect: the last lesson is saved and the finish page opens
//   TM-U13 (enrollment and progress through the API; T7 and T12 to T14 also assert AC10: no browser request to
//   either table or to a TM-U13 route and no socket):
//   [T15] redirect, permission: the learning order sends the student back from a lesson they have not reached, and
//       that lesson's content is not in the page they were sent (AC5)
//   [T16] persistence: a completion in one tab marks the sidebar of another open tab, and progress saved elsewhere
//       marks it when the tab regains focus (AC6)
//   [T17] persistence, redirect: "Tiếp tục học" reads the destination when pressed (AC7)
//   [T18] failure: a failed lesson completion shows its toast, stays on the lesson and saves nothing (AC9)
//   [T19] failure: a failed grading shows neither right nor wrong and keeps the choice, and a second press is graded
//       (TM-U15 AC7)
//   [T20] failure: a failed dashboard read shows the message instead of an empty list (AC9)
//   [T21] failure: a failed continue read shows the course page's retry state (AC9)
//   [T22] persistence, layout: at 375px the mobile menu opened after a completion in another tab shows its mark (AC6)
//   [T23] persistence: after a completion moves to the next lesson, that lesson's button is enabled and saves
//   [T24] [T25] persistence: the browser's Back to a quiz left by a link resumes it, or shows it completed, instead of
//       the page Next cached before the answer (TM-U15 AC5, AC6)
import type { Locator, Page } from "@playwright/test";
import { E2E_ORIGIN } from "../helpers/e2e-env";
import { authFile } from "./accounts";
import {
  backgroundOf,
  confirmDialogOf,
  expectDismissKeepsObject,
  expectFitsPhone,
  expectKeyboardFlow,
  expectOnTop,
  recordMutations,
} from "./confirm-dialog";
import { expect, test } from "./fixtures";
import { watchLearningRequests } from "./learning-requests";
import { observeSession } from "./session-diagnostics";
import {
  commentContent,
  commentDeletedAt,
  addStudentProgress,
  createCommentFixture,
  createCompletedStudentCourseFixture,
  createLearningCourseFixture,
  createTwoLessonCourseFixture,
  createStudentCourseFixtures,
  reserveStudentQuizAnswers,
  studentProgressOf,
  studentQuizAnswersOf,
} from "./service-role";

// The student is enrolled in the paid course with an approved payment.
test.use({ storageState: authFile("student") });

// The e2e API fails one route for a caller with this cookie (backend/e2e/main.ts); Next forwards it with the session.
const fault = (target: Page, value: string) =>
  target
    .context()
    .addCookies([{ name: "e2e-learn-fault", value, url: E2E_ORIGIN }]);

test("[T1] reads a lesson of the course they are enrolled in", async ({
  page,
}) => {
  await page.goto("/learn/javascript-can-ban/bien-va-kieu-du-lieu");
  await expect(page).toHaveURL(
    /\/learn\/javascript-can-ban\/bien-va-kieu-du-lieu$/,
  );
  await expect(
    page.getByText("Khai báo biến bằng let và const."),
  ).toBeVisible();
});

test("[T2] sees the first question of a lesson quiz, and neither the page nor its client payload holds an answer key or an explanation", async ({
  page,
}) => {
  const fixture = await createLearningCourseFixture(2);
  const url = `/learn/${fixture.slug}/${fixture.lessonSlug}/quiz`;
  const html = await (await page.goto(url))!.text();
  await expect(page.getByText("Câu 1 / 2")).toBeVisible();
  await expect(page.getByText(fixture.questions[0].question)).toBeVisible();

  // What a client navigation to the page receives.
  const payload = await (
    await page.request.get(url, { headers: { RSC: "1" } })
  ).text();
  for (const [name, body] of Object.entries({ html, payload })) {
    for (const question of fixture.questions) {
      expect(body, `${name} holds the question`).toContain(question.question);
      expect(body, `${name} holds the options`).toContain(question.options[3]);
      expect(body, `${name} leaks an explanation`).not.toContain(
        question.explanation,
      );
    }
    expect(body, `${name} names an answer key`).not.toMatch(
      /correct_?answer|explanation/i,
    );
  }
});

// The student completed this lesson in the seed, before any answer was stored.
test("[T3] sees the completed state of a finished lesson's quiz, and in its redo is told a wrong answer is wrong and the right one is right", async ({
  page,
}) => {
  await reserveStudentQuizAnswers([1]);
  await page.goto("/learn/javascript-can-ban/bien-va-kieu-du-lieu/quiz");
  await expect(page.getByText("Xuất sắc!")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Bài tiếp theo" }),
  ).toHaveAttribute("href", "/learn/javascript-can-ban/ham-va-vong-lap");

  await page.getByRole("button", { name: "Làm lại" }).click();
  await expect(page.getByText("Câu 1 / 2")).toBeVisible();
  await page.getByText("fixed", { exact: true }).click();
  await page.getByRole("button", { name: "Kiểm tra" }).click();
  await expect(page.getByText("Sai rồi, thử lại nhé")).toBeVisible();

  await page.getByRole("button", { name: "Làm lại" }).click();
  await page.getByText("let", { exact: true }).click();
  await page.getByRole("button", { name: "Kiểm tra" }).click();
  await expect(page.getByText("Chính xác!")).toBeVisible();
  expect(await studentQuizAnswersOf([1])).toMatchObject([
    { exercise_id: 1, last_answer: "a", attempts: 2 },
  ]);
});

// The confirm dialog of the comment delete (app/components/ConfirmDialog.tsx, learner tone). The row deletes its own
// E2E comment, never the seed one.
test.describe("confirm dialog on the lesson comments", () => {
  const LESSON_URL = "/learn/javascript-can-ban/bien-va-kieu-du-lieu";

  // The button has no text below the sm breakpoint, so it is found by its icon.
  async function openMenuOf(page: Page, label: string) {
    await page.goto(LESSON_URL);
    await page
      .locator("button")
      .filter({ has: page.locator("svg.lucide-message-square-text") })
      .click();
    const row = page.locator("div.group").filter({ hasText: label });
    await expect(row).toBeVisible();
    await row.getByRole("button").first().click();
    return row.getByRole("button", { name: "Xóa", exact: true });
  }

  test("[T4] deleting a comment shows it, is cancelled by Escape and cancel, and deletes it on confirm", async ({
    page,
  }) => {
    const comment = await createCommentFixture();
    const trigger = await openMenuOf(page, comment.label);
    const mutations = recordMutations(page);
    const dialog = confirmDialogOf(page);

    await expectDismissKeepsObject(
      page,
      () => trigger.click(),
      "Hủy",
      () => expect(trigger).toBeVisible(),
      mutations,
    );
    expect(await commentDeletedAt(comment.id)).toBeNull();

    await trigger.click();
    await expect(dialog).toContainText(comment.label);
    await expect(dialog).toContainText("không thể hoàn tác");
    await dialog
      .getByRole("button", { name: "Xóa bình luận", exact: true })
      .click();

    await expect(dialog).toBeHidden();
    // Soft-deleted comments are hidden from the API (SE-P4), so the row disappears and stays gone after a reload,
    // while the stored row keeps its content.
    await expect(page.getByText(comment.label)).toHaveCount(0);
    expect(await commentDeletedAt(comment.id)).not.toBeNull();
    expect(await commentContent(comment.id)).toBe(comment.label);
    await page.reload();
    await page
      .locator("button")
      .filter({ has: page.locator("svg.lucide-message-square-text") })
      .click();
    // The seed comment on this lesson is still listed, so the panel has loaded before the absence check.
    await expect(page.locator("div.group").first()).toBeVisible();
    await expect(page.getByText(comment.label)).toHaveCount(0);
  });

  test("[T5] the comment dialog is keyboard-usable, fits 375px, sits on top and stays white in a dark OS scheme", async ({
    page,
  }) => {
    const comment = await createCommentFixture();
    const trigger = await openMenuOf(page, comment.label);

    await expectKeyboardFlow(page, trigger);
    await trigger.click();
    await expectOnTop(page);
    await page.keyboard.press("Escape");

    await page.emulateMedia({ colorScheme: "dark" });
    await trigger.click();
    expect(await backgroundOf(page)).toBe("rgb(255, 255, 255)");
    await page.keyboard.press("Escape");
    await page.emulateMedia({ colorScheme: "light" });

    await page.setViewportSize({ width: 375, height: 812 });
    const phoneTrigger = await openMenuOf(page, comment.label);
    await phoneTrigger.click();
    await expectFitsPhone(page);
    await expectOnTop(page);
    await page.keyboard.press("Escape");
    expect(await commentDeletedAt(comment.id)).toBeNull();
  });
});

test("[T6] the transaction history filter is labelled, filters by status from mouse and keyboard and aligns left on a phone", async ({
  page,
}) => {
  await page.goto("/profile");
  const heading = page.getByRole("heading", { name: "Lịch sử giao dịch" });
  const filter = page.getByRole("combobox", { name: "Lọc theo trạng thái" });
  const history = page.getByRole("table");
  // The seed gives the student one approved payment and no other order.
  await expect(history).toContainText("Thành công");
  await expect(history).toContainText("199.000đ");

  await filter.click();
  await page.getByRole("option", { name: "Chờ duyệt" }).click();
  await expect(filter).toHaveText("Chờ duyệt");
  await expect(history).toContainText("Không tìm thấy giao dịch nào.");
  await expect(history).not.toContainText("Thành công");

  // Keyboard: open from the focused trigger, move to the next option and pick it; focus returns to the trigger.
  await filter.focus();
  await page.keyboard.press("Enter");
  // Radix moves focus to the selected option after the list opens; a key sent before that is lost.
  await expect(page.getByRole("option", { name: "Chờ duyệt" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("option", { name: "Thành công" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(filter).toHaveText("Thành công");
  await expect(filter).toBeFocused();
  await expect(history).toContainText("Thành công");

  // The list keeps the page's white surface in a dark OS scheme (the shadcn tokens would turn it dark).
  await page.emulateMedia({ colorScheme: "dark" });
  await filter.click();
  expect(
    await page
      .getByRole("listbox")
      .evaluate(
        (el) =>
          getComputedStyle(el.closest("[data-slot=select-content]")!)
            .backgroundColor,
      ),
  ).toBe("rgb(255, 255, 255)");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ colorScheme: "light" });

  // AF-P5: below md the heading and the filter start at the left edge of the history, which is a list of blocks there
  // (the table is hidden), instead of centring. The filter still narrows the blocks.
  await page.setViewportSize({ width: 375, height: 812 });
  const blocks = page.getByRole("list", { name: "Danh sách giao dịch" });
  await expect(blocks).toContainText("Thành công");
  const [headingBox, filterBox, blocksBox] = await Promise.all([
    heading.boundingBox(),
    filter.boundingBox(),
    blocks.boundingBox(),
  ]);
  expect(
    headingBox && blocksBox && Math.abs(headingBox.x - blocksBox.x) < 2,
    "the heading aligns with the blocks",
  ).toBe(true);
  expect(
    filterBox && blocksBox && filterBox.x - blocksBox.x < 40,
    "the filter starts near the blocks' left edge",
  ).toBe(true);

  await filter.click();
  await page.getByRole("option", { name: "Chờ duyệt" }).click();
  await expect(filter).toHaveText("Chờ duyệt");
  await expect(
    page.getByText("Không tìm thấy giao dịch nào.").filter({ visible: true }),
  ).toBeVisible();
  await expect(blocks).toHaveCount(0);
  await filter.click();
  await page.getByRole("option", { name: "Thành công" }).click();
  await expect(blocks).toContainText("Thành công");
});

// The student is enrolled in course 2 with lesson 3 done and lesson 4 open.
test("[T7] the course the student is on is a featured card that leads back to the next unfinished lesson", async ({
  page,
}) => {
  const browserRequests = watchLearningRequests(page.context());
  await page.goto("/profile");
  const card = page
    .getByRole("article")
    .filter({ hasText: "JavaScript căn bản" });
  await expect(
    card.getByRole("heading", { level: 3, name: "JavaScript căn bản" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);
  await expect(card).toContainText("1/2 bài học");
  await expect(
    card.getByRole("progressbar", { name: "Tiến độ khóa JavaScript căn bản" }),
  ).toHaveAttribute("aria-valuenow", "50");
  // The seed course has no image: the fallback renders, with an empty alt because the title is beside it.
  await expect(card.locator("img")).toHaveAttribute("src", /no-course-image/);
  await expect(card.locator("img")).toHaveAttribute("alt", "");

  const link = card.getByRole("link", { name: "Tiếp tục học" });
  await expect(link).toHaveAttribute(
    "href",
    "/learn/javascript-can-ban/ham-va-vong-lap",
  );
  // Four courses or fewer: no expand button.
  await expect(page.getByRole("button", { name: /^Xem tất cả/ })).toHaveCount(
    0,
  );

  await link.click();
  await expect(page).toHaveURL(/\/learn\/javascript-can-ban\/ham-va-vong-lap$/);
  await expect(
    page.getByText("Viết hàm với function và lặp bằng for."),
  ).toBeVisible();
  expect(browserRequests()).toEqual([]);
});

test("[T8] with more than four courses the featured card and three rows show first, newest enrollment first, and the rest expand and collapse in place", async ({
  page,
  serverRecords,
}) => {
  // QE-P7: this row once found the student signed out. The facts below say whether Auth recognises the saved session
  // and whether anything refreshed it, so a lost session is named instead of surfacing as a missing course card.
  const session = await observeSession(
    page.context(),
    "student",
    serverRecords,
  );
  session.requireRecognised();
  await session.log("start");
  const extra = await createStudentCourseFixtures(4);
  await page.goto("/profile");
  const cards = page.getByRole("article");
  const expand = page.getByRole("button", { name: "Xem tất cả (5)" });
  const shownExtras = async () =>
    (
      await Promise.all(
        extra.map((fixture) =>
          cards.filter({ hasText: fixture.label }).count(),
        ),
      )
    ).reduce((sum, count) => sum + count, 0);

  await session.explainSignedOut(page, () => expect(cards).toHaveCount(4));
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  // The only unfinished course with lessons is featured on top; the rows follow, the latest enrollment first.
  await expect(cards.first()).toContainText("JavaScript căn bản");
  await expect(
    cards.first().getByRole("link", { name: "Tiếp tục học" }),
  ).toBeVisible();
  await expect(cards.nth(1)).toContainText(extra[3].label);
  expect(await shownExtras(), "three of the four other courses show").toBe(3);

  const url = page.url();
  await expand.click();
  await expect(cards).toHaveCount(5);
  expect(await shownExtras(), "every course shows once expanded").toBe(4);
  const collapse = page.getByRole("button", { name: "Thu gọn" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  expect(page.url(), "the list expands in place").toBe(url);

  await collapse.click();
  await expect(cards).toHaveCount(4);
  await expect(expand).toBeVisible();
  await session.log("end");
});

test('[T11] a course without lessons reads "Chưa có bài học", a finished one "Hoàn thành" with its review link, and a row is at most 72px tall at 375px', async ({
  page,
}) => {
  const [empty] = await createStudentCourseFixtures(1);
  const done = await createCompletedStudentCourseFixture();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/profile");

  const emptyRow = page.getByRole("article").filter({ hasText: empty.label });
  await expect(
    emptyRow.getByRole("heading", { level: 3, name: empty.label }),
  ).toBeVisible();
  await expect(emptyRow).toContainText("Chưa có bài học");
  await expect(emptyRow).not.toContainText("0/0");
  await expect(emptyRow.getByRole("progressbar")).toHaveCount(0);
  await expect(
    emptyRow.getByRole("link", { name: "Xem khóa học" }),
  ).toHaveAttribute("href", `/course/${empty.slug}`);
  await expect(emptyRow.locator("img")).toHaveAttribute(
    "src",
    /no-course-image/,
  );

  const doneRow = page.getByRole("article").filter({ hasText: done.label });
  await expect(doneRow).toContainText("Hoàn thành");
  await expect(doneRow.locator("svg.lucide-circle-check-big")).toHaveCount(1);
  await expect(doneRow.getByRole("link", { name: "Ôn lại" })).toHaveAttribute(
    "href",
    `/learn/${done.slug}/${done.lessonSlug}`,
  );

  for (const row of [
    emptyRow,
    doneRow,
    page.getByRole("article").filter({ hasText: "JavaScript căn bản" }),
  ]) {
    await expect(row).toBeVisible();
  }
  for (const row of [emptyRow, doneRow]) {
    const box = await row.boundingBox();
    expect(box && box.height <= 72, `a row is ${box?.height}px tall`).toBe(
      true,
    );
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
    "the page scrolls sideways",
  ).toBe(true);
});

const overflows = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => el.scrollWidth > el.clientWidth);

test("[T9] at 375px the page and the history do not scroll sideways, the payment reads 199.000đ with a date without seconds and the courses start on the first screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/profile");
  const blocks = page.getByRole("list", { name: "Danh sách giao dịch" });
  await expect(blocks).toContainText("199.000đ");
  await expect(blocks).toContainText("Thành công");
  expect(await blocks.innerText()).toMatch(
    /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}(?!:\d)/,
  );

  expect(await overflows(page, "html"), "the page scrolls sideways").toBe(
    false,
  );
  // The frame clips what overflows it, so check that every part of every block sits inside the list.
  expect(
    await blocks.evaluate((list) =>
      Array.from(list.querySelectorAll("*")).some(
        (el) =>
          el.getBoundingClientRect().right >
          list.getBoundingClientRect().right + 1,
      ),
    ),
    "a block part sticks out of the history",
  ).toBe(false);

  const heading = page.getByRole("heading", { name: "Khóa học của tôi" });
  const box = await heading.boundingBox();
  expect(
    box && box.y < 812,
    "the courses heading starts within the first 812px",
  ).toBe(true);
});

test("[T10] at 768px the name and the edit button do not wrap", async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/profile");
  const button = page.getByRole("button", { name: "Chỉnh sửa hồ sơ" });
  const name = page.getByRole("heading", {
    level: 2,
    name: "Lê Minh Học Viên",
  });
  await expect(button).toBeVisible();
  // One line of text each: the label is not split across lines (text nodes only, the icon sits at its own height).
  const lines = (locator: Locator) =>
    locator.evaluate((el) => {
      const tops = new Set<number>();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of Array.from(range.getClientRects()))
          tops.add(Math.round(rect.top));
      }
      return tops.size;
    });
  expect(await lines(button), "the button label wraps").toBeLessThanOrEqual(1);
  expect(await lines(name), "the name wraps").toBe(1);
  expect(await overflows(page, "html"), "the page scrolls sideways").toBe(
    false,
  );
});

// M5 / M5b: the lesson complete button and the quiz save progress through the API. Each row uses its own
// course fixture with one lesson, so the progress it causes (or does not) is the only progress of that lesson.
test.describe("lesson completion", () => {
  const COMPLETE = /Đến bài sau/;

  test("[T12] completing a lesson that has exercises sends the student to its quiz and saves no progress", async ({
    page,
  }) => {
    const fixture = await createLearningCourseFixture(2);
    const browserRequests = watchLearningRequests(page.context());
    await page.goto(`/learn/${fixture.slug}/${fixture.lessonSlug}`);

    await page.getByRole("button", { name: COMPLETE }).click();

    await expect(
      page.getByText("Bạn cần hoàn thành bài tập trước!"),
    ).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/learn/${fixture.slug}/${fixture.lessonSlug}/quiz$`),
    );
    await expect(page.getByText("Câu 1 / 2")).toBeVisible();
    expect(await studentProgressOf(fixture.lessonId)).toBe(0);
    expect(browserRequests()).toEqual([]);
  });

  test("[T13] a quiz is graded and stored answer by answer, resumes at the unsolved question after a reload, completes with the last right answer and marks the lesson in both open tabs, and a redo keeps the completion", async ({
    page,
  }) => {
    const fixture = await createLearningCourseFixture(2);
    const [first, second] = fixture.questions;
    const ids = [first.id, second.id];
    const lessonUrl = `/learn/${fixture.slug}/${fixture.lessonSlug}`;
    const browserRequests = watchLearningRequests(page.context());
    // The page records its own copy of each action's answer: React closes the response once it has the value, and the
    // browser may drop the body before Playwright can read it.
    await page.addInitScript(() => {
      const send = window.fetch;
      const bodies: string[] = [];
      Object.assign(window, { postBodies: bodies });
      window.fetch = async (input, init) => {
        const response = await send(input, init);
        if (init?.method === "POST")
          void response
            .clone()
            .text()
            .then((body) => bodies.push(body));
        return response;
      };
    });
    const gradedBodies = () =>
      page.evaluate(() =>
        (window as unknown as { postBodies: string[] }).postBodies.filter(
          (body) => /"correct":(true|false)/.test(body),
        ),
      );
    const pick = async (question: typeof first, option: number) => {
      await page.getByText(question.options[option], { exact: true }).click();
      const before = (await gradedBodies()).length;
      await page.getByRole("button", { name: "Kiểm tra" }).click();
      await expect
        .poll(async () => (await gradedBodies()).length)
        .toBe(before + 1);
      // Not even the answer to a wrong try tells the key or the explanation (AC1).
      const body = (await gradedBodies())[before];
      expect(body).not.toContain(question.explanation);
      expect(body).not.toMatch(/correct_?answer/i);
    };
    const marks = (target: Page) =>
      target
        .locator("div.lg\\:block")
        .first()
        .locator(`a[href="${lessonUrl}"] svg.lucide-check`);

    const other = await page.context().newPage();
    await other.goto(lessonUrl);
    await page.goto(`${lessonUrl}/quiz`);
    await pick(first, (first.correct + 1) % 4);
    await expect(page.getByText("Sai rồi, thử lại nhé")).toBeVisible();
    await page.getByRole("button", { name: "Làm lại" }).click();
    await pick(first, first.correct);
    await page.getByRole("button", { name: "Câu tiếp theo" }).click();
    await expect(page.getByText("Câu 2 / 2")).toBeVisible();
    expect(await studentProgressOf(fixture.lessonId)).toBe(0);

    await page.reload();
    await expect(page.getByText("Câu 2 / 2")).toBeVisible();
    await expect(page.getByText(second.question)).toBeVisible();
    await expect(marks(page)).toHaveCount(0);
    await pick(second, second.correct);
    const finish = page.getByRole("button", { name: "Hoàn thành bài học" });
    await expect(finish).toBeVisible();
    // The completion comes from the grading, before the button is pressed.
    expect(await studentProgressOf(fixture.lessonId)).toBe(1);
    await expect(marks(page)).toHaveCount(1);
    await expect(marks(other)).toHaveCount(1);
    const stored = await studentQuizAnswersOf(ids);
    expect(stored).toEqual([
      {
        exercise_id: first.id,
        last_answer: "abcd"[first.correct],
        attempts: 2,
        solved_at: expect.any(String),
      },
      {
        exercise_id: second.id,
        last_answer: "abcd"[second.correct],
        attempts: 1,
        solved_at: expect.any(String),
      },
    ]);

    await finish.click();
    await expect(page.getByText("Xuất sắc!")).toBeVisible();
    await expect(page.getByRole("button", { name: "Kiểm tra" })).toHaveCount(0);
    // The only lesson of the course has no next one, so the timer leads home.
    await page.waitForURL(new URL("/", E2E_ORIGIN).href);

    await page.goto(`${lessonUrl}/quiz`);
    await expect(page.getByText("Xuất sắc!")).toBeVisible();
    await expect(page.getByRole("link", { name: "Bài tiếp theo" })).toHaveCount(
      0,
    );
    await page.getByRole("button", { name: "Làm lại" }).click();
    await expect(page.getByText("Câu 1 / 2")).toBeVisible();
    await pick(first, (first.correct + 1) % 4);
    await expect(page.getByText("Sai rồi, thử lại nhé")).toBeVisible();
    expect(await studentQuizAnswersOf(ids)).toEqual([
      {
        ...stored[0],
        last_answer: "abcd"[(first.correct + 1) % 4],
        attempts: 3,
      },
      stored[1],
    ]);
    expect(await studentProgressOf(fixture.lessonId)).toBe(1);
    expect(browserRequests()).toEqual([]);
  });

  test.describe("a quiz left by a link and opened again with the browser's Back", () => {
    const open = async (page: Page) => {
      const fixture = await createLearningCourseFixture(2);
      const lessonUrl = `/learn/${fixture.slug}/${fixture.lessonSlug}`;
      await page.goto(`${lessonUrl}/quiz`);
      return { questions: fixture.questions, lessonUrl };
    };
    const solve = async (
      page: Page,
      question: { options: string[]; correct: number },
    ) => {
      await page
        .getByText(question.options[question.correct], { exact: true })
        .click();
      await page.getByRole("button", { name: "Kiểm tra" }).click();
    };
    // The link and Back are navigations inside the app, so Next answers Back from its own cache.
    const leaveAndReturn = async (page: Page, lessonUrl: string) => {
      await page.getByRole("link", { name: /Quay lại bài học/ }).click();
      await expect(page).toHaveURL(new RegExp(`${lessonUrl}$`));
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${lessonUrl}/quiz$`));
    };

    test("[T24] resumes at the second question after the first was solved", async ({
      page,
    }) => {
      const { questions, lessonUrl } = await open(page);
      await solve(page, questions[0]);
      await expect(
        page.getByRole("button", { name: "Câu tiếp theo" }),
      ).toBeVisible();
      await leaveAndReturn(page, lessonUrl);
      await expect(page.getByText("Câu 2 / 2")).toBeVisible();
      await expect(page.getByText(questions[1].question)).toBeVisible();
    });

    test("[T25] shows the completed state after the last right answer, without its finish button pressed", async ({
      page,
    }) => {
      const { questions, lessonUrl } = await open(page);
      await solve(page, questions[0]);
      await page.getByRole("button", { name: "Câu tiếp theo" }).click();
      await solve(page, questions[1]);
      await expect(
        page.getByRole("button", { name: "Hoàn thành bài học" }),
      ).toBeVisible();
      await leaveAndReturn(page, lessonUrl);
      await expect(page.getByText("Xuất sắc!")).toBeVisible();
      await expect(page.getByRole("button", { name: "Làm lại" })).toBeVisible();
    });
  });

  test("[T14] completing the last lesson of a course without exercises saves the progress and reaches the finish page", async ({
    page,
  }) => {
    const fixture = await createLearningCourseFixture(0);
    const browserRequests = watchLearningRequests(page.context());
    await page.goto(`/learn/${fixture.slug}/${fixture.lessonSlug}`);

    await page.getByRole("button", { name: COMPLETE }).click();

    await expect(page.getByText("Đã hoàn thành bài học!")).toBeVisible();
    // The app pushes to the finish page after a timer; the URL wait covers it without a fixed sleep.
    await page.waitForURL(`**/learn/${fixture.slug}/finish`);
    await expect(
      page.getByRole("heading", {
        name: "Chúc mừng bạn đã hoàn thành khóa học!",
      }),
    ).toBeVisible();
    expect(await studentProgressOf(fixture.lessonId)).toBe(1);
    expect(browserRequests()).toEqual([]);
  });

  for (const kind of ["500", "malformed"]) {
    test(`[T18] a lesson completion answered by ${kind === "500" ? "an API 500" : "a malformed 200"} shows the error toast, stays on the lesson and saves nothing`, async ({
      page,
    }) => {
      const fixture = await createLearningCourseFixture(0);
      const lessonUrl = `/learn/${fixture.slug}/${fixture.lessonSlug}`;
      await fault(page, `progress-write.${kind}`);
      await page.goto(lessonUrl);

      await page.getByRole("button", { name: COMPLETE }).click();

      await expect(page.getByText("Có lỗi khi lưu tiến độ")).toBeVisible();
      await expect(page.getByText("Đã hoàn thành bài học!")).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`${lessonUrl}$`));
      expect(await studentProgressOf(fixture.lessonId)).toBe(0);
    });
  }

  for (const kind of ["500", "malformed"]) {
    test(`[T19] a quiz answer whose grading is answered by ${kind === "500" ? "an API 500" : "a malformed 200"} shows the error, neither right nor wrong, keeps the question and the choice, and a second press is graded`, async ({
      page,
    }) => {
      const fixture = await createLearningCourseFixture(1);
      const quizUrl = `/learn/${fixture.slug}/${fixture.lessonSlug}/quiz`;
      await fault(page, `quiz-answer.${kind}`);
      await page.goto(quizUrl);
      const [question] = fixture.questions;
      await page
        .getByText(question.options[question.correct], { exact: true })
        .click();
      const check = page.getByRole("button", { name: "Kiểm tra" });
      await check.click();

      await expect(
        page.getByText("Không thể chấm câu trả lời. Vui lòng thử lại."),
      ).toBeVisible();
      await expect(page.getByText(/Chính xác!|Sai rồi/)).toHaveCount(0);
      await expect(page.getByText(question.question)).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${quizUrl}$`));
      expect(await studentQuizAnswersOf([question.id])).toEqual([]);
      expect(await studentProgressOf(fixture.lessonId)).toBe(0);

      await page.context().clearCookies({ name: "e2e-learn-fault" });
      // The choice is still there: the button works without picking it again.
      await check.click();
      await page.getByRole("button", { name: "Hoàn thành bài học" }).click();
      await expect(page.getByText("Xuất sắc!")).toBeVisible();
      expect(await studentProgressOf(fixture.lessonId)).toBe(1);
    });
  }
});

// TM-U13: each row owns a two-lesson course the student is enrolled in with no progress, so the learning order
// allows only the first lesson and every mark or destination comes from the row's own writes.
test.describe("learning order, sidebar marks and continue (TM-U13)", () => {
  const COMPLETE = /Đến bài sau/;
  const sidebarMark = (target: Page, courseSlug: string, lessonSlug: string) =>
    target
      .locator("div.lg\\:block")
      .first()
      .locator(`a[href="/learn/${courseSlug}/${lessonSlug}"] svg.lucide-check`);

  test("[T15] a lesson the student has not reached sends them to the allowed one with the message, without its content, and opens once the lesson before it is done", async ({
    page,
  }) => {
    const fixture = await createTwoLessonCourseFixture();
    const browserRequests = watchLearningRequests(page.context());
    const secondUrl = `/learn/${fixture.slug}/${fixture.second.slug}`;

    const response = await page.goto(secondUrl);
    expect(
      await response!.text(),
      "the server sent the content of a lesson the order check refused",
    ).not.toContain(fixture.second.content);
    await expect(
      page.getByText("Bạn chưa học đến bài này, vui lòng học theo khóa học"),
    ).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/learn/${fixture.slug}/${fixture.first.slug}$`),
    );
    await expect(page.getByText(fixture.first.content)).toBeVisible();
    await expect(page.getByText(fixture.second.content)).toHaveCount(0);

    await addStudentProgress(fixture.first.id);
    await page.goto(secondUrl);
    await expect(page.getByText(fixture.second.content)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${secondUrl}$`));
    // A completed lesson still opens.
    await page.goto(`/learn/${fixture.slug}/${fixture.first.slug}`);
    await expect(page.getByText(fixture.first.content)).toBeVisible();
    expect(browserRequests()).toEqual([]);
  });

  // BL-P21: hosted held lesson slugs that end in a line break, listed in the sidebar but not found when opened.
  test("[T15a] opens lessons whose stored slugs end in a line break, by the order redirect and by each link", async ({
    page,
  }) => {
    const fixture = await createTwoLessonCourseFixture("\n");
    const url = (lesson: { slug: string }) =>
      `/learn/${fixture.slug}/${encodeURIComponent(lesson.slug)}`;
    const content = (lesson: { content: string }) =>
      page.getByText(lesson.content);

    await page.goto(url(fixture.second));
    await expect(page).toHaveURL(new RegExp(`${url(fixture.first)}$`));
    await expect(content(fixture.first)).toBeVisible();

    await addStudentProgress(fixture.first.id);
    await page.reload();
    await page.getByRole("link", { name: "Bài sau", exact: true }).click();
    await expect(content(fixture.second)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${url(fixture.second)}$`));
    await expect(
      page.getByRole("link", { name: "Bài sau", exact: true }),
      "the last lesson has no next one",
    ).toHaveCount(0);

    await page.getByRole("link", { name: "Bài trước", exact: true }).click();
    await expect(content(fixture.first)).toBeVisible();
    await page.getByRole("link", { name: fixture.second.title }).click();
    await expect(content(fixture.second)).toBeVisible();
  });

  test("[T16] a completion marks the sidebar of another open tab without a reload, and progress saved elsewhere marks it when the tab regains focus", async ({
    page,
  }) => {
    const fixture = await createTwoLessonCourseFixture();
    const browserRequests = watchLearningRequests(page.context());
    const firstUrl = `/learn/${fixture.slug}/${fixture.first.slug}`;
    const other = await page.context().newPage();
    await other.goto(firstUrl);
    await expect(other.getByText(fixture.first.content)).toBeVisible();
    // Survives only if the tab is not reloaded.
    await other.evaluate(() => {
      (window as unknown as { e2eTab: string }).e2eTab = "kept";
    });
    await expect(
      sidebarMark(other, fixture.slug, fixture.first.slug),
    ).toHaveCount(0);

    await page.goto(firstUrl);
    await page.getByRole("button", { name: COMPLETE }).click();
    await expect(page.getByText("Đã hoàn thành bài học!")).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/learn/${fixture.slug}/${fixture.second.slug}$`),
    );
    await expect(
      sidebarMark(page, fixture.slug, fixture.first.slug),
    ).toHaveCount(1);

    await expect(
      sidebarMark(other, fixture.slug, fixture.first.slug),
    ).toHaveCount(1);
    await expect(
      sidebarMark(other, fixture.slug, fixture.second.slug),
    ).toHaveCount(0);

    await addStudentProgress(fixture.second.id);
    await other.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      sidebarMark(other, fixture.slug, fixture.second.slug),
    ).toHaveCount(1);
    expect(
      await other.evaluate(
        () => (window as unknown as { e2eTab?: string }).e2eTab,
      ),
    ).toBe("kept");
    await expect(other).toHaveURL(new RegExp(`${firstUrl}$`));
    expect(browserRequests()).toEqual([]);
  });

  test("[T23] after a completion moves to the next lesson, its button is enabled and a press saves it and opens the finish page", async ({
    page,
  }) => {
    const fixture = await createTwoLessonCourseFixture();
    const browserRequests = watchLearningRequests(page.context());
    await page.goto(`/learn/${fixture.slug}/${fixture.first.slug}`);
    await page.getByRole("button", { name: COMPLETE }).click();
    await expect(page).toHaveURL(
      new RegExp(`/learn/${fixture.slug}/${fixture.second.slug}$`),
    );
    await expect(page.getByText(fixture.second.content)).toBeVisible();

    // The first lesson's lock, kept after its save, must not reach the next lesson's button.
    const next = page.getByRole("button", { name: COMPLETE });
    await expect(next).toBeEnabled();
    await next.click();
    await expect.poll(() => studentProgressOf(fixture.second.id)).toBe(1);
    await expect(page).toHaveURL(new RegExp(`/learn/${fixture.slug}/finish$`));
    expect(browserRequests()).toEqual([]);
  });

  test("[T22] at 375px, the mobile menu opened after a completion in another tab marks that lesson", async ({
    page,
  }) => {
    const fixture = await createTwoLessonCourseFixture();
    // Both tabs share the context the watcher follows: the completion and the menu's refetch go through Next only.
    const browserRequests = watchLearningRequests(page.context());
    const firstUrl = `/learn/${fixture.slug}/${fixture.first.slug}`;
    const phone = { width: 375, height: 812 };
    await page.setViewportSize(phone);
    await page.goto(firstUrl);
    await expect(page.getByText(fixture.first.content)).toBeVisible();

    const other = await page.context().newPage();
    await other.setViewportSize(phone);
    await other.goto(firstUrl);
    await other.getByRole("button", { name: COMPLETE }).click();
    await expect(other.getByText("Đã hoàn thành bài học!")).toBeVisible();
    await expect.poll(() => studentProgressOf(fixture.first.id)).toBe(1);

    // The mobile list mounts only now, after the completion it could not hear; the layout's marks are older.
    await page.getByRole("button", { name: "Mục lục" }).click();
    const menu = page.locator("div.fixed.inset-0");
    await expect(menu.getByText("Danh sách bài học")).toBeVisible();
    await expect(
      menu.locator(`a[href="${firstUrl}"] svg.lucide-check`),
    ).toHaveCount(1);
    await expect(page).toHaveURL(new RegExp(`${firstUrl}$`));
    expect(browserRequests()).toEqual([]);
  });

  test('[T17] "Tiếp tục học ngay" goes to the lesson after progress saved since the course page opened', async ({
    page,
  }) => {
    const fixture = await createTwoLessonCourseFixture();
    const browserRequests = watchLearningRequests(page.context());
    await page.goto(`/course/${fixture.slug}`);
    const resume = page.getByRole("button", { name: "Tiếp tục học ngay" });
    await expect(resume).toBeEnabled();

    await addStudentProgress(fixture.first.id);
    await resume.click();
    await expect(page).toHaveURL(
      new RegExp(`/learn/${fixture.slug}/${fixture.second.slug}$`),
    );
    await expect(page.getByText(fixture.second.content)).toBeVisible();
    expect(browserRequests()).toEqual([]);
  });
});

test.describe("failed reads of the course page and the profile (TM-U13 AC9)", () => {
  for (const kind of ["500", "malformed"]) {
    test(`[T20] a dashboard read answered by ${kind === "500" ? "an API 500" : "a malformed 200"} shows the message instead of an empty course list`, async ({
      page,
    }) => {
      await fault(page, `dashboard.${kind}`);
      await page.goto("/profile");
      await expect(
        page.getByText("Không thể tải khóa học của bạn"),
      ).toBeVisible();
      await expect(
        page.getByText("Bạn chưa tham gia khóa học nào."),
      ).toHaveCount(0);
      await expect(page.getByRole("article")).toHaveCount(0);
    });
  }

  test("[T21] a failed continue read shows the retry state on the course page and stays there, and the retry brings the button back", async ({
    page,
  }) => {
    await fault(page, "continue.500");
    await page.goto("/course/javascript-can-ban");
    await page.getByRole("button", { name: "Tiếp tục học ngay" }).click();
    await expect(
      page.getByText("Không thể kiểm tra trạng thái khóa học."),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/course\/javascript-can-ban$/);

    await page.context().clearCookies({ name: "e2e-learn-fault" });
    await page.getByRole("button", { name: "Thử lại kiểm tra" }).click();
    await expect(
      page.getByRole("button", { name: "Tiếp tục học ngay" }),
    ).toBeEnabled();
  });
});
