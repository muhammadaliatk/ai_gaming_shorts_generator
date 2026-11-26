import { Body, Controller, HttpStatus, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthUser, CurrentUser } from '../auth/auth';
import { GenerateVideoDto } from './dto/generate.dto';
import { GenerationService } from './generation.service';

@ApiTags('generation')
@Controller('projects/:id')
export class GenerationController {
  constructor(private readonly generation: GenerationService) {}

  @Post('generate')
  @ApiOperation({
    summary: 'Start (or regenerate) the video for a project',
    description: 'Idempotent: if a job is already queued/running for the project it is returned with 200.',
  })
  @ApiResponse({ status: 202, description: 'Job created and queued' })
  @ApiResponse({ status: 200, description: 'A job was already active; it is returned' })
  @ApiResponse({ status: 422, description: 'Project incomplete or AI provider unavailable' })
  async generate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GenerateVideoDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.generation.generate(user.id, id, dto);
    res.status(result.created ? HttpStatus.ACCEPTED : HttpStatus.OK);
    return result;
  }
}
