"use client";
import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";

// Only a stale-response and dispatch guard. Nest authenticates the cookie and derives the actor.
export function useSession() {
  const [session, setSession] = useState<
    { user: User; userId: string; key: string } | null | undefined
  >(undefined);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, current) => {
      if (!current) {
        setSession(null);
        return;
      }
      try {
        const encoded = current.access_token
          .split(".")[1]
          .replaceAll("-", "+")
          .replaceAll("_", "/");
        const key: unknown = JSON.parse(atob(encoded)).session_id;
        if (typeof key !== "string") throw new Error();
        setSession({ user: current.user, userId: current.user.id, key });
      } catch {
        setSession(null);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}
