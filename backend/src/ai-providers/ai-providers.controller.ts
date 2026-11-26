import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AnimationOrchestrator } from './animation-orchestrator.service';

@ApiTags('ai-providers')
@Controller('ai-providers')
export class AiProvidersController {
  constructor(private readonly orchestrator: AnimationOrchestrator) {}

  @Get()
  @ApiOperation({
    summary: 'List animation providers and their availability',
    description: 'Never returns tokens or credentials - only whether a provider is configured and reachable.',
  })
  async list() {
    const providers = await this.orchestrator.listProviders();
    return {
      providers,
      aiAvailable: providers.some((p) => p.kind === 'ai' && p.available),
    };
  }
}
