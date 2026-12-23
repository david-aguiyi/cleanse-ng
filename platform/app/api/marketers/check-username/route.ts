import { NextRequest } from "next/server";
import { checkUsernameAvailability } from "@/domain/marketer/marketer-service";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const raw = req.nextUrl.searchParams.get("u") ?? "";
    const res = await checkUsernameAvailability(raw);
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
