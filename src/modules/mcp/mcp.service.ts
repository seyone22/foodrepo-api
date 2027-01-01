import { Injectable } from "@nestjs/common";
import { convertQuantity } from "../../common/utils/unit-conversion.util";
import { GraphTraversalService } from "../graph/graph-traversal.service";
import { IngredientsService } from "../ingredients/ingredients.service";
import { MarketsService } from "../markets/markets.service";
import { createPolaSubmissionSchema } from "../markets/dto/markets.dto";
import { BarcodeService } from "../products/barcode.service";
import { RecipeAnalysisService } from "../recipes/recipe-analysis.service";
import { assertScope, McpAuthContext } from "./mcp-auth.util";

@Injectable()
export class McpService {
  constructor(
    private readonly ingredientsService: IngredientsService,
    private readonly marketsService: MarketsService,
    private readonly barcodeService: BarcodeService,
    private readonly recipeAnalysisService: RecipeAnalysisService,
    private readonly graphTraversalService: GraphTraversalService,
  ) {}

  getToolsList() {
    return [
      {
        name: "search_ingredients",
        description:
          "Search canonical culinary ingredients across names, aliases, country of origin, regional sub-cuisines, and organoleptic flavor profiles.",
        annotations: {
          title: "Search Ingredients",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search keyword for ingredient name or alias (e.g. 'cinnamon', 'goraka')",
            },
            cuisine: {
              type: "string",
              description: "Culinary tradition filter (e.g. 'Sri Lankan', 'Indian', 'Italian')",
            },
            country: {
              type: "string",
              description: "Country of origin filter (e.g. 'Sri Lanka', 'India')",
            },
            region: {
              type: "string",
              description: "Regional hierarchy filter (e.g. 'South Asia', 'Mediterranean')",
            },
            flavor: {
              type: "string",
              description: "Organoleptic flavor attribute (e.g. 'Sour', 'Aromatic', 'Pungent', 'Umami')",
            },
            page: {
              type: "integer",
              default: 1,
              description: "Pagination page number (1-indexed)",
            },
            limit: {
              type: "integer",
              default: 15,
              description: "Number of records to retrieve per page (max 50)",
            },
            includeProducts: {
              type: "boolean",
              default: false,
              description: "Whether to include mapped retail products and barcodes",
            },
          },
        },
      },
      {
        name: "get_ingredient_details",
        description:
          "Retrieve full canonical specification for an ingredient by UUID, including multi-source nutrition facts (USDA, ASEANFOODS, MRI Sri Lanka FCT 2021, IFCT 2017), diet/allergen tags, flavor pairings, varieties, and culinary derivatives.",
        annotations: {
          title: "Get Ingredient Details",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: {
              type: "string",
              description: "Unique UUID or identifier of the canonical ingredient",
            },
            includeProducts: {
              type: "boolean",
              default: true,
              description: "Attach mapped supermarket retail products",
            },
          },
        },
      },
      {
        name: "get_ingredient_prices",
        description:
          "Fetch live pricing, stock, pack sizes, and store availability for an ingredient across supermarket chains (Keells, Cargills, Glomark).",
        annotations: {
          title: "Get Ingredient Prices",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: {
              type: "string",
              description: "Unique UUID of the canonical ingredient",
            },
          },
        },
      },
      {
        name: "match_ingredient",
        description:
          "Performs semantic embedding vector matching to find the closest canonical ingredient match for any raw recipe text or product description.",
        annotations: {
          title: "Match Ingredient Semantics",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["query"],
          properties: {
            query: {
              type: "string",
              description: "Raw food name or product phrase to match (e.g. 'Ceylon Cinnamon sticks 50g')",
            },
          },
        },
      },
      {
        name: "list_markets",
        description:
          "List Sri Lankan physical food markets including Dedicated Economic Centres (Dambulla, Peliyagoda, Narahenpita), wholesale hubs (Pettah, Negombo Fish), municipal markets, and Sunday Polas (Nawala, Kirulapone, Maharagama, Battaramulla, etc.).",
        annotations: {
          title: "List Sri Lankan Markets & Sunday Polas",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          properties: {
            type: {
              type: "string",
              enum: [
                "economic_centre",
                "wholesale_hub",
                "municipal_market",
                "sunday_pola",
                "regional_aggregate",
                "farm_gate",
              ],
              description: "Filter by market category",
            },
            district: {
              type: "string",
              description: "Filter by Sri Lankan district (e.g. 'Colombo', 'Matale', 'Gampaha')",
            },
            search: {
              type: "string",
              description: "Keyword search across market name, slug, or city",
            },
            limit: {
              type: "integer",
              default: 50,
              description: "Maximum markets to return (max 200)",
            },
          },
        },
      },
      {
        name: "get_market_prices",
        description:
          "Fetch the latest (or specific-date) commodity prices at a specific Sri Lankan market (e.g. 'dambulla-dec', 'pettah', 'colombo-district-dcs', 'nawala-sunday-pola').",
        annotations: {
          title: "Get Prices at a Market",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["marketSlug"],
          properties: {
            marketSlug: {
              type: "string",
              description: "Market slug (e.g. 'dambulla-dec', 'pettah', 'colombo-district-dcs') or UUID",
            },
            tradeType: {
              type: "string",
              enum: ["wholesale", "retail", "farm_gate"],
              description: "Optional trade tier filter",
            },
            date: {
              type: "string",
              description: "Optional specific date (YYYY-MM-DD); defaults to latest available date",
            },
            search: {
              type: "string",
              description: "Filter items by commodity or ingredient name",
            },
            limit: {
              type: "integer",
              default: 100,
              description: "Maximum items to return (max 200)",
            },
          },
        },
      },
      {
        name: "get_ingredient_market_prices",
        description:
          "Fetch Sri Lankan wholesale, open-market retail (DCS/CBSL/WFP), farm-gate (DEA), and Sunday Pola prices plus multi-year historical time series (2004–present) for a canonical ingredient.",
        annotations: {
          title: "Get Ingredient Market & Pola Prices",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: {
              type: "string",
              description: "Canonical ingredient UUID or exact ingredient name (e.g. 'carrot', 'goraka', 'giant trevally')",
            },
            tradeType: {
              type: "string",
              enum: ["wholesale", "retail", "farm_gate"],
              description: "Filter by trade tier",
            },
            marketSlug: {
              type: "string",
              description: "Optional market slug filter (e.g. 'dambulla-dec')",
            },
            days: {
              type: "integer",
              default: 90,
              description: "Lookback window in days for historical time series (up to 10000 for 20+ years)",
            },
            includeHistory: {
              type: "boolean",
              default: true,
              description: "Include historical price points",
            },
          },
        },
      },
      {
        name: "submit_pola_price",
        description:
          "Submit a Sunday Pola or local market price observation. Automatically normalizes units to LKR/kg or LKR/unit, compares against the latest official DCS/CBSL retail benchmark, and flags >40% outliers for review.",
        annotations: {
          title: "Submit Sunday Pola Price",
          readOnlyHint: false,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["marketSlug", "rawItemName", "price"],
          properties: {
            marketSlug: {
              type: "string",
              description: "Target Sunday Pola or market slug (e.g. 'nawala-sunday-pola', 'kirulapone-pola')",
            },
            rawItemName: {
              type: "string",
              description: "Item name as observed at the stall (e.g. 'Carrot', 'Green Beans', 'Goraka')",
            },
            ingredientId: {
              type: "string",
              description: "Optional canonical ingredient UUID (auto-resolved if omitted)",
            },
            variety: {
              type: "string",
              description: "Optional local variety (e.g. 'Nuwara Eliya', 'Ambul')",
            },
            price: {
              type: "number",
              description: "Observed price in LKR",
            },
            quantity: {
              type: "number",
              default: 1,
              description: "Quantity for the observed price (e.g. 500 with unit 'g', or 1 with unit 'kg')",
            },
            unit: {
              type: "string",
              enum: ["kg", "g", "L", "ml", "each", "bunch", "100_leaves", "100_nuts"],
              default: "kg",
              description: "Unit of the observed price",
            },
            inputChannel: {
              type: "string",
              enum: ["web_form", "whatsapp", "voice_note", "photo_ocr", "field_agent"],
              default: "web_form",
              description: "Source channel of the observation",
            },
            rawTranscript: {
              type: "string",
              description: "Optional note or voice transcript",
            },
          },
        },
      },
      {
        name: "convert_units",
        description:
          "Convert kitchen and culinary units (mass, volume, and discrete count) using FoodRepo canonical ingredient density (g/ml) and average piece weights (g).",
        annotations: {
          title: "Convert Culinary Units",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["amount", "from", "to"],
          properties: {
            ingredient: {
              type: "string",
              description: "Ingredient name, slug, or UUID (e.g. 'all-purpose-flour', 'egg', 'milk')",
            },
            amount: {
              type: "number",
              description: "Positive numeric amount to convert",
            },
            from: {
              type: "string",
              description: "Source unit (e.g. cup, tbsp, g, kg, oz, lb, ml, l, unit)",
            },
            to: {
              type: "string",
              description: "Target unit (e.g. g, ml, cup, oz, unit)",
            },
          },
        },
      },
      {
        name: "analyze_recipe",
        description:
          "Analyze a recipe (URL, raw text, or ingredient list) in a single call to return per-serving USDA nutrition (%DV), 25+ deterministic diet/allergen flags with triggers, and optional live 9-chain Sri Lankan retail pricing.",
        annotations: {
          title: "Analyze Recipe Nutrition, Allergens & Cost",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "Public recipe URL to fetch and analyze",
            },
            rawText: {
              type: "string",
              description: "Raw recipe text or newline-separated ingredient list",
            },
            ingredients: {
              type: "array",
              items: { type: "string" },
              description: "Array of ingredient lines (e.g. ['250g masoor dal', '200ml coconut milk', '2 eggs'])",
            },
            servings: {
              type: "number",
              default: 4,
              description: "Number of servings for per-serving nutrition and cost calculations",
            },
            includePricing: {
              type: "boolean",
              default: true,
              description: "Include live 9-chain Sri Lankan supermarket pricing breakdown",
            },
          },
        },
      },
      {
        name: "lookup_barcode",
        description:
          "Look up a packaged food product by EAN-8, UPC-A, EAN-13, or GTIN-14 barcode. Checks FoodRepo's live 9-chain Sri Lankan retail database first (returning cross-store prices, canonical ingredient, nutrition, and 25+ diet/allergen flags) and falls back to an isolated Open Food Facts (ODbL-1.0) lookup for international barcodes.",
        annotations: {
          title: "Lookup Packaged Food by Barcode (EAN/UPC)",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["barcode"],
          properties: {
            barcode: {
              type: "string",
              description: "8, 12, 13, or 14-digit GS1 barcode (e.g. '4792024001234' or '3017620422003')",
            },
          },
        },
      },
      {
        name: "find_ingredient_path",
        description:
          "Find the shortest graph traversal path between two ingredients (e.g. 'chocolate' to 'coffee') across FoodOn partOf botanical lineage or all culinary relations.",
        annotations: {
          title: "Find Ingredient Graph Path",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["from", "to"],
          properties: {
            from: {
              type: "string",
              description: "Source ingredient name or UUID (e.g. 'chocolate')",
            },
            to: {
              type: "string",
              description: "Target ingredient name or UUID (e.g. 'coffee')",
            },
            axes: {
              type: "string",
              default: "partOf",
              description: "Comma-separated axes ('partOf', 'usedIn', 'pairsWith', 'derivatives', 'substitutes', 'varieties') or 'all'",
            },
          },
        },
      },
      {
        name: "get_ingredient_lineage",
        description:
          "Trace an ingredient's FoodOn botanical/origin partOf hierarchy upward to the root 'food' node.",
        annotations: {
          title: "Get Ingredient FoodOn Lineage",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: {
              type: "string",
              description: "Ingredient UUID or canonical name",
            },
          },
        },
      },
      {
        name: "discover_ingredient_uses",
        description:
          "Discover cross-cuisine uses, local aliases (e.g. 'dehi' -> 'key lime', 'raja ala' -> 'ube'), flavor pairings, and new cooking ideas from botanical relatives and derivatives.",
        annotations: {
          title: "Discover Cross-Cuisine Ingredient Uses",
          readOnlyHint: true,
          destructiveHint: false,
        },
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: {
              type: "string",
              description: "Ingredient UUID, canonical name, or local alias (e.g. 'dehi', 'raja ala', 'manyokka')",
            },
            homeCuisine: {
              type: "string",
              description: "Optional home cuisine to highlight foreign/new cooking ideas (e.g. 'Sri Lankan')",
            },
          },
        },
      },
    ];
  }

  async executeTool(name: string, args: any, auth: McpAuthContext) {
    switch (name) {
      case "search_ingredients": {
        assertScope(auth, "read:ingredients");
        const page = Math.max(1, Number(args.page) || 1);
        const limit = Math.min(50, Math.max(1, Number(args.limit) || 15));
        return this.ingredientsService.searchIngredients(args.query || "", {
          page,
          limit,
          cuisine: args.cuisine || null,
          country: args.country || null,
          region: args.region || null,
          flavor: args.flavor || null,
          includeProducts: Boolean(args.includeProducts),
        });
      }

      case "get_ingredient_details": {
        assertScope(auth, "read:ingredients");
        if (!args.id) throw new Error("Missing required parameter 'id'");
        const result = await this.ingredientsService.getIngredientById(
          args.id,
          args.includeProducts ?? true,
        );
        if (!result) throw new Error(`Ingredient with id '${args.id}' not found`);
        return result;
      }

      case "get_ingredient_prices": {
        assertScope(auth, "read:products");
        if (!args.id) throw new Error("Missing required parameter 'id'");
        const result = await this.ingredientsService.getIngredientPrices(args.id);
        if (!result) throw new Error(`Ingredient with id '${args.id}' not found`);
        return result;
      }

      case "match_ingredient": {
        assertScope(auth, "read:ingredients");
        if (!args.query?.trim()) throw new Error("Missing required parameter 'query'");
        return this.ingredientsService.getBestIngredientMatch(args.query.trim());
      }

      case "list_markets": {
        assertScope(auth, "read:products");
        return this.marketsService.listMarkets({
          type: args.type || undefined,
          district: args.district || undefined,
          search: args.search || undefined,
          limit: Math.min(200, Math.max(1, Number(args.limit) || 50)),
        });
      }

      case "get_market_prices": {
        assertScope(auth, "read:products");
        if (!args.marketSlug) throw new Error("Missing required parameter 'marketSlug'");
        return this.marketsService.getMarketPrices(args.marketSlug, {
          tradeType: args.tradeType || undefined,
          date: args.date || undefined,
          search: args.search || undefined,
          limit: Math.min(200, Math.max(1, Number(args.limit) || 100)),
        });
      }

      case "get_ingredient_market_prices": {
        assertScope(auth, "read:products");
        if (!args.id) throw new Error("Missing required parameter 'id'");
        return this.marketsService.getIngredientMarketPrices(args.id, {
          tradeType: args.tradeType || undefined,
          marketSlug: args.marketSlug || undefined,
          days: Number(args.days) || 90,
          includeHistory: args.includeHistory ?? true,
        });
      }

      case "submit_pola_price": {
        assertScope(auth, "read:products");
        const parsed = createPolaSubmissionSchema.parse(args);
        return this.marketsService.createPolaSubmission(parsed);
      }

      case "convert_units": {
        assertScope(auth, "read:ingredients");
        const amount = Number(args.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error("Parameter 'amount' must be a positive number");
        }
        if (!args.from || !args.to) {
          throw new Error("Parameters 'from' and 'to' are required");
        }
        let matched: any = null;
        if (args.ingredient) {
          try {
            const search = await this.ingredientsService.searchIngredients(
              String(args.ingredient).replace(/-/g, " "),
              { page: 1, limit: 1 },
            );
            matched = search?.results?.[0] ?? null;
          } catch {}
        }
        const converted = convertQuantity({
          amount,
          fromUnit: String(args.from),
          toUnit: String(args.to),
          ingredientName: matched?.name || (args.ingredient ? String(args.ingredient) : undefined),
          densityGPerMl: matched?.density ?? null,
          averageUnitWeightG: matched?.averageUnitWeightG ?? null,
        });
        if (!converted) {
          throw new Error(`Cannot convert ${amount} ${args.from} to ${args.to}`);
        }
        return {
          ...converted,
          ingredient: matched ? { id: matched.id, name: matched.name } : null,
        };
      }

      case "analyze_recipe": {
        assertScope(auth, "read:recipes");
        return this.recipeAnalysisService.analyzeRecipe({
          url: args.url || undefined,
          rawText: args.rawText || undefined,
          ingredients: Array.isArray(args.ingredients) ? args.ingredients : undefined,
          servings: args.servings ? Number(args.servings) : undefined,
          includePricing: args.includePricing ?? true,
        });
      }

      case "lookup_barcode": {
        assertScope(auth, "read:products");
        if (!args.barcode) throw new Error("Missing required parameter 'barcode'");
        return this.barcodeService.lookupByBarcode(String(args.barcode));
      }

      case "find_ingredient_path": {
        assertScope(auth, "read:ingredients");
        if (!args.from || !args.to) {
          throw new Error("Missing required parameters 'from' and 'to'");
        }
        return this.graphTraversalService.findIngredientPath(
          String(args.from),
          String(args.to),
          args.axes ? String(args.axes) : "partOf",
        );
      }

      case "get_ingredient_lineage": {
        assertScope(auth, "read:ingredients");
        if (!args.id) throw new Error("Missing required parameter 'id'");
        const result = await this.graphTraversalService.getIngredientLineage(String(args.id));
        if (!result) throw new Error(`Ingredient '${args.id}' not found`);
        return result;
      }

      case "discover_ingredient_uses": {
        assertScope(auth, "read:ingredients");
        if (!args.id) throw new Error("Missing required parameter 'id'");
        const result = await this.graphTraversalService.discoverIngredientUses(
          String(args.id),
          args.homeCuisine ? String(args.homeCuisine) : undefined,
        );
        if (!result) throw new Error(`Ingredient '${args.id}' not found`);
        return result;
      }

      default:
        throw new Error(`Requested tool '${name}' was not found`);
    }
  }

  getResourcesList() {
    return [
      {
        uri: "foodrepo://taxonomies/cuisines",
        name: "Supported Cuisines Taxonomy",
        description: "Standardized list of regional and international culinary traditions indexed in FoodRepo.",
        mimeType: "application/json",
      },
      {
        uri: "foodrepo://taxonomies/dietary-flags",
        name: "Supported Dietary Flags",
        description: "Standardized allergen, lifestyle, and religious dietary flags supported by the knowledge base.",
        mimeType: "application/json",
      },
    ];
  }

  readResource(uri: string) {
    if (uri === "foodrepo://taxonomies/cuisines") {
      return [
        "Sri Lankan",
        "South Indian",
        "North Indian",
        "Chettinad",
        "Mughlai",
        "Kerala",
        "Italian",
        "Chinese",
        "Sichuan",
        "Thai",
        "Japanese",
        "Mexican",
        "Mediterranean",
      ];
    }

    if (uri === "foodrepo://taxonomies/dietary-flags") {
      return [
        "Vegan",
        "Vegetarian",
        "Gluten-Free",
        "Halal",
        "Kosher",
        "Dairy-Free",
        "Nut-Free",
      ];
    }

    return null;
  }
}
