import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AdminPrincipal, AdminRequest } from './admin-auth.guard.js';

// AdminAuthGuard 뒤에서만 쓴다.
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminPrincipal =>
    ctx.switchToHttp().getRequest<AdminRequest>().admin as AdminPrincipal,
);
