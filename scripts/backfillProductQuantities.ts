import * as dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local" });

import { db } from "@/database/database.module";
import { products, priceSources } from "@/database/schema";
import { eq } from "drizzle-orm";
import {
  normalizeQuantityUnit,
  sanitizeProductName,
} from "@/common/utils/normalize-qty.util";

const APPLY = process.argv.includes("--apply");

interface ChangeRecord {
  id: string;
  store: string;
  oldName: string;
  newName: string;
  oldQty: number | null;
  oldUnit: string | null;
  newQty: number;
  newUnit: string;
  price: number;
}

async function main() {
  console.log(
    `\n=== Product Quantity & Name Backfill (${APPLY ? "APPLY MODE" : "DRY-RUN MODE"}) ===\n`,
  );

  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      quantity: products.quantity,
      unit: products.unit,
      price: products.price,
      raw: products.raw,
      storeName: priceSources.name,
    })
    .from(products)
    .leftJoin(priceSources, eq(products.sourceId, priceSources.id));

  console.log(`Scanned ${rows.length} total products.`);

  const changes: ChangeRecord[] = [];
  const byStore: Record<string, number> = {};

  for (const row of rows) {
    const cleanName = sanitizeProductName(row.name);
    let parsedRaw: Record<string, any> = {};
    if (row.raw) {
      try {
        parsedRaw =
          typeof row.raw === "string" ? JSON.parse(row.raw) : row.raw;
      } catch {
        parsedRaw = {};
      }
    }

    let recomputed: { quantity: number; unit: string };
    try {
      recomputed = normalizeQuantityUnit({
        ...parsedRaw,
        name: cleanName,
        title: cleanName,
      });
    } catch {
      continue;
    }

    // Preserve Glomark bulk 1kg normalization if already applied
    const isGlomarkBulk =
      (row.storeName || "").toLowerCase().includes("glomark") &&
      cleanName.toLowerCase().includes("bulk") &&
      row.unit === "kg" &&
      row.quantity === 1;
    if (isGlomarkBulk) {
      recomputed = { quantity: 1000, unit: "g" };
    }

    const nameChanged = cleanName !== row.name;
    const qtyChanged =
      Number(row.quantity ?? 0) !== Number(recomputed.quantity) ||
      (row.unit || "").toLowerCase() !== recomputed.unit.toLowerCase();

    if (nameChanged || qtyChanged) {
      const store = row.storeName || "Unknown";
      byStore[store] = (byStore[store] || 0) + 1;
      changes.push({
        id: row.id,
        store,
        oldName: row.name,
        newName: cleanName,
        oldQty: row.quantity,
        oldUnit: row.unit,
        newQty: recomputed.quantity,
        newUnit: recomputed.unit,
        price: row.price,
      });
    }
  }

  console.log(`Products needing update: ${changes.length}`);
  console.log("Breakdown by store:", byStore);

  console.log("\nSample changes (first 25):");
  for (const c of changes.slice(0, 25)) {
    console.log(
      `  [${c.store}] "${c.oldName.slice(0, 55)}" -> "${c.newName.slice(0, 55)}" | ` +
        `${c.oldQty}${c.oldUnit} -> ${c.newQty}${c.newUnit} (LKR ${c.price})`,
    );
  }

  if (!APPLY) {
    console.log(
      "\nDry-run complete. Re-run with --apply to persist these updates to PostgreSQL.",
    );
    return;
  }

  console.log(`\nApplying ${changes.length} updates...`);
  let updated = 0;
  for (const c of changes) {
    await db
      .update(products)
      .set({
        name: c.newName,
        quantity: c.newQty,
        unit: c.newUnit,
        updatedAt: new Date(),
      })
      .where(eq(products.id, c.id));
    updated++;
    if (updated % 250 === 0) {
      console.log(`  Updated ${updated}/${changes.length}...`);
    }
  }
  console.log(`Done! Updated ${updated} products.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Backfill failed:", err);
    process.exit(1);
  });
