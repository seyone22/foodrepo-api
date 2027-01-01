import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { ZodValidationPipe } from "nestjs-zod";
import { AdminApiKeyGuard } from "../../common/guards/admin-api-key.guard";
import { InternalOrAdminGuard } from "../../common/guards/internal-or-admin.guard";
import { convertQuantity } from "../../common/utils/unit-conversion.util";
import { RecipeAiService } from "../recipes/recipe-ai.service";
import {
  IngredientMarketPricesQueryDto,
  ingredientMarketPricesQuerySchema,
} from "../markets/dto/markets.dto";
import { MarketsService } from "../markets/markets.service";
import {
  BulkIngredientsDto,
  bulkIngredientsSchema,
  ClaimIngredientsDto,
  claimIngredientsSchema,
  CreateIngredientDto,
  createIngredientSchema,
  LinkPartOfDto,
  linkPartOfSchema,
  LinkVarietyDto,
  linkVarietySchema,
  MatchIngredientDto,
  matchIngredientSchema,
  SearchIngredientsQueryDto,
  searchIngredientsQuerySchema,
  EnrichIngredientDto,
  enrichIngredientSchema,
  EnhanceImageDto,
  enhanceImageSchema,
  ParseIngredientsDto,
  parseIngredientsSchema,
  ParseCameraRecipeDto,
  parseCameraRecipeSchema,
  UpdateIngredientDto,
  updateIngredientSchema,
  MergeIngredientsDto,
  mergeIngredientsSchema,
} from "./dto/ingredients.dto";
import { IngredientsService } from "./ingredients.service";
import { GraphTraversalService } from "../graph/graph-traversal.service";

@ApiTags("Ingredients")
@Controller("ingredients")
export class IngredientsController {
  constructor(
    private readonly ingredientsService: IngredientsService,
    private readonly aiService: RecipeAiService,
    private readonly marketsService: MarketsService,
    private readonly graphTraversalService: GraphTraversalService,
  ) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Search and list ingredients",
    description:
      "Performs text search (with vector fallback), structured filters (cuisine, country, region, flavor), and pagination.",
  })
  @ApiResponse({ status: 200, description: "Paginated list of ingredients." })
  @ApiResponse({ status: 404, description: "No ingredients found." })
  async searchIngredients(
    @Query(new ZodValidationPipe(searchIngredientsQuerySchema))
    queryDto: SearchIngredientsQueryDto,
  ) {
    const data = await this.ingredientsService.searchIngredients(
      queryDto.query || "",
      {
        page: queryDto.page,
        limit: queryDto.limit,
        autosuggest: queryDto.autosuggest,
        country: queryDto.country,
        cuisine: queryDto.cuisine,
        region: queryDto.region,
        flavor: queryDto.flavor,
        includeProducts: queryDto.includeProducts,
      },
    );

    if (!data.results || data.results.length === 0) {
      throw new NotFoundException("No ingredients found");
    }

    return data;
  }

  @Get("convert")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Convert kitchen and culinary units with ingredient density & piece weight",
    description:
      "Converts between mass, volume, and discrete count units using FoodRepo canonical ingredient density (g/ml) and average piece weight (g).",
  })
  @ApiQuery({ name: "ingredient", required: false, type: String, description: "Ingredient name, slug, or UUID (e.g. 'all-purpose-flour', 'egg')" })
  @ApiQuery({ name: "amount", required: true, type: Number, description: "Numeric amount to convert (must be > 0)" })
  @ApiQuery({ name: "from", required: true, type: String, description: "Source unit (e.g. cup, tbsp, g, kg, oz, lb, ml, l, unit)" })
  @ApiQuery({ name: "to", required: true, type: String, description: "Target unit (e.g. g, ml, cup, oz, unit)" })
  @ApiResponse({ status: 200, description: "Converted amount with conversion path and density/piece-weight provenance." })
  async convertUnits(
    @Query("ingredient") ingredientQuery?: string,
    @Query("amount") amountParam?: string,
    @Query("from") fromUnit?: string,
    @Query("to") toUnit?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const amount = Number(amountParam);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Query parameter 'amount' must be a positive number.");
    }
    if (!fromUnit?.trim() || !toUnit?.trim()) {
      throw new BadRequestException("Query parameters 'from' and 'to' are required.");
    }

    let matchedIngredient: {
      id: string;
      name: string;
      density?: number | null;
      averageUnitWeightG?: number | null;
    } | null = null;

    const cleanIng = ingredientQuery?.trim();
    if (cleanIng) {
      try {
        const direct = await this.ingredientsService.getIngredientById(cleanIng, false);
        if (direct?.ingredient) {
          matchedIngredient = {
            id: direct.ingredient.id,
            name: direct.ingredient.name,
            density: direct.ingredient.density ?? null,
            averageUnitWeightG: direct.ingredient.averageUnitWeightG ?? null,
          };
        }
      } catch {
        // Fall through to search lookup
      }

      if (!matchedIngredient) {
        try {
          const search = await this.ingredientsService.searchIngredients(
            cleanIng.replace(/-/g, " "),
            { page: 1, limit: 1 },
          );
          const first = search?.results?.[0];
          if (first) {
            matchedIngredient = {
              id: first.id,
              name: first.name,
              density: first.density ?? null,
              averageUnitWeightG: first.averageUnitWeightG ?? null,
            };
          }
        } catch {
          // Proceed with raw ingredient name fallback tables
        }
      }
    }

    const conversion = convertQuantity({
      amount,
      fromUnit: fromUnit.trim(),
      toUnit: toUnit.trim(),
      ingredientName: matchedIngredient?.name || cleanIng?.replace(/-/g, " "),
      densityGPerMl: matchedIngredient?.density ?? null,
      averageUnitWeightG: matchedIngredient?.averageUnitWeightG ?? null,
    });

    if (!conversion) {
      throw new BadRequestException(
        `Cannot convert ${amount} '${fromUnit}' to '${toUnit}'${cleanIng ? ` for '${cleanIng}'` : ""} (missing piece weight or unsupported unit).`,
      );
    }

    res?.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400");
    res?.setHeader("X-Caching-Policy", "allowed");

    return {
      ...conversion,
      ingredient: matchedIngredient
        ? {
            id: matchedIngredient.id,
            name: matchedIngredient.name,
          }
        : cleanIng
          ? { id: null, name: cleanIng }
          : null,
    };
  }

  @Get("sitemap")
  @UseGuards(InternalOrAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Lightweight ingredient index for sitemap and SEO discovery",
  })
  @ApiQuery({
    name: "pricedOnly",
    required: false,
    type: Boolean,
    description: "Only include ingredients with mapped supermarket products (default true)",
  })
  @ApiQuery({
    name: "limit",
    required: false,
    type: Number,
    description: "Maximum number of entries to return (default 25000)",
  })
  async getSitemapEntries(
    @Query("pricedOnly") pricedOnlyParam?: string,
    @Query("limit") limitParam?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const pricedOnly = pricedOnlyParam !== "false";
    const parsedLimit = limitParam ? Number(limitParam) : undefined;
    const entries = await this.ingredientsService.getSitemapEntries({
      pricedOnly,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    });
    res?.setHeader(
      "Cache-Control",
      "public, s-maxage=3600, stale-while-revalidate=86400",
    );
    return {
      total: entries.length,
      pricedOnly,
      entries,
    };
  }

  @Get("prices-today")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Sri Lanka Grocery Prices Today (top household staples across supermarkets)",
  })
  async getPricesToday(
    @Query("limit") limitParam?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const parsedLimit = limitParam ? Number(limitParam) : 35;
    const data = await this.ingredientsService.getPricesToday(
      Number.isFinite(parsedLimit) ? parsedLimit : 35,
    );
    res?.setHeader(
      "Cache-Control",
      "public, s-maxage=1800, stale-while-revalidate=3600",
    );
    return data;
  }

  @Get("movers")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Biggest weekly supermarket price drops, spikes, and cross-store spreads",
  })
  async getPriceMovers(
    @Query("limit") limitParam?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const parsedLimit = limitParam ? Number(limitParam) : 15;
    const data = await this.ingredientsService.getPriceMovers(
      Number.isFinite(parsedLimit) ? parsedLimit : 15,
    );
    res?.setHeader(
      "Cache-Control",
      "public, s-maxage=1800, stale-while-revalidate=3600",
    );
    return data;
  }

  @Get("protein-index")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Rupees per 100g of Protein league table (USDA nutrition x live Sri Lanka retail prices)",
  })
  async getProteinIndex(@Res({ passthrough: true }) res?: Response) {
    const data = await this.ingredientsService.getProteinIndex();
    res?.setHeader(
      "Cache-Control",
      "public, s-maxage=3600, stale-while-revalidate=86400",
    );
    return data;
  }

  @Get("by-category/:category")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Live Sri Lanka ingredient prices (supermarket + DCS open market) grouped by culinary category",
  })
  async getIngredientsByCategory(
    @Param("category") category: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const data =
      await this.ingredientsService.getIngredientsByCategory(category);
    res?.setHeader(
      "Cache-Control",
      "public, s-maxage=1800, stale-while-revalidate=7200",
    );
    return data;
  }

  @Get("by-store/:store")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Live ingredient prices at a specific Sri Lankan supermarket chain compared against all 5 chains",
  })
  async getIngredientsByStore(
    @Param("store") store: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const data = await this.ingredientsService.getIngredientsByStore(store);
    res?.setHeader(
      "Cache-Control",
      "public, s-maxage=1800, stale-while-revalidate=7200",
    );
    return data;
  }

  @Post()
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "Add a new canonical ingredient" })
  async addIngredient(
    @Body(new ZodValidationPipe(createIngredientSchema))
    body: CreateIngredientDto,
  ) {
    const ingredient = await this.ingredientsService.addIngredient(body);
    return { message: "Ingredient added", ingredient };
  }

  @Post("bulk")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Fetch multiple ingredients by UUID array" })
  async fetchIngredientsByIds(
    @Body(new ZodValidationPipe(bulkIngredientsSchema))
    body: BulkIngredientsDto,
  ) {
    const result = await this.ingredientsService.fetchIngredientsByIds(body.ids);
    if (result.ingredients.length === 0) {
      throw new NotFoundException("No ingredients found");
    }
    return result;
  }

  @Post("match")
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Get best semantic match for raw ingredient string" })
  async getBestIngredientMatch(
    @Body(new ZodValidationPipe(matchIngredientSchema))
    body: MatchIngredientDto,
  ) {
    return this.ingredientsService.getBestIngredientMatch(body.query);
  }

  @Get("vector")
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Direct vector search for ingredients" })
  async searchIngredientsVector(
    @Query(new ZodValidationPipe(searchIngredientsQuerySchema))
    queryDto: SearchIngredientsQueryDto,
  ) {
    const data = await this.ingredientsService.searchIngredientsVector(
      queryDto.query || "",
      {
        page: queryDto.page,
        limit: queryDto.limit,
        autosuggest: queryDto.autosuggest,
        country: queryDto.country,
        cuisine: queryDto.cuisine,
        region: queryDto.region,
        flavor: queryDto.flavor,
        includeProducts: queryDto.includeProducts,
      },
    );

    if (!data.results || data.results.length === 0) {
      throw new NotFoundException("No ingredients found");
    }

    return data;
  }

  @Post("enhance")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Bulk AI enrichment for ingredients (Collection / Batch Action)",
  })
  @ApiResponse({ status: 200, description: "Bulk enrichment completed." })
  async enhanceIngredients(
    @Body(new ZodValidationPipe(enrichIngredientSchema))
    dto: EnrichIngredientDto,
  ) {
    const ids = Array.isArray(dto.id) ? dto.id : [dto.id];
    const enriched = await this.ingredientsService.enhanceIngredients(ids);
    return { message: "Enhancement completed", enriched };
  }

  @Post("enhance/image")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Image waterfall fetch (Collection / Batch Action)",
  })
  @ApiResponse({ status: 200, description: "Image successfully discovered." })
  @ApiResponse({ status: 404, description: "No image found." })
  async enhanceIngredientImage(
    @Body(new ZodValidationPipe(enhanceImageSchema))
    dto: EnhanceImageDto,
  ) {
    const updated = await this.ingredientsService.enhanceIngredientImage(dto.id);
    if (!updated) {
      throw new NotFoundException("No image found across all providers.");
    }
    return { message: "Success", ingredient: updated };
  }

  @Post("parse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Parse raw ingredient strings into structured quantities and units",
  })
  @ApiResponse({ status: 200, description: "Structured ingredient items array." })
  async parseIngredients(
    @Body(new ZodValidationPipe(parseIngredientsSchema))
    dto: ParseIngredientsDto,
  ) {
    return this.aiService.parseIngredients(dto.ingredients);
  }

  @Post("parse-recipe")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Convert raw recipe text/OCR into Schema.org Recipe JSON-LD",
  })
  @ApiResponse({ status: 200, description: "Parsed Schema.org Recipe JSON." })
  async parseCameraRecipe(
    @Body(new ZodValidationPipe(parseCameraRecipeSchema))
    dto: ParseCameraRecipeDto,
  ) {
    const recipeJson = await this.aiService.parseCameraRecipeToJsonLd(dto.rawText);
    if (!recipeJson) {
      throw new BadRequestException("Failed to parse recipe text.");
    }
    try {
      return JSON.parse(recipeJson);
    } catch {
      return recipeJson;
    }
  }

  @Post("claim")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Atomically claim a batch of ingredients with a short-lived lease",
    description:
      "Uses FOR UPDATE SKIP LOCKED to guarantee disjoint batches across concurrent workers.",
  })
  async claimIngredients(
    @Query(new ZodValidationPipe(claimIngredientsSchema))
    queryDto: ClaimIngredientsDto,
  ) {
    return this.ingredientsService.claimIngredients(queryDto);
  }

  @Get("path")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Find shortest graph path between two ingredients",
    description:
      "Traverses FoodOn partOf botanical lineage (default) or specified axes (partOf, pairsWith, derivatives, substitutes, varieties, all) to find the shortest path between two ingredients.",
  })
  @ApiQuery({ name: "from", required: true, type: String, description: "Source ingredient name or UUID (e.g. 'chocolate')" })
  @ApiQuery({ name: "to", required: true, type: String, description: "Target ingredient name or UUID (e.g. 'coffee')" })
  @ApiQuery({ name: "axes", required: false, type: String, description: "Comma-separated axes or 'all' (default: 'partOf')" })
  @ApiQuery({ name: "maxDepth", required: false, type: Number, description: "Maximum traversal hops (1-15, default: 10)" })
  @ApiResponse({ status: 200, description: "Shortest path result." })
  async findIngredientPath(
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("axes") axes?: string,
    @Query("maxDepth") maxDepthParam?: string,
  ) {
    if (!from?.trim() || !to?.trim()) {
      throw new BadRequestException("Query parameters 'from' and 'to' are required.");
    }
    const maxDepth = maxDepthParam ? Number(maxDepthParam) : 10;
    const result = await this.graphTraversalService.findIngredientPath(
      from.trim(),
      to.trim(),
      axes,
      Number.isFinite(maxDepth) ? maxDepth : 10,
    );
    if (!result.from || !result.to) {
      throw new NotFoundException(result.error || "Ingredient not found");
    }
    return result;
  }

  @Get(":id/lineage")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get FoodOn botanical/origin partOf lineage up to root 'food'",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID or name" })
  @ApiResponse({ status: 200, description: "Botanical/origin lineage up to food." })
  @ApiResponse({ status: 404, description: "Ingredient not found." })
  async getIngredientLineage(@Param("id") id: string) {
    const result = await this.graphTraversalService.getIngredientLineage(id);
    if (!result) {
      throw new NotFoundException(`Ingredient '${id}' not found`);
    }
    return result;
  }

  @Get(":id/discover")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Discover cross-cuisine uses & culinary ideas for an ingredient (including aliases like 'dehi' -> 'key lime')",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID, canonical name, or local alias (e.g. 'dehi', 'raja ala', 'manyokka')" })
  @ApiQuery({ name: "homeCuisine", required: false, type: String, description: "Optional home cuisine to filter/highlight foreign ideas (e.g. 'Sri Lankan')" })
  @ApiResponse({ status: 200, description: "Cross-cuisine uses, aliases, pairings, and ideas from botanical relatives." })
  @ApiResponse({ status: 404, description: "Ingredient not found." })
  async discoverIngredientUses(
    @Param("id") id: string,
    @Query("homeCuisine") homeCuisine?: string,
  ) {
    const result = await this.graphTraversalService.discoverIngredientUses(id, homeCuisine);
    if (!result) {
      throw new NotFoundException(`Ingredient '${id}' not found`);
    }
    return result;
  }

  @Get(":id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get ingredient details by ID",
    description:
      "Retrieves canonical ingredient details, attached products, and USDA nutritional profile.",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID" })
  @ApiQuery({
    name: "includeProducts",
    required: false,
    type: Boolean,
    description: "Whether to include mapped supermarket products",
  })
  @ApiResponse({ status: 200, description: "Ingredient details." })
  @ApiResponse({ status: 404, description: "Ingredient not found." })
  async getIngredientById(
    @Param("id") id: string,
    @Query("includeProducts") includeProducts?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const resolvedId =
      await this.ingredientsService.resolveIngredientIdentifier(id);
    if (!resolvedId) {
      throw new NotFoundException("Ingredient not found");
    }

    const withProducts = includeProducts === "true";
    const data = await this.ingredientsService.getIngredientById(
      resolvedId,
      withProducts,
    );

    if (!data) {
      throw new NotFoundException("Ingredient not found");
    }

    const { products, ...ingredient } = data;
    if (res && ingredient.updatedAt) {
      res.setHeader(
        "ETag",
        `"${new Date(ingredient.updatedAt).toISOString()}"`,
      );
    }

    return {
      ingredient,
      ...(withProducts && { products: products || [] }),
    };
  }

  @Post("merge")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Atomically merge a duplicate/noisy ingredient into a canonical target",
  })
  @ApiResponse({ status: 200, description: "Ingredients merged successfully." })
  @ApiResponse({ status: 404, description: "Source or target ingredient not found." })
  async mergeIngredients(
    @Body(new ZodValidationPipe(mergeIngredientsSchema))
    dto: MergeIngredientsDto,
  ) {
    return this.ingredientsService.mergeIngredients(
      dto.sourceId,
      dto.targetId,
      dto.addSourceNameAsAlias,
    );
  }

  @Patch(":id")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Update ingredient details (with optimistic concurrency)",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID" })
  @ApiResponse({ status: 200, description: "Ingredient updated." })
  @ApiResponse({ status: 409, description: "Concurrent modification or merged redirect." })
  @ApiResponse({ status: 428, description: "If-Match header or expectedUpdatedAt required." })
  async updateIngredient(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(updateIngredientSchema))
    body: UpdateIngredientDto,
    @Headers("if-match") ifMatch?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const updated = await this.ingredientsService.updateIngredient(
      id,
      body,
      ifMatch,
    );
    if (!updated) {
      throw new NotFoundException("Ingredient not found");
    }
    if (res && updated.updatedAt) {
      res.setHeader(
        "ETag",
        `"${new Date(updated.updatedAt).toISOString()}"`,
      );
    }
    return { message: "Updated", ingredient: updated };
  }

  @Post(":id/varieties")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Atomically link a variety to an ingredient" })
  @ApiParam({ name: "id", description: "Parent ingredient UUID" })
  async linkVariety(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(linkVarietySchema))
    body: LinkVarietyDto,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result = await this.ingredientsService.linkVariety(id, body);
    if (res && result.ingredient?.updatedAt) {
      res.setHeader(
        "ETag",
        `"${new Date(result.ingredient.updatedAt).toISOString()}"`,
      );
    }
    return {
      message: result.added ? "Variety linked" : "Variety already linked",
      added: result.added,
      ingredient: result.ingredient,
    };
  }

  @Delete(":id/varieties/:varietyId")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Atomically unlink a variety from an ingredient" })
  @ApiParam({ name: "id", description: "Parent ingredient UUID" })
  @ApiParam({ name: "varietyId", description: "Variety ingredient UUID" })
  async unlinkVariety(
    @Param("id") id: string,
    @Param("varietyId") varietyId: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result = await this.ingredientsService.unlinkVariety(id, varietyId);
    if (res && result.ingredient?.updatedAt) {
      res.setHeader(
        "ETag",
        `"${new Date(result.ingredient.updatedAt).toISOString()}"`,
      );
    }
    return {
      message: result.removed ? "Variety unlinked" : "Variety not present",
      removed: result.removed,
      ingredient: result.ingredient,
    };
  }

  @Post(":id/part-of")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Atomically link a parent ingredient to partOf" })
  @ApiParam({ name: "id", description: "Child ingredient UUID" })
  async linkPartOf(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(linkPartOfSchema))
    body: LinkPartOfDto,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result = await this.ingredientsService.linkPartOf(id, body);
    if (res && result.ingredient?.updatedAt) {
      res.setHeader(
        "ETag",
        `"${new Date(result.ingredient.updatedAt).toISOString()}"`,
      );
    }
    return {
      message: result.added ? "Parent linked" : "Parent already linked",
      added: result.added,
      ingredient: result.ingredient,
    };
  }

  @Delete(":id/part-of/:parentId")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Atomically unlink a parent ingredient from partOf" })
  @ApiParam({ name: "id", description: "Child ingredient UUID" })
  @ApiParam({ name: "parentId", description: "Parent ingredient UUID" })
  async unlinkPartOf(
    @Param("id") id: string,
    @Param("parentId") parentId: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result = await this.ingredientsService.unlinkPartOf(id, parentId);
    if (res && result.ingredient?.updatedAt) {
      res.setHeader(
        "ETag",
        `"${new Date(result.ingredient.updatedAt).toISOString()}"`,
      );
    }
    return {
      message: result.removed ? "Parent unlinked" : "Parent not present",
      removed: result.removed,
      ingredient: result.ingredient,
    };
  }

  @Patch(":id/nutrition")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Link or unlink a regional nutrition profile (aseanfoods, mri_sl, ifct_2017) for an ingredient",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID" })
  async setRegionalNutrition(
    @Param("id") id: string,
    @Body() body: { source?: string; regionalNutritionId?: string | null },
  ) {
    if (!body?.source) {
      throw new BadRequestException("Missing 'source' (aseanfoods | mri_sl | ifct_2017)");
    }
    const ingredient = await this.ingredientsService.setRegionalNutritionLink(
      id,
      body.source,
      body.regionalNutritionId ?? null,
    );
    return { ingredient };
  }

  @Delete(":id")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Delete an ingredient" })
  @ApiParam({ name: "id", description: "Ingredient UUID" })
  async deleteIngredient(@Param("id") id: string) {
    const deleted = await this.ingredientsService.deleteIngredient(id);
    if (!deleted) {
      throw new NotFoundException("Ingredient not found");
    }
    return { message: "Deleted", ingredient: deleted };
  }

  @Get(":id/market-prices")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get wholesale, open-market retail, farm-gate & Sunday Pola prices for an ingredient",
    description:
      "Returns latest Sri Lankan market prices (CBSL, HARTI, Dambulla DEC, DCS Colombo open markets, DEA farm-gate, Sunday Polas), channel summary spreads, and historical time series (2004–present).",
  })
  @ApiParam({ name: "id", description: "Canonical ingredient UUID or exact name" })
  @ApiResponse({ status: 200, description: "Market prices & history for ingredient." })
  @ApiResponse({ status: 404, description: "Ingredient not found." })
  async getIngredientMarketPrices(
    @Param("id") id: string,
    @Query(new ZodValidationPipe(ingredientMarketPricesQuerySchema))
    query: IngredientMarketPricesQueryDto,
  ) {
    return this.marketsService.getIngredientMarketPrices(id, query);
  }

  @Get(":id/price")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get supermarket prices and offers for an ingredient",
    description:
      "Returns latest supermarket prices, price history across retail chains, and hierarchy/variety inheritance.",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID" })
  @ApiResponse({
    status: 200,
    description: "Ingredient retail products and latest pricing.",
  })
  @ApiResponse({ status: 404, description: "Ingredient not found." })
  async getIngredientPrices(@Param("id") id: string) {
    const resolvedId =
      await this.ingredientsService.resolveIngredientIdentifier(id);
    if (!resolvedId) {
      throw new NotFoundException("Ingredient not found");
    }

    const data = await this.ingredientsService.getIngredientPrices(resolvedId);

    if (!data) {
      throw new NotFoundException("Ingredient not found");
    }

    return data;
  }

  @Post(":id/enrich")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Enrich single ingredient with AI culinary metadata",
    description: "Generates regional, flavor, dietary, and cultural metadata using Gemini Flash.",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID" })
  @ApiResponse({ status: 200, description: "Enrichment completed." })
  @ApiResponse({ status: 404, description: "Ingredient not found." })
  async enrichSingleIngredient(@Param("id") id: string) {
    const enriched = await this.ingredientsService.enhanceIngredients([id]);
    if (!enriched[id]) {
      throw new NotFoundException("Ingredient not found or enrichment failed.");
    }
    return { message: "Enhancement completed", enriched: enriched[id] };
  }

  @Post(":id/image")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Fetch and score culinary image for single ingredient",
    description: "Runs 4-tier culinary waterfall search across Pexels, Unsplash, Wikimedia, and Open Food Facts.",
  })
  @ApiParam({ name: "id", description: "Ingredient UUID" })
  @ApiResponse({ status: 200, description: "Image successfully discovered and mapped." })
  @ApiResponse({ status: 404, description: "No suitable image found across all providers." })
  async enrichSingleIngredientImage(@Param("id") id: string) {
    const updated = await this.ingredientsService.enhanceIngredientImage(id);
    if (!updated) {
      throw new NotFoundException("No image found across all providers.");
    }
    return { message: "Success", ingredient: updated };
  }
}
