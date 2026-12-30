import { Module } from "@nestjs/common";
import { GraphModule } from "../graph/graph.module";
import { RecipesController } from "./recipes.controller";
import { RecipeAiService } from "./recipe-ai.service";
import { RecipeAnalysisService } from "./recipe-analysis.service";

@Module({
  imports: [GraphModule],
  controllers: [RecipesController],
  providers: [RecipeAiService, RecipeAnalysisService],
  exports: [RecipeAiService, RecipeAnalysisService],
})
export class RecipesModule {}
