import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { ZodValidationPipe } from "nestjs-zod";
import {
  FetchProductsByIdsDto,
  fetchProductsByIdsSchema,
  RandomUnmappedProductsQueryDto,
  randomUnmappedProductsQuerySchema,
  SearchProductsQueryDto,
  searchProductsQuerySchema,
} from "./dto/products.dto";
import { BarcodeService } from "./barcode.service";
import { ProductsService } from "./products.service";

@ApiTags("Products")
@Controller("products")
export class ProductsController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly barcodeService: BarcodeService,
  ) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Search products by name, sku, or ean" })
  async searchProducts(
    @Query(new ZodValidationPipe(searchProductsQuerySchema))
    queryDto: SearchProductsQueryDto,
  ) {
    const result = await this.productsService.searchProducts(
      queryDto.query,
      queryDto.page,
      queryDto.limit,
    );
    return {
      results: result.products,
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Fetch specific products by array of UUIDs" })
  async fetchProductsByIds(
    @Body(new ZodValidationPipe(fetchProductsByIdsSchema))
    body: FetchProductsByIdsDto,
  ) {
    const result = await this.productsService.fetchProductsByIds(body.ids);
    if (result.products.length === 0) {
      throw new NotFoundException("No products found");
    }
    return result;
  }

  @Get("unmapped/random")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Fetch random unmapped supermarket product(s) with optional lease claim & non-food filter",
  })
  async getRandomUnmappedProduct(
    @Query(new ZodValidationPipe(randomUnmappedProductsQuerySchema))
    queryDto: RandomUnmappedProductsQueryDto,
  ) {
    const result = await this.productsService.getRandomUnmappedProducts(queryDto);
    if (!result.product) {
      throw new NotFoundException("No unmapped products found");
    }
    return result;
  }

  @Get("barcode/:ean")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400")
  @Header("X-Caching-Policy", "allowed")
  @ApiOperation({
    summary:
      "Look up a packaged food product by EAN-8, UPC-A, EAN-13, or GTIN-14 barcode (9-chain Sri Lankan retail DB + isolated Open Food Facts fallback)",
  })
  @ApiParam({ name: "ean", description: "8, 12, 13, or 14-digit GS1 barcode" })
  async lookupByBarcode(@Param("ean") ean: string) {
    return this.barcodeService.lookupByBarcode(ean);
  }

  @Get(":id/stock-history")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "public, max-age=600, s-maxage=1800, stale-while-revalidate=3600")
  @ApiOperation({ summary: "Fetch last 30 days stock sales history" })
  @ApiParam({ name: "id", description: "Product UUID" })
  async getProductStockHistory(@Param("id") id: string) {
    return this.productsService.getProductStockHistory(id);
  }

  @Get(":id/history")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "public, max-age=600, s-maxage=1800, stale-while-revalidate=3600")
  @ApiOperation({ summary: "Fetch product price history for charts" })
  @ApiParam({ name: "id", description: "Product UUID" })
  async getProductPriceHistory(@Param("id") id: string) {
    const history = await this.productsService.getProductPriceHistory(id);
    return { history };
  }

}
