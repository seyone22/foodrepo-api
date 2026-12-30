import "dotenv/config";
import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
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

const STATE_WORDS = new Set([
  "raw",
  "fresh",
  "cooked",
  "boiled",
  "fried",
  "roasted",
  "dried",
  "dry",
  "powder",
  "flour",
  "oil",
  "milk",
  "juice",
  "paste",
  "canned",
  "pickled",
  "smoked",
]);

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(s: string): Set<string> {
  return new Set(
    normalizeText(s)
      .split(" ")
      .filter((t) => t.length >= 2)
      .map((t) => (t.endsWith("s") && t.length > 3 ? t.slice(0, -1) : t)),
  );
}

function stateConflict(a: Set<string>, b: Set<string>): boolean {
  const aStates = Array.from(a).filter((t) => STATE_WORDS.has(t));
  const bStates = Array.from(b).filter((t) => STATE_WORDS.has(t));
  if (aStates.length === 0 || bStates.length === 0) return false;
  return !aStates.some((s) => bStates.includes(s));
}

function scoreMatch(
  ing: {
    name: string;
    aliases: string[] | null;
    scientificName: string | null;
  },
  reg: {
    description: string;
    localNames: string[] | null;
    scientificName: string | null;
  },
): number {
  const ingSci = ing.scientificName ? normalizeText(ing.scientificName) : "";
  const regSci = reg.scientificName ? normalizeText(reg.scientificName) : "";
  if (ingSci && regSci && ingSci === regSci) return 0.98;

  const ingNames = new Set<string>([
    normalizeText(ing.name),
    ...(ing.aliases ?? []).map(normalizeText),
  ]);
  const regNames = new Set<string>([
    normalizeText(reg.description),
    normalizeText(reg.description.split(",")[0] ?? ""),
    ...(reg.localNames ?? []).map(normalizeText),
  ]);

  for (const n of ingNames) {
    if (n && regNames.has(n)) return 0.95;
  }

  const ingTokens = tokenize(ing.name);
  const regPrimaryTokens = tokenize(reg.description.split(",")[0] ?? reg.description);
  if (ingTokens.size === 0 || regPrimaryTokens.size === 0) return 0;
  if (stateConflict(ingTokens, regPrimaryTokens)) return 0;

  let inter = 0;
  for (const t of ingTokens) {
    if (regPrimaryTokens.has(t)) inter++;
  }
  const union = new Set([...ingTokens, ...regPrimaryTokens]).size;
  return union > 0 ? inter / union : 0;
}

async function main() {
  const args = process.argv.slice(2);
  const sourceArg =
    args.find((a) => a.startsWith("--source="))?.split("=")[1]?.trim() || "all";
  const apply = args.includes("--apply");

  const sources: RegionalNutritionSource[] =
    sourceArg === "all"
      ? ["aseanfoods", "mri_sl", "ifct_2017"]
      : isValidRegionalNutritionSource(sourceArg)
        ? [sourceArg]
        : [];

  if (sources.length === 0) {
    console.error(
      "Usage: npx ts-node -r tsconfig-paths/register scripts/mapRegionalNutrition.ts --source=all|aseanfoods|mri_sl|ifct_2017 [--apply]",
    );
    process.exit(1);
  }

  const allIngredients = await db
    .select({
      id: ingredients.id,
      name: ingredients.name,
      aliases: ingredients.aliases,
      taxonomy: ingredients.taxonomy,
    })
    .from(ingredients);

  const reviewRows: string[] = [
    "source,ingredient_id,ingredient_name,regional_id,regional_code,regional_description,confidence",
  ];

  for (const src of sources) {
    const regFoods = await db
      .select()
      .from(regionalNutritionFoods)
      .where(eq(regionalNutritionFoods.source, src));

    if (regFoods.length === 0) {
      console.log(`[${src}] 0 profiles in foodrepo.regional_nutrition_foods — skipping.`);
      continue;
    }

    let autoCount = 0;
    let reviewCount = 0;
    const toInsert: Array<typeof ingredientNutritionLinks.$inferInsert> = [];

    for (const ing of allIngredients) {
      const tax = ing.taxonomy as { species?: string; genus?: string } | null;
      const scientificName =
        tax?.genus && tax?.species ? `${tax.genus} ${tax.species}` : null;

      let bestScore = 0;
      let bestReg: (typeof regFoods)[number] | null = null;

      for (const reg of regFoods) {
        const s = scoreMatch(
          { name: ing.name, aliases: ing.aliases, scientificName },
          reg,
        );
        if (s > bestScore) {
          bestScore = s;
          bestReg = reg;
        }
      }

      if (!bestReg) continue;

      if (bestScore >= 0.85) {
        autoCount++;
        toInsert.push({
          ingredientId: ing.id,
          regionalNutritionId: bestReg.id,
          source: src,
          confidence: Math.round(bestScore * 100) / 100,
          method: "auto",
          updatedAt: new Date(),
        });
      } else if (bestScore >= 0.65) {
        reviewCount++;
        reviewRows.push(
          [
            src,
            ing.id,
            `"${ing.name.replace(/"/g, '""')}"`,
            bestReg.id,
            bestReg.sourceCode,
            `"${bestReg.description.replace(/"/g, '""')}"`,
            bestScore.toFixed(2),
          ].join(","),
        );
      }
    }

    console.log(
      `[${src}] ${regFoods.length} regional foods → ${autoCount} auto-matches (>=0.85), ${reviewCount} review candidates (0.65-0.84). Apply=${apply}`,
    );

    if (apply && toInsert.length > 0) {
      const batchSize = 200;
      for (let i = 0; i < toInsert.length; i += batchSize) {
        await db
          .insert(ingredientNutritionLinks)
          .values(toInsert.slice(i, i + batchSize))
          .onConflictDoUpdate({
            target: [
              ingredientNutritionLinks.ingredientId,
              ingredientNutritionLinks.source,
            ],
            set: {
              regionalNutritionId: ingredientNutritionLinks.regionalNutritionId,
              confidence: ingredientNutritionLinks.confidence,
              updatedAt: new Date(),
            },
          });
      }
      console.log(`[${src}] Upserted ${toInsert.length} links into foodrepo.ingredient_nutrition_links.`);
    }
  }

  if (reviewRows.length > 1) {
    const outPath = path.resolve("regional_nutrition_review.csv");
    fs.writeFileSync(outPath, reviewRows.join("\n") + "\n", "utf-8");
    console.log(`Wrote ${reviewRows.length - 1} review candidates to ${outPath}`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("Mapping failed:", err);
  process.exit(1);
});
