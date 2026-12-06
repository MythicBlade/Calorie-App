import { NextResponse } from "next/server";
import {
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { createRecipe, listRecipes } from "@/lib/db";
import { CreateRecipeInputSchema } from "@/lib/types";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const recipes = await listRecipes(auth.userId);
    return NextResponse.json({ recipes });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 256 * 1024);
    const parsed = CreateRecipeInputSchema.parse(body);
    const recipe = await createRecipe(auth.userId, parsed);
    return NextResponse.json({ recipe }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
