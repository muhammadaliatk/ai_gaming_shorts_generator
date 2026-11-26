import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { AssetKind, UploadedAsset } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AppException } from '../common/errors/app.exception';
import { StorageService } from '../common/storage/storage.service';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { toAssetView } from '../projects/project.mapper';
import { ProjectsService } from '../projects/projects.service';
import { VideoEngineClient } from '../video-engine/video-engine.client';
import { sanitizeOriginalName, validateAudio, validateImage, ValidatedFile } from './file-validation';

export const MAX_IMAGES = 5;
/** Recordings longer than this are rejected at generation time (voice is never cut). */
export const MAX_VOICE_SECONDS = 60;

export interface IncomingFile {
  buffer: Buffer;
  originalname?: string;
  size: number;
}

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly projects: ProjectsService,
    private readonly engine: VideoEngineClient,
  ) {}

  /**
   * Upload one or more images. `slots` optionally maps each file to a slot
   * (0..4); otherwise files fill the free slots in order.
   */
  async uploadImages(userId: string, projectId: string, files: IncomingFile[], slots?: number[]) {
    const project = await this.projects.getOwned(userId, projectId);
    await this.projects.assertNoActiveJob(project);
    if (!files?.length) {
      throw new AppException('NO_FILES', 'No image files were uploaded (field name: "images")', HttpStatus.BAD_REQUEST);
    }
    if (files.length > MAX_IMAGES) {
      throw new AppException('TOO_MANY_IMAGES', `At most ${MAX_IMAGES} images are allowed`, HttpStatus.BAD_REQUEST);
    }

    // Validate everything before touching disk or DB (all-or-nothing).
    const validated: ValidatedFile[] = [];
    for (const [i, f] of files.entries()) {
      try {
        validated.push(await validateImage(f.buffer, this.config.storage.maxImageBytes));
      } catch (err) {
        if (err instanceof AppException) {
          throw new AppException(err.code, `Image ${i + 1}: ${err.message}`, err.getStatus(), err.details);
        }
        throw err;
      }
    }

    const existing = await this.prisma.uploadedAsset.findMany({ where: { projectId, kind: AssetKind.IMAGE } });
    const targetSlots = this.resolveSlots(files.length, existing, slots);

    const results: UploadedAsset[] = [];
    for (const [i, f] of files.entries()) {
      results.push(
        await this.storeAsset(projectId, AssetKind.IMAGE, targetSlots[i], f, validated[i], existing),
      );
    }
    return results.map((a) => toAssetView(projectId, a));
  }

  async deleteImage(userId: string, projectId: string, slot: number): Promise<void> {
    const project = await this.projects.getOwned(userId, projectId);
    await this.projects.assertNoActiveJob(project);
    await this.deleteAsset(projectId, AssetKind.IMAGE, slot);
  }

  async uploadAudio(userId: string, projectId: string, file: IncomingFile | undefined) {
    const project = await this.projects.getOwned(userId, projectId);
    await this.projects.assertNoActiveJob(project);
    if (!file) {
      throw new AppException('NO_FILES', 'No audio file was uploaded (field name: "audio")', HttpStatus.BAD_REQUEST);
    }
    const v = await validateAudio(file.buffer, this.config.storage.maxAudioBytes);
    const existing = await this.prisma.uploadedAsset.findMany({ where: { projectId, kind: AssetKind.AUDIO } });
    let asset = await this.storeAsset(projectId, AssetKind.AUDIO, 0, file, v, existing);

    // Best-effort duration probe (the engine may be offline; the generation
    // job re-measures the voice anyway before rendering).
    const warnings: string[] = [];
    try {
      const probe = await this.engine.probe(asset.storagePath);
      if (!probe.hasAudio) {
        await this.deleteAsset(projectId, AssetKind.AUDIO, 0);
        throw new AppException('NO_AUDIO_STREAM', 'The uploaded file contains no audio track', HttpStatus.BAD_REQUEST);
      }
      if (probe.durationSec !== null) {
        asset = await this.prisma.uploadedAsset.update({
          where: { id: asset.id },
          data: { durationSec: probe.durationSec },
        });
        if (probe.durationSec > MAX_VOICE_SECONDS) {
          warnings.push(
            `Recording is ${probe.durationSec.toFixed(1)}s but the video is ${MAX_VOICE_SECONDS}s. ` +
              'Speech is never cut, so generation will be refused until you upload a shorter recording.',
          );
        }
      }
    } catch (err) {
      if (err instanceof AppException) throw err;
      this.logger.warn(`Audio probe skipped for ${projectId}: ${(err as Error).message}`);
      warnings.push('Audio duration could not be measured yet (video engine offline). It will be checked during generation.');
    }
    return { ...toAssetView(projectId, asset), warnings };
  }

  async deleteAudio(userId: string, projectId: string): Promise<void> {
    const project = await this.projects.getOwned(userId, projectId);
    await this.projects.assertNoActiveJob(project);
    await this.deleteAsset(projectId, AssetKind.AUDIO, 0);
  }

  /** Resolve an asset for streaming, enforcing project ownership. */
  async getAssetFile(userId: string, projectId: string, assetId: string) {
    await this.projects.getOwned(userId, projectId);
    const asset = await this.prisma.uploadedAsset.findFirst({ where: { id: assetId, projectId } });
    if (!asset) throw new AppException('ASSET_NOT_FOUND', 'Asset not found', HttpStatus.NOT_FOUND);
    if (!(await this.storage.exists(asset.storagePath))) {
      throw new AppException('FILE_MISSING', 'Asset file is missing from storage', HttpStatus.GONE);
    }
    return { absPath: this.storage.absolute(asset.storagePath), mimeType: asset.mimeType };
  }

  private resolveSlots(count: number, existing: UploadedAsset[], slots?: number[]): number[] {
    if (slots && slots.length) {
      if (slots.length !== count) {
        throw new AppException('SLOT_MISMATCH', '"slots" must list one slot per uploaded image', HttpStatus.BAD_REQUEST);
      }
      if (new Set(slots).size !== slots.length) {
        throw new AppException('SLOT_MISMATCH', 'Duplicate slot numbers', HttpStatus.BAD_REQUEST);
      }
      for (const s of slots) {
        if (!Number.isInteger(s) || s < 0 || s >= MAX_IMAGES) {
          throw new AppException('INVALID_SLOT', `Slot must be between 0 and ${MAX_IMAGES - 1}`, HttpStatus.BAD_REQUEST);
        }
      }
      return slots;
    }
    const used = new Set(existing.map((a) => a.slot));
    const free = [...Array(MAX_IMAGES).keys()].filter((s) => !used.has(s));
    if (free.length < count) {
      throw new AppException(
        'TOO_MANY_IMAGES',
        `Project already has ${used.size} images; only ${free.length} free slot(s) left. Pass "slots" to replace images.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return free.slice(0, count);
  }

  /** Writes the file, upserts the DB row for the slot, then deletes any replaced file. */
  private async storeAsset(
    projectId: string,
    kind: AssetKind,
    slot: number,
    file: IncomingFile,
    v: ValidatedFile,
    existing: UploadedAsset[],
  ): Promise<UploadedAsset> {
    const area = kind === AssetKind.IMAGE ? 'uploads' : 'audio';
    const prefix = kind === AssetKind.IMAGE ? `image-${slot}` : 'voice';
    const fileName = `${prefix}-${randomUUID()}.${v.ext}`;
    const rel = this.storage.relative(area, projectId, fileName);
    await this.storage.writeFile(rel, file.buffer);

    const previous = existing.find((a) => a.kind === kind && a.slot === slot);
    const data = {
      originalName: sanitizeOriginalName(file.originalname, fileName),
      storagePath: rel,
      mimeType: v.mimeType,
      sizeBytes: v.sizeBytes,
      sha256: v.sha256,
      width: v.width ?? null,
      height: v.height ?? null,
      durationSec: null,
    };
    let asset: UploadedAsset;
    try {
      asset = await this.prisma.uploadedAsset.upsert({
        where: { projectId_kind_slot: { projectId, kind, slot } },
        create: { projectId, kind, slot, ...data },
        update: data,
      });
    } catch (err) {
      await this.storage.deleteFile(rel); // don't leave orphans
      throw err;
    }
    if (previous && previous.storagePath !== rel) await this.storage.deleteFile(previous.storagePath);
    return asset;
  }

  private async deleteAsset(projectId: string, kind: AssetKind, slot: number): Promise<void> {
    const asset = await this.prisma.uploadedAsset.findUnique({
      where: { projectId_kind_slot: { projectId, kind, slot } },
    });
    if (!asset) throw new AppException('ASSET_NOT_FOUND', 'Nothing uploaded in that slot', HttpStatus.NOT_FOUND);
    await this.prisma.uploadedAsset.delete({ where: { id: asset.id } });
    await this.storage.deleteFile(asset.storagePath);
  }
}
