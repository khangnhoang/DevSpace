"use client";
import { useEffect, useState } from "react";
import type { ApiCall } from "./my-learning-api";

// The header stays mounted across account changes. Hide the old projection during render,
// including the interval before effect cleanup runs.
export function useProfile<T>(
  key: string | undefined,
  read: (key: string) => Promise<ApiCall<T>>,
) {
  const [answer, setAnswer] = useState<{ key: string; result: ApiCall<T> }>();
  useEffect(() => {
    if (!key) return;
    let generation = 0;
    const load = () => {
      const current = ++generation;
      void read(key)
        .catch(() => ({ status: "unavailable" }) as const)
        .then((result) => {
          if (current === generation) setAnswer({ key, result });
        });
    };
    load();
    window.addEventListener("profile-saved", load);
    return () => {
      generation++;
      window.removeEventListener("profile-saved", load);
    };
  }, [key, read]);
  return answer?.key === key ? answer?.result : undefined;
}
