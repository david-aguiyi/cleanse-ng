import { NextRequest } from "next/server";
import { requireMarketer } from "@/auth/marketer";
import { updateMarketerProfile } from "@/domain/marketer/marketer-service";
import { marketerBankUpdateSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const marketer = await requireMarketer();
    const input = marketerBankUpdateSchema.parse(await req.json());
    const res = await updateMarketerProfile(marketer, input);
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
