import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { AppThrottlerGuard } from "./common/guards/app-throttler.guard";
import { UsageTrackingMiddleware } from "./common/middleware/usage-tracking.middleware";
import { DatabaseModule } from "./database/database.module";
import { IngredientsModule } from "./modules/ingredients/ingredients.module";
import { ProductsModule } from "./modules/products/products.module";
import { MappingsModule } from "./modules/mappings/mappings.module";
import { UsdaModule } from "./modules/usda/usda.module";
import { AdminModule } from "./modules/admin/admin.module";
import { RecipesModule } from "./modules/recipes/recipes.module";
import { MarketsModule } from "./modules/markets/markets.module";
import { McpModule } from "./modules/mcp/mcp.module";
import { ApiKeysModule } from "./modules/api-keys/api-keys.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([
      {
        name: "default",
        ttl: 60_000,
        limit: 120,
      },
    ]),
    DatabaseModule,
    ApiKeysModule,
    IngredientsModule,
    ProductsModule,
    MappingsModule,
    UsdaModule,
    AdminModule,
    RecipesModule,
    MarketsModule,
    McpModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(UsageTrackingMiddleware).forRoutes("*");
  }
}
