import { z } from "zod";

export const profileQuery = z.strictObject({
  view: z.enum(["details", "header", "finish"]),
});
export type ProfileQuery = z.output<typeof profileQuery>;
const text = z
  .string()
  .trim()
  .min(1)
  .refine((v) => !/[\0\uD800-\uDFFF]/u.test(v))
  .nullable();
export const avatarPath = z
  .string()
  .regex(/^[a-f0-9-]{36}\/avatar_\d+_[A-Za-z0-9_.()-]+$/)
  .refine((path) => z.uuid().safeParse(path.split("/")[0]).success);
export const profileUpdate = z.strictObject({
  full_name: text,
  gender: text,
  province: text,
  dob: z.iso
    .date()
    .refine((d) => !d.startsWith("0000"))
    .nullable(),
  avatarPath: avatarPath.optional(),
});
export type ProfileUpdate = z.output<typeof profileUpdate>;
const field = z.string().nullable();
export const finishAnswer = z.strictObject({ full_name: field });
export const headerAnswer = z.strictObject({
  avatar_url: field,
  role: z.enum(["user", "admin"]),
});
export const detailsAnswer = z.strictObject({
  full_name: field,
  gender: field,
  province: field,
  dob: z.iso.date().nullable(),
  avatar_url: field,
});
export type ProfileData = z.output<typeof detailsAnswer>;
export const savedAnswer = (input: ProfileUpdate) =>
  detailsAnswer.refine(
    (row) =>
      row.full_name === input.full_name &&
      row.gender === input.gender &&
      row.province === input.province &&
      row.dob === input.dob &&
      (!input.avatarPath ||
        row.avatar_url?.endsWith(
          "/storage/v1/object/public/avatars/" + input.avatarPath,
        )),
  );
