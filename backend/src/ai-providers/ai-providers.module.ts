import { Module } from '@nestjs/common';
import { AiProvidersController } from './ai-providers.controller';
import { AnimationOrchestrator } from './animation-orchestrator.service';
import { IMAGE_TO_VIDEO_PROVIDERS } from './image-to-video-provider.interface';
import { CinematicAnimationProvider } from './providers/cinematic.provider';
import { GradioSpaceProvider } from './providers/gradio-space.provider';
import { HuggingFaceInferenceProvider } from './providers/huggingface-inference.provider';

/**
 * To add a provider: implement ImageToVideoProvider, register it below and
 * add its id to AI_PROVIDER_ORDER.
 */
@Module({
  controllers: [AiProvidersController],
  providers: [
    CinematicAnimationProvider,
    HuggingFaceInferenceProvider,
    GradioSpaceProvider,
    {
      provide: IMAGE_TO_VIDEO_PROVIDERS,
      useFactory: (hf: HuggingFaceInferenceProvider, gradio: GradioSpaceProvider) => [hf, gradio],
      inject: [HuggingFaceInferenceProvider, GradioSpaceProvider],
    },
    AnimationOrchestrator,
  ],
  exports: [AnimationOrchestrator],
})
export class AiProvidersModule {}
