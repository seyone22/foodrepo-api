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
  console.log("Creating foodrepo.api_usage_logs table and indexes...");

  try {
    await sql.begin(async (tx: any) => {
      await tx`
        CREATE TABLE IF NOT EXISTS foodrepo.api_usage_logs (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          created_at timestamp DEFAULT now() NOT NULL,
          channel text NOT NULL,
          method text NOT NULL,
          route text NOT NULL,
          status_code integer NOT NULL,
          duration_ms integer NOT NULL,
          mcp_method text,
          mcp_tool text,
          client_id text,
          ip_hash text,
          user_agent text,
          origin text,
          query_hint text
        );
      `;

      await tx`
        CREATE INDEX IF NOT EXISTS idx_api_usage_created_at
        ON foodrepo.api_usage_logs (created_at);
      `;

      await tx`
        CREATE INDEX IF NOT EXISTS idx_api_usage_channel_created
        ON foodrepo.api_usage_logs (channel, created_at);
      `;

      await tx`
        CREATE INDEX IF NOT EXISTS idx_api_usage_mcp_tool
        ON foodrepo.api_usage_logs (mcp_tool);
      `;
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
