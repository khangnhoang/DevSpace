"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  NotebookPen,
  X,
  PlusCircle,
  Trash2,
  PlayCircle,
  Loader2,
  Clock,
} from "lucide-react";
import { toast } from "sonner";
import { YouTubePlayer } from "react-youtube";
import { createNote, deleteNote, getLessonNotes } from "@/app/action/notes";
import { useSession } from "@/lib/use-session";
import type { NoteItem } from "@/lib/notes-api";
import type { NoteCreate } from "@/lib/schemas/learner-forms";
import ConfirmDialog from "./ConfirmDialog";
import { Field, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  noteSchema,
  type NoteFormInput,
  type NoteFormValues,
} from "@/lib/schemas/learner-forms";

// Hàm format thời gian
const formatTime = (seconds: number) => {
  if (!seconds) return "00:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m < 10 ? "0" + m : m}:${s < 10 ? "0" + s : s}`;
};

interface Props {
  userId: string;
  lessonId: number;
  player: YouTubePlayer | null; // Nhận player để lấy thời gian
}

export default function NoteManager(props: Props) {
  const session = useSession();
  if (!session || session.userId !== props.userId) return null;
  return (
    <Panel
      key={session.key + ":" + props.lessonId}
      {...props}
      sessionKey={session.key}
    />
  );
}

const unavailable = () => ({ status: "unavailable" }) as const;
function Panel({
  lessonId,
  player,
  sessionKey,
}: Props & { sessionKey: string }) {
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [pending, setPending] = useState<NoteCreate | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<NoteFormInput, unknown, NoteFormValues>({
    resolver: zodResolver(noteSchema),
    defaultValues: { content: "" },
  });
  // Set before the first await: the resolver runs before React Hook Form sets isSubmitting, so a second
  // Enter can pass a state-only check and insert the note twice.
  const savingRef = useRef(false);
  const [isLoadingNotes, setIsLoadingNotes] = useState(false);

  const loading = useRef(false);
  const denied = (result: { status: string; code?: number }) => {
    if (result.status !== "refused" || ![401, 403].includes(result.code ?? 0))
      return false;
    setNotes([]);
    setPending(null);
    reset({ content: "" });
    setProblem(
      result.code === 401
        ? "Vui lòng đăng nhập lại."
        : "Bạn không còn quyền xem ghi chú của bài này.",
    );
    return true;
  };
  const load = async () => {
    if (loading.current) return;
    loading.current = true;
    setIsLoadingNotes(true);
    setProblem("");
    try {
      const result = await getLessonNotes({ lessonId }, sessionKey).catch(
        unavailable,
      );
      if (!active.current) return;
      if (result.status === "ok") setNotes(result.data.notes);
      else if (!denied(result)) {
        setNotes([]);
        setProblem("Không thể tải ghi chú. Vui lòng thử lại.");
      }
    } finally {
      loading.current = false;
      setIsLoadingNotes(false);
    }
  };
  // The button shows the count before the panel opens. A failed early read stays silent: opening the panel reads again.
  const loadCount = useEffectEvent(() => void load());
  useEffect(() => {
    loadCount();
  }, []);
  const handleOpen = () => {
    setIsOpen(true);
    player?.pauseVideo();
    void load();
  };
  const handleClose = () => {
    if (savingRef.current) return;
    setIsOpen(false);
    player?.playVideo();
  };
  const handleAddNote = async ({ content }: NoteFormValues) => {
    if (savingRef.current || loading.current || problem || !active.current)
      return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const input = pending ?? {
        lessonId,
        content,
        timestamp: Math.max(0, Math.floor(player?.getCurrentTime() ?? 0)),
        requestId: crypto.randomUUID(),
      };
      const result = await createNote(input, sessionKey).catch(unavailable);
      if (!active.current || denied(result)) return;
      if (result.status === "unavailable") {
        setPending(input);
        return;
      }
      setPending(null);
      if (result.status === "refused") {
        toast.error("Không thể lưu ghi chú. Vui lòng kiểm tra lại.");
        return;
      }
      const saved = result.data;
      setNotes((prev) =>
        [...prev.filter((n) => n.id !== saved.id), saved].sort(
          (a, b) => a.timestamp - b.timestamp || a.id - b.id,
        ),
      );
      reset({ content: "" });
      toast.success("Đã lưu ghi chú");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };
  const handleNoteSubmit = (e: React.FormEvent<HTMLFormElement>) =>
    handleSubmit(handleAddNote)(e);
  const handleDelete = async (id: number) => {
    if (savingRef.current || pending || !active.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const result = await deleteNote({ id, lessonId }, sessionKey).catch(
        unavailable,
      );
      if (!active.current || denied(result)) return;
      if (result.status === "ok") {
        setNotes((prev) => prev.filter((n) => n.id !== id));
        toast.success("Đã xóa");
      } else {
        toast.error("Chưa xác nhận được việc xóa. Hãy kiểm tra lại danh sách.");
        await load();
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleJump = (seconds: number) => {
    if (player && !savingRef.current) {
      player.seekTo(seconds, true);
      player.playVideo();
      setIsOpen(false); // Đóng modal để xem luôn
    }
  };

  return (
    <>
      {/* 1. NÚT KÍCH HOẠT (Đặt cạnh Title) */}
      <button
        onClick={handleOpen}
        className="cursor-pointer flex items-center gap-2 px-3 py-2 bg-gray-100 hover:bg-blue-50 text-gray-700 hover:text-blue-600 rounded-lg transition-colors border border-gray-200"
        title="Mở ghi chú"
      >
        <NotebookPen size={20} />
        <span className="text-sm font-medium hidden sm:inline">Ghi chú</span>
        {notes.length > 0 && (
          <span className="bg-blue-600 text-white text-[10px] px-1.5 py-0.5 rounded-full">
            {notes.length}
          </span>
        )}
      </button>

      {/* 2. MODAL GIAO DIỆN */}
      {isOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
            {/* Header Modal */}
            <div className="flex justify-between items-center p-4 border-b bg-gray-50">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <NotebookPen size={18} className="text-blue-600" />
                Ghi chú bài học
              </h3>
              <button
                disabled={isSaving}
                aria-label="Đóng ghi chú"
                onClick={handleClose}
                className="cursor-pointer p-1 hover:bg-gray-200 rounded-full text-gray-500"
              >
                <X size={20} />
              </button>
            </div>

            {/* List Notes (Scrollable Area) */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-gray-50/50 min-h-[200px]">
              {isLoadingNotes ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="animate-spin text-gray-400" />
                </div>
              ) : problem ? (
                <div role="alert">
                  {problem}{" "}
                  <button onClick={load} className="underline">
                    Tải lại
                  </button>
                </div>
              ) : notes.length === 0 ? (
                <div className="text-center text-gray-400 py-10 text-sm">
                  Chưa có ghi chú nào cho bài này.
                  <br />
                  Hãy ghi lại những ý quan trọng!
                </div>
              ) : (
                notes.map((note) => (
                  <div
                    key={note.id}
                    className="bg-white border border-gray-200 rounded-lg p-3 shadow-sm hover:shadow-md transition-shadow group"
                  >
                    <div className="flex justify-between items-start mb-2">
                      <button
                        onClick={() => handleJump(note.timestamp)}
                        className="cursor-pointer flex items-center gap-1 text-xs font-bold text-blue-600 bg-blue-50 px-2 py-1 rounded hover:bg-blue-100 transition-colors"
                      >
                        <PlayCircle size={12} /> {formatTime(note.timestamp)}
                      </button>
                      <button
                        disabled={isSaving || !!pending}
                        aria-label="Xóa ghi chú"
                        onClick={() => setTarget(note.id)}
                        className="cursor-pointer p-1.5 text-gray-600 hover:text-red-600 transition-colors"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <p className="text-sm text-gray-700 whitespace-pre-wrap break-all">
                      {note.content}
                    </p>
                  </div>
                ))
              )}
            </div>

            {/* Footer Form */}
            <form
              onSubmit={handleNoteSubmit}
              noValidate
              className="p-4 border-t bg-white"
            >
              <div className="flex items-center gap-2 mb-2 text-xs text-gray-500">
                <Clock size={12} />
                Thời điểm hiện tại:{" "}
                <span className="font-bold text-blue-600">
                  {formatTime(
                    pending?.timestamp ?? player?.getCurrentTime() ?? 0,
                  )}
                </span>
              </div>
              {pending && (
                <p role="alert" className="mb-2 text-sm text-amber-900">
                  Chưa xác nhận được ghi chú đã lưu. Hãy gửi lại để kiểm tra.
                </p>
              )}
              <Field className="gap-2" data-invalid={!!errors.content}>
                <div className="flex gap-2">
                  <Input
                    type="text"
                    readOnly={
                      !!pending || isSaving || !!problem || isLoadingNotes
                    }
                    placeholder="Nhập ghi chú mới..."
                    aria-label="Nội dung ghi chú"
                    aria-invalid={!!errors.content}
                    className="h-auto w-auto flex-1 min-w-0 text-gray-800 border-gray-300 rounded-lg px-4 py-2 text-sm shadow-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:border-transparent placeholder:text-gray-400 md:text-sm"
                    autoFocus
                    {...register("content")}
                  />
                  <button
                    type="submit"
                    aria-label={pending ? "Gửi lại" : "Thêm ghi chú"}
                    disabled={isSaving || isLoadingNotes || !!problem}
                    className="cursor-pointer bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-4 py-2 transition-colors flex items-center justify-center min-w-[50px]"
                  >
                    {isSaving ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : pending ? (
                      "Gửi lại"
                    ) : (
                      <PlusCircle size={20} />
                    )}
                  </button>
                </div>
                <FieldError className="text-xs" errors={[errors.content]} />
              </Field>
            </form>
          </div>
        </div>
      )}
      {target !== null && (
        <ConfirmDialog
          open
          tone="learner"
          destructive
          title="Xóa ghi chú?"
          description="Bạn sẽ không thể khôi phục ghi chú này."
          confirmLabel="Xóa"
          onOpenChange={() => setTarget(null)}
          onConfirm={() => handleDelete(target)}
        />
      )}
    </>
  );
}
