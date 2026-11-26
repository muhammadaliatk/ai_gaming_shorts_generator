import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthUser, CurrentUser } from '../auth/auth';
import { AppException } from '../common/errors/app.exception';
import { buildConfig } from '../config/configuration';
import { MAX_IMAGES, UploadsService } from './uploads.service';

// Multer limits are needed at decoration time.
const cfg = buildConfig();

@ApiTags('uploads')
@Controller('projects/:id')
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post('images')
  @ApiOperation({ summary: 'Upload up to 5 images (JPEG/PNG/WebP)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['images'],
      properties: {
        images: { type: 'array', items: { type: 'string', format: 'binary' }, maxItems: MAX_IMAGES },
        slots: {
          type: 'string',
          example: '0,1,2,3,4',
          description: 'Optional comma-separated slot index (0-4) per file. Existing images in those slots are replaced.',
        },
      },
    },
  })
  @UseInterceptors(
    FilesInterceptor('images', MAX_IMAGES, {
      storage: memoryStorage(),
      limits: { fileSize: cfg.storage.maxImageBytes, files: MAX_IMAGES, fields: 5 },
    }),
  )
  uploadImages(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Body('slots') slotsRaw?: string,
  ) {
    return this.uploads.uploadImages(user.id, id, files ?? [], parseSlots(slotsRaw));
  }

  @Delete('images/:slot')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove the image in a slot (0-4)' })
  async deleteImage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slot', ParseIntPipe) slot: number,
  ): Promise<void> {
    await this.uploads.deleteImage(user.id, id, slot);
  }

  @Post('audio')
  @ApiOperation({ summary: 'Upload or replace the voice recording' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['audio'],
      properties: { audio: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('audio', {
      storage: memoryStorage(),
      limits: { fileSize: cfg.storage.maxAudioBytes, files: 1, fields: 2 },
    }),
  )
  uploadAudio(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.uploads.uploadAudio(user.id, id, file);
  }

  @Delete('audio')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove the voice recording' })
  async deleteAudio(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.uploads.deleteAudio(user.id, id);
  }

  @Get('assets/:assetId/file')
  @ApiOperation({ summary: 'Stream an uploaded image or audio file (owner only)' })
  async assetFile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { absPath, mimeType } = await this.uploads.getAssetFile(user.id, id, assetId);
    res.sendFile(absPath, {
      headers: {
        'Content-Type': mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=300',
      },
    });
  }
}

function parseSlots(raw?: string): number[] | undefined {
  if (raw === undefined || raw === '') return undefined;
  const parts = raw.split(',').map((s) => s.trim());
  const nums = parts.map((s) => Number(s));
  if (nums.some((n) => !Number.isInteger(n))) {
    throw new AppException('INVALID_SLOT', '"slots" must be a comma-separated list of integers', HttpStatus.BAD_REQUEST);
  }
  return nums;
}
