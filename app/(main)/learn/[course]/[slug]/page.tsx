// app/learn/[course]/[slug]/page.tsx
import { redirect } from "next/navigation";
import { getLearnProgress, getLesson } from "@/lib/learn.server";
import { firstOutcome } from "@/lib/learn-api";
import { learningOrderRedirect } from "@/lib/my-learning-api";
import type { Chapter, Lessons } from "@/lib/supabase";
import LearnClient from "@/app/components/LearnClient"; // Import component con
import NotFoundLesson from "@/app/components/NotFoundLesson";
import LessonUnavailable from "@/app/components/LessonUnavailable";
import matter from "gray-matter";
import LessonContent from "@/app/components/LessonContent";

export interface lessonBasic {
  id: number;
  title: string;
  slug: string;
  has_video: boolean;
  has_exercise: boolean;
}

export type NextLesson = lessonBasic | null;
export type PrevLesson = lessonBasic | null;

// Helper lấy ID Youtube
function getYouTubeId(url: string | null) {
  if (!url) return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  return match && match[2].length === 11 ? match[2] : null;
}

export default async function LearnPage({
  params,
}: {
  params: Promise<{ course: string; slug: string }>;
}) {
  const { course, slug } = await params;

  // 1. One call: the API decides access, then returns the lesson, its private columns and the outline, so no lesson
  // column is read before the verdict and the page makes no Supabase read of its own (TM-U5).
  // The progress read runs beside it (the layout asks for the same one, so the render makes one call).
  const [read, progress] = await Promise.all([
    getLesson(course, slug),
    getLearnProgress(course),
  ]);
  // A refused progress read (access revoked between the two reads) redirects as the lesson read would; only an outage
  // of either shows the unavailable message, since without the progress the order check cannot run (TM-U13 AC9, G3).
  const outcome = firstOutcome([read, progress], course);
  if (outcome) {
    if ("redirect" in outcome) redirect(outcome.redirect);
    if ("notFound" in outcome) return <NotFoundLesson />;
    return <LessonUnavailable />;
  }
  if (read.status !== "ok" || progress.status !== "ok")
    return <LessonUnavailable />;
  const { lesson: lessonRow, content, video_url, isAdmin, user } = read.data;
  const lesson = lessonRow as unknown as Lessons;
  const chapters = read.data.chapters as unknown as Chapter[];
  // The learning-order check on the server (TM-U13 AC5): a lesson the learner has not reached is not sent, and the
  // client only says so and moves to the allowed lesson.
  const orderRedirect = learningOrderRedirect(
    progress.data,
    lesson.id,
    isAdmin,
  );

  // 2. Logic bài trước/sau
  const allLessons = read.data.chapters.flatMap((chapter) => chapter.lessons);
  const currentIndex = allLessons.findIndex((i) => i.id === lesson.id);
  const prevLesson = currentIndex > 0 ? allLessons[currentIndex - 1] : null;
  const nextLesson =
    currentIndex < allLessons.length - 1 ? allLessons[currentIndex + 1] : null;

  // 5. Xử lý content
  const { content: cleanContent } = matter(orderRedirect ? "" : content || "");
  const videoId = orderRedirect ? null : getYouTubeId(video_url);

  return (
    <LearnClient
      lesson={lesson}
      chapters={chapters}
      course={course}
      slug={slug}
      nextLesson={nextLesson}
      prevLesson={prevLesson}
      videoId={videoId}
      userId={user.id}
      orderRedirect={orderRedirect}
    >
      {orderRedirect ? null : <LessonContent content={cleanContent} />}
    </LearnClient>
  );
}
