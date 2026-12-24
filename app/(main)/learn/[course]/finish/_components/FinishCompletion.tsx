"use client"; // 👈 1. Đánh dấu Client Component

import { useSession } from "@/lib/use-session";
import { useProfile } from "@/lib/use-profile";
import { readFinish } from "@/app/action/profile";
import Link from "next/link";
import { Home } from "lucide-react";
import DownloadCertificateBtn from "@/app/components/DownloadCertificateBtn";
export default function FinishCompletion({ course }: { course: string }) {
  const session = useSession();
  const answer = useProfile(session?.key, readFinish);
  const missing = answer?.status === "refused" && answer.code === 404;
  const failed = answer && answer.status !== "ok" && !missing;
  const studentName =
    session === null
      ? "Học viên"
      : !session || !answer
        ? "Đang tải..."
        : failed
          ? "Không thể tải tên học viên."
          : (answer.status === "ok" && answer.data.full_name) ||
            session.user.email?.split("@")[0] ||
            "Học viên";
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-white p-4 text-center">
      <div className="mb-8 animate-bounce text-6xl">🏆</div>
      <h1 className="text-4xl font-bold text-gray-900 mb-4">
        Chúc mừng bạn đã hoàn thành khóa học!
      </h1>
      <p className="text-gray-600 mb-8 max-w-md">
        Bạn đã xuất sắc vượt qua tất cả bài học. Đây là thành quả xứng đáng cho
        nỗ lực của bạn.
      </p>

      {/* CÁI CHỨNG CHỈ */}
      {/* Thêm id để cái nút Download nó biết chụp khu vực nào */}
      <div
        id="certificate-area"
        className="w-full max-w-2xl bg-slate-50 border-4 border-double border-yellow-400 p-10 rounded-lg shadow-xl mb-10 relative text-center"
      >
        <div className="absolute top-0 left-0 w-full h-full border border-gray-200 m-2 pointer-events-none"></div>
        <h2 className="text-3xl font-serif text-gray-800 mb-2">
          CERTIFICATE OF COMPLETION
        </h2>
        <p className="text-gray-500 mb-6">This is to certify that</p>

        {/* Tên người dùng Dynamic */}
        <p className="text-4xl font-bold text-blue-600 mb-6 font-serif uppercase">
          {studentName}
        </p>

        <p className="text-gray-500">Has successfully completed the course</p>
        <p className="text-xl font-bold text-gray-800 mt-2 uppercase">
          {course.replace("-", " ")}{" "}
          {/* Fix nhẹ cái slug cho đẹp (vd: html-css -> html css) */}
        </p>
      </div>

      <div className="flex gap-4">
        <Link
          href="/"
          className="flex items-center gap-2 px-6 py-3 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200"
        >
          <Home size={20} /> Về trang chủ
        </Link>

        {/* Nút download giữ nguyên */}
        {session && answer && !failed && <DownloadCertificateBtn />}
      </div>
    </div>
  );
}
