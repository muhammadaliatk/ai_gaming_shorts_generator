import { ApiPropertyOptional } from '@nestjs/swagger';
import { AnimationMode } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

export class GenerateVideoDto {
  @ApiPropertyOptional({
    enum: AnimationMode,
    description: "Override the project's animation mode for this (re)generation",
  })
  @IsOptional()
  @IsEnum(AnimationMode)
  animationMode?: AnimationMode;
}
