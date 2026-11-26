import { Controller, Get, HttpStatus, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../auth/auth';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../prisma/prisma.service';
import { toJobView } from '../projects/project.mapper';
import { ProjectsService } from '../projects/projects.service';

@ApiTags('jobs')
@Controller()
export class JobsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  @Get('jobs/:id')
  @ApiOperation({ summary: 'Get generation job status, stage and real progress' })
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const job = await this.prisma.generationJob.findFirst({
      where: { id, project: { userId: user.id } },
    });
    if (!job) throw new AppException('JOB_NOT_FOUND', 'Job not found', HttpStatus.NOT_FOUND);
    return toJobView(job);
  }

  @Get('projects/:id/jobs')
  @ApiOperation({ summary: 'List generation jobs of a project (newest first)' })
  async list(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) projectId: string) {
    await this.projects.getOwned(user.id, projectId);
    const jobs = await this.prisma.generationJob.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return jobs.map(toJobView);
  }
}
