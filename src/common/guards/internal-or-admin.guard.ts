import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import { isTrustedInternalRequest } from "./internal-auth.util";

@Injectable()
export class InternalOrAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (isTrustedInternalRequest(req)) {
      return true;
    }
    throw new ForbiddenException(
      "This endpoint is restricted to internal FoodRepo services or authenticated admin clients.",
    );
  }
}
