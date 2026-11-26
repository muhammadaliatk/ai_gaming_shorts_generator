import * as os from 'os';
import * as path from 'path';
import { buildConfig } from '../../config/configuration';
import { AppException } from '../errors/app.exception';
import { StorageService } from './storage.service';

const PID = '3d4646a1-a620-4201-ba80-1d6b1f749c85';

describe('StorageService path safety', () => {
  const root = path.join(os.tmpdir(), 'storage-spec');
  const storage = new StorageService({ ...buildConfig(), storage: { ...buildConfig().storage, root } });

  it('builds relative paths under a project directory', () => {
    expect(storage.relative('uploads', PID, 'image-0-abc.png')).toBe(`uploads/${PID}/image-0-abc.png`);
  });

  it('rejects non-UUID project ids', () => {
    expect(() => storage.relative('uploads', '../../etc', 'x.png')).toThrow(AppException);
  });

  it('rejects unsafe path segments', () => {
    for (const seg of ['..', '../x', 'a/b', 'a\\b', '.hidden', '']) {
      expect(() => storage.relative('uploads', PID, seg)).toThrow(AppException);
    }
  });

  it('absolute() refuses traversal and absolute paths', () => {
    expect(() => storage.absolute('../outside.txt')).toThrow(AppException);
    expect(() => storage.absolute('uploads/../../outside.txt')).toThrow(AppException);
    expect(() => storage.absolute(path.resolve('/etc/passwd'))).toThrow(AppException);
    expect(() => storage.absolute('uploads/x\0.png')).toThrow(AppException);
  });

  it('absolute() resolves inside the root', () => {
    expect(storage.absolute(`output/${PID}/gaming-short.mp4`)).toBe(
      path.join(root, 'output', PID, 'gaming-short.mp4'),
    );
  });
});
