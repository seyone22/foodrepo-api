const postgres = require("postgres");
import * as dotenv from "dotenv";
import * as path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set in environment.");
  process.exit(1);
}

const sql = postgres(connectionString, { ssl: "require", max: 1 });

async function migrate() {
  console.log("Running Market & Sunday Pola schema migration on foodrepo...");

  try {
    // 1. Extend existing foodrepo.source_type enum (must run outside transaction in PostgreSQL)
    const newSourceTypes = ["pdf_report", "json_feed", "csv_feed", "crowd"];
    for (const val of newSourceTypes) {
      await sql.unsafe(
        `ALTER TYPE foodrepo.source_type ADD VALUE IF NOT EXISTS '${val}';`,
      );
    }

    // 2. Run all new enums, columns, tables, and indexes atomically inside a transaction
    await sql.begin(async (tx: any) => {
      await tx.unsafe(`
        DO $$ BEGIN
          CREATE TYPE foodrepo.price_channel AS ENUM (
            'supermarket', 'official_market', 'economic_centre', 'sunday_pola', 'farm_gate'
          );
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;

        DO $$ BEGIN
          CREATE TYPE foodrepo.market_type AS ENUM (
            'economic_centre', 'wholesale_hub', 'municipal_market', 'sunday_pola', 'regional_aggregate', 'farm_gate'
          );
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;

        DO $$ BEGIN
          CREATE TYPE foodrepo.trade_type AS ENUM (
            'wholesale', 'retail', 'farm_gate'
          );
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;

        DO $$ BEGIN
          CREATE TYPE foodrepo.period_type AS ENUM (
            'daily', 'weekly', 'monthly', 'spot'
          );
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;

        DO $$ BEGIN
          CREATE TYPE foodrepo.origin_type AS ENUM (
            'local', 'imported', 'unknown'
          );
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;

        DO $$ BEGIN
          CREATE TYPE foodrepo.submission_channel AS ENUM (
            'web_form', 'whatsapp', 'voice_note', 'photo_ocr', 'field_agent'
          );
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;

        DO $$ BEGIN
          CREATE TYPE foodrepo.submission_status AS ENUM (
            'pending', 'approved', 'rejected', 'flagged_outlier'
          );
        EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      `);

      // Extend price_sources with channel
      await tx.unsafe(`
        ALTER TABLE foodrepo.price_sources
        ADD COLUMN IF NOT EXISTS channel foodrepo.price_channel NOT NULL DEFAULT 'supermarket';
      `);

      // Table 1: foodrepo.markets
      await tx.unsafe(`
        CREATE TABLE IF NOT EXISTS foodrepo.markets (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          slug text NOT NULL UNIQUE,
          name text NOT NULL,
          local_names jsonb DEFAULT '{}'::jsonb,
          market_type foodrepo.market_type NOT NULL,
          district text,
          province text,
          city text,
          latitude double precision,
          longitude double precision,
          operating_days text[],
          operating_hours text,
          is_active boolean NOT NULL DEFAULT true,
          metadata jsonb DEFAULT '{}'::jsonb,
          created_at timestamp NOT NULL DEFAULT now(),
          updated_at timestamp NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_markets_type ON foodrepo.markets (market_type);
        CREATE INDEX IF NOT EXISTS idx_markets_district ON foodrepo.markets (district);
      `);

      // Table 2: foodrepo.market_commodity_mappings
      await tx.unsafe(`
        CREATE TABLE IF NOT EXISTS foodrepo.market_commodity_mappings (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          source_id uuid NOT NULL REFERENCES foodrepo.price_sources(id),
          raw_name text NOT NULL,
          raw_category text,
          ingredient_id uuid REFERENCES foodrepo.ingredients(id) ON DELETE SET NULL,
          variety text,
          grade text,
          origin_type foodrepo.origin_type NOT NULL DEFAULT 'unknown',
          raw_unit text NOT NULL,
          canonical_unit text NOT NULL,
          unit_multiplier double precision NOT NULL DEFAULT 1,
          confidence real,
          method text NOT NULL DEFAULT 'manual',
          notes text,
          created_at timestamp NOT NULL DEFAULT now(),
          updated_at timestamp NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_market_commodity_source_raw
          ON foodrepo.market_commodity_mappings (source_id, raw_name);
        CREATE INDEX IF NOT EXISTS idx_market_commodity_ingredient
          ON foodrepo.market_commodity_mappings (ingredient_id);
      `);

      // Table 3: foodrepo.market_prices
      await tx.unsafe(`
        CREATE TABLE IF NOT EXISTS foodrepo.market_prices (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          ingredient_id uuid REFERENCES foodrepo.ingredients(id) ON DELETE SET NULL,
          mapping_id uuid REFERENCES foodrepo.market_commodity_mappings(id) ON DELETE SET NULL,
          market_id uuid NOT NULL REFERENCES foodrepo.markets(id),
          source_id uuid NOT NULL REFERENCES foodrepo.price_sources(id),
          trade_type foodrepo.trade_type NOT NULL,
          period_type foodrepo.period_type NOT NULL,
          price_date date NOT NULL,
          period_label text,
          raw_item_name text NOT NULL,
          variety text,
          grade text,
          origin_type foodrepo.origin_type NOT NULL DEFAULT 'unknown',
          unit text NOT NULL,
          price_min double precision,
          price_max double precision,
          price_avg double precision,
          price_median double precision,
          normalized_price double precision,
          currency varchar(3) NOT NULL DEFAULT 'LKR',
          change_1d_pct real,
          change_wow_pct real,
          change_yoy_pct real,
          sample_count integer NOT NULL DEFAULT 1,
          confidence_score real NOT NULL DEFAULT 1.0,
          raw_payload jsonb,
          observed_at timestamp NOT NULL DEFAULT now(),
          created_at timestamp NOT NULL DEFAULT now(),
          updated_at timestamp NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_market_prices_obs
          ON foodrepo.market_prices (source_id, market_id, raw_item_name, trade_type, period_type, price_date);
        CREATE INDEX IF NOT EXISTS idx_market_prices_ingredient_date
          ON foodrepo.market_prices (ingredient_id, trade_type, price_date DESC);
        CREATE INDEX IF NOT EXISTS idx_market_prices_market_date
          ON foodrepo.market_prices (market_id, price_date DESC);
        CREATE INDEX IF NOT EXISTS idx_market_prices_date_trade
          ON foodrepo.market_prices (price_date DESC, trade_type);
      `);

      // Table 4: foodrepo.pola_price_submissions
      await tx.unsafe(`
        CREATE TABLE IF NOT EXISTS foodrepo.pola_price_submissions (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          market_id uuid NOT NULL REFERENCES foodrepo.markets(id),
          ingredient_id uuid REFERENCES foodrepo.ingredients(id) ON DELETE SET NULL,
          raw_item_name text NOT NULL,
          variety text,
          price double precision NOT NULL,
          quantity real NOT NULL DEFAULT 1,
          unit text NOT NULL,
          normalized_price double precision,
          input_channel foodrepo.submission_channel NOT NULL,
          evidence_url text,
          raw_transcript text,
          reporter_id text,
          reporter_trust_score real NOT NULL DEFAULT 0.5,
          latitude double precision,
          longitude double precision,
          observed_at timestamp NOT NULL DEFAULT now(),
          benchmark_price double precision,
          deviation_pct real,
          status foodrepo.submission_status NOT NULL DEFAULT 'pending',
          reviewed_by text,
          reviewed_at timestamp,
          rejection_reason text,
          created_at timestamp NOT NULL DEFAULT now(),
          updated_at timestamp NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_pola_sub_status_obs
          ON foodrepo.pola_price_submissions (status, observed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_pola_sub_market_obs
          ON foodrepo.pola_price_submissions (market_id, observed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_pola_sub_ingredient
          ON foodrepo.pola_price_submissions (ingredient_id);
      `);
    });

    console.log("Migration completed successfully.");
  } catch (err) {
    console.error("Migration failed:", err);
    process.exit(1);
  } finally {
    await sql.end();
  }
}

migrate();
