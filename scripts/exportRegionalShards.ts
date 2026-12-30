import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { asc, eq } from "drizzle-orm";
import { db } from "../src/database/database.module";
import { regionalNutritionFoods } from "../src/database/schema";
import {
  isValidRegionalNutritionSource,
  type RegionalNutritionSource,
} from "../src/common/utils/nutrition-resolver.util";

async function main() {
  const args = process.argv.slice(2);
  const sourceArg = args.find((a) => a.startsWith("--source="))?.split("=")[1]?.trim();
  const outDir = args.find((a) => a.startsWith("--out="))?.split("=")[1]?.trim();
  const shardCount = Number(args.find((a) => a.startsWith("--shards="))?.split("=")[1] ?? "4");

  if (!sourceArg || !isValidRegionalNutritionSource(sourceArg) || !outDir) {
    console.error("Usage: npx ts-node -r tsconfig-paths/register scripts/exportRegionalShards.ts --source=mri_sl --out=<dir> --shards=4");
    process.exit(1);
  }
  const source: RegionalNutritionSource = sourceArg;
  fs.mkdirSync(outDir, { recursive: true });

  const rows = await db
    .select({
      id: regionalNutritionFoods.id,
      sourceCode: regionalNutritionFoods.sourceCode,
      description: regionalNutritionFoods.description,
      scientificName: regionalNutritionFoods.scientificName,
      foodCategory: regionalNutritionFoods.foodCategory,
      caloriesKcal: regionalNutritionFoods.caloriesKcal,
      proteinG: regionalNutritionFoods.proteinG,
      fatG: regionalNutritionFoods.fatG,
      carbsG: regionalNutritionFoods.carbsG,
    })
    .from(regionalNutritionFoods)
    .where(eq(regionalNutritionFoods.source, source))
    .orderBy(asc(regionalNutritionFoods.sourceCode));

  const perShard = Math.ceil(rows.length / shardCount);
  for (let i = 0; i < shardCount; i++) {
    const slice = rows.slice(i * perShard, (i + 1) * perShard);
    if (slice.length === 0) continue;
    const file = path.join(outDir, `shard_${i + 1}.json`);
    fs.writeFileSync(file, JSON.stringify(slice, null, 2), "utf8");
    console.log(
      `Shard ${i + 1}: ${slice.length} items (${slice[0].sourceCode}..${slice[slice.length - 1].sourceCode}) -> ${file}`,
    );
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
