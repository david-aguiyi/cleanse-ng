import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { upsertCleanerBankAccount } from "@/domain/payout/payout-service";
import { cleanerBankAccountSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PUT /api/v1/admin/cleaners/{id}/bank-account — allows admins to save bank details directly on /admin/payouts (especially for Outside Cleaners without /pro logins).
export async function PUT(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    await requireAdmin();
    const input = cleanerBankAccountSchema.parse(await req.json());
    const bankAccount = await upsertCleanerBankAccount(ctx.params.id, input);
    return ok({ bankAccount }, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
