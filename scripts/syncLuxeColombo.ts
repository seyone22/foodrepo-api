import * as dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local" });

import { db } from "@/database/database.module";
import { products, priceHistories, stockHistories } from "@/database/schema";
import { sql } from "drizzle-orm";
import { normalizeQuantityUnit } from "@/common/utils/normalize-qty.util";
import { LuxeColomboFetcher } from "@/services/luxeColomboFetcher";

async function main() {
  const fetcher = new LuxeColomboFetcher();
  const rawProducts = await fetcher.fetchFromSource({ itemsPerPage: 10000, ingredientName: "" });
  if (!rawProducts.length) {
    console.log("No products fetched from Luxe Colombo.");
    return;
  }

  const validMap = new Map<string, any>();
  for (const raw of rawProducts) {
    const normalized = fetcher.mapToProduct(raw, "");
    const { quantity, unit } = normalizeQuantityUnit(raw);
    const externalId = normalized.externalId;
    const sourceId = normalized.sourceId || fetcher.sourceId;
    if (!externalId || !sourceId) continue;
    validMap.set(`${externalId}_${sourceId}`, {
      ...normalized,
      quantity: quantity || normalized.quantity,
      unit: unit || normalized.unit,
      sourceId,
      externalId,
      raw: JSON.stringify(raw),
    });
  }

  const items = Array.from(validMap.values());
  console.log(`Upserting ${items.length} unique Luxe Colombo products...`);

  const BATCH = 250;
  let upserted = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const chunk = items.slice(i, i + BATCH);
    const saved = await db
      .insert(products)
      .values(chunk)
      .onConflictDoUpdate({
        target: [products.externalId, products.sourceId],
        set: {
          name: sql`excluded.name`,
          price: sql`excluded.price`,
          mrp: sql`excluded.mrp`,
          quantity: sql`CASE WHEN ${products.unit} IS NOT NULL AND ${products.unit} <> 'unit' AND ${products.quantity} IS NOT NULL AND ${products.quantity} > 0 THEN ${products.quantity} ELSE excluded.quantity END`,
          unit: sql`CASE WHEN ${products.unit} IS NOT NULL AND ${products.unit} <> 'unit' AND ${products.quantity} IS NOT NULL AND ${products.quantity} > 0 THEN ${products.unit} ELSE excluded.unit END`,
          stockInHand: sql`excluded.stock_in_hand`,
          categoryPath: sql`excluded.category_path`,
          url: sql`excluded.url`,
          raw: sql`excluded.raw`,
          lastFetched: new Date(),
          updatedAt: new Date(),
        },
      })
      .returning({ id: products.id, price: products.price, stockInHand: products.stockInHand });

    upserted += saved.length;

    const now = new Date();
    const phRows = saved.map((s) => ({
      productId: s.id,
      price: s.price,
      currency: "LKR",
      fetchedAt: now,
    }));
    const shRows = saved.map((s) => ({
      productId: s.id,
      stock: s.stockInHand ?? 0,
      fetchedAt: now,
    }));
    if (phRows.length) await db.insert(priceHistories).values(phRows);
    if (shRows.length) await db.insert(stockHistories).values(shRows);
  }

  console.log(`Done! Upserted ${upserted} Luxe Colombo products with initial price & stock history.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal:", err);
    process.exit(1);
  });
