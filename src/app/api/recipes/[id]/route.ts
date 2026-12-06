import { NextResponse } from "next/server";
import {
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { deleteRecipe, updateRecipe } from "@/lib/db";
import { CreateRecipeInputSchema } from "@/lib/types";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;

    const body = await readJsonBody(req, 256 * 1024);
    const parsed = CreateRecipeInputSchema.parse(body);
    const recipe = await updateRecipe(auth.userId, id, parsed);
    if (!recipe) {
      return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
    }
    return NextResponse.json({ recipe });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;

    const deleted = await deleteRecipe(auth.userId, id);
    if (!deleted) {
      return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
