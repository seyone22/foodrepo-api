import { Controller, Get, HttpCode, HttpStatus, Param, Query } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { ZodValidationPipe } from "nestjs-zod";
import {
  ListMarketsQueryDto,
  listMarketsQuerySchema,
  MarketPricesQueryDto,
  marketPricesQuerySchema,
} from "./dto/markets.dto";
import { MarketsService } from "./markets.service";

@ApiTags("Markets & Sunday Polas")
@Controller("markets")
export class MarketsController {
  constructor(private readonly marketsService: MarketsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "List Sri Lankan markets, Economic Centres, and Sunday Polas",
    description:
      "Filter physical markets by market type (sunday_pola, economic_centre, wholesale_hub, municipal_market, regional_aggregate, farm_gate), district, province, or search keyword.",
  })
  @ApiResponse({ status: 200, description: "Paginated list of markets." })
  async listMarkets(
    @Query(new ZodValidationPipe(listMarketsQuerySchema))
    query: ListMarketsQueryDto,
  ) {
    return this.marketsService.listMarkets(query);
  }

  @Get("district-heatmap")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get 25-district Sri Lanka food price heatmap and live DEC pins",
    description:
      "Returns latest nationwide 25-district retail prices for core household staples, a composite 25-district basket index, and active Economic Centre / wholesale hub coordinates.",
  })
  @ApiResponse({ status: 200, description: "District heatmap payload." })
  async getDistrictHeatmap() {
    return this.marketsService.getDistrictHeatmap();
  }

  @Get(":slugOrId/prices")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get latest commodity prices at a specific market",
    description:
      "Fetch the latest (or specific-date) wholesale, retail, or farm-gate commodity prices for a given market slug or UUID (e.g. 'dambulla-dec', 'pettah', 'colombo-district-dcs', 'nawala-sunday-pola').",
  })
  @ApiParam({
    name: "slugOrId",
    description: "Market slug (e.g. dambulla-dec) or UUID",
  })
  @ApiResponse({ status: 200, description: "Market prices list." })
  @ApiResponse({ status: 404, description: "Market not found." })
  async getMarketPrices(
    @Param("slugOrId") slugOrId: string,
    @Query(new ZodValidationPipe(marketPricesQuerySchema))
    query: MarketPricesQueryDto,
  ) {
    return this.marketsService.getMarketPrices(slugOrId, query);
  }
}
