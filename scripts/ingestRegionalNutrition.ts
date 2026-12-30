import "dotenv/config";
import fs from "fs";
import path from "path";
import { db } from "../src/database/database.module";
import { regionalNutritionFoods } from "../src/database/schema";
import {
  isValidRegionalNutritionSource,
  type RegionalNutritionSource,
} from "../src/common/utils/nutrition-resolver.util";

const REGION_BY_SOURCE: Record<RegionalNutritionSource, string> = {
  aseanfoods: "SEA",
  mri_sl: "LK",
  ifct_2017: "IN",
};

const DEFAULT_CITATION_BY_SOURCE: Record<RegionalNutritionSource, string> = {
  aseanfoods: "ASEANFOODS Food Composition Database (Mahidol University / FAO INFOODS)",
  mri_sl: "Food Composition Tables for Sri Lanka, 2nd Ed. (2021), Medical Research Institute / FAO INFOODS",
  ifct_2017: "Indian Food Composition Tables (IFCT 2017), ICMR-National Institute of Nutrition, Hyderabad",
};

function parseCsv(content: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const text = content.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = cols[j] ?? "";
    }
    return obj;
  });
}

function parseNumeric(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!s || /^(-|nd|n\/a|na|null|none|\*)$/i.test(s)) return null;
  if (/^(tr|trace)$/i.test(s)) return 0;
  // Strip ± SD annotations like "12.4 ± 0.8" or brackets "[12.4]"
  const cleaned = s.replace(/[±+\/-].*$/, "").replace(/[\[\]()]/g, "").trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function pickField(
  row: Record<string, unknown>,
  candidates: string[],
): unknown {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.toLowerCase().replace(/[^a-z0-9]/g, ""), v);
  }
  for (const c of candidates) {
    const key = c.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (lowerMap.has(key)) {
      const val = lowerMap.get(key);
      if (val !== "" && val !== null && val !== undefined) return val;
    }
  }
  return null;
}

async function main() {
  const args = process.argv.slice(2);
  const sourceArg = args
    .find((a) => a.startsWith("--source="))
    ?.split("=")[1]
    ?.trim();
  const fileArg = args
    .find((a) => a.startsWith("--file="))
    ?.split("=")[1]
    ?.trim();
  const dryRun = args.includes("--dry-run");

  if (!sourceArg || !isValidRegionalNutritionSource(sourceArg) || !fileArg) {
    console.error(
      "Usage: npx ts-node -r tsconfig-paths/register scripts/ingestRegionalNutrition.ts --source=aseanfoods|mri_sl|ifct_2017 --file=data/regional-nutrition/<file.csv|json> [--dry-run]",
    );
    process.exit(1);
  }

  const absPath = path.resolve(fileArg);
  if (!fs.existsSync(absPath)) {
    console.error(`File not found: ${absPath}`);
    process.exit(1);
  }

  const rawText = fs.readFileSync(absPath, "utf-8");
  const records: Array<Record<string, unknown>> = absPath.endsWith(".json")
    ? JSON.parse(rawText)
    : parseCsv(rawText);

  console.log(`Loaded ${records.length} raw records for source '${sourceArg}' from ${absPath}`);

  const payloads: Array<typeof regionalNutritionFoods.$inferInsert> = [];
  let skipped = 0;

  for (let idx = 0; idx < records.length; idx++) {
    const r = records[idx];
    const description = String(
      pickField(r, [
        "description",
        "food_name",
        "foodName",
        "name",
        "english_name",
        "item",
      ]) ?? "",
    ).trim();

    if (!description) {
      skipped++;
      continue;
    }

    const sourceCode = String(
      pickField(r, [
        "source_code",
        "sourceCode",
        "code",
        "food_code",
        "foodCode",
        "id",
      ]) ?? `${sourceArg.toUpperCase()}-${idx + 1}`,
    ).trim();

    let caloriesKcal = parseNumeric(
      pickField(r, ["calories_kcal", "caloriesKcal", "energy_kcal", "kcal", "enerc_kcal"]),
    );
    if (caloriesKcal === null) {
      const kj = parseNumeric(
        pickField(r, ["energy_kj", "enerc", "kj", "energy"]),
      );
      if (kj !== null) {
        caloriesKcal = Math.round((kj / 4.184) * 10) / 10;
      }
    }

    const proteinG = parseNumeric(
      pickField(r, ["protein_g", "proteinG", "protcnt", "protein"]),
    );
    const fatG = parseNumeric(
      pickField(r, ["fat_g", "fatG", "fatce", "fat", "total_fat"]),
    );
    const carbsG = parseNumeric(
      pickField(r, [
        "carbs_g",
        "carbsG",
        "choavldf",
        "chocdf",
        "carbohydrate",
        "carbohydrates",
        "carbs",
      ]),
    );
    const fiberG = parseNumeric(
      pickField(r, ["fiber_g", "fiberG", "fibtg", "fiber", "dietary_fiber"]),
    );
    const sodiumMg = parseNumeric(
      pickField(r, ["sodium_mg", "sodiumMg", "na", "sodium"]),
    );
    const sugarG = parseNumeric(
      pickField(r, ["sugar_g", "sugarG", "fsugar", "sugars", "sugar"]),
    );
    const ediblePortionPct = parseNumeric(
      pickField(r, ["edible_portion_pct", "ediblePortionPct", "edible", "edible_portion"]),
    );
    const moistureG = parseNumeric(
      pickField(r, ["moisture_g", "moistureG", "water", "moisture"]),
    );
    const calciumMg = parseNumeric(
      pickField(r, ["calcium_mg", "calciumMg", "ca", "calcium"]),
    );
    const ironMg = parseNumeric(
      pickField(r, ["iron_mg", "ironMg", "fe", "iron"]),
    );
    const vitaminCMg = parseNumeric(
      pickField(r, ["vitamin_c_mg", "vitaminCMg", "vitc", "vitamin_c"]),
    );

    // Physical sanity guard
    if (
      caloriesKcal !== null &&
      (caloriesKcal < 0 || caloriesKcal > 950)
    ) {
      skipped++;
      continue;
    }
    const macroSum = (proteinG ?? 0) + (fatG ?? 0) + (carbsG ?? 0);
    if (macroSum > 105) {
      skipped++;
      continue;
    }

    const rawLocal = pickField(r, [
      "local_names",
      "localNames",
      "sinhala_name",
      "tamil_name",
      "local_name",
      "aliases",
      "lang",
    ]);
    const localNames = Array.isArray(rawLocal)
      ? rawLocal.map((x) => String(x).trim()).filter(Boolean)
      : typeof rawLocal === "string" && rawLocal.trim()
        ? rawLocal
            .split(/[;|,]/)
            .map((x) => x.trim())
            .filter(Boolean)
        : null;

    const scientificName =
      String(
        pickField(r, ["scientific_name", "scientificName", "scie", "botanical_name"]) ??
          "",
      ).trim() || null;
    const foodCategory =
      String(
        pickField(r, ["food_category", "foodCategory", "group", "category", "grup"]) ??
          "",
      ).trim() || null;

    payloads.push({
      source: sourceArg,
      sourceCode,
      description,
      localNames,
      scientificName,
      foodCategory,
      region: REGION_BY_SOURCE[sourceArg],
      caloriesKcal,
      proteinG,
      fatG,
      carbsG,
      fiberG,
      sodiumMg,
      sugarG,
      ediblePortionPct,
      moistureG,
      calciumMg,
      ironMg,
      vitaminCMg,
      citation: DEFAULT_CITATION_BY_SOURCE[sourceArg],
      updatedAt: new Date(),
    });
  }

  console.log(
    `Validated ${payloads.length} rows (${skipped} skipped). Dry run: ${dryRun}`,
  );
  if (dryRun || payloads.length === 0) {
    console.log("Sample normalized row:", payloads[0] ?? null);
    process.exit(0);
  }

  const batchSize = 200;
  for (let i = 0; i < payloads.length; i += batchSize) {
    const batch = payloads.slice(i, i + batchSize);
    await db
      .insert(regionalNutritionFoods)
      .values(batch)
      .onConflictDoUpdate({
        target: [
          regionalNutritionFoods.source,
          regionalNutritionFoods.sourceCode,
        ],
        set: {
          description: regionalNutritionFoods.description,
          localNames: regionalNutritionFoods.localNames,
          scientificName: regionalNutritionFoods.scientificName,
          foodCategory: regionalNutritionFoods.foodCategory,
          caloriesKcal: regionalNutritionFoods.caloriesKcal,
          proteinG: regionalNutritionFoods.proteinG,
          fatG: regionalNutritionFoods.fatG,
          carbsG: regionalNutritionFoods.carbsG,
          fiberG: regionalNutritionFoods.fiberG,
          sodiumMg: regionalNutritionFoods.sodiumMg,
          sugarG: regionalNutritionFoods.sugarG,
          ediblePortionPct: regionalNutritionFoods.ediblePortionPct,
          moistureG: regionalNutritionFoods.moistureG,
          calciumMg: regionalNutritionFoods.calciumMg,
          ironMg: regionalNutritionFoods.ironMg,
          vitaminCMg: regionalNutritionFoods.vitaminCMg,
          citation: regionalNutritionFoods.citation,
          updatedAt: new Date(),
        },
      });
  }

  console.log(`Upserted ${payloads.length} '${sourceArg}' profiles into foodrepo.regional_nutrition_foods.`);
  process.exit(0);
}

main().catch((err) => {
  console.error("Ingestion failed:", err);
  process.exit(1);
});
