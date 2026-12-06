import { NextResponse } from "next/server";
import {
  BadRequestError,
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { listFoods, upsertFood } from "@/lib/db";
import { CreateFoodInputSchema } from "@/lib/types";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const url = new URL(req.url);
    const rawQ = url.searchParams.get("q");
    if (rawQ && rawQ.length > 200) {
      throw new BadRequestError("Search query exceeds 200 character limit.");
    }
    const q = rawQ || undefined;
    const rawFilter = url.searchParams.get("filter");
    const filter =
      rawFilter === "frequent" || rawFilter === "recipes" ? rawFilter : "all";
    const limitParam = Number(url.searchParams.get("limit"));
    const limit =
      Number.isFinite(limitParam) && limitParam >= 1
        ? Math.floor(limitParam)
        : 80;

    const foods = await listFoods(auth.userId, { q, filter, limit });
    return NextResponse.json({ foods });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 64 * 1024);
    const parsed = CreateFoodInputSchema.parse(body);
    const food = await upsertFood(auth.userId, parsed);
    return NextResponse.json({ food }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
