import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/database/database.module";
import {
  ingredientNutritionLinks,
  ingredients,
  regionalNutritionFoods,
} from "../src/database/schema";
import {
  isValidRegionalNutritionSource,
  type RegionalNutritionSource,
} from "../src/common/utils/nutrition-resolver.util";

interface CuratedMappingEntry {
  ingredientId: string;
  ingredientName?: string;
  regionalNutritionId: string;
  sourceCode?: string;
  regionalDescription?: string;
  rationale?: string;
}

async function main() {
  const args = process.argv.slice(2);
  const sourceArg = args
    .find((a) => a.startsWith("--source="))
    ?.split("=")[1]
    ?.trim();
  const dirArg = args
    .find((a) => a.startsWith("--dir="))
    ?.split("=")[1]
    ?.trim();
  const excludeCodesArg = args
    .find((a) => a.startsWith("--exclude-codes="))
    ?.split("=")[1]
    ?.trim();
  const dryRun = args.includes("--dry-run");

  if (!sourceArg || !isValidRegionalNutritionSource(sourceArg) || !dirArg) {
    console.error(
      "Usage: npx ts-node -r tsconfig-paths/register scripts/applyCuratedNutritionLinks.ts --source=aseanfoods|mri_sl|ifct_2017 --dir=<path> [--exclude-codes=P033] [--dry-run]",
    );
    process.exit(1);
  }

  const source: RegionalNutritionSource = sourceArg;
  const excludeCodes = new Set(
    (excludeCodesArg ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

  const absDir = path.resolve(dirArg);
  const files = fs
    .readdirSync(absDir)
    .filter((f) => /^shard_\d+_mapped\.json$/i.test(f))
    .sort();

  if (files.length === 0) {
    console.error(`No shard_*_mapped.json files found in ${absDir}`);
    process.exit(1);
  }

  const rawEntries: Array<CuratedMappingEntry & { _file: string }> = [];
  for (const file of files) {
    const content = fs.readFileSync(path.join(absDir, file), "utf-8");
    const parsed = JSON.parse(content) as CuratedMappingEntry[];
    for (const row of parsed) {
      if (row.sourceCode && excludeCodes.has(row.sourceCode)) {
        console.log(
          `[EXCLUDE] Skipping ${row.sourceCode} (${row.regionalDescription ?? ""}) -> ${row.ingredientName ?? row.ingredientId}`,
        );
        continue;
      }
      rawEntries.push({ ...row, _file: file });
    }
  }

  // Check uniqueness of ingredientId and regionalNutritionId
  const seenIng = new Map<string, string>();
  const seenReg = new Map<string, string>();
  const errors: string[] = [];

  for (const entry of rawEntries) {
    if (!entry.ingredientId || !entry.regionalNutritionId) {
      errors.push(`Missing UUID in ${entry._file}: ${JSON.stringify(entry)}`);
      continue;
    }
    if (seenIng.has(entry.ingredientId)) {
      errors.push(
        `Duplicate ingredientId ${entry.ingredientId} (${entry.ingredientName}) in ${entry._file} and ${seenIng.get(entry.ingredientId)}`,
      );
    } else {
      seenIng.set(entry.ingredientId, entry._file);
    }
    if (seenReg.has(entry.regionalNutritionId)) {
      errors.push(
        `Duplicate regionalNutritionId ${entry.regionalNutritionId} (${entry.sourceCode}) in ${entry._file} and ${seenReg.get(entry.regionalNutritionId)}`,
      );
    } else {
      seenReg.set(entry.regionalNutritionId, entry._file);
    }
  }

  if (errors.length > 0) {
    console.error("Validation errors found:");
    for (const e of errors) console.error("  -", e);
    process.exit(1);
  }

  // Verify every UUID against live PostgreSQL tables
  const ingIds = rawEntries.map((e) => e.ingredientId);
  const regIds = rawEntries.map((e) => e.regionalNutritionId);

  const dbIngs = await db
    .select({
      id: ingredients.id,
      name: ingredients.name,
      fdcId: ingredients.fdcId,
    })
    .from(ingredients)
    .where(inArray(ingredients.id, ingIds));

  const dbRegs = await db
    .select({
      id: regionalNutritionFoods.id,
      source: regionalNutritionFoods.source,
      sourceCode: regionalNutritionFoods.sourceCode,
      description: regionalNutritionFoods.description,
    })
    .from(regionalNutritionFoods)
    .where(inArray(regionalNutritionFoods.id, regIds));

  const ingMap = new Map(dbIngs.map((i) => [i.id, i]));
  const regMap = new Map(dbRegs.map((r) => [r.id, r]));

  for (const entry of rawEntries) {
    if (!ingMap.has(entry.ingredientId)) {
      errors.push(
        `ingredientId not found in DB: ${entry.ingredientId} (${entry.ingredientName}) in ${entry._file}`,
      );
    }
    const reg = regMap.get(entry.regionalNutritionId);
    if (!reg) {
      errors.push(
        `regionalNutritionId not found in DB: ${entry.regionalNutritionId} (${entry.sourceCode}) in ${entry._file}`,
      );
    } else if (reg.source !== source) {
      errors.push(
        `regionalNutritionId ${entry.regionalNutritionId} has source=${reg.source}, expected ${source}`,
      );
    }
  }

  if (errors.length > 0) {
    console.error("Database FK verification errors:");
    for (const e of errors) console.error("  -", e);
    process.exit(1);
  }

  let withUsda = 0;
  let netNewNutrition = 0;
  const netNewExamples: string[] = [];
  const multiSourceExamples: string[] = [];

  for (const entry of rawEntries) {
    const ing = ingMap.get(entry.ingredientId)!;
    const reg = regMap.get(entry.regionalNutritionId)!;
    if (ing.fdcId !== null) {
      withUsda++;
      if (multiSourceExamples.length < 10) {
        multiSourceExamples.push(
          `${ing.name} (USDA fdcId=${ing.fdcId} + ${source}:${reg.sourceCode} "${reg.description}")`,
        );
      }
    } else {
      netNewNutrition++;
      if (netNewExamples.length < 15) {
        netNewExamples.push(
          `${ing.name} (${source}:${reg.sourceCode} "${reg.description}")`,
        );
      }
    }
  }

  console.log(`\nVerified ${rawEntries.length} curated ${source} mappings across ${files.length} shards (0 errors).`);
  console.log(`  - Multi-source (already has USDA, now toggleable USDA + ${source}): ${withUsda}`);
  console.log(`  - Net-new nutrition coverage (previously no USDA fdc_id):         ${netNewNutrition}`);
  console.log("\nSample net-new coverage ingredients:");
  for (const ex of netNewExamples) console.log(`  + ${ex}`);
  console.log("\nSample multi-source (USDA + IFCT) ingredients:");
  for (const ex of multiSourceExamples) console.log(`  * ${ex}`);

  if (dryRun) {
    console.log("\n[DRY-RUN] No database rows modified.");
    process.exit(0);
  }

  // Batch upsert into foodrepo.ingredient_nutrition_links
  const now = new Date();
  let upserted = 0;
  const BATCH_SIZE = 50;

  for (let i = 0; i < rawEntries.length; i += BATCH_SIZE) {
    const batch = rawEntries.slice(i, i + BATCH_SIZE);
    for (const entry of batch) {
      await db
        .insert(ingredientNutritionLinks)
        .values({
          ingredientId: entry.ingredientId,
          regionalNutritionId: entry.regionalNutritionId,
          source,
          confidence: 1.0,
          method: "manual",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            ingredientNutritionLinks.ingredientId,
            ingredientNutritionLinks.source,
          ],
          set: {
            regionalNutritionId: entry.regionalNutritionId,
            confidence: 1.0,
            method: "manual",
            updatedAt: now,
          },
        });
      upserted++;
    }
  }

  const totalLinks = await db
    .select({ id: ingredientNutritionLinks.id })
    .from(ingredientNutritionLinks)
    .where(eq(ingredientNutritionLinks.source, source));

  console.log(`\n[DONE] Upserted ${upserted} links. Total '${source}' links in DB: ${totalLinks.length}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
