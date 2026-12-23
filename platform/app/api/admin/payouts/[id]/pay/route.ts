import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { markCommissionPaidOutAdmin } from "@/domain/marketer/marketer-service";
import { adminMarkPayoutPaidSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const { payout_reference } = adminMarkPayoutPaidSchema.parse(await req.json().catch(() => ({})));
    const res = await markCommissionPaidOutAdmin(ctx.params.id, payout_reference, admin);
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
