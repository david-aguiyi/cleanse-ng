/**
 * SuppliesService — manages Cleanse.ng's shared/pooled supplies purchase ledger.
 * Supplies are no longer deducted from individual jobs before the 70% cleaner split;
 * instead, operators log each supplies purchase here and total supplies spend is
 * subtracted from Cleanse's overall Net Profit.
 */
import "server-only";
import { serviceClient } from "@/db/service-client";
import { invalidateAdminCache } from "@/lib/admin-cache";
import { AppError } from "@/http/errors";
import type { AdminContext } from "@/auth/admin";
import { lagosTodayIso } from "@/domain/invoice/schedule";
import type {
  CreateSuppliesExpenseInput,
  UpdateSuppliesExpenseInput,
} from "@/validation/schemas";

export interface SuppliesExpenseRow {
  id: string;
  amount_naira: number;
  item_description: string;
  spent_on: string;
  month_key: string;
  notes: string | null;
  created_at: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMissingSuppliesLedgerError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /supplies_expenses|does not exist|schema cache/i.test(err.message ?? "")
  );
}

export async function listSuppliesExpenses(): Promise<{
  schemaReady: boolean;
  items: SuppliesExpenseRow[];
}> {
  const db = serviceClient();
  const { data, error } = await db
    .from("supplies_expenses")
    .select("id, amount_naira, item_description, spent_on, month_key, notes, created_at")
    .order("spent_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    if (isMissingSuppliesLedgerError(error)) {
      return { schemaReady: false, items: [] };
    }
    throw new AppError("INTERNAL_ERROR", "Could not load supplies spend ledger.");
  }

  return {
    schemaReady: true,
    items: ((data ?? []) as Array<Record<string, any>>).map((r) => ({
      id: String(r.id),
      amount_naira: Math.max(0, Math.round(Number(r.amount_naira || 0))),
      item_description: String(r.item_description || "Supplies purchase"),
      spent_on: String(r.spent_on || "").slice(0, 10),
      month_key: String(r.month_key || String(r.spent_on || "").slice(0, 7)),
      notes: (r.notes as string | null) ?? null,
      created_at: String(r.created_at || ""),
    })),
  };
}

export async function addSuppliesExpense(
  input: CreateSuppliesExpenseInput,
  admin: AdminContext
): Promise<SuppliesExpenseRow> {
  const db = serviceClient();
  const spentOn = input.spent_on || lagosTodayIso();
  const monthKey = spentOn.slice(0, 7);

  const { data, error } = await db
    .from("supplies_expenses")
    .insert({
      amount_naira: Math.max(0, Math.round(Number(input.amount_naira))),
      item_description: input.item_description.trim(),
      spent_on: spentOn,
      month_key: monthKey,
      notes: input.notes?.trim() || null,
      created_by: admin.adminId,
    })
    .select("id, amount_naira, item_description, spent_on, month_key, notes, created_at")
    .single();

  if (error) {
    if (isMissingSuppliesLedgerError(error)) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Run migration 0026_pooled_supplies_and_transport.sql in Supabase first.",
        503
      );
    }
    throw new AppError("INTERNAL_ERROR", "Could not save supplies purchase.");
  }

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "supplies_expense.created",
    entity_type: "supplies_expense",
    entity_id: data.id,
    after_data: {
      amount_naira: data.amount_naira,
      item_description: data.item_description,
      spent_on: data.spent_on,
    },
  });

  invalidateAdminCache();
  return {
    id: String(data.id),
    amount_naira: Math.max(0, Math.round(Number(data.amount_naira || 0))),
    item_description: String(data.item_description),
    spent_on: String(data.spent_on).slice(0, 10),
    month_key: String(data.month_key),
    notes: (data.notes as string | null) ?? null,
    created_at: String(data.created_at),
  };
}

export async function updateSuppliesExpense(
  id: string,
  input: UpdateSuppliesExpenseInput,
  admin: AdminContext
): Promise<SuppliesExpenseRow> {
  if (!UUID.test(id)) throw new AppError("NOT_FOUND", "Supplies entry not found.");
  const db = serviceClient();

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (input.amount_naira !== undefined) {
    patch.amount_naira = Math.max(0, Math.round(Number(input.amount_naira)));
  }
  if (input.item_description !== undefined) {
    patch.item_description = input.item_description.trim();
  }
  if (input.spent_on !== undefined) {
    patch.spent_on = input.spent_on;
    patch.month_key = input.spent_on.slice(0, 7);
  }
  if (input.notes !== undefined) {
    patch.notes = input.notes ? input.notes.trim() : null;
  }

  const { data, error } = await db
    .from("supplies_expenses")
    .update(patch)
    .eq("id", id)
    .select("id, amount_naira, item_description, spent_on, month_key, notes, created_at")
    .maybeSingle();

  if (error) {
    if (isMissingSuppliesLedgerError(error)) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Run migration 0026_pooled_supplies_and_transport.sql in Supabase first.",
        503
      );
    }
    throw new AppError("INTERNAL_ERROR", "Could not update supplies entry.");
  }
  if (!data) throw new AppError("NOT_FOUND", "Supplies entry not found.");

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "supplies_expense.updated",
    entity_type: "supplies_expense",
    entity_id: id,
    after_data: patch,
  });

  invalidateAdminCache();
  return {
    id: String(data.id),
    amount_naira: Math.max(0, Math.round(Number(data.amount_naira || 0))),
    item_description: String(data.item_description),
    spent_on: String(data.spent_on).slice(0, 10),
    month_key: String(data.month_key),
    notes: (data.notes as string | null) ?? null,
    created_at: String(data.created_at),
  };
}

export async function deleteSuppliesExpense(
  id: string,
  admin: AdminContext
): Promise<{ deleted: true; id: string }> {
  if (!UUID.test(id)) throw new AppError("NOT_FOUND", "Supplies entry not found.");
  const db = serviceClient();

  const { error } = await db.from("supplies_expenses").delete().eq("id", id);
  if (error) {
    if (isMissingSuppliesLedgerError(error)) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Run migration 0026_pooled_supplies_and_transport.sql in Supabase first.",
        503
      );
    }
    throw new AppError("INTERNAL_ERROR", "Could not delete supplies entry.");
  }

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "supplies_expense.deleted",
    entity_type: "supplies_expense",
    entity_id: id,
  });

  invalidateAdminCache();
  return { deleted: true, id };
}
