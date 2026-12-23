/**
 * Marketer authorization. Maps the signed-in Supabase Auth user to a `marketers` row.
 */
import "server-only";
import { cache } from "react";
import { createServerSupabase } from "./supabase-server";
import { serviceClient } from "@/db/service-client";
import { AppError } from "@/http/errors";

export type MarketerStatus = "active" | "pending" | "suspended";

export interface MarketerContext {
  authUserId: string;
  marketerId: string;
  fullName: string;
  username: string;
  phone: string;
  email: string;
  status: MarketerStatus;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
}

async function resolveMarketerContext(): Promise<MarketerContext | null> {
  const supabase = createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: marketer } = await serviceClient()
    .from("marketers")
    .select(
      "id, full_name, username, phone, email, status, bank_name, bank_account_number, bank_account_name"
    )
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (!marketer) return null;

  return {
    authUserId: user.id,
    marketerId: marketer.id as string,
    fullName: marketer.full_name as string,
    username: marketer.username as string,
    phone: marketer.phone as string,
    email: marketer.email as string,
    status: marketer.status as MarketerStatus,
    bankName: (marketer.bank_name as string | null) ?? null,
    bankAccountNumber: (marketer.bank_account_number as string | null) ?? null,
    bankAccountName: (marketer.bank_account_name as string | null) ?? null,
  };
}

export const getMarketerContext = cache(resolveMarketerContext);

export async function requireMarketer(): Promise<MarketerContext> {
  const ctx = await getMarketerContext();
  if (!ctx) throw new AppError("UNAUTHORIZED", "Please sign in to your marketer account.");
  if (ctx.status === "suspended") {
    throw new AppError("FORBIDDEN", "Your marketer account is suspended. Please contact Cleanse.ng.");
  }
  return ctx;
}
