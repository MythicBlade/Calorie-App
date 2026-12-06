import { NextResponse } from "next/server";
import { authorizeRequest, handleApiError } from "@/lib/api-utils";
import { getFoodByBarcode, upsertFood } from "@/lib/db";
import { normalizeBarcode } from "@/lib/nutrition";
import { lookupOpenFoodFactsBarcode } from "@/lib/open-food-facts";

export async function GET(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const { code } = await context.params;
    const cleanCode = normalizeBarcode(code);
    if (!cleanCode || cleanCode.length < 4 || cleanCode.length > 64) {
      return NextResponse.json(
        { error: "Invalid barcode format (must be 4-64 alphanumeric characters)." },
        { status: 400 }
      );
    }

    const localFood = await getFoodByBarcode(auth.userId, cleanCode);
    if (localFood) {
      return NextResponse.json({
        found: true,
        cached: true,
        food: localFood,
      });
    }

    const offFood = await lookupOpenFoodFactsBarcode(cleanCode);
    if (!offFood) {
      return NextResponse.json(
        {
          found: false,
          barcode: cleanCode,
          message: "Product not found in local cache or Open Food Facts.",
        },
        { status: 404 }
      );
    }

    const saved = await upsertFood(auth.userId, offFood);
    return NextResponse.json({
      found: true,
      cached: false,
      food: saved,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
