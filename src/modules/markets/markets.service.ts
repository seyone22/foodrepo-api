import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, desc, eq, gte, ilike, or, SQL, sql } from "drizzle-orm";
import { db } from "../../database/database.module";
import {
  ingredients,
  marketPrices,
  markets,
  polaPriceSubmissions,
  priceSources,
} from "../../database/schema";
import {
  CreatePolaSubmissionDto,
  IngredientMarketPricesQueryDto,
  ListMarketsQueryDto,
  ListPolaSubmissionsQueryDto,
  MarketPricesQueryDto,
} from "./dto/markets.dto";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeSubmissionPrice(
  price: number,
  quantity: number,
  unit: string,
): { normalizedPrice: number; canonicalUnit: string } {
  const safeQty = quantity > 0 ? quantity : 1;
  switch (unit) {
    case "g":
      return {
        normalizedPrice: +((price / safeQty) * 1000).toFixed(2),
        canonicalUnit: "kg",
      };
    case "ml":
      return {
        normalizedPrice: +((price / safeQty) * 1000).toFixed(2),
        canonicalUnit: "L",
      };
    default:
      return {
        normalizedPrice: +(price / safeQty).toFixed(2),
        canonicalUnit: unit,
      };
  }
}

@Injectable()
export class MarketsService {
  async listMarkets(query: Partial<ListMarketsQueryDto> = {}) {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(200, Math.max(1, query.limit || 50));
    const offset = (page - 1) * limit;

    const conditions: (SQL | undefined)[] = [];
    if (query.activeOnly !== false) {
      conditions.push(eq(markets.isActive, true));
    }
    if (query.type) {
      conditions.push(eq(markets.marketType, query.type));
    }
    if (query.district) {
      conditions.push(ilike(markets.district, `%${query.district}%`));
    }
    if (query.province) {
      conditions.push(ilike(markets.province, `%${query.province}%`));
    }
    if (query.search) {
      const pattern = `%${query.search}%`;
      conditions.push(
        or(
          ilike(markets.name, pattern),
          ilike(markets.slug, pattern),
          ilike(markets.city, pattern),
          ilike(markets.district, pattern),
        ),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(markets)
      .where(whereClause);

    const rows = await db
      .select({
        id: markets.id,
        slug: markets.slug,
        name: markets.name,
        localNames: markets.localNames,
        marketType: markets.marketType,
        district: markets.district,
        province: markets.province,
        city: markets.city,
        latitude: markets.latitude,
        longitude: markets.longitude,
        operatingDays: markets.operatingDays,
        operatingHours: markets.operatingHours,
        isActive: markets.isActive,
        latestPriceDate: sql<string | null>`(
          SELECT max(mp.price_date)::text
          FROM foodrepo.market_prices mp
          WHERE mp.market_id = ${markets.id}
        )`,
        observationCount: sql<number>`(
          SELECT count(*)::int
          FROM foodrepo.market_prices mp
          WHERE mp.market_id = ${markets.id}
        )`,
      })
      .from(markets)
      .where(whereClause)
      .orderBy(
        sql`CASE ${markets.marketType}
          WHEN 'sunday_pola' THEN 1
          WHEN 'economic_centre' THEN 2
          WHEN 'wholesale_hub' THEN 3
          WHEN 'regional_aggregate' THEN 4
          WHEN 'farm_gate' THEN 5
          ELSE 6 END`,
        markets.name,
      )
      .limit(limit)
      .offset(offset);

    // Enrich with latest-day item count, reporting cadence, and day-over-day price change vs previous session
    const marketIds = rows.map((r) => r.id);
    const statsByMarket = new Map<
      string,
      {
        latestItemCount: number;
        prevPriceDate: string | null;
        cadence: string | null;
        avgPctChange: number | null;
        upCount: number;
        downCount: number;
        comparedCount: number;
      }
    >();

    if (marketIds.length > 0) {
      const statsResult = await db.execute(sql`
        WITH dates AS (
          SELECT
            market_id,
            price_date,
            COUNT(*)::int AS item_count,
            MIN(period_type::text) AS cadence,
            ROW_NUMBER() OVER (PARTITION BY market_id ORDER BY price_date DESC) AS rn
          FROM foodrepo.market_prices
          WHERE market_id IN (${sql.join(
            marketIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})
          GROUP BY market_id, price_date
        ),
        latest_prev AS (
          SELECT
            d1.market_id,
            d1.price_date AS latest_date,
            d1.item_count AS latest_item_count,
            d1.cadence,
            CASE
              WHEN d2.price_date IS NOT NULL AND (d1.price_date - d2.price_date) <= 14
                THEN d2.price_date
              ELSE NULL
            END AS prev_date
          FROM dates d1
          LEFT JOIN dates d2 ON d2.market_id = d1.market_id AND d2.rn = 2
          WHERE d1.rn = 1
        ),
        deltas AS (
          SELECT
            lp.market_id,
            COUNT(*)::int AS compared_count,
            ROUND(
              AVG(
                (
                  (COALESCE(cur.price_avg, cur.price_min) - COALESCE(prev.price_avg, prev.price_min))
                  / NULLIF(COALESCE(prev.price_avg, prev.price_min), 0)
                ) * 100
              )::numeric,
              1
            ) AS avg_pct_change,
            COUNT(*) FILTER (
              WHERE COALESCE(cur.price_avg, cur.price_min) > COALESCE(prev.price_avg, prev.price_min)
            )::int AS up_count,
            COUNT(*) FILTER (
              WHERE COALESCE(cur.price_avg, cur.price_min) < COALESCE(prev.price_avg, prev.price_min)
            )::int AS down_count
          FROM latest_prev lp
          JOIN foodrepo.market_prices cur
            ON cur.market_id = lp.market_id
            AND cur.price_date = lp.latest_date
            AND COALESCE(cur.price_avg, cur.price_min) > 0
          JOIN foodrepo.market_prices prev
            ON prev.market_id = lp.market_id
            AND prev.price_date = lp.prev_date
            AND prev.trade_type = cur.trade_type
            AND (
              (cur.ingredient_id IS NOT NULL AND prev.ingredient_id = cur.ingredient_id)
              OR lower(prev.raw_item_name) = lower(cur.raw_item_name)
            )
            AND COALESCE(prev.price_avg, prev.price_min) > 0
          WHERE lp.prev_date IS NOT NULL
          GROUP BY lp.market_id
        )
        SELECT
          lp.market_id::text AS market_id,
          lp.latest_item_count,
          lp.prev_date::text AS prev_date,
          lp.cadence,
          d.compared_count,
          d.avg_pct_change,
          d.up_count,
          d.down_count
        FROM latest_prev lp
        LEFT JOIN deltas d ON d.market_id = lp.market_id
      `);

      const statRows = (
        Array.isArray(statsResult)
          ? statsResult
          : ((statsResult as { rows?: unknown[] }).rows ?? [])
      ) as Array<Record<string, unknown>>;

      for (const s of statRows) {
        statsByMarket.set(String(s.market_id), {
          latestItemCount: Number(s.latest_item_count || 0),
          prevPriceDate: s.prev_date ? String(s.prev_date) : null,
          cadence: s.cadence ? String(s.cadence) : null,
          avgPctChange:
            s.avg_pct_change !== null && s.avg_pct_change !== undefined
              ? Number(s.avg_pct_change)
              : null,
          upCount: Number(s.up_count || 0),
          downCount: Number(s.down_count || 0),
          comparedCount: Number(s.compared_count || 0),
        });
      }
    }

    const enrichedRows = rows.map((r) => {
      const st = statsByMarket.get(r.id);
      return {
        ...r,
        latestItemCount: st?.latestItemCount ?? 0,
        prevPriceDate: st?.prevPriceDate ?? null,
        cadence: st?.cadence ?? null,
        avgPctChange: st?.avgPctChange ?? null,
        upCount: st?.upCount ?? 0,
        downCount: st?.downCount ?? 0,
        comparedCount: st?.comparedCount ?? 0,
      };
    });

    return {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      results: enrichedRows,
    };
  }

  async getMarketPrices(
    slugOrId: string,
    query: Partial<MarketPricesQueryDto> = {},
  ) {
    const market = await this.findMarketBySlugOrId(slugOrId);
    if (!market) {
      throw new NotFoundException(`Market '${slugOrId}' not found`);
    }

    const limit = Math.min(200, Math.max(1, query.limit || 100));

    // Determine target date (requested date or latest available date for this market)
    let targetDate = query.date;
    if (!targetDate) {
      const latestConditions = [eq(marketPrices.marketId, market.id)];
      if (query.tradeType) {
        latestConditions.push(eq(marketPrices.tradeType, query.tradeType));
      }
      const [latest] = await db
        .select({ maxDate: sql<string | null>`max(${marketPrices.priceDate})::text` })
        .from(marketPrices)
        .where(and(...latestConditions));
      targetDate = latest?.maxDate || undefined;
    }

    if (!targetDate) {
      return {
        market,
        priceDate: null,
        count: 0,
        items: [],
      };
    }

    const conditions: (SQL | undefined)[] = [
      eq(marketPrices.marketId, market.id),
      eq(marketPrices.priceDate, targetDate),
    ];
    if (query.tradeType) {
      conditions.push(eq(marketPrices.tradeType, query.tradeType));
    }
    if (query.search) {
      const pattern = `%${query.search}%`;
      conditions.push(
        or(
          ilike(marketPrices.rawItemName, pattern),
          ilike(ingredients.name, pattern),
        ),
      );
    }

    const items = await db
      .select({
        id: marketPrices.id,
        ingredientId: marketPrices.ingredientId,
        ingredientName: ingredients.name,
        rawItemName: marketPrices.rawItemName,
        tradeType: marketPrices.tradeType,
        periodType: marketPrices.periodType,
        priceDate: marketPrices.priceDate,
        periodLabel: marketPrices.periodLabel,
        unit: marketPrices.unit,
        priceMin: marketPrices.priceMin,
        priceMax: marketPrices.priceMax,
        priceAvg: marketPrices.priceAvg,
        normalizedPrice: marketPrices.normalizedPrice,
        currency: marketPrices.currency,
        originType: marketPrices.originType,
        changeWowPct: marketPrices.changeWowPct,
        changeYoyPct: marketPrices.changeYoyPct,
        sampleCount: marketPrices.sampleCount,
        confidenceScore: marketPrices.confidenceScore,
        sourceName: priceSources.name,
      })
      .from(marketPrices)
      .innerJoin(priceSources, eq(priceSources.id, marketPrices.sourceId))
      .leftJoin(ingredients, eq(ingredients.id, marketPrices.ingredientId))
      .where(and(...conditions))
      .orderBy(marketPrices.tradeType, marketPrices.rawItemName)
      .limit(limit);

    return {
      market,
      priceDate: targetDate,
      count: items.length,
      items,
    };
  }

  async getIngredientMarketPrices(
    ingredientIdOrName: string,
    query: Partial<IngredientMarketPricesQueryDto> = {},
  ) {
    // Resolve canonical ingredient by UUID or exact case-insensitive name
    const [ingredient] = UUID_REGEX.test(ingredientIdOrName)
      ? await db
          .select({ id: ingredients.id, name: ingredients.name })
          .from(ingredients)
          .where(eq(ingredients.id, ingredientIdOrName))
          .limit(1)
      : await db
          .select({ id: ingredients.id, name: ingredients.name })
          .from(ingredients)
          .where(sql`lower(${ingredients.name}) = lower(${ingredientIdOrName})`)
          .limit(1);

    if (!ingredient) {
      throw new NotFoundException(
        `Ingredient '${ingredientIdOrName}' not found`,
      );
    }

    const days = Math.min(10000, Math.max(1, query.days || 90));
    const historyLimit = Math.min(1000, Math.max(1, query.historyLimit || 200));
    const sinceDate = new Date(Date.now() - days * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const baseConditions = [eq(marketPrices.ingredientId, ingredient.id)];
    if (query.tradeType) {
      baseConditions.push(eq(marketPrices.tradeType, query.tradeType));
    }
    if (query.marketType) {
      baseConditions.push(eq(markets.marketType, query.marketType));
    }
    if (query.marketSlug) {
      baseConditions.push(eq(markets.slug, query.marketSlug));
    }

    // 1. Latest LIVE observation per (market, tradeType, source):
    // Exclude monthly historical archives (e.g. WFP HDX) completely from live comparison,
    // and only pull observations from the last 14 days (daily) or 21 days (weekly bulletins)
    // so stale prices never appear while weekly bulletins survive holiday weeks.
    const latestDailyCutoffDate = new Date(Date.now() - 14 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const latestWeeklyCutoffDate = new Date(Date.now() - 21 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const rawLatestRows = await db
      .selectDistinctOn(
        [marketPrices.marketId, marketPrices.tradeType, marketPrices.sourceId],
        {
          id: marketPrices.id,
          marketId: markets.id,
          marketSlug: markets.slug,
          marketName: markets.name,
          marketType: markets.marketType,
          district: markets.district,
          sourceName: priceSources.name,
          channel: priceSources.channel,
          tradeType: marketPrices.tradeType,
          periodType: marketPrices.periodType,
          priceDate: marketPrices.priceDate,
          periodLabel: marketPrices.periodLabel,
          rawItemName: marketPrices.rawItemName,
          originType: marketPrices.originType,
          unit: marketPrices.unit,
          priceMin: marketPrices.priceMin,
          priceMax: marketPrices.priceMax,
          priceAvg: marketPrices.priceAvg,
          normalizedPrice: marketPrices.normalizedPrice,
          currency: marketPrices.currency,
          changeWowPct: marketPrices.changeWowPct,
          changeYoyPct: marketPrices.changeYoyPct,
          sampleCount: marketPrices.sampleCount,
          confidenceScore: marketPrices.confidenceScore,
        },
      )
      .from(marketPrices)
      .innerJoin(markets, eq(markets.id, marketPrices.marketId))
      .innerJoin(priceSources, eq(priceSources.id, marketPrices.sourceId))
      .where(
        and(
          ...baseConditions,
          sql`((${marketPrices.periodType} = 'weekly' AND ${marketPrices.priceDate} >= ${latestWeeklyCutoffDate}) OR (${marketPrices.periodType} <> 'weekly' AND ${marketPrices.priceDate} >= ${latestDailyCutoffDate}))`,
          sql`${marketPrices.periodType} <> 'monthly'`,
          sql`${priceSources.name} <> 'WFP HDX Sri Lanka'`,
        ),
      )
      .orderBy(
        marketPrices.marketId,
        marketPrices.tradeType,
        marketPrices.sourceId,
        desc(marketPrices.priceDate),
      );

    // Strictly align daily rows to the latest active session (within 2 days of newestDate),
    // and weekly bulletins (DCS) within 10 days — never compare a month-old price to today.
    const newestDateRaw = rawLatestRows.reduce<string | null>(
      (max, r) => (!max || r.priceDate > max ? r.priceDate : max),
      null,
    );
    const newestMs = newestDateRaw ? new Date(newestDateRaw).getTime() : Date.now();
    const latestRows = rawLatestRows.filter((r) => {
      const rowMs = new Date(r.priceDate).getTime();
      const maxAgeDays = r.periodType === "weekly" ? 10 : 2;
      return newestMs - rowMs <= maxAgeDays * 86_400_000;
    });

    // Sort latest by recency descending
    latestRows.sort((a, b) => (b.priceDate > a.priceDate ? 1 : -1));

    // Compute clean channel summary over recent observations (last 30d from newest date)
    const newestDate = latestRows[0]?.priceDate || null;
    const recentCutoff = newestDate
      ? new Date(new Date(newestDate).getTime() - 35 * 86_400_000)
          .toISOString()
          .slice(0, 10)
      : sinceDate;

    const recentLatest = latestRows.filter(
      (r) => r.priceDate >= recentCutoff && r.normalizedPrice != null,
    );
    const wholesalePrices = recentLatest
      .filter((r) => r.tradeType === "wholesale")
      .map((r) => r.normalizedPrice!);
    const retailPrices = recentLatest
      .filter((r) => r.tradeType === "retail" && r.marketType !== "sunday_pola")
      .map((r) => r.normalizedPrice!);
    const polaPrices = recentLatest
      .filter((r) => r.marketType === "sunday_pola")
      .map((r) => r.normalizedPrice!);

    const avg = (arr: number[]) =>
      arr.length
        ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)
        : null;

    const wholesaleAvg = avg(wholesalePrices);
    const retailAvg = avg(retailPrices);
    const spreadWholesaleToRetailPct =
      wholesaleAvg && retailAvg
        ? +(((retailAvg - wholesaleAvg) / wholesaleAvg) * 100).toFixed(1)
        : null;

    // 2. Historical time series
    let history: any[] = [];
    if (query.includeHistory !== false) {
      history = await db
        .select({
          priceDate: marketPrices.priceDate,
          periodType: marketPrices.periodType,
          tradeType: marketPrices.tradeType,
          marketSlug: markets.slug,
          marketName: markets.name,
          marketType: markets.marketType,
          sourceName: priceSources.name,
          rawItemName: marketPrices.rawItemName,
          unit: marketPrices.unit,
          priceMin: marketPrices.priceMin,
          priceMax: marketPrices.priceMax,
          priceAvg: marketPrices.priceAvg,
          normalizedPrice: marketPrices.normalizedPrice,
          changeWowPct: marketPrices.changeWowPct,
          changeYoyPct: marketPrices.changeYoyPct,
        })
        .from(marketPrices)
        .innerJoin(markets, eq(markets.id, marketPrices.marketId))
        .innerJoin(priceSources, eq(priceSources.id, marketPrices.sourceId))
        .where(and(...baseConditions, gte(marketPrices.priceDate, sinceDate)))
        .orderBy(desc(marketPrices.priceDate))
        .limit(historyLimit);
    }

    return {
      ingredient,
      asOf: newestDate,
      summary: {
        wholesaleMin: wholesalePrices.length
          ? Math.min(...wholesalePrices)
          : null,
        wholesaleMax: wholesalePrices.length
          ? Math.max(...wholesalePrices)
          : null,
        wholesaleAvg,
        retailMin: retailPrices.length ? Math.min(...retailPrices) : null,
        retailMax: retailPrices.length ? Math.max(...retailPrices) : null,
        retailAvg,
        polaMin: polaPrices.length ? Math.min(...polaPrices) : null,
        polaMax: polaPrices.length ? Math.max(...polaPrices) : null,
        polaAvg: avg(polaPrices),
        spreadWholesaleToRetailPct,
        marketCount: latestRows.length,
      },
      latestByMarket: latestRows,
      history,
    };
  }

  async createPolaSubmission(dto: CreatePolaSubmissionDto) {
    // 1. Resolve market
    const market = dto.marketId
      ? await this.findMarketBySlugOrId(dto.marketId)
      : dto.marketSlug
        ? await this.findMarketBySlugOrId(dto.marketSlug)
        : null;
    if (!market) {
      throw new BadRequestException(
        `Market '${dto.marketSlug || dto.marketId}' not found`,
      );
    }

    // 2. Resolve ingredient (explicit UUID or exact name/alias lookup)
    let resolvedIngredientId: string | null = dto.ingredientId ?? null;
    if (resolvedIngredientId) {
      const [exists] = await db
        .select({ id: ingredients.id })
        .from(ingredients)
        .where(eq(ingredients.id, resolvedIngredientId))
        .limit(1);
      if (!exists) {
        throw new BadRequestException(
          `Ingredient '${resolvedIngredientId}' not found`,
        );
      }
    } else {
      const [match] = await db
        .select({ id: ingredients.id })
        .from(ingredients)
        .where(
          or(
            sql`lower(${ingredients.name}) = lower(${dto.rawItemName})`,
            sql`lower(${dto.rawItemName}) = ANY(SELECT lower(a) FROM unnest(${ingredients.aliases}) a)`,
          ),
        )
        .limit(1);
      resolvedIngredientId = match?.id ?? null;
    }

    // 3. Normalize submitted price to canonical unit
    const { normalizedPrice, canonicalUnit } = normalizeSubmissionPrice(
      dto.price,
      dto.quantity ?? 1,
      dto.unit,
    );

    // 4. Auto benchmark lookup (latest official retail price for this ingredient & unit)
    let benchmarkPrice: number | null = null;
    let deviationPct: number | null = null;
    if (resolvedIngredientId) {
      const [bench] = await db
        .select({
          normalizedPrice: marketPrices.normalizedPrice,
          priceDate: marketPrices.priceDate,
        })
        .from(marketPrices)
        .innerJoin(priceSources, eq(priceSources.id, marketPrices.sourceId))
        .where(
          and(
            eq(marketPrices.ingredientId, resolvedIngredientId),
            eq(marketPrices.tradeType, "retail"),
            eq(marketPrices.unit, canonicalUnit),
            eq(priceSources.channel, "official_market"),
          ),
        )
        .orderBy(desc(marketPrices.priceDate))
        .limit(1);

      if (bench?.normalizedPrice && bench.normalizedPrice > 0) {
        benchmarkPrice = bench.normalizedPrice;
        deviationPct = +(
          ((normalizedPrice - benchmarkPrice) / benchmarkPrice) *
          100
        ).toFixed(1);
      }
    }

    // 5. Outlier guardrail: flag if >40% off official retail benchmark
    const isOutlier = deviationPct !== null && Math.abs(deviationPct) > 40;
    const status: "pending" | "approved" | "flagged_outlier" = isOutlier
      ? "flagged_outlier"
      : dto.inputChannel === "field_agent"
        ? "approved"
        : "pending";

    const [created] = await db
      .insert(polaPriceSubmissions)
      .values({
        marketId: market.id,
        ingredientId: resolvedIngredientId,
        rawItemName: dto.rawItemName,
        variety: dto.variety ?? null,
        price: dto.price,
        quantity: dto.quantity ?? 1,
        unit: canonicalUnit,
        normalizedPrice,
        inputChannel: dto.inputChannel ?? "web_form",
        evidenceUrl: dto.evidenceUrl ?? null,
        rawTranscript: dto.rawTranscript ?? null,
        reporterId: dto.reporterId ?? null,
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        observedAt: dto.observedAt ? new Date(dto.observedAt) : new Date(),
        benchmarkPrice,
        deviationPct,
        status,
      })
      .returning();

    return {
      submission: created,
      market: { id: market.id, slug: market.slug, name: market.name },
      guardrail: {
        benchmarkPrice,
        deviationPct,
        isOutlier,
        thresholdPct: 40,
      },
    };
  }

  async listPolaSubmissions(query: Partial<ListPolaSubmissionsQueryDto> = {}) {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 50));
    const offset = (page - 1) * limit;

    const conditions: (SQL | undefined)[] = [];
    if (query.status) {
      conditions.push(eq(polaPriceSubmissions.status, query.status));
    }
    if (query.marketSlug) {
      conditions.push(eq(markets.slug, query.marketSlug));
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = await db
      .select({
        id: polaPriceSubmissions.id,
        marketSlug: markets.slug,
        marketName: markets.name,
        ingredientId: polaPriceSubmissions.ingredientId,
        ingredientName: ingredients.name,
        rawItemName: polaPriceSubmissions.rawItemName,
        variety: polaPriceSubmissions.variety,
        price: polaPriceSubmissions.price,
        quantity: polaPriceSubmissions.quantity,
        unit: polaPriceSubmissions.unit,
        normalizedPrice: polaPriceSubmissions.normalizedPrice,
        inputChannel: polaPriceSubmissions.inputChannel,
        benchmarkPrice: polaPriceSubmissions.benchmarkPrice,
        deviationPct: polaPriceSubmissions.deviationPct,
        status: polaPriceSubmissions.status,
        observedAt: polaPriceSubmissions.observedAt,
        createdAt: polaPriceSubmissions.createdAt,
      })
      .from(polaPriceSubmissions)
      .innerJoin(markets, eq(markets.id, polaPriceSubmissions.marketId))
      .leftJoin(
        ingredients,
        eq(ingredients.id, polaPriceSubmissions.ingredientId),
      )
      .where(whereClause)
      .orderBy(desc(polaPriceSubmissions.observedAt))
      .limit(limit)
      .offset(offset);

    return {
      page,
      limit,
      count: rows.length,
      results: rows,
    };
  }

  async getDistrictHeatmap() {
    const HEATMAP_ITEMS: Array<{
      key: string;
      label: string;
      unit: string;
      ingredients: string[];
    }> = [
      { key: "basket", label: "25-District Basket Index", unit: "Index (100 = avg)", ingredients: [] },
      { key: "carrot", label: "Carrot", unit: "LKR/kg", ingredients: ["carrot"] },
      { key: "bean", label: "Beans", unit: "LKR/kg", ingredients: ["green bean", "bean"] },
      { key: "tomato", label: "Tomato", unit: "LKR/kg", ingredients: ["tomato"] },
      { key: "cabbage", label: "Cabbage", unit: "LKR/kg", ingredients: ["cabbage"] },
      { key: "coconut", label: "Coconut", unit: "LKR/nut", ingredients: ["coconut"] },
      { key: "rice", label: "Rice", unit: "LKR/kg", ingredients: ["rice"] },
      { key: "onion", label: "Red Onion", unit: "LKR/kg", ingredients: ["red onion", "onion"] },
      { key: "potato", label: "Potato", unit: "LKR/kg", ingredients: ["potato"] },
      {
        key: "fish",
        label: "Fish",
        unit: "LKR/kg",
        ingredients: ["yellowfin tuna", "bonito tuna", "sardine", "herring", "mackerel", "fish"],
      },
      { key: "meat", label: "Chicken / Meat", unit: "LKR/kg", ingredients: ["chicken", "meat"] },
      { key: "egg", label: "Egg", unit: "LKR/each", ingredients: ["egg"] },
      { key: "banana", label: "Banana", unit: "LKR/kg", ingredients: ["banana"] },
    ];

    const DISTRICT_OVERRIDES: Record<string, string> = {
      moneragala: "Monaragala District",
      mullattivu: "Mullaitivu District",
      mullaitivu: "Mullaitivu District",
      rathnapura: "Ratnapura District",
      ratnapura: "Ratnapura District",
      nuwaraeliya: "Nuwara Eliya District",
    };

    const toGeoDistrictName = (rawDistrict: string): string => {
      const cleaned = rawDistrict.replace(/\s+District$/i, "").trim();
      const key = cleaned.toLowerCase().replace(/[^a-z]/g, "");
      if (DISTRICT_OVERRIDES[key]) return DISTRICT_OVERRIDES[key];
      return `${cleaned} District`;
    };

    // Map canonical ingredient names -> heatmap staple key
    const ingToKey = new Map<string, string>();
    const allIngredientNames: string[] = [];
    for (const item of HEATMAP_ITEMS) {
      for (const ing of item.ingredients) {
        ingToKey.set(ing, item.key);
        allIngredientNames.push(ing);
      }
    }

    const caseBranches = HEATMAP_ITEMS.filter((i) => i.ingredients.length > 0).map(
      (i) =>
        sql`WHEN LOWER(i.name) IN (${sql.join(
          i.ingredients.map((n) => sql`${n}`),
          sql`, `,
        )}) THEN ${i.key}`,
    );

    // 1. Fetch latest nationwide (>=18 districts) retail snapshot per staple
    const districtRowsResult = await db.execute(sql`
      WITH mapped_prices AS (
        SELECT
          CASE ${sql.join(caseBranches, sql` `)} END AS staple_key,
          m.district,
          mp.price_date,
          mp.price_avg
        FROM foodrepo.market_prices mp
        JOIN foodrepo.markets m ON m.id = mp.market_id
        JOIN foodrepo.ingredients i ON i.id = mp.ingredient_id
        WHERE mp.trade_type = 'retail'
          AND m.district IS NOT NULL
          AND mp.price_avg IS NOT NULL
          AND mp.price_avg > 0
          AND LOWER(i.name) IN (${sql.join(
            allIngredientNames.map((n) => sql`${n}`),
            sql`, `,
          )})
      ),
      date_coverage AS (
        SELECT
          staple_key,
          price_date,
          COUNT(DISTINCT district) AS dist_cnt
        FROM mapped_prices
        WHERE staple_key IS NOT NULL
        GROUP BY staple_key, price_date
        HAVING COUNT(DISTINCT district) >= 18
      ),
      latest_full_date AS (
        SELECT staple_key, MAX(price_date) AS target_date
        FROM date_coverage
        GROUP BY staple_key
      )
      SELECT
        lfd.staple_key AS ing_key,
        mp.district,
        ROUND(AVG(mp.price_avg)::numeric, 1)::float8 AS avg_price,
        lfd.target_date::text AS as_of
      FROM latest_full_date lfd
      JOIN mapped_prices mp
        ON mp.staple_key = lfd.staple_key
       AND mp.price_date = lfd.target_date
      GROUP BY lfd.staple_key, mp.district, lfd.target_date
      ORDER BY lfd.staple_key, mp.district
    `);

    const districtRows = (
      Array.isArray(districtRowsResult)
        ? districtRowsResult
        : (districtRowsResult as any)?.rows ?? []
    ) as Array<{
      ing_key: string;
      district: string;
      avg_price: number;
      as_of: string;
    }>;

    const byKey: Record<
      string,
      Array<{ name: string; shortName: string; value: number; asOf: string }>
    > = {};
    const basketRatios: Record<string, { sum: number; count: number; asOf: string }> = {};

    const groupedRaw: Record<string, typeof districtRows> = {};
    for (const r of districtRows) {
      if (!groupedRaw[r.ing_key]) groupedRaw[r.ing_key] = [];
      groupedRaw[r.ing_key].push(r);
    }

    let latestSnapshotDate: string | null = null;

    for (const [key, rows] of Object.entries(groupedRaw)) {
      // Deduplicate by normalized geoName in case two spellings exist
      const byGeo = new Map<string, { sum: number; cnt: number; asOf: string }>();
      for (const r of rows) {
        const geoName = toGeoDistrictName(r.district);
        const cur = byGeo.get(geoName) || { sum: 0, cnt: 0, asOf: r.as_of };
        cur.sum += Number(r.avg_price);
        cur.cnt += 1;
        if (r.as_of > cur.asOf) cur.asOf = r.as_of;
        byGeo.set(geoName, cur);
        if (!latestSnapshotDate || r.as_of > latestSnapshotDate) {
          latestSnapshotDate = r.as_of;
        }
      }

      const entries = Array.from(byGeo.entries()).map(([geoName, agg]) => ({
        name: geoName,
        shortName: geoName.replace(/\s+District$/i, ""),
        value: Number((agg.sum / agg.cnt).toFixed(1)),
        asOf: agg.asOf,
      }));

      if (entries.length === 0) continue;
      byKey[key] = entries;

      const avg = entries.reduce((s, e) => s + e.value, 0) / entries.length;
      if (avg > 0) {
        for (const e of entries) {
          if (!basketRatios[e.name]) {
            basketRatios[e.name] = { sum: 0, count: 0, asOf: e.asOf };
          }
          basketRatios[e.name].sum += (e.value / avg) * 100;
          basketRatios[e.name].count += 1;
          if (e.asOf > basketRatios[e.name].asOf) {
            basketRatios[e.name].asOf = e.asOf;
          }
        }
      }
    }

    byKey.basket = Object.entries(basketRatios).map(([geoName, agg]) => ({
      name: geoName,
      shortName: geoName.replace(/\s+District$/i, ""),
      value: Number((agg.sum / agg.count).toFixed(1)),
      asOf: agg.asOf,
    }));

    // 2. Fetch live DEC & wholesale hub pins with coordinates and latest item counts
    const decRowsResult = await db.execute(sql`
      WITH latest_market_date AS (
        SELECT market_id, MAX(price_date) AS latest_date
        FROM foodrepo.market_prices
        WHERE price_avg IS NOT NULL AND price_avg > 0
        GROUP BY market_id
      )
      SELECT
        m.slug,
        m.name AS full_name,
        m.district,
        m.latitude::float8 AS lat,
        m.longitude::float8 AS lng,
        lmd.latest_date::text AS latest_date,
        COUNT(DISTINCT mp.ingredient_id)::int AS item_count
      FROM foodrepo.markets m
      JOIN latest_market_date lmd ON lmd.market_id = m.id
      JOIN foodrepo.market_prices mp
        ON mp.market_id = m.id
       AND mp.price_date = lmd.latest_date
      WHERE m.is_active = true
        AND m.market_type IN ('economic_centre', 'wholesale_hub')
        AND m.latitude IS NOT NULL
        AND m.longitude IS NOT NULL
        AND m.slug NOT LIKE 'wfp-%'
      GROUP BY m.slug, m.name, m.district, m.latitude, m.longitude, lmd.latest_date
      ORDER BY item_count DESC
      LIMIT 15
    `);

    const decRows = (
      Array.isArray(decRowsResult)
        ? decRowsResult
        : (decRowsResult as any)?.rows ?? []
    ) as Array<{
      slug: string;
      full_name: string;
      district: string | null;
      lat: number;
      lng: number;
      latest_date: string;
      item_count: number;
    }>;

    const decs = decRows.map((d) => ({
      slug: d.slug,
      name: d.full_name
        .replace(/ Dedicated Economic Centre$/i, "")
        .replace(/ Economic Centre$/i, "")
        .replace(/ Wholesale Market$/i, "")
        .replace(/ Central Market$/i, "")
        .replace(/ Manning Market$/i, ""),
      fullName: d.full_name,
      district: d.district || "Sri Lanka",
      lat: Number(d.lat),
      lng: Number(d.lng),
      date: d.latest_date,
      count: Number(d.item_count),
    }));

    return {
      asOf: latestSnapshotDate,
      items: HEATMAP_ITEMS.filter((i) => (byKey[i.key]?.length ?? 0) > 0).map(
        ({ key, label, unit }) => ({ key, label, unit }),
      ),
      heatmap: byKey,
      decs,
    };
  }

  private async findMarketBySlugOrId(slugOrId: string) {
    const [row] = UUID_REGEX.test(slugOrId)
      ? await db
          .select()
          .from(markets)
          .where(eq(markets.id, slugOrId))
          .limit(1)
      : await db
          .select()
          .from(markets)
          .where(eq(markets.slug, slugOrId.toLowerCase()))
          .limit(1);
    return row ?? null;
  }
}
