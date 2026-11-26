import { Controller, Get, HttpStatus, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthUser, CurrentUser } from '../auth/auth';
import { AppException } from '../common/errors/app.exception';
import { StorageService } from '../common/storage/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { toVideoView } from '../projects/project.mapper';
import { ProjectsService } from '../projects/projects.service';

@ApiTags('videos')
@Controller('projects/:id/video')
export class VideosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly storage: StorageService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Generated video metadata with stream/download URLs' })
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) projectId: string) {
    return toVideoView(await this.getVideo(user.id, projectId));
  }

  @Get('file')
  @ApiOperation({ summary: 'Stream (supports HTTP Range) or download the MP4' })
  @ApiProduces('video/mp4')
  @ApiQuery({ name: 'download', required: false, description: 'Set to 1 to download as an attachment' })
  async file(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) projectId: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const project = await this.projects.getOwned(user.id, projectId);
    const video = await this.getVideo(user.id, projectId);
    const abs = await this.requireFile(video.storagePath);
    const safeName = project.name.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'gaming-short';
    const headers: Record<string, string> = {
      'Content-Type': 'video/mp4',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-cache',
    };
    if (download === '1' || download === 'true') {
      headers['Content-Disposition'] = `attachment; filename="${safeName}.mp4"`;
    }
    // express sendFile handles Range requests (seeking) and ETags.
    res.sendFile(abs, { headers, acceptRanges: true, lastModified: true });
  }

  @Get('subtitles.srt')
  @ApiOperation({ summary: 'Download the generated subtitles as SRT' })
  async subtitles(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) projectId: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.getVideo(user.id, projectId);
    const abs = await this.requireFile(this.storage.relative('output', projectId, 'subtitles.srt'));
    res.sendFile(abs, {
      headers: {
        'Content-Type': 'application/x-subrip; charset=utf-8',
        'Content-Disposition': 'attachment; filename="subtitles.srt"',
      },
    });
  }

  private async getVideo(userId: string, projectId: string) {
    await this.projects.getOwned(userId, projectId);
    const video = await this.prisma.generatedVideo.findUnique({ where: { projectId } });
    if (!video) throw new AppException('VIDEO_NOT_FOUND', 'No video has been generated yet', HttpStatus.NOT_FOUND);
    return video;
  }

  private async requireFile(rel: string): Promise<string> {
    if (!(await this.storage.exists(rel))) {
      throw new AppException('FILE_MISSING', 'The file is missing from storage. Regenerate the video.', HttpStatus.GONE);
    }
    return this.storage.absolute(rel);
  }
}
