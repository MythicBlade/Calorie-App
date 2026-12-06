import { NextResponse } from "next/server";
import { authorizeRequest, handleApiError } from "@/lib/api-utils";
import { getCacheBundle } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const bundle = await getCacheBundle(auth.userId);
    return NextResponse.json(bundle);
  } catch (err) {
    return handleApiError(err);
  }
}
