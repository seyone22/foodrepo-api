import { Module } from "@nestjs/common";
import { GraphModule } from "../graph/graph.module";
import { IngredientsModule } from "../ingredients/ingredients.module";
import { MarketsModule } from "../markets/markets.module";
import { ProductsModule } from "../products/products.module";
import { RecipesModule } from "../recipes/recipes.module";
import { McpController } from "./mcp.controller";
import { McpService } from "./mcp.service";
import { OAuthController } from "./oauth.controller";
import { WellKnownController } from "./well-known.controller";

@Module({
  imports: [GraphModule, IngredientsModule, MarketsModule, ProductsModule, RecipesModule],
  controllers: [McpController, OAuthController, WellKnownController],
  providers: [McpService],
  exports: [McpService],
})
export class McpModule {}
