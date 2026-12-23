import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { createOrSyncLeadAdmin } from "@/domain/marketer/marketer-service";
import { adminCreateLeadSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const input = adminCreateLeadSchema.parse(await req.json());
    const res = await createOrSyncLeadAdmin(input, admin);
    return ok(res, requestId, 201);
  } catch (err) {
    return handleError(err, requestId);
  }
}
