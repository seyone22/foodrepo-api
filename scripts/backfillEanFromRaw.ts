import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { extractValidBarcode } from "../src/common/utils/barcode.util";
import { db } from "../src/database/database.module";
import { priceSources, products } from "../src/database/schema";

const DRY_RUN = process.argv.includes("--dry-run");
const TARGET_SOURCES = ["Keells", "SPAR", "Luxe Colombo"];

function extractEanFromRawJson(rawText: string | null): string | null {
  if (!rawText) return null;
  try {
    const raw = JSON.parse(rawText);
    // 1. Keells: raw.barcode
    const direct =
      extractValidBarcode(raw?.barcode) ??
      extractValidBarcode(raw?.ean) ??
      extractValidBarcode(raw?.gtin) ??
      extractValidBarcode(raw?.eanBarcode);
    if (direct) return direct;

    // 2. Shopify (SPAR / Luxe Colombo): raw.variants[0].barcode or sku
    if (Array.isArray(raw?.variants)) {
      for (const v of raw.variants) {
        const candidate =
          extractValidBarcode(v?.barcode) ?? extractValidBarcode(v?.sku);
        if (candidate) return candidate;
      }
    }

    // 3. Fallback: raw.sku if 8 or 12-14 digits
    return extractValidBarcode(raw?.sku);
  } catch {
    return null;
  }
}

async function main() {
  console.log("🗄️ Ensuring foodrepo.off_barcode_cache table exists...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS foodrepo.off_barcode_cache (
      ean varchar(14) PRIMARY KEY,
      found boolean NOT NULL DEFAULT true,
      product_name text,
      brands text,
      quantity text,
      countries_tags text[],
      categories_tags text[],
      ingredients_text text,
      image_url text,
      nutriments jsonb,
      fetched_at timestamp NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS off_barcode_fetched_at_idx
    ON foodrepo.off_barcode_cache (fetched_at)
  `);
  console.log("✅ foodrepo.off_barcode_cache ready.");

  console.log(
    `🔍 Backfilling ean_barcode from products.raw (${DRY_RUN ? "DRY RUN" : "LIVE WRITE"})...`,
  );

  const sources = await db
    .select({ id: priceSources.id, name: priceSources.name })
    .from(priceSources)
    .where(inArray(priceSources.name, TARGET_SOURCES));

  if (sources.length === 0) {
    console.log("No matching price_sources found for:", TARGET_SOURCES);
    process.exit(0);
  }

  let totalScanned = 0;
  let totalUpdated = 0;

  for (const src of sources) {
    const rows = await db
      .select({
        id: products.id,
        sku: products.sku,
        raw: products.raw,
      })
      .from(products)
      .where(
        and(
          eq(products.sourceId, src.id),
          isNull(products.eanBarcode),
          isNotNull(products.raw),
        ),
      );

    totalScanned += rows.length;
    const updates: Array<{ id: string; ean: string }> = [];

    for (const r of rows) {
      const ean =
        extractEanFromRawJson(r.raw) ?? extractValidBarcode(r.sku);
      if (ean) {
        updates.push({ id: r.id, ean });
      }
    }

    console.log(
      `  [${src.name}] scanned=${rows.length} | recoverable_eans=${updates.length}`,
    );

    if (!DRY_RUN && updates.length > 0) {
      const batchSize = 100;
      for (let i = 0; i < updates.length; i += batchSize) {
        const chunk = updates.slice(i, i + batchSize);
        await Promise.all(
          chunk.map((u) =>
            db
              .update(products)
              .set({ eanBarcode: u.ean, updatedAt: new Date() })
              .where(eq(products.id, u.id)),
          ),
        );
      }
      totalUpdated += updates.length;
    }
  }

  console.log(
    `✅ Done. Total scanned=${totalScanned} | ${DRY_RUN ? "Would update" : "Updated"}=${totalUpdated}`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ Backfill failed:", err);
  process.exit(1);
});
