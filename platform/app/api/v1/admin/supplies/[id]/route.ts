import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import {
  deleteSuppliesExpense,
  updateSuppliesExpense,
} from "@/domain/admin/supplies-service";
import { updateSuppliesExpenseSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const input = updateSuppliesExpenseSchema.parse(await req.json());
    const item = await updateSuppliesExpense(ctx.params.id, input, admin);
    return ok(item, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const result = await deleteSuppliesExpense(ctx.params.id, admin);
    return ok(result, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
