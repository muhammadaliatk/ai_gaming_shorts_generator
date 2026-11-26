import { Global, Module } from '@nestjs/common';
import { VideoEngineClient } from './video-engine.client';

@Global()
@Module({
  providers: [VideoEngineClient],
  exports: [VideoEngineClient],
})
export class VideoEngineModule {}
