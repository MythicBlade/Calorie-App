import { NextResponse } from "next/server";
import {
  BadRequestError,
  authorizeRequest,
  handleApiError,
} from "@/lib/api-utils";
import { searchUsdaFoods } from "@/lib/usda";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const url = new URL(req.url);
    const q = (url.searchParams.get("q") || "").trim();
    if (q.length < 2 || q.length > 200) {
      throw new BadRequestError(
        "Search query must be between 2 and 200 characters."
      );
    }

    const result = await searchUsdaFoods(q, 20);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
