import {
  pgSchema,
  text,
  varchar,
  timestamp,
  date,
  jsonb,
  uuid,
  real,
  doublePrecision,
  boolean,
  index,
  uniqueIndex,
  vector,
  integer,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

// ----------------------------------------------------------------------
// DEFINE CUSTOM POSTGRES SCHEMA
// ----------------------------------------------------------------------
export const foodrepo = pgSchema("foodrepo");

// ----------------------------------------------------------------------
// ENUMS (Scoped to the custom schema)
// ----------------------------------------------------------------------
export const auditStatusEnum = foodrepo.enum("audit_status", [
  "pending",
  "completed",
  "failed",
  "partial_success",
]);
export const sourceTypeEnum = foodrepo.enum("source_type", [
  "api",
  "scraper",
  "pdf_report",
  "json_feed",
  "csv_feed",
  "crowd",
]);
export const priceChannelEnum = foodrepo.enum("price_channel", [
  "supermarket",
  "official_market",
  "economic_centre",
  "sunday_pola",
  "farm_gate",
]);
export const marketTypeEnum = foodrepo.enum("market_type", [
  "economic_centre",
  "wholesale_hub",
  "municipal_market",
  "sunday_pola",
  "regional_aggregate",
  "farm_gate",
]);
export const tradeTypeEnum = foodrepo.enum("trade_type", [
  "wholesale",
  "retail",
  "farm_gate",
]);
export const periodTypeEnum = foodrepo.enum("period_type", [
  "daily",
  "weekly",
  "monthly",
  "spot",
]);
export const originTypeEnum = foodrepo.enum("origin_type", [
  "local",
  "imported",
  "unknown",
]);
export const submissionChannelEnum = foodrepo.enum("submission_channel", [
  "web_form",
  "whatsapp",
  "voice_note",
  "photo_ocr",
  "field_agent",
]);
export const submissionStatusEnum = foodrepo.enum("submission_status", [
  "pending",
  "approved",
  "rejected",
  "flagged_outlier",
]);

// ----------------------------------------------------------------------
// TABLES (Scoped to the custom schema)
// ----------------------------------------------------------------------

export const auditLogs = foodrepo.table(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: varchar("type").notNull(),
    tag: varchar("tag").notNull(),
    status: auditStatusEnum("status").default("pending"),
    initiatedBy: varchar("initiated_by").default("system"),
    startTime: timestamp("start_time").defaultNow(),
    endTime: timestamp("end_time"),
    message: text("message"),
    metadata: jsonb("metadata").default({}),
    error: text("error"),
    stack: text("stack"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("audit_type_idx").on(table.type),
    index("audit_tag_idx").on(table.tag),
    index("audit_status_idx").on(table.status),
  ],
);

export const usdaFoods = foodrepo.table("usda_foods", {
  fdcId: integer("fdc_id").primaryKey(),
  description: text("description").notNull(),
  foodCategory: text("food_category"),
  caloriesKcal: real("calories_kcal"),
  proteinG: real("protein_g"),
  fatG: real("fat_g"),
  carbsG: real("carbs_g"),
  fiberG: real("fiber_g"),
  sodiumMg: real("sodium_mg"),
  sugarG: real("sugar_g"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const regionalNutritionFoods = foodrepo.table(
  "regional_nutrition_foods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: varchar("source", { length: 32 }).notNull(), // 'aseanfoods' | 'mri_sl' | 'ifct_2017'
    sourceCode: varchar("source_code", { length: 64 }).notNull(),
    description: text("description").notNull(),
    localNames: text("local_names").array(),
    scientificName: text("scientific_name"),
    foodCategory: text("food_category"),
    region: varchar("region", { length: 16 }).notNull(), // 'SEA' | 'LK' | 'IN'
    caloriesKcal: real("calories_kcal"),
    proteinG: real("protein_g"),
    fatG: real("fat_g"),
    carbsG: real("carbs_g"),
    fiberG: real("fiber_g"),
    sodiumMg: real("sodium_mg"),
    sugarG: real("sugar_g"),
    ediblePortionPct: real("edible_portion_pct"),
    moistureG: real("moisture_g"),
    calciumMg: real("calcium_mg"),
    ironMg: real("iron_mg"),
    vitaminCMg: real("vitamin_c_mg"),
    citation: text("citation"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("regional_nutrition_source_code_idx").on(
      table.source,
      table.sourceCode,
    ),
    index("regional_nutrition_source_idx").on(table.source),
  ],
);

export const ingredientNutritionLinks = foodrepo.table(
  "ingredient_nutrition_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ingredientId: uuid("ingredient_id")
      .references(() => ingredients.id, { onDelete: "cascade" })
      .notNull(),
    regionalNutritionId: uuid("regional_nutrition_id")
      .references(() => regionalNutritionFoods.id, { onDelete: "cascade" })
      .notNull(),
    source: varchar("source", { length: 32 }).notNull(), // 'aseanfoods' | 'mri_sl' | 'ifct_2017'
    confidence: real("confidence"),
    method: varchar("method", { length: 32 }).default("auto").notNull(), // 'auto' | 'manual'
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("ingredient_nutrition_link_unique_idx").on(
      table.ingredientId,
      table.source,
    ),
    index("ingredient_nutrition_link_ingredient_idx").on(table.ingredientId),
    index("ingredient_nutrition_link_regional_idx").on(
      table.regionalNutritionId,
    ),
  ],
);

export interface IngredientLink {
  id: string | null;
  name: string;
}

export interface DerivativeItem {
  name: string;
  targetId?: string | null;
  process?: string | null;
  yieldRatio?: number | null;
  lossRatio?: number | null;
}

export const ingredients = foodrepo.table("ingredients", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  aliases: text("aliases").array(),
  country: text("country").array(),
  cuisine: text("cuisine").array(),
  region: text("region").array(),
  flavorProfile: text("flavor_profile").array(),
  dietaryFlags: text("dietary_flags").array(),
  provenance: text("provenance").default("MISSING"),
  comment: text("comment"),
  pronunciation: text("pronunciation"),
  lastModified: timestamp("last_modified").defaultNow(),

  // Link to USDA Food
  fdcId: integer("fdc_id").references(() => usdaFoods.fdcId),

  // NOTE: Adjust 1536 to match your exact vector dimension output
  embedding: vector("embedding", { dimensions: 3072 }),

  // Subdocuments mapped to JSONB
  image: jsonb("image")
    .$type<{
      url?: string;
      license?: string;
      author?: string;
      source?: string;
      missing?: boolean;
    }>()
    .default({ missing: true }),

  partOf: jsonb("part_of")
    .$type<IngredientLink[]>()
    .default([]),
  derivatives: jsonb("derivatives")
    .$type<DerivativeItem[]>()
    .default([]),
  varieties: jsonb("varieties")
    .$type<IngredientLink[]>()
    .default([]),
  defaultVarietyId: uuid("default_variety_id"),
  usedIn: text("used_in").array(),
  substitutes: jsonb("substitutes")
    .$type<IngredientLink[]>()
    .default([]),
  pairsWith: jsonb("pairs_with")
    .$type<IngredientLink[]>()
    .default([]),
  density: doublePrecision("density"),
  averageUnitWeightG: real("average_unit_weight_g"),
  reviewStatus: text("review_status"),
  reviewReason: text("review_reason"),
  claimedUntil: timestamp("claimed_until"),

  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
},
(table) => [
  index("idx_ingredients_lower_name").on(sql`lower(${table.name})`),
  index("idx_ingredients_aliases_gin").using("gin", table.aliases),
  index("idx_ingredients_part_of_gin").using("gin", table.partOf),
  index("idx_ingredients_review_status").on(table.reviewStatus),
  index("idx_ingredients_claimed_until").on(table.claimedUntil),
]);

export const ingredientRedirects = foodrepo.table(
  "ingredient_redirects",
  {
    sourceId: uuid("source_id").primaryKey(),
    targetId: uuid("target_id")
      .notNull()
      .references(() => ingredients.id, { onDelete: "cascade" }),
    sourceName: text("source_name"),
    mergedAt: timestamp("merged_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_ingredient_redirects_target_id").on(table.targetId),
  ],
);

export const priceSources = foodrepo.table("price_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  country: text("country").notNull(),
  logo: text("logo"),
  baseUrl: text("base_url"),
  type: sourceTypeEnum("type").default("api"),
  channel: priceChannelEnum("channel").default("supermarket").notNull(),
  lastFetch: timestamp("last_fetch"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const products = foodrepo.table(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    sourceId: uuid("source_id")
      .references(() => priceSources.id)
      .notNull(),
    brand: text("brand"),
    unit: text("unit"),
    quantity: real("quantity").default(1),
    price: doublePrecision("price").notNull(),
    currency: varchar("currency", { length: 3 }).default("LKR"),
    lastFetched: timestamp("last_fetched").defaultNow(),
    url: text("url"),
    externalId: text("external_id"),
    departmentCode: text("department_code"),

    // Advanced Market Data
    stockInHand: real("stock_in_hand"),
    averageSale: real("average_sale"),
    maxQty: real("max_qty"),
    categoryPath: text("category_path").array(),
    subDepartmentCode: text("sub_department_code"),
    isPromotionApplied: boolean("is_promotion_applied"),
    promotionDiscountValue: doublePrecision("promotion_discount_value"),
    sku: text("sku"),
    raw: text("raw"),

    // Expanded Metadata
    eanBarcode: text("ean_barcode"),
    mrp: doublePrecision("mrp"),
    dietaryType: text("dietary_type"),
    packSize: integer("pack_size"),
    searchTerms: text("search_terms").array(),
    claimedUntil: timestamp("claimed_until"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("product_external_source_idx").on(
      table.externalId,
      table.sourceId,
    ),
    index("product_sku_idx").on(table.sku),
    index("product_ean_barcode_idx").on(table.eanBarcode),
    index("idx_products_claimed_until").on(table.claimedUntil),
  ],
);

export const mappings = foodrepo.table(
  "mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .references(() => products.id)
      .notNull(),

    matchedIngredients: uuid("matched_ingredients").array(),

    confidence: real("confidence"),
    method: text("method").default("manual"),
    notes: text("notes"),
    meta: jsonb("meta"),

    sourceId: uuid("source_id").references(() => priceSources.id),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("mapping_product_source_idx").on(
      table.productId,
      table.sourceId,
    ),
    index("idx_mappings_matched_ingredients_gin").using(
      "gin",
      table.matchedIngredients,
    ),
  ],
);

export const priceHistories = foodrepo.table(
  "price_histories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .references(() => products.id)
      .notNull(),
    price: doublePrecision("price").notNull(),
    quantity: real("quantity"),
    unit: text("unit"),
    currency: varchar("currency", { length: 3 }).default("LKR"),
    timestamp: timestamp("timestamp").defaultNow().notNull(),
  },
  (table) => [
    index("price_hist_prod_time_idx").on(table.productId, table.timestamp),
  ],
);

export const stockHistories = foodrepo.table(
  "stock_histories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .references(() => products.id)
      .notNull(),
    stock: real("stock").notNull(),
    averageDailySales: real("average_daily_sales"),
    timestamp: timestamp("timestamp").defaultNow().notNull(),
  },
  (table) => [
    index("stock_hist_prod_time_idx").on(table.productId, table.timestamp),
  ],
);

export const queryEmbeddings = foodrepo.table("query_embeddings", {
  id: uuid("id").primaryKey().defaultRandom(),
  query: text("query").notNull().unique(),
  embedding: vector("embedding", { dimensions: 3072 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ----------------------------------------------------------------------
// API & MCP USAGE TRACKING
// ----------------------------------------------------------------------

export const apiUsageLogs = foodrepo.table(
  "api_usage_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    channel: text("channel").notNull(), // 'mcp' | 'external_api' | 'web_app' | 'admin' | 'bot'
    method: text("method").notNull(),
    route: text("route").notNull(),
    statusCode: integer("status_code").notNull(),
    durationMs: integer("duration_ms").notNull(),
    mcpMethod: text("mcp_method"),
    mcpTool: text("mcp_tool"),
    clientId: text("client_id"),
    ipHash: text("ip_hash"),
    userAgent: text("user_agent"),
    origin: text("origin"),
    queryHint: text("query_hint"),
  },
  (table) => [
    index("idx_api_usage_created_at").on(table.createdAt),
    index("idx_api_usage_channel_created").on(table.channel, table.createdAt),
    index("idx_api_usage_mcp_tool").on(table.mcpTool),
  ],
);

export const apiKeys = foodrepo.table(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    keyPrefix: varchar("key_prefix", { length: 24 }).notNull(),
    keyHash: varchar("key_hash", { length: 64 }).notNull().unique(),
    email: text("email").notNull().unique(),
    label: text("label"),
    tier: varchar("tier", { length: 24 }).default("free").notNull(), // free | starter | pro | commercial
    monthlyLimit: integer("monthly_limit").default(1000).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at"),
  },
  (table) => [
    index("idx_api_keys_email").on(table.email),
    index("idx_api_keys_tier").on(table.tier),
  ],
);

export const apiKeyMonthlyUsage = foodrepo.table(
  "api_key_monthly_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    apiKeyId: uuid("api_key_id")
      .references(() => apiKeys.id, { onDelete: "cascade" })
      .notNull(),
    yearMonth: varchar("year_month", { length: 7 }).notNull(), // YYYY-MM
    requestCount: integer("request_count").default(0).notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_api_key_monthly_usage").on(table.apiKeyId, table.yearMonth),
  ],
);

// ----------------------------------------------------------------------
// MARKET & SUNDAY POLA PRICING TABLES
// ----------------------------------------------------------------------

export const markets = foodrepo.table(
  "markets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    localNames: jsonb("local_names")
      .$type<{ si?: string; ta?: string }>()
      .default({}),
    marketType: marketTypeEnum("market_type").notNull(),
    district: text("district"),
    province: text("province"),
    city: text("city"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    operatingDays: text("operating_days").array(),
    operatingHours: text("operating_hours"),
    isActive: boolean("is_active").default(true).notNull(),
    metadata: jsonb("metadata").default({}),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_markets_type").on(table.marketType),
    index("idx_markets_district").on(table.district),
  ],
);

export const marketCommodityMappings = foodrepo.table(
  "market_commodity_mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .references(() => priceSources.id)
      .notNull(),
    rawName: text("raw_name").notNull(),
    rawCategory: text("raw_category"),
    ingredientId: uuid("ingredient_id").references(() => ingredients.id, {
      onDelete: "set null",
    }),
    variety: text("variety"),
    grade: text("grade"),
    originType: originTypeEnum("origin_type").default("unknown").notNull(),
    rawUnit: text("raw_unit").notNull(),
    canonicalUnit: text("canonical_unit").notNull(),
    unitMultiplier: doublePrecision("unit_multiplier").default(1).notNull(),
    confidence: real("confidence"),
    method: text("method").default("manual").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_market_commodity_source_raw").on(
      table.sourceId,
      table.rawName,
    ),
    index("idx_market_commodity_ingredient").on(table.ingredientId),
  ],
);

export const marketPrices = foodrepo.table(
  "market_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ingredientId: uuid("ingredient_id").references(() => ingredients.id, {
      onDelete: "set null",
    }),
    mappingId: uuid("mapping_id").references(() => marketCommodityMappings.id, {
      onDelete: "set null",
    }),
    marketId: uuid("market_id")
      .references(() => markets.id)
      .notNull(),
    sourceId: uuid("source_id")
      .references(() => priceSources.id)
      .notNull(),
    tradeType: tradeTypeEnum("trade_type").notNull(),
    periodType: periodTypeEnum("period_type").notNull(),
    priceDate: date("price_date", { mode: "string" }).notNull(),
    periodLabel: text("period_label"),
    rawItemName: text("raw_item_name").notNull(),
    variety: text("variety"),
    grade: text("grade"),
    originType: originTypeEnum("origin_type").default("unknown").notNull(),
    unit: text("unit").notNull(),
    priceMin: doublePrecision("price_min"),
    priceMax: doublePrecision("price_max"),
    priceAvg: doublePrecision("price_avg"),
    priceMedian: doublePrecision("price_median"),
    normalizedPrice: doublePrecision("normalized_price"),
    currency: varchar("currency", { length: 3 }).default("LKR").notNull(),
    change1dPct: real("change_1d_pct"),
    changeWowPct: real("change_wow_pct"),
    changeYoyPct: real("change_yoy_pct"),
    sampleCount: integer("sample_count").default(1).notNull(),
    confidenceScore: real("confidence_score").default(1.0).notNull(),
    rawPayload: jsonb("raw_payload"),
    observedAt: timestamp("observed_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_market_prices_obs").on(
      table.sourceId,
      table.marketId,
      table.rawItemName,
      table.tradeType,
      table.periodType,
      table.priceDate,
    ),
    index("idx_market_prices_ingredient_date").on(
      table.ingredientId,
      table.tradeType,
      table.priceDate,
    ),
    index("idx_market_prices_market_date").on(table.marketId, table.priceDate),
    index("idx_market_prices_date_trade").on(table.priceDate, table.tradeType),
  ],
);

export const polaPriceSubmissions = foodrepo.table(
  "pola_price_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketId: uuid("market_id")
      .references(() => markets.id)
      .notNull(),
    ingredientId: uuid("ingredient_id").references(() => ingredients.id, {
      onDelete: "set null",
    }),
    rawItemName: text("raw_item_name").notNull(),
    variety: text("variety"),
    price: doublePrecision("price").notNull(),
    quantity: real("quantity").default(1).notNull(),
    unit: text("unit").notNull(),
    normalizedPrice: doublePrecision("normalized_price"),
    inputChannel: submissionChannelEnum("input_channel").notNull(),
    evidenceUrl: text("evidence_url"),
    rawTranscript: text("raw_transcript"),
    reporterId: text("reporter_id"),
    reporterTrustScore: real("reporter_trust_score").default(0.5).notNull(),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    observedAt: timestamp("observed_at").defaultNow().notNull(),
    benchmarkPrice: doublePrecision("benchmark_price"),
    deviationPct: real("deviation_pct"),
    status: submissionStatusEnum("status").default("pending").notNull(),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at"),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_pola_sub_status_obs").on(table.status, table.observedAt),
    index("idx_pola_sub_market_obs").on(table.marketId, table.observedAt),
    index("idx_pola_sub_ingredient").on(table.ingredientId),
  ],
);

// ----------------------------------------------------------------------
// ISOLATED OPEN FOOD FACTS BARCODE CACHE (ODbL-1.0)
// Kept strictly separate from proprietary FoodRepo products/ingredients
// ----------------------------------------------------------------------
export const offBarcodeCache = foodrepo.table(
  "off_barcode_cache",
  {
    ean: varchar("ean", { length: 14 }).primaryKey(),
    found: boolean("found").notNull().default(true),
    productName: text("product_name"),
    brands: text("brands"),
    quantity: text("quantity"),
    countriesTags: text("countries_tags").array(),
    categoriesTags: text("categories_tags").array(),
    ingredientsText: text("ingredients_text"),
    imageUrl: text("image_url"),
    nutriments: jsonb("nutriments").$type<{
      caloriesKcal?: number | null;
      proteinG?: number | null;
      fatG?: number | null;
      carbsG?: number | null;
      fiberG?: number | null;
      sugarG?: number | null;
      sodiumMg?: number | null;
    }>(),
    fetchedAt: timestamp("fetched_at").defaultNow().notNull(),
  },
  (table) => [index("off_barcode_fetched_at_idx").on(table.fetchedAt)],
);

// ----------------------------------------------------------------------
// RELATIONS
// ----------------------------------------------------------------------

export const ingredientRelations = relations(ingredients, ({ one, many }) => ({
  nutrition: one(usdaFoods, {
    fields: [ingredients.fdcId],
    references: [usdaFoods.fdcId],
  }),
  regionalNutritionLinks: many(ingredientNutritionLinks),
}));

export const usdaFoodsRelations = relations(usdaFoods, ({ many }) => ({
  ingredients: many(ingredients),
}));

export const regionalNutritionFoodsRelations = relations(
  regionalNutritionFoods,
  ({ many }) => ({
    links: many(ingredientNutritionLinks),
  }),
);

export const ingredientNutritionLinksRelations = relations(
  ingredientNutritionLinks,
  ({ one }) => ({
    ingredient: one(ingredients, {
      fields: [ingredientNutritionLinks.ingredientId],
      references: [ingredients.id],
    }),
    regionalNutrition: one(regionalNutritionFoods, {
      fields: [ingredientNutritionLinks.regionalNutritionId],
      references: [regionalNutritionFoods.id],
    }),
  }),
);

export const priceSourceRelations = relations(priceSources, ({ many }) => ({
  products: many(products),
}));

export const productRelations = relations(products, ({ one, many }) => ({
  source: one(priceSources, {
    fields: [products.sourceId],
    references: [priceSources.id],
  }),
  priceHistories: many(priceHistories),
  stockHistories: many(stockHistories),
  mappings: many(mappings),
}));

export const mappingRelations = relations(mappings, ({ one }) => ({
  product: one(products, {
    fields: [mappings.productId],
    references: [products.id],
  }),
}));

export const priceHistoryRelations = relations(priceHistories, ({ one }) => ({
  product: one(products, {
    fields: [priceHistories.productId],
    references: [products.id],
  }),
}));

export const stockHistoryRelations = relations(stockHistories, ({ one }) => ({
  product: one(products, {
    fields: [stockHistories.productId],
    references: [products.id],
  }),
}));

export const marketRelations = relations(markets, ({ many }) => ({
  marketPrices: many(marketPrices),
  polaSubmissions: many(polaPriceSubmissions),
}));

export const marketCommodityMappingRelations = relations(
  marketCommodityMappings,
  ({ one, many }) => ({
    source: one(priceSources, {
      fields: [marketCommodityMappings.sourceId],
      references: [priceSources.id],
    }),
    ingredient: one(ingredients, {
      fields: [marketCommodityMappings.ingredientId],
      references: [ingredients.id],
    }),
    marketPrices: many(marketPrices),
  }),
);

export const marketPriceRelations = relations(marketPrices, ({ one }) => ({
  ingredient: one(ingredients, {
    fields: [marketPrices.ingredientId],
    references: [ingredients.id],
  }),
  mapping: one(marketCommodityMappings, {
    fields: [marketPrices.mappingId],
    references: [marketCommodityMappings.id],
  }),
  market: one(markets, {
    fields: [marketPrices.marketId],
    references: [markets.id],
  }),
  source: one(priceSources, {
    fields: [marketPrices.sourceId],
    references: [priceSources.id],
  }),
}));

export const polaPriceSubmissionRelations = relations(
  polaPriceSubmissions,
  ({ one }) => ({
    market: one(markets, {
      fields: [polaPriceSubmissions.marketId],
      references: [markets.id],
    }),
    ingredient: one(ingredients, {
      fields: [polaPriceSubmissions.ingredientId],
      references: [ingredients.id],
    }),
  }),
);
