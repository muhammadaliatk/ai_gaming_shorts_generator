import { BullModule } from '@nestjs/bullmq';
import { Module, Provider } from '@nestjs/common';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { buildConfig } from '../config/configuration';
import { ProjectsModule } from '../projects/projects.module';
import { GENERATION_QUEUE } from './generation.constants';
import { GenerationController } from './generation.controller';
import { GenerationPipeline } from './generation-pipeline.service';
import { GenerationProcessor } from './generation.processor';
import { GenerationService } from './generation.service';

// The worker can be disabled (GENERATION_WORKER_ENABLED=false) to run an
// API-only instance, e.g. in API tests or when scaling workers separately.
const workerProviders: Provider[] = buildConfig().generation.workerEnabled ? [GenerationProcessor] : [];

@Module({
  imports: [BullModule.registerQueue({ name: GENERATION_QUEUE }), ProjectsModule, AiProvidersModule],
  controllers: [GenerationController],
  providers: [GenerationService, GenerationPipeline, ...workerProviders],
  exports: [GenerationService, BullModule],
})
export class GenerationModule {}
