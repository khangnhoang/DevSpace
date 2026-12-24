import { expect, it, vi } from "vitest";
import { avatarPath } from "@/lib/schemas/own-profile";
import { uploadUserAvatar } from "@/lib/supabase";

const upload = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({ storage: { from: () => ({ upload }) } }),
}));

// Storage refuses a key that holds "~" or a non-ASCII letter, and the API refuses a path outside its own pattern.
it.each(["a b.png", "ảnh~1 (2).png", "../x%2f?#.png"])(
  "uploads a learner's file named %s under a path that Storage and the API accept",
  async (name) => {
    upload.mockReset().mockResolvedValue({ error: null });
    const folder = crypto.randomUUID();
    const path = await uploadUserAvatar(new File(["x"], name), folder);
    expect(upload).toHaveBeenCalledExactlyOnceWith(path, expect.any(File));
    expect(path).toMatch(/^[a-f0-9-]{36}\/[\w.()-]+$/);
    expect(avatarPath.safeParse(path).success).toBe(true);
    expect(path!.startsWith(folder + "/")).toBe(true);
  },
);
