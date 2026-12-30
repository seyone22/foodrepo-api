import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { ZodValidationPipe } from "nestjs-zod";
import { z } from "zod";
import { ApiKeysService, extractLiveApiKey } from "./api-keys.service";

const issueKeySchema = z.object({
  email: z.string().email("Valid email address is required").max(254),
  label: z.string().max(80).optional(),
});

type IssueKeyDto = z.infer<typeof issueKeySchema>;

@ApiTags("API Keys")
@Controller("keys")
export class ApiKeysController {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @Post("issue")
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.CREATED)
  @Header("X-Caching-Policy", "allowed")
  @ApiOperation({
    summary: "Issue a free self-serve API & MCP key (no credit card required)",
    description:
      "Instantly generates a free-tier FoodRepo API key (1,000 requests/month, 1 key per email, caching allowed) usable on both REST and MCP endpoints.",
  })
  @ApiResponse({ status: 201, description: "API key issued (shown once)." })
  @ApiResponse({ status: 409, description: "An API key is already issued for this email." })
  async issueKey(
    @Body(new ZodValidationPipe(issueKeySchema))
    body: IssueKeyDto,
  ) {
    return this.apiKeysService.issueFreeKey(body.email, body.label);
  }

  @Get("me")
  @HttpCode(HttpStatus.OK)
  @Header("X-Caching-Policy", "allowed")
  @ApiOperation({
    summary: "Inspect current API key tier and monthly usage",
    description:
      "Pass your fr_live_... key via Authorization: Bearer or X-API-Key header to view remaining monthly quota.",
  })
  async getMe(@Headers() headers: Record<string, any>) {
    const rawKey = extractLiveApiKey(headers);
    if (!rawKey) {
      throw new UnauthorizedException(
        "Provide your fr_live_... key via Authorization: Bearer or X-API-Key header.",
      );
    }
    return this.apiKeysService.getKeyStatus(rawKey);
  }
}
