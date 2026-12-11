import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { ZodValidationPipe } from "nestjs-zod";
import {
  CreatePolaSubmissionDto,
  createPolaSubmissionSchema,
  ListPolaSubmissionsQueryDto,
  listPolaSubmissionsQuerySchema,
} from "./dto/markets.dto";
import { MarketsService } from "./markets.service";

@ApiTags("Markets & Sunday Polas")
@Controller("pola-submissions")
export class PolaSubmissionsController {
  constructor(private readonly marketsService: MarketsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: "Submit a Sunday Pola or local market price observation",
    description:
      "Records a community or field-agent price observation for a Sunday Pola, normalizes to canonical units, checks deviation against the latest official DCS/CBSL retail benchmark, and auto-flags >40% outliers.",
  })
  @ApiResponse({ status: 201, description: "Submission recorded with guardrail status." })
  @ApiResponse({ status: 400, description: "Validation or lookup error." })
  async createSubmission(
    @Body(new ZodValidationPipe(createPolaSubmissionSchema))
    body: CreatePolaSubmissionDto,
  ) {
    return this.marketsService.createPolaSubmission(body);
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "List Sunday Pola price submissions",
    description:
      "Retrieve recent community/field-agent Sunday Pola submissions filtered by moderation status or market slug.",
  })
  @ApiResponse({ status: 200, description: "List of Sunday Pola submissions." })
  async listSubmissions(
    @Query(new ZodValidationPipe(listPolaSubmissionsQuerySchema))
    query: ListPolaSubmissionsQueryDto,
  ) {
    return this.marketsService.listPolaSubmissions(query);
  }
}
