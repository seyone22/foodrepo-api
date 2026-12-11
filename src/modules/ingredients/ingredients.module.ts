import { Module } from "@nestjs/common";
import { RecipesModule } from "../recipes/recipes.module";
import { GraphModule } from "../graph/graph.module";
import { MarketsModule } from "../markets/markets.module";
import { IngredientsController } from "./ingredients.controller";
import { IngredientsService } from "./ingredients.service";
import { ImageWaterfallService } from "./image-waterfall.service";

@Module({
  imports: [RecipesModule, GraphModule, MarketsModule],
  controllers: [IngredientsController],
  providers: [IngredientsService, ImageWaterfallService],
  exports: [IngredientsService, ImageWaterfallService],
})
export class IngredientsModule {}
