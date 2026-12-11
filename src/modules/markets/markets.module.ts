import { Module } from "@nestjs/common";
import { MarketsController } from "./markets.controller";
import { MarketsService } from "./markets.service";
import { PolaSubmissionsController } from "./pola-submissions.controller";

@Module({
  controllers: [MarketsController, PolaSubmissionsController],
  providers: [MarketsService],
  exports: [MarketsService],
})
export class MarketsModule {}
