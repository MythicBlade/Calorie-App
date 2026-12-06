import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest, handleApiError, readJsonBody } from "@/lib/api-utils";
import { parseRecipeIngredients } from "@/lib/gemini";

const ParseRecipeBodySchema = z.object({
  text: z.string().trim().min(3).max(8000),
});

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 256 * 1024);
    const parsed = ParseRecipeBodySchema.parse(body);
    const result = await parseRecipeIngredients(parsed);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
