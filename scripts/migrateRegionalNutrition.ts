import "dotenv/config";
import { sql } from "drizzle-orm";
import { db } from "../src/database/database.module";

async function main() {
  console.log("Running additive migration for regional_nutrition_foods & ingredient_nutrition_links...");

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS foodrepo.regional_nutrition_foods (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source varchar(32) NOT NULL,
      source_code varchar(64) NOT NULL,
      description text NOT NULL,
      local_names text[],
      scientific_name text,
      food_category text,
      region varchar(16) NOT NULL,
      calories_kcal real,
      protein_g real,
      fat_g real,
      carbs_g real,
      fiber_g real,
      sodium_mg real,
      sugar_g real,
      edible_portion_pct real,
      moisture_g real,
      calcium_mg real,
      iron_mg real,
      vitamin_c_mg real,
      citation text,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS regional_nutrition_source_code_idx
      ON foodrepo.regional_nutrition_foods (source, source_code);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS regional_nutrition_source_idx
      ON foodrepo.regional_nutrition_foods (source);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS foodrepo.ingredient_nutrition_links (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      ingredient_id uuid NOT NULL REFERENCES foodrepo.ingredients(id) ON DELETE CASCADE,
      regional_nutrition_id uuid NOT NULL REFERENCES foodrepo.regional_nutrition_foods(id) ON DELETE CASCADE,
      source varchar(32) NOT NULL,
      confidence real,
      method varchar(32) NOT NULL DEFAULT 'auto',
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS ingredient_nutrition_link_unique_idx
      ON foodrepo.ingredient_nutrition_links (ingredient_id, source);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS ingredient_nutrition_link_ingredient_idx
      ON foodrepo.ingredient_nutrition_links (ingredient_id);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS ingredient_nutrition_link_regional_idx
      ON foodrepo.ingredient_nutrition_links (regional_nutrition_id);
  `);

  console.log("Migration complete.");
  process.exit(0);
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
