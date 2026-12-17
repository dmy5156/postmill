import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import type { User, Organization } from '@prisma/client';
import { SuperAdminGuard } from '../../services/auth/rbac/super-admin.guard';
import { RequirePermission } from '../../services/auth/rbac/require-permission.decorator';
import { GetUserFromRequest } from '@postmill-ai/nestjs-libraries/user/user.from.request';
import { GetOrgFromRequest } from '@postmill-ai/nestjs-libraries/user/org.from.request';
import {
  Operation,
  actions,
  reasons,
} from '@postmill-ai/nestjs-libraries/database/prisma/subscriptions/operations.repository';
import { OperationsService } from '@postmill-ai/nestjs-libraries/database/prisma/subscriptions/operations.service';

class SupportAction implements Operation {
  @IsUUID() requestId!: string;
  @IsIn([...actions]) action!: Operation['action'];
  @IsIn([...reasons]) reason!: Operation['reason'];
  @IsOptional() @IsInt() amount?: number;
  @IsOptional() @IsString() @MaxLength(128) target?: string;
}

@Controller('/admin/operations')
@UseGuards(SuperAdminGuard)
export class OperationsController {
  constructor(private readonly service: OperationsService) {}
  @Get('/:orgId')
  @Header('Cache-Control', 'private, no-store')
  inspect(@GetUserFromRequest() user: User, @Param('orgId') org: string) {
    if (!user?.isSuperAdmin) throw new ForbiddenException();
    return this.service.inspect(org);
  }

  @Post('/:orgId')
  apply(
    @GetUserFromRequest() user: User,
    @Param('orgId') org: string,
    @Body() body: SupportAction,
  ) {
    if (!user?.isSuperAdmin) throw new ForbiddenException();
    return this.service.apply(org, user.id, body);
  }
}

@Controller('/billing/usage')
export class UsageController {
  constructor(private readonly service: OperationsService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('billing', 'manage')
  usage(@GetOrgFromRequest() org: Organization) {
    return this.service.usage(org.id);
  }
}
