import {
  Controller,
  Get,
  Post,
  HttpCode,
  HttpStatus,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ZodValidationPipe } from "nestjs-zod";
import { AdminApiKeyGuard } from "../../common/guards/admin-api-key.guard";
import {
  GetAuditLogsQueryDto,
  getAuditLogsQuerySchema,
  GetUsageQueryDto,
  getUsageQuerySchema,
} from "./dto/admin.dto";
import { AdminService } from "./admin.service";

@ApiTags("Admin")
@Controller("admin")
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get("analytics")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Get database distribution analytics" })
  async getAnalytics() {
    return this.adminService.getAnalytics();
  }

  @Get("quality")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Get ingredient metadata quality report" })
  async getQuality() {
    return this.adminService.getQuality();
  }

  @Get("logs")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Fetch audit logs" })
  async getAuditLogs(
    @Query(new ZodValidationPipe(getAuditLogsQuerySchema))
    queryDto: GetAuditLogsQueryDto,
  ) {
    return this.adminService.getAuditLogs({
      type: queryDto.type,
      tag: queryDto.tag,
      status: queryDto.status,
      page: queryDto.page,
      limit: queryDto.limit,
    });
  }

  @Get("stats")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Get high-level food repository statistics" })
  async getStats() {
    return this.adminService.getDatabaseStats();
  }

  @Get("usage")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Get REST API & MCP usage analytics (external vs web app vs bots)",
  })
  async getUsage(
    @Query(new ZodValidationPipe(getUsageQuerySchema))
    queryDto: GetUsageQueryDto,
  ) {
    return this.adminService.getUsageAnalytics(queryDto.days);
  }

  @Post("scraper/run")
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Trigger manual GitHub scraper workflow" })
  async triggerScraper() {
    return this.adminService.triggerGithubScraper();
  }

}
