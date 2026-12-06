import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest, handleApiError, readJsonBody } from "@/lib/api-utils";
import { analyzeFoodInput } from "@/lib/gemini";

const AnalyzeBodySchema = z
  .object({
    text: z.string().max(4000).optional(),
    imageBase64: z.string().max(5_500_000).optional(),
    mimeType: z.string().max(64).optional(),
  })
  .refine((v) => Boolean(v.text?.trim() || v.imageBase64), {
    message: "Provide a meal description, a photo, or both.",
  });

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const parsed = AnalyzeBodySchema.parse(body);
    const result = await analyzeFoodInput(parsed);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
