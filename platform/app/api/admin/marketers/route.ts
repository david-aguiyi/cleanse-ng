import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import {
  getAdminMarketersOverview,
  updateMarketerStatusAdmin,
} from "@/domain/marketer/marketer-service";
import { adminMarketerStatusSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const requestId = newRequestId();
  try {
    await requireAdmin();
    const res = await getAdminMarketersOverview();
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}

export async function PATCH(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const { marketer_id, status } = adminMarketerStatusSchema.parse(await req.json());
    const res = await updateMarketerStatusAdmin(marketer_id, status, admin);
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
