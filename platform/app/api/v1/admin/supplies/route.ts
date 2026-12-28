import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import {
  addSuppliesExpense,
  listSuppliesExpenses,
} from "@/domain/admin/supplies-service";
import { createSuppliesExpenseSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const requestId = newRequestId();
  try {
    await requireAdmin();
    const result = await listSuppliesExpenses();
    return ok(result, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}

export async function POST(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const input = createSuppliesExpenseSchema.parse(await req.json());
    const item = await addSuppliesExpense(input, admin);
    return ok(item, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
