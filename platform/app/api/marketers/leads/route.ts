import { NextRequest } from "next/server";
import { requireMarketer } from "@/auth/marketer";
import { submitMarketerManualLead } from "@/domain/marketer/marketer-service";
import { marketerManualLeadSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const marketer = await requireMarketer();
    const input = marketerManualLeadSchema.parse(await req.json());
    const res = await submitMarketerManualLead(marketer, input);
    return ok(res, requestId, 201);
  } catch (err) {
    return handleError(err, requestId);
  }
}
