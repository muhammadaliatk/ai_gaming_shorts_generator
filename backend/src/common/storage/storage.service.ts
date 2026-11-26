import { HttpStatus, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { AppException } from '../errors/app.exception';

export type StorageArea = 'uploads' | 'audio' | 'temp' | 'output' | 'music';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * All filesystem access for user data goes through this service.
 *
 * - Paths stored in the database are *relative* to STORAGE_ROOT, using `/`.
 * - Every path is resolved and verified to stay inside STORAGE_ROOT
 *   (prevents path traversal even if a DB row were tampered with).
 * - Only server-generated file names are used on disk.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  readonly root: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.root = path.resolve(config.storage.root);
  }

  async onModuleInit(): Promise<void> {
    for (const area of ['uploads', 'audio', 'temp', 'output', 'music'] as StorageArea[]) {
      await fs.mkdir(path.join(this.root, area), { recursive: true });
    }
    this.logger.log(`Storage root: ${this.root}`);
  }

  /** Build a relative storage path from validated segments. */
  relative(area: StorageArea, projectId: string, ...segments: string[]): string {
    if (!UUID_RE.test(projectId)) {
      throw new AppException('INVALID_ID', 'Invalid project id', HttpStatus.BAD_REQUEST);
    }
    for (const seg of segments) {
      if (!SAFE_SEGMENT_RE.test(seg) || seg.includes('..')) {
        throw new AppException('UNSAFE_PATH', 'Unsafe path segment', HttpStatus.BAD_REQUEST);
      }
    }
    return [area, projectId, ...segments].join('/');
  }

  /** Resolve a relative storage path to an absolute one, enforcing containment. */
  absolute(relativePath: string): string {
    if (path.isAbsolute(relativePath) || relativePath.includes('\0')) {
      throw new AppException('UNSAFE_PATH', 'Unsafe storage path', HttpStatus.BAD_REQUEST);
    }
    const resolved = path.resolve(this.root, relativePath);
    const rel = path.relative(this.root, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new AppException('UNSAFE_PATH', 'Path escapes storage root', HttpStatus.BAD_REQUEST);
    }
    return resolved;
  }

  async writeFile(relativePath: string, data: Buffer): Promise<void> {
    const abs = this.absolute(relativePath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    // write to a temp name and rename so readers never see partial files
    const tmp = `${abs}.part`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, abs);
  }

  async exists(relativePath: string): Promise<boolean> {
    try {
      await fs.access(this.absolute(relativePath));
      return true;
    } catch {
      return false;
    }
  }

  async fileSize(relativePath: string): Promise<number | null> {
    try {
      return (await fs.stat(this.absolute(relativePath))).size;
    } catch {
      return null;
    }
  }

  async deleteFile(relativePath: string): Promise<void> {
    try {
      await fs.unlink(this.absolute(relativePath));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  /** Delete storage/{area}/{projectId}[/sub] recursively. */
  async deleteProjectDir(area: StorageArea, projectId: string, ...segments: string[]): Promise<void> {
    const abs = this.absolute(this.relative(area, projectId, ...segments));
    await fs.rm(abs, { recursive: true, force: true });
  }

  async deleteAllProjectData(projectId: string): Promise<void> {
    for (const area of ['uploads', 'audio', 'temp', 'output'] as StorageArea[]) {
      await this.deleteProjectDir(area, projectId);
    }
  }
}
