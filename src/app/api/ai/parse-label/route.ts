import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest, handleApiError, readJsonBody } from "@/lib/api-utils";
import { parseNutritionLabel } from "@/lib/gemini";

const ParseLabelBodySchema = z.object({
  imageBase64: z.string().min(10).max(5_500_000),
  mimeType: z.string().max(64).optional(),
  productHint: z.string().max(200).optional(),
});

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const parsed = ParseLabelBodySchema.parse(body);
    const result = await parseNutritionLabel(parsed);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
