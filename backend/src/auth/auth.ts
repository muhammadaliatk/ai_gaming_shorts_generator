import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { LOCAL_USER_EMAIL, LOCAL_USER_ID } from './local-user';

export interface AuthUser {
  id: string;
}

export interface AuthenticatedRequest extends Request {
  user: AuthUser;
}

/**
 * Local single-user guard (MVP). Replace with a JWT/session guard to enable
 * multi-user authentication; controllers only depend on @CurrentUser().
 */
@Injectable()
export class LocalAuthGuard implements CanActivate, OnModuleInit {
  private readonly logger = new Logger(LocalAuthGuard.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.prisma.user.upsert({
        where: { id: LOCAL_USER_ID },
        update: {},
        create: { id: LOCAL_USER_ID, email: LOCAL_USER_EMAIL, displayName: 'Local Creator' },
      });
    } catch (err) {
      this.logger.warn(`Could not ensure local user exists yet: ${(err as Error).message}`);
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    req.user = { id: LOCAL_USER_ID };
    return true;
  }
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
});
