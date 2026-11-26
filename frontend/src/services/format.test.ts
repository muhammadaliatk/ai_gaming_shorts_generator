import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration, PIPELINE_STEPS } from './format';

describe('format helpers', () => {
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(59.9)).toBe('0:59');
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(null)).toBe('--:--');
  });

  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('lists every pipeline stage in order', () => {
    expect(PIPELINE_STEPS.map((s) => s.label)).toEqual([
      'Uploading',
      'Analyzing voice',
      'Processing images',
      'Generating animations',
      'Creating subtitles',
      'Rendering video',
      'Completed',
    ]);
  });
});
