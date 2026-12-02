import { withService } from "@/lib/db";

export async function orgBySlug(slug: string) {
  const [o] = await withService((tx) => tx<{ id: string }[]>`select id from organizations where slug = ${slug}`);
  if (!o) throw new Error(`Seed org ${slug} missing`);
  return o.id;
}

export async function userByEmail(email: string) {
  const [u] = await withService((tx) => tx<{ id: string }[]>`select id from auth.users where email = ${email}`);
  if (!u) throw new Error(`Seed user ${email} missing`);
  return u.id;
}

export function uniqueWaId() {
  return `9715099${String(Math.floor(Math.random() * 1e5)).padStart(5, "0")}`;
}
