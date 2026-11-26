import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { promises as fs } from 'fs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { LOCAL_USER_ID } from '../src/auth/local-user';
import { APP_CONFIG, AppConfig } from '../src/config/configuration';
import { GENERATION_QUEUE } from '../src/generation/generation.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { makePng, makeWav } from './fixtures';

describe('API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let queue: Queue;
  let config: AppConfig;
  const http = () => request(app.getHttpServer());

  const createProject = async (body: Record<string, unknown> = {}) => {
    const res = await http().post('/api/projects').send({ name: 'Test short', category: 'PUBG', ...body }).expect(201);
    return res.body as { id: string };
  };

  const uploadFiveImages = (projectId: string) => {
    let req = http().post(`/api/projects/${projectId}/images`);
    for (let i = 0; i < 5; i++) req = req.attach('images', makePng(640, 400, [i * 40, 80, 160]), `shot-${i}.png`);
    return req;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    config = app.get(APP_CONFIG);
    configureApp(app, config);
    await app.init();
    prisma = app.get(PrismaService);
    queue = app.get<Queue>(getQueueToken(GENERATION_QUEUE));
    await queue.obliterate({ force: true });
    await prisma.project.deleteMany({ where: { userId: LOCAL_USER_ID } });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true }).catch(() => undefined);
    await prisma.project.deleteMany({ where: { userId: LOCAL_USER_ID } });
    await app.close();
    await fs.rm(config.storage.root, { recursive: true, force: true });
  });

  describe('projects', () => {
    it('creates a project with defaults', async () => {
      const p = await createProject();
      const res = await http().get(`/api/projects/${p.id}`).expect(200);
      expect(res.body).toMatchObject({
        name: 'Test short',
        category: 'PUBG',
        animationMode: 'CINEMATIC',
        durationSeconds: 60,
        backgroundMusic: true,
        subtitlesEnabled: true,
        status: 'DRAFT',
        images: [],
        audio: null,
      });
    });

    it('validates the body', async () => {
      const res = await http().post('/api/projects').send({ name: '', category: 'NOPE', extra: 1 }).expect(400);
      expect(res.body.code).toBe('BAD_REQUEST');
      expect(res.body.details.errors.length).toBeGreaterThanOrEqual(3);
    });

    it('only allows 60s duration in v1', async () => {
      await http().post('/api/projects').send({ name: 'x', durationSeconds: 30 }).expect(400);
    });

    it('lists, updates and reports stats', async () => {
      const p = await createProject({ name: 'Listed' });
      await http().patch(`/api/projects/${p.id}`).send({ animationMode: 'BOTH', backgroundMusic: false }).expect(200);
      const list = await http().get('/api/projects?pageSize=100').expect(200);
      const found = list.body.items.find((i: { id: string }) => i.id === p.id);
      expect(found).toMatchObject({ animationMode: 'BOTH', backgroundMusic: false });
      const stats = await http().get('/api/projects/stats').expect(200);
      expect(stats.body.totalProjects).toBeGreaterThanOrEqual(2);
      expect(stats.body).toHaveProperty('recentProjects');
    });

    it('returns 404 for unknown and 400 for malformed ids', async () => {
      await http().get('/api/projects/3d4646a1-a620-4201-ba80-1d6b1f749c85').expect(404);
      await http().get('/api/projects/not-a-uuid').expect(400);
    });

    it("hides other users' projects", async () => {
      const other = await prisma.user.create({ data: { email: `other-${Date.now()}@x.test`, displayName: 'Other' } });
      const foreign = await prisma.project.create({ data: { userId: other.id, name: 'Not yours' } });
      await http().get(`/api/projects/${foreign.id}`).expect(404);
      await http().delete(`/api/projects/${foreign.id}`).expect(404);
      await http().post(`/api/projects/${foreign.id}/images`).attach('images', makePng(640, 400), 'a.png').expect(404);
      await prisma.user.delete({ where: { id: other.id } });
    });

    it('deletes a project and its files', async () => {
      const p = await createProject();
      await uploadFiveImages(p.id).expect(201);
      await http().delete(`/api/projects/${p.id}`).expect(204);
      await http().get(`/api/projects/${p.id}`).expect(404);
      await expect(fs.access(`${config.storage.root}/uploads/${p.id}`)).rejects.toThrow();
    });
  });

  describe('image uploads', () => {
    it('uploads five images into slots 0-4 and serves them', async () => {
      const p = await createProject();
      const res = await uploadFiveImages(p.id).expect(201);
      expect(res.body.map((a: { slot: number }) => a.slot)).toEqual([0, 1, 2, 3, 4]);
      expect(res.body[0]).toMatchObject({ kind: 'IMAGE', width: 640, height: 400, mimeType: 'image/png' });
      expect(JSON.stringify(res.body)).not.toContain(config.storage.root); // no filesystem paths leaked
      const file = await http().get(res.body[0].url).expect(200);
      expect(file.headers['content-type']).toContain('image/png');
    });

    it('rejects a sixth image', async () => {
      const p = await createProject();
      await uploadFiveImages(p.id).expect(201);
      const res = await http().post(`/api/projects/${p.id}/images`).attach('images', makePng(640, 400), 'six.png').expect(400);
      expect(res.body.code).toBe('TOO_MANY_IMAGES');
    });

    it('replaces an image in a given slot and removes the old file', async () => {
      const p = await createProject();
      await uploadFiveImages(p.id).expect(201);
      const before = await prisma.uploadedAsset.findFirst({ where: { projectId: p.id, slot: 2, kind: 'IMAGE' } });
      await http()
        .post(`/api/projects/${p.id}/images`)
        .field('slots', '2')
        .attach('images', makePng(800, 600), 'new.png')
        .expect(201);
      const after = await prisma.uploadedAsset.findFirst({ where: { projectId: p.id, slot: 2, kind: 'IMAGE' } });
      expect(after!.width).toBe(800);
      await expect(fs.access(`${config.storage.root}/${before!.storagePath}`)).rejects.toThrow();
      expect(await prisma.uploadedAsset.count({ where: { projectId: p.id, kind: 'IMAGE' } })).toBe(5);
    });

    it('deletes an image slot', async () => {
      const p = await createProject();
      await uploadFiveImages(p.id).expect(201);
      await http().delete(`/api/projects/${p.id}/images/4`).expect(204);
      await http().delete(`/api/projects/${p.id}/images/4`).expect(404);
    });

    it('rejects non-images, tiny images and oversize files', async () => {
      const p = await createProject();
      const a = await http().post(`/api/projects/${p.id}/images`).attach('images', Buffer.from('not an image at all'.repeat(10)), 'evil.png').expect(415);
      expect(a.body.code).toBe('UNSUPPORTED_IMAGE_TYPE');
      const b = await http().post(`/api/projects/${p.id}/images`).attach('images', makePng(100, 100), 'tiny.png').expect(400);
      expect(b.body.code).toBe('IMAGE_TOO_SMALL');
      const big = Buffer.concat([makePng(640, 400), Buffer.alloc(3 * 1024 * 1024)]);
      const c = await http().post(`/api/projects/${p.id}/images`).attach('images', big, 'big.png').expect(413);
      expect(c.body.code).toBe('FILE_TOO_LARGE');
      expect(await prisma.uploadedAsset.count({ where: { projectId: p.id } })).toBe(0);
    });

    it('rejects a batch atomically if any file is invalid', async () => {
      const p = await createProject();
      await http()
        .post(`/api/projects/${p.id}/images`)
        .attach('images', makePng(640, 400), 'ok.png')
        .attach('images', makeWav(0.1), 'sneaky.png')
        .expect(415);
      expect(await prisma.uploadedAsset.count({ where: { projectId: p.id } })).toBe(0);
    });

    it('rejects bad slot values', async () => {
      const p = await createProject();
      await http().post(`/api/projects/${p.id}/images`).field('slots', '7').attach('images', makePng(640, 400), 'a.png').expect(400);
    });
  });

  describe('audio uploads', () => {
    it('uploads and replaces the voice recording (engine offline -> warning)', async () => {
      const p = await createProject();
      const first = await http().post(`/api/projects/${p.id}/audio`).attach('audio', makeWav(1), 'voice.wav').expect(201);
      expect(first.body).toMatchObject({ kind: 'AUDIO', mimeType: 'audio/wav' });
      expect(first.body.warnings[0]).toMatch(/could not be measured/);
      await http().post(`/api/projects/${p.id}/audio`).attach('audio', makeWav(2), 'voice2.wav').expect(201);
      expect(await prisma.uploadedAsset.count({ where: { projectId: p.id, kind: 'AUDIO' } })).toBe(1);
    });

    it('rejects non-audio files and missing files', async () => {
      const p = await createProject();
      const r = await http().post(`/api/projects/${p.id}/audio`).attach('audio', makePng(400, 400), 'voice.mp3').expect(415);
      expect(r.body.code).toBe('UNSUPPORTED_AUDIO_TYPE');
      await http().post(`/api/projects/${p.id}/audio`).expect(400);
    });

    it('rejects oversize audio', async () => {
      const p = await createProject();
      await http().post(`/api/projects/${p.id}/audio`).attach('audio', makeWav(80), 'long.wav').expect(413);
    });
  });

  describe('generation jobs', () => {
    it('refuses to generate an incomplete project with clear reasons', async () => {
      const p = await createProject();
      const res = await http().post(`/api/projects/${p.id}/generate`).send({}).expect(422);
      expect(res.body.code).toBe('PROJECT_INCOMPLETE');
      expect(res.body.details.problems).toHaveLength(2);
    });

    it('refuses AI-only mode when no AI provider is available', async () => {
      const p = await createProject({ animationMode: 'AI' });
      await uploadFiveImages(p.id).expect(201);
      await http().post(`/api/projects/${p.id}/audio`).attach('audio', makeWav(1), 'v.wav').expect(201);
      const res = await http().post(`/api/projects/${p.id}/generate`).send({}).expect(422);
      expect(res.body.code).toBe('AI_PROVIDER_UNAVAILABLE');
    });

    it('refuses a recording known to exceed 60s', async () => {
      const p = await createProject();
      await uploadFiveImages(p.id).expect(201);
      await http().post(`/api/projects/${p.id}/audio`).attach('audio', makeWav(1), 'v.wav').expect(201);
      await prisma.uploadedAsset.updateMany({ where: { projectId: p.id, kind: 'AUDIO' }, data: { durationSec: 75.2 } });
      const res = await http().post(`/api/projects/${p.id}/generate`).send({}).expect(422);
      expect(res.body.message).toMatch(/75\.2s/);
    });

    it('creates a queued job, is idempotent, and exposes job status', async () => {
      const p = await createProject({ animationMode: 'BOTH' });
      await uploadFiveImages(p.id).expect(201);
      await http().post(`/api/projects/${p.id}/audio`).attach('audio', makeWav(1), 'v.wav').expect(201);

      const first = await http().post(`/api/projects/${p.id}/generate`).send({}).expect(202);
      expect(first.body.created).toBe(true);
      expect(first.body.job).toMatchObject({ status: 'QUEUED', stage: 'QUEUED', progress: 0, animationMode: 'BOTH' });

      // Same project again -> returns the active job instead of duplicating work
      const second = await http().post(`/api/projects/${p.id}/generate`).send({}).expect(200);
      expect(second.body).toMatchObject({ created: false, job: { id: first.body.job.id } });

      const job = await http().get(`/api/jobs/${first.body.job.id}`).expect(200);
      expect(job.body).toMatchObject({ id: first.body.job.id, status: 'QUEUED', error: null });

      const queued = await queue.getJob(first.body.job.id);
      expect(queued?.data).toEqual({ generationJobId: first.body.job.id, projectId: p.id });
      expect(queued?.opts.attempts).toBe(config.generation.maxAttempts);

      const project = await http().get(`/api/projects/${p.id}`).expect(200);
      expect(project.body.status).toBe('QUEUED');
      expect(project.body.latestJob.id).toBe(first.body.job.id);

      // Changing files or deleting while a job is active is blocked
      await http().post(`/api/projects/${p.id}/images`).field('slots', '0').attach('images', makePng(640, 400), 'x.png').expect(409);
      await http().delete(`/api/projects/${p.id}`).expect(409);

      const list = await http().get(`/api/projects/${p.id}/jobs`).expect(200);
      expect(list.body).toHaveLength(1);
    });

    it('handles concurrent generate requests without duplicate jobs', async () => {
      const p = await createProject();
      await uploadFiveImages(p.id).expect(201);
      await http().post(`/api/projects/${p.id}/audio`).attach('audio', makeWav(1), 'v.wav').expect(201);
      const results = await Promise.all(
        Array.from({ length: 4 }, () => http().post(`/api/projects/${p.id}/generate`).send({})),
      );
      const ids = new Set(results.map((r) => r.body.job.id));
      expect(ids.size).toBe(1);
      expect(await prisma.generationJob.count({ where: { projectId: p.id } })).toBe(1);
    });

    it('returns 404 for unknown jobs and missing videos', async () => {
      await http().get('/api/jobs/3d4646a1-a620-4201-ba80-1d6b1f749c85').expect(404);
      const p = await createProject();
      const res = await http().get(`/api/projects/${p.id}/video`).expect(404);
      expect(res.body.code).toBe('VIDEO_NOT_FOUND');
    });
  });

  describe('health & providers', () => {
    it('reports degraded when the video engine is offline', async () => {
      const res = await http().get('/api/health').expect(200);
      expect(res.body.status).toBe('degraded');
      expect(res.body.services.database.up).toBe(true);
      expect(res.body.services.redis.up).toBe(true);
      expect(res.body.services.videoEngine.up).toBe(false);
    });

    it('lists providers without leaking secrets', async () => {
      const res = await http().get('/api/ai-providers').expect(200);
      expect(res.body.providers.map((p: { id: string }) => p.id)).toEqual(
        expect.arrayContaining(['cinematic', 'huggingface-inference', 'gradio-space']),
      );
      expect(res.body.aiAvailable).toBe(false);
      if (config.ai.hfToken) expect(JSON.stringify(res.body)).not.toContain(config.ai.hfToken);
    });
  });
});
