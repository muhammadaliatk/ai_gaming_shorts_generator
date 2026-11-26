import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { JobStatus, Prisma, ProjectStatus } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import { StorageService } from '../common/storage/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProjectDto, ListProjectsQueryDto, UpdateProjectDto } from './dto/project.dto';
import { toProjectView } from './project.mapper';

const ACTIVE_JOB_STATUSES: JobStatus[] = [JobStatus.QUEUED, JobStatus.RUNNING];

const DETAIL_INCLUDE = {
  assets: true,
  jobs: { orderBy: { createdAt: 'desc' }, take: 1 },
  video: true,
} satisfies Prisma.ProjectInclude;

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async create(userId: string, dto: CreateProjectDto) {
    const project = await this.prisma.project.create({
      data: {
        userId,
        name: dto.name,
        category: dto.category,
        animationMode: dto.animationMode,
        durationSeconds: 60,
        backgroundMusic: dto.backgroundMusic,
        subtitlesEnabled: dto.subtitlesEnabled,
      },
      include: DETAIL_INCLUDE,
    });
    return toProjectView(project);
  }

  async list(userId: string, query: ListProjectsQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.ProjectWhereInput = { userId, ...(query.status ? { status: query.status } : {}) };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where,
        include: DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.project.count({ where }),
    ]);
    return { items: items.map(toProjectView), total, page, pageSize };
  }

  async stats(userId: string) {
    const grouped = await this.prisma.project.groupBy({
      by: ['status'],
      where: { userId },
      _count: { _all: true },
    });
    const count = (s: ProjectStatus) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    const recent = await this.prisma.project.findMany({
      where: { userId },
      include: DETAIL_INCLUDE,
      orderBy: { updatedAt: 'desc' },
      take: 6,
    });
    return {
      totalProjects: grouped.reduce((sum, g) => sum + g._count._all, 0),
      completedVideos: count(ProjectStatus.COMPLETED),
      processingVideos: count(ProjectStatus.PROCESSING) + count(ProjectStatus.QUEUED),
      failedVideos: count(ProjectStatus.FAILED),
      drafts: count(ProjectStatus.DRAFT),
      recentProjects: recent.map(toProjectView),
    };
  }

  async get(userId: string, projectId: string) {
    return toProjectView(await this.getOwnedWithRelations(userId, projectId));
  }

  async update(userId: string, projectId: string, dto: UpdateProjectDto) {
    await this.assertNoActiveJob(await this.getOwned(userId, projectId));
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        name: dto.name,
        category: dto.category,
        animationMode: dto.animationMode,
        backgroundMusic: dto.backgroundMusic,
        subtitlesEnabled: dto.subtitlesEnabled,
      },
      include: DETAIL_INCLUDE,
    });
    return toProjectView(updated);
  }

  async remove(userId: string, projectId: string): Promise<void> {
    const project = await this.getOwned(userId, projectId);
    await this.assertNoActiveJob(project);
    await this.prisma.project.delete({ where: { id: projectId } });
    try {
      await this.storage.deleteAllProjectData(projectId);
    } catch (err) {
      this.logger.error(`Project ${projectId} deleted but file cleanup failed: ${(err as Error).message}`);
    }
  }

  /** Throws 404 unless the project exists AND belongs to the user. */
  async getOwned(userId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({ where: { id: projectId, userId } });
    if (!project) throw new AppException('PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    return project;
  }

  async getOwnedWithRelations(userId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, userId },
      include: DETAIL_INCLUDE,
    });
    if (!project) throw new AppException('PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    return project;
  }

  async assertNoActiveJob(project: { id: string }): Promise<void> {
    const active = await this.prisma.generationJob.findFirst({
      where: { projectId: project.id, status: { in: ACTIVE_JOB_STATUSES } },
      select: { id: true },
    });
    if (active) {
      throw new AppException(
        'GENERATION_IN_PROGRESS',
        'A video is currently being generated for this project. Wait for it to finish.',
        HttpStatus.CONFLICT,
        { jobId: active.id },
      );
    }
  }
}
