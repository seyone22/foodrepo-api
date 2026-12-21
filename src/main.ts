import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { ProblemDetailsFilter } from "./common/filters/problem-details.filter";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Respect X-Forwarded-For behind Cloudflare / Railway for accurate rate limiting
  app.set("trust proxy", 1);

  // HTTP security headers (disable CSP so Swagger UI stays functional)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );

  // Enable CORS for frontend clients & MCP callers
  app.enableCors({
    origin: "*",
    methods: "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS",
    allowedHeaders:
      "Authorization, Content-Type, If-Match, x-admin-api-key, x-foodrepo-frontend, Mcp-Method, Mcp-Name, Mcp-Session-Id",
    exposedHeaders: "ETag",
  });

  // Global RFC 7807 problem details filter
  app.useGlobalFilters(new ProblemDetailsFilter());

  // Global API Prefix (excluding .well-known for standard discovery)
  app.setGlobalPrefix("api/v1", {
    exclude: [
      ".well-known/(.*)",
      "api/v1/.well-known/(.*)",
    ],
  });

  // OpenAPI / Swagger Documentation
  const config = new DocumentBuilder()
    .setTitle("FoodRepo API")
    .setDescription(
      "Enterprise Sri Lankan Supermarket Ingredient Database & Schema.org Recipe Pricing API",
    )
    .setVersion("1.0.0")
    .addTag("Recipes", "Schema.org recipe pricing & web ingestion engine")
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("api/docs", app, document);
  SwaggerModule.setup("docs", app, document);

  // Redirect root / to Swagger docs
  const httpAdapter = app.getHttpAdapter();
  httpAdapter.get("/", (_req: any, res: any) => res.redirect("/api/docs"));

  const port = process.env.PORT || 4000;
  await app.listen(port);
  console.log(`FoodRepo API running on port ${port} (https://foodapi.seyone.dev/api/v1)`);
  console.log(`Swagger documentation available at /api/docs`);
}
bootstrap();
