import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { LocalAuthGuard } from './auth';

@Global()
@Module({
  providers: [LocalAuthGuard, { provide: APP_GUARD, useExisting: LocalAuthGuard }],
  exports: [LocalAuthGuard],
})
export class AuthModule {}
