import { NextRequest } from "next/server";
import { registerMarketer } from "@/domain/marketer/marketer-service";
import { marketerRegisterSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const input = marketerRegisterSchema.parse(await req.json());
    const res = await registerMarketer(input);
    return ok(res, requestId, 201);
  } catch (err) {
    return handleError(err, requestId);
  }
}
