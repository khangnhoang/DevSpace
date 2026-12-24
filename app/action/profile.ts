"use server";
import { privateCall } from "@/lib/private-api.server";
import {
  profileUpdate,
  detailsAnswer,
  headerAnswer,
  finishAnswer,
  savedAnswer,
  type ProfileUpdate,
} from "@/lib/schemas/own-profile";
const path = "/api/profile/me";
export async function readProfile(key: string) {
  return privateCall(key, path + "?view=details", detailsAnswer);
}
export async function readHeader(key: string) {
  return privateCall(key, path + "?view=header", headerAnswer);
}
export async function readFinish(key: string) {
  return privateCall(key, path + "?view=finish", finishAnswer);
}
export async function saveProfile(input: ProfileUpdate, key: string) {
  const parsed = profileUpdate.safeParse(input);
  if (!parsed.success) return { status: "refused", code: 400 } as const;
  return privateCall(key, path, savedAnswer(parsed.data), parsed.data);
}
