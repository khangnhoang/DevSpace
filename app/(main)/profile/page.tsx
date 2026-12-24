"use client";

import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CourseRow, FeaturedCourseCard } from "./CourseCard";
import { getMyDashboard } from "@/app/action/my-courses";
import { supabase, uploadUserAvatar } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import { User } from "@supabase/supabase-js";
import type { DashboardCourse } from "@/lib/types";
import {
  Camera,
  X,
  Save,
  Loader2,
  Edit,
  History,
  CheckCircle,
  Clock,
  AlertCircle,
  BookOpen,
  Filter,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { GENDER_OPTIONS, PROVINCES } from "@/lib/constants";
import CustomAvatar from "@/app/components/CustomAvatar";
import { useSession } from "@/lib/use-session";
import { readProfile, saveProfile } from "@/app/action/profile";
import { formatDateTime, formatVnd } from "@/lib/format-vi";
import type { ProfileData } from "@/lib/schemas/own-profile";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { layoutCourses } from "@/lib/profile-courses";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  profileSchema,
  type ProfileFormInput,
  type ProfileFormValues,
} from "@/lib/schemas/learner-forms";

const STATUS_FILTERS = [
  { value: "all", label: "Tất cả trạng thái" },
  { value: "success", label: "Thành công" },
  { value: "pending", label: "Chờ duyệt" },
  { value: "failed", label: "Thất bại" },
] as const;

// --- SKELETON ---
const ProfileSkeleton = () => {
  return (
    <div className="bg-[#F9FAFB] min-h-screen w-full flex flex-col lg:flex-row p-4 gap-4">
      <div className="w-full lg:w-1/4 flex items-center gap-4 lg:flex-col bg-white border border-gray-200 p-4 lg:p-6 rounded-xl h-fit shadow-sm animate-pulse">
        <div className="w-16 h-16 lg:w-32 lg:h-32 shrink-0 rounded-full bg-gray-200"></div>
        <div className="flex flex-col items-start lg:items-center gap-2 w-full lg:mt-2">
          <div className="h-6 w-3/4 bg-gray-200 rounded"></div>
          <div className="h-4 w-1/2 bg-gray-200 rounded"></div>
        </div>
      </div>
      <div className="w-full lg:w-3/4 flex flex-col gap-6 animate-pulse">
        <div className="h-8 w-48 bg-gray-200 rounded"></div>
        {[1, 2].map((i) => (
          <div
            key={i}
            className="bg-white border border-gray-200 rounded-xl p-6 shadow-sm"
          >
            <div className="h-20 bg-gray-200 rounded"></div>
          </div>
        ))}
      </div>
    </div>
  );
};

interface EditProfileFormData extends ProfileFormValues {
  file: File | null;
}

// --- MODAL CHỈNH SỬA PROFILE ---
interface EditProfileModalProps {
  userProfile: ProfileData | null;
  onClose: () => void;
  // Resolves true only when the profile was saved: a failed save keeps the dialog open with what was typed.
  onSave: (formData: EditProfileFormData) => Promise<boolean>;
}

interface TransactionRow {
  id: number | string;
  course_id: number;
  amount: number;
  status: string;
  created_at: string;
  courses?: { name?: string | null } | null;
}

// The shadcn controls are restyled here to keep the look this form always had; the generated files stay generic.
const PROFILE_CONTROL =
  "h-auto w-full rounded-lg border-gray-300 p-2 text-base text-gray-500 shadow-none focus-visible:border-gray-300 focus-visible:ring-2 focus-visible:ring-blue-500 md:text-base";
const PROFILE_LABEL = "text-sm leading-5 font-medium text-gray-700";

const EditProfileModal = ({
  userProfile,
  onClose,
  onSave,
}: EditProfileModalProps) => {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ProfileFormInput, unknown, ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      full_name: userProfile?.full_name || "",
      gender: userProfile?.gender || "",
      dob: userProfile?.dob || "",
      province: userProfile?.province || "",
    },
  });

  const [previewAvatar, setPreviewAvatar] = useState<string | null>(
    userProfile?.avatar_url || null,
  );
  const [fileToUpload, setFileToUpload] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // Set before the first await: the resolver runs before React Hook Form sets isSubmitting, so a second
  // submit can pass a state-only check.
  const savingRef = useRef(false);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setFileToUpload(file);
      setPreviewAvatar(URL.createObjectURL(file));
    }
  };

  const saveProfile = async (values: ProfileFormValues) => {
    if (savingRef.current || !userProfile) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const saved = await onSave({
        ...values,
        file: fileToUpload,
      });
      if (saved) onClose();
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };
  const handleSaveClick = (event: React.FormEvent<HTMLFormElement>) =>
    handleSubmit(saveProfile)(event);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSaveClick}
        noValidate
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
          <h3 className="font-bold text-lg text-gray-800">Cập nhật hồ sơ</h3>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-1 hover:bg-gray-200 rounded-full transition"
          >
            <X size={20} className="text-gray-500" />
          </button>
        </div>

        {!userProfile && (
          <p role="alert" className="p-3 text-red-700">
            Không thể tải lại hồ sơ. Hãy đóng cửa sổ này và thử tải lại.
          </p>
        )}
        <fieldset
          disabled={isSaving || !userProfile}
          className="min-w-0 p-6 overflow-y-auto space-y-4 custom-scrollbar"
        >
          <div className="flex flex-col items-center gap-3">
            <div className="relative group cursor-pointer">
              <CustomAvatar
                src={previewAvatar}
                className="w-24 h-24 ring-4 ring-gray-100"
              />
              <label className="absolute inset-0 bg-black/40 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
                <Camera className="text-white" size={24} />
                <input
                  type="file"
                  className="hidden"
                  accept="image/*"
                  onChange={handleFileChange}
                />
              </label>
            </div>
            <p className="text-xs text-gray-400">Nhấn vào ảnh để thay đổi</p>
          </div>

          <Field className="gap-1" data-invalid={!!errors.full_name}>
            <FieldLabel htmlFor="profile-full-name" className={PROFILE_LABEL}>
              Họ và tên
            </FieldLabel>
            <Input
              id="profile-full-name"
              type="text"
              className={cn(PROFILE_CONTROL, "placeholder:text-gray-500")}
              placeholder="Ví dụ: Nguyễn Văn A"
              aria-invalid={!!errors.full_name}
              {...register("full_name")}
            />
            <FieldError errors={[errors.full_name]} />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field
              className="gap-1 [&_[data-slot=native-select-wrapper]]:w-full"
              data-invalid={!!errors.gender}
            >
              <FieldLabel htmlFor="profile-gender" className={PROFILE_LABEL}>
                Giới tính
              </FieldLabel>
              <NativeSelect
                id="profile-gender"
                className={cn(PROFILE_CONTROL, "bg-white pr-9")}
                aria-invalid={!!errors.gender}
                {...register("gender")}
              >
                <option value="">-- Chọn --</option>
                {userProfile?.gender &&
                  !GENDER_OPTIONS.some(
                    (g) => g.value === userProfile.gender,
                  ) && (
                    <option value={userProfile.gender}>
                      {userProfile.gender}
                    </option>
                  )}
                {GENDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </NativeSelect>
              <FieldError errors={[errors.gender]} />
            </Field>
            <Field className="gap-1" data-invalid={!!errors.dob}>
              <FieldLabel htmlFor="profile-dob" className={PROFILE_LABEL}>
                Ngày sinh
              </FieldLabel>
              <Input
                id="profile-dob"
                type="date"
                className={PROFILE_CONTROL}
                aria-invalid={!!errors.dob}
                {...register("dob")}
              />
              <FieldError errors={[errors.dob]} />
            </Field>
          </div>

          <Field
            className="gap-1 [&_[data-slot=native-select-wrapper]]:w-full"
            data-invalid={!!errors.province}
          >
            <FieldLabel htmlFor="profile-province" className={PROFILE_LABEL}>
              Tỉnh / Thành phố
            </FieldLabel>
            <NativeSelect
              id="profile-province"
              className={cn(PROFILE_CONTROL, "bg-white pr-9")}
              aria-invalid={!!errors.province}
              {...register("province")}
            >
              <option value="">-- Chọn tỉnh thành --</option>
              {userProfile?.province &&
                !PROVINCES.some((p) => p === userProfile.province) && (
                  <option value={userProfile.province}>
                    {userProfile.province}
                  </option>
                )}
              {PROVINCES.map((prov) => (
                <option key={prov} value={prov}>
                  {prov}
                </option>
              ))}
            </NativeSelect>
            <FieldError errors={[errors.province]} />
          </Field>
        </fieldset>

        <div className="p-4 border-t border-gray-100 flex justify-end gap-3 bg-gray-50">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="cursor-pointer px-4 py-2 text-gray-600 font-medium hover:bg-gray-200 rounded-lg transition"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={isSaving || !userProfile}
            className="cursor-pointer px-4 py-2 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition flex items-center gap-2 disabled:opacity-70"
          >
            {isSaving ? (
              <Loader2 className="animate-spin" size={18} />
            ) : (
              <Save size={18} />
            )}
            Lưu thay đổi
          </button>
        </div>
      </form>
    </div>
  );
};

// The status label of a transaction; the table and the phone blocks share it.
const StatusBadge = ({ status }: { status: string }) => {
  if (status === "success")
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-green-50 text-green-700 text-xs font-bold border border-green-100">
        <CheckCircle size={12} /> Thành công
      </span>
    );
  if (status === "pending")
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-yellow-50 text-yellow-700 text-xs font-bold border border-yellow-100">
        <Clock size={12} /> Chờ duyệt
      </span>
    );
  if (status === "failed")
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold border border-red-100">
        <AlertCircle size={12} /> Thất bại
      </span>
    );
  return null;
};

// --- MAIN COMPONENT ---
export default function ProfilePage() {
  const session = useSession();
  const router = useRouter();
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (session) wasSignedIn.current = true;
    if (session === null) {
      // A sign-out from this page is intended, so only a visitor who arrived without a session sees the error.
      if (!wasSignedIn.current) toast.error("Bạn chưa đăng nhập!");
      router.push("/login");
    }
  }, [session, router]);
  return session ? (
    <Profile key={session.key} user={session.user} sessionKey={session.key} />
  ) : (
    <ProfileSkeleton />
  );
}
function Profile({ user, sessionKey }: { user: User; sessionKey: string }) {
  const active = useRef(true);
  const [profileProblem, setProfileProblem] = useState("");
  const [userProfile, setUserProfile] = useState<ProfileData | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const revision = useRef(0);
  const refreshProfile = useCallback(() => {
    const current = ++revision.current;
    return readProfile(sessionKey)
      .catch(() => ({ status: "unavailable" }) as const)
      .then((answer) => {
        if (!active.current || current !== revision.current) return;
        if (answer.status === "ok") {
          setUserProfile(answer.data);
          setProfileProblem("");
          return;
        }
        setUserProfile(null);
        if (answer.status === "refused" && answer.code === 401) {
          setIsEditOpen(false);
          setProfileProblem("Vui lòng đăng nhập lại.");
        } else setProfileProblem("Không thể tải hồ sơ.");
      });
  }, [sessionKey]);
  const [myCourses, setMyCourses] = useState<DashboardCourse[]>([]);
  // The dashboard read failed: a message, never an empty list (TM-U13 AC9).
  const [coursesFailed, setCoursesFailed] = useState(false);
  const [rawTransactions, setRawTransactions] = useState<TransactionRow[]>([]); // Data gốc

  // State cho bộ lọc & phân trang
  const [statusFilter, setStatusFilter] = useState<
    "all" | "success" | "pending" | "failed"
  >("all");
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 5;

  const [loading, setLoading] = useState(true);
  const [showAllCourses, setShowAllCourses] = useState(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);
  useEffect(() => {
    const fetchData = async () => {
      let dashboard: Awaited<ReturnType<typeof getMyDashboard>>;
      try {
        dashboard = await getMyDashboard();
      } catch {
        dashboard = { error: "Không thể tải khóa học của bạn" };
      }
      setCoursesFailed("error" in dashboard);
      setMyCourses("error" in dashboard ? [] : dashboard.courses);

      // 2. Fetch Payments (Lấy tất cả, sort mới nhất trước)
      const { data: payments } = await supabase
        .from("payments")
        .select("*, courses(name)")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      setRawTransactions(payments || []);
      setLoading(false);
    };
    fetchData();
  }, [user.id]);

  // --- LOGIC XỬ LÝ LỊCH SỬ GIAO DỊCH (LỌC TRÙNG & FILTER) ---
  const processedTransactions = useMemo(() => {
    // 1. Lọc trùng: Chỉ lấy đơn mới nhất của mỗi khóa học
    const uniqueMap = new Map();
    rawTransactions.forEach((t) => {
      // Vì đã sort created_at desc, nên cái đầu tiên gặp là cái mới nhất
      if (!uniqueMap.has(t.course_id)) {
        uniqueMap.set(t.course_id, t);
      }
    });
    const uniqueList = Array.from(uniqueMap.values());

    // 2. Lọc theo trạng thái
    if (statusFilter === "all") return uniqueList;
    return uniqueList.filter((t) => t.status === statusFilter);
  }, [rawTransactions, statusFilter]);

  // 3. Phân trang
  const totalPages = Math.ceil(processedTransactions.length / ITEMS_PER_PAGE);
  const currentData = processedTransactions.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE,
  );

  const handleUpdateProfile = async (
    formData: EditProfileFormData,
  ): Promise<boolean> => {
    if (!userProfile || !active.current) return false;
    revision.current++;
    const { file, ...values } = formData;
    const avatarPath = file
      ? await uploadUserAvatar(file, user.id).catch(() => null)
      : undefined;
    if (!active.current) return false;
    if (avatarPath === null) {
      toast.error("Lỗi cập nhật: Lỗi upload avatar");
      return false;
    }
    const answer = await saveProfile(
      { ...values, ...(avatarPath ? { avatarPath } : {}) },
      sessionKey,
    ).catch(() => ({ status: "unavailable" }) as const);
    if (!active.current) return false;
    if (answer.status !== "ok") {
      if (answer.status === "refused" && answer.code === 401) {
        setUserProfile(null);
        setIsEditOpen(false);
        setProfileProblem("Vui lòng đăng nhập lại.");
        return false;
      }
      toast.error("Chưa xác nhận được thay đổi. Hãy kiểm tra lại hồ sơ.");
      await refreshProfile();
      if (active.current) window.dispatchEvent(new Event("profile-saved"));
      return false;
    }
    setUserProfile(answer.data);
    window.dispatchEvent(new Event("profile-saved"));
    toast.success("Cập nhật thành công");
    return true;
  };

  if (loading) return <ProfileSkeleton />;

  const displayName =
    userProfile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.email?.split("@")[0];
  const displayAvatar =
    userProfile?.avatar_url || user?.user_metadata?.avatar_url;

  const { featured, rows, canExpand } = layoutCourses(
    myCourses,
    showAllCourses,
  );

  // A row shows only when the learner filled it in. A stored gender outside today's list shows as stored.
  const profileDetails = [
    {
      label: "Giới tính",
      value:
        GENDER_OPTIONS.find((g) => g.value === userProfile?.gender)?.label ||
        userProfile?.gender ||
        "",
    },
    {
      label: "Ngày sinh",
      value: userProfile?.dob
        ? userProfile.dob.split("-").reverse().join("/")
        : "",
    },
    { label: "Nơi ở", value: userProfile?.province || "" },
  ].filter((row) => row.value);

  return (
    <div className="bg-[#F9FAFB] min-h-screen w-full flex flex-col lg:flex-row p-4 gap-4">
      {/* CỘT TRÁI: THẺ THÔNG TIN (a compact header below lg, the side column from lg) */}
      <div className="w-full lg:w-1/4 lg:min-w-64 lg:shrink-0 flex flex-col gap-4">
        <div className="bg-white border border-gray-200 p-4 lg:p-6 rounded-xl shadow-sm flex flex-col gap-4 lg:items-center lg:sticky lg:top-4">
          <div className="flex items-center gap-4 min-w-0 lg:flex-col lg:w-full">
            <CustomAvatar
              src={displayAvatar}
              className="w-16 h-16 shrink-0 lg:w-32 lg:h-32"
              fontSize="text-xl lg:text-4xl"
            />
            <div className="min-w-0 lg:w-full lg:text-center">
              <h2 className="text-xl font-bold text-gray-800 wrap-break-word">
                {displayName}
              </h2>
              <p className="text-gray-500 text-sm break-all">{user?.email}</p>
            </div>
          </div>

          {!userProfile ? (
            <div role="status">
              {profileProblem ? (
                <>
                  {profileProblem}{" "}
                  <button className="underline" onClick={refreshProfile}>
                    Tải lại
                  </button>
                </>
              ) : (
                "Đang tải hồ sơ…"
              )}
            </div>
          ) : profileDetails.length > 0 ? (
            <div className="w-full text-sm text-gray-600 space-y-3 border-t pt-4 border-gray-100">
              {profileDetails.map((row) => (
                <div key={row.label} className="flex justify-between gap-4">
                  <span>{row.label}:</span>
                  <span
                    className="font-medium text-gray-900 truncate max-w-48 text-right"
                    title={row.value}
                  >
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="w-full text-sm text-gray-500 border-t pt-4 border-gray-100">
              Thêm giới tính, ngày sinh và nơi ở để hoàn thiện hồ sơ của bạn.
            </p>
          )}

          <button
            disabled={!userProfile}
            onClick={() => setIsEditOpen(true)}
            className="cursor-pointer w-full py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg font-medium whitespace-nowrap transition flex items-center justify-center gap-2"
          >
            <Edit size={16} /> Chỉnh sửa hồ sơ
          </button>
        </div>
      </div>

      {/* CỘT PHẢI */}
      <div className="w-full min-w-0 lg:w-3/4 flex flex-col gap-8">
        {/* --- PHẦN 1: KHÓA HỌC CỦA TÔI --- */}
        <div>
          <h2 className="text-xl font-bold text-gray-800 mb-4 flex items-center gap-2">
            <BookOpen className="text-blue-600" /> Khóa học của tôi
          </h2>
          {coursesFailed ? (
            <div
              role="status"
              className="text-gray-500 text-center py-10 bg-white rounded-xl border border-dashed border-gray-300"
            >
              Không thể tải khóa học của bạn
            </div>
          ) : myCourses.length > 0 ? (
            <>
              <div className="flex flex-col gap-3">
                {featured && <FeaturedCourseCard course={featured} />}
                {rows.map((course) => (
                  <CourseRow key={course.id} course={course} />
                ))}
              </div>
              {canExpand && (
                <button
                  type="button"
                  onClick={() => setShowAllCourses((open) => !open)}
                  aria-expanded={showAllCourses}
                  className="cursor-pointer mt-4 w-full rounded-lg border border-gray-200 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition md:w-auto md:px-6"
                >
                  {showAllCourses
                    ? "Thu gọn"
                    : `Xem tất cả (${myCourses.length})`}
                </button>
              )}
            </>
          ) : (
            <div className="text-gray-500 text-center py-10 bg-white rounded-xl border border-dashed border-gray-300">
              Bạn chưa tham gia khóa học nào.
            </div>
          )}
        </div>

        {/* --- PHẦN 2: LỊCH SỬ GIAO DỊCH (ĐÃ LỌC & PHÂN TRANG) --- */}
        <div>
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 gap-4">
            <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
              <History className="text-purple-600" /> Lịch sử giao dịch
            </h2>

            {/* Bộ lọc trạng thái */}
            <div className="flex items-center gap-2">
              <Filter size={16} className="text-gray-500" aria-hidden="true" />
              <Select
                value={statusFilter}
                onValueChange={(value) => {
                  setStatusFilter(value as typeof statusFilter);
                  setCurrentPage(1); // Reset về trang 1
                }}
              >
                <SelectTrigger
                  aria-label="Lọc theo trạng thái"
                  className="min-w-44 rounded-lg border-gray-200 bg-white font-medium text-gray-700 cursor-pointer"
                >
                  <SelectValue />
                </SelectTrigger>
                {/* The learner page is always light, so the list sets its own surface instead of the OS-scheme tokens. */}
                <SelectContent
                  position="popper"
                  className="rounded-lg border-gray-200 bg-white text-gray-700"
                >
                  {STATUS_FILTERS.map((opt) => (
                    <SelectItem
                      key={opt.value}
                      value={opt.value}
                      className="cursor-pointer focus:bg-purple-50 focus:text-purple-700"
                    >
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm flex flex-col md:min-h-[300px]">
            <div className="hidden md:block overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead className="bg-gray-50 text-gray-600 text-xs uppercase font-semibold">
                  <tr>
                    <th className="p-4 border-b">Khóa học</th>
                    <th className="p-4 border-b">Ngày tạo</th>
                    <th className="p-4 border-b">Số tiền</th>
                    <th className="p-4 border-b">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-sm">
                  {currentData.length > 0 ? (
                    currentData.map((pay) => (
                      <tr
                        key={pay.id}
                        className="hover:bg-gray-50 transition-colors"
                      >
                        <td className="p-4 font-medium text-gray-900">
                          {pay.courses?.name || "Không xác định"}
                        </td>
                        <td className="p-4 text-gray-500 whitespace-nowrap">
                          {formatDateTime(pay.created_at)}
                        </td>
                        <td className="p-4 font-bold text-gray-800 whitespace-nowrap">
                          {formatVnd(pay.amount)}
                        </td>
                        <td className="p-4">
                          <StatusBadge status={pay.status} />
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan={4}
                        className="p-8 text-center text-gray-400 italic"
                      >
                        Không tìm thấy giao dịch nào.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Below md each transaction is a compact block: a four-column table would scroll sideways on a phone. */}
            <div className="md:hidden flex-1">
              {currentData.length > 0 ? (
                <ul
                  aria-label="Danh sách giao dịch"
                  className="divide-y divide-gray-100 text-sm"
                >
                  {currentData.map((pay) => (
                    <li key={pay.id} className="p-4 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 font-medium text-gray-900 wrap-break-word">
                          {pay.courses?.name || "Không xác định"}
                        </span>
                        <span className="shrink-0 font-bold text-gray-800">
                          {formatVnd(pay.amount)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-gray-500">
                          {formatDateTime(pay.created_at)}
                        </span>
                        <StatusBadge status={pay.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="p-8 text-center text-sm text-gray-400 italic">
                  Không tìm thấy giao dịch nào.
                </p>
              )}
            </div>

            {/* THANH PHÂN TRANG */}
            {totalPages > 1 && (
              <div className="p-4 border-t border-gray-100 flex justify-between items-center bg-gray-50">
                <button
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  aria-label="Trang trước"
                  disabled={currentPage === 1}
                  className="p-2 rounded-lg hover:bg-white border border-transparent hover:border-gray-200 disabled:opacity-30 disabled:hover:bg-transparent transition-all"
                >
                  <ChevronLeft size={20} className="text-gray-600" />
                </button>

                <span className="text-sm font-medium text-gray-600">
                  Trang {currentPage} / {totalPages}
                </span>

                <button
                  onClick={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                  aria-label="Trang sau"
                  disabled={currentPage === totalPages}
                  className="p-2 rounded-lg hover:bg-white border border-transparent hover:border-gray-200 disabled:opacity-30 disabled:hover:bg-transparent transition-all"
                >
                  <ChevronRight size={20} className="text-gray-600" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {isEditOpen && (
        <EditProfileModal
          userProfile={userProfile}
          onClose={() => setIsEditOpen(false)}
          onSave={handleUpdateProfile}
        />
      )}
    </div>
  );
}
