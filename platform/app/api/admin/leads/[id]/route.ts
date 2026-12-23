import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { updateLeadAndRecalculateAdmin } from "@/domain/marketer/marketer-service";
import { adminUpdateLeadSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const patch = adminUpdateLeadSchema.parse(await req.json());
    const res = await updateLeadAndRecalculateAdmin(ctx.params.id, patch, admin);
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
