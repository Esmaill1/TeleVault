import { describe, expect, it } from 'vitest';
import { parseRangeHeader, planPartSlices, type FilePartSpan } from '../src/range.js';

describe('parseRangeHeader', () => {
  it('returns full range when header is absent', () => {
    expect(parseRangeHeader(undefined, 1000n)).toEqual({
      start: 0n,
      end: 999n,
      isPartial: false,
    });
  });

  it('parses explicit, open-ended, and suffix byte ranges', () => {
    expect(parseRangeHeader('bytes=100-499', 1000n)).toEqual({
      start: 100n,
      end: 499n,
      isPartial: true,
    });

    expect(parseRangeHeader('bytes=900-', 1000n)).toEqual({
      start: 900n,
      end: 999n,
      isPartial: true,
    });

    expect(parseRangeHeader('bytes=-250', 1000n)).toEqual({
      start: 750n,
      end: 999n,
      isPartial: true,
    });

    // Clamps end beyond totalSize - 1
    expect(parseRangeHeader('bytes=950-5000', 1000n)).toEqual({
      start: 950n,
      end: 999n,
      isPartial: true,
    });
  });

  it('rejects invalid, multi-range, and out-of-bounds headers for HTTP 416', () => {
    expect(parseRangeHeader('bytes=1000-1005', 1000n)).toBe('INVALID');
    expect(parseRangeHeader('bytes=500-200', 1000n)).toBe('INVALID');
    expect(parseRangeHeader('bytes=0-10, 20-30', 1000n)).toBe('INVALID');
    expect(parseRangeHeader('items=0-10', 1000n)).toBe('INVALID');
    expect(parseRangeHeader('bytes=-0', 1000n)).toBe('INVALID');
    expect(parseRangeHeader('bytes=0-0', 0n)).toBe('INVALID');
  });
});

describe('planPartSlices', () => {
  const GIB_2 = 2_000_000_000n;
  const multiPartFile: FilePartSpan[] = [
    {
      id: 'p0',
      partIndex: 0,
      telegramMessageId: 101,
      sizeBytes: GIB_2,
      offsetStart: 0n,
      offsetEnd: GIB_2 - 1n,
    },
    {
      id: 'p1',
      partIndex: 1,
      telegramMessageId: 102,
      sizeBytes: GIB_2,
      offsetStart: GIB_2,
      offsetEnd: GIB_2 * 2n - 1n,
    },
    {
      id: 'p2',
      partIndex: 2,
      telegramMessageId: 103,
      sizeBytes: 500_000_000n,
      offsetStart: GIB_2 * 2n,
      offsetEnd: GIB_2 * 2n + 500_000_000n - 1n,
    },
  ];

  it('aligns unaligned offsets down to 4 KB boundaries and computes exact trim bytes', () => {
    const slices = planPartSlices(multiPartFile, 5000n, 9000n);
    expect(slices).toHaveLength(1);
    const s = slices[0];
    expect(s.alignedOffset).toBe(4096n);
    expect(s.trimStart).toBe(904n);
    expect(s.exactLength).toBe(4001n);
    expect(s.trimEndLength).toBe(4001n);
    // 4096 + 8192 = 12288 >= 9000 + 1
    expect(s.alignedLimit).toBe(8192n);
  });

  it('splits a range crossing across multiple >2 GB parts seamlessly', () => {
    // Crosses from end of part 0, across all of part 1, into part 2 (~4.5 GB file)
    const start = GIB_2 - 1000n;
    const end = GIB_2 * 2n + 1999n;
    const slices = planPartSlices(multiPartFile, start, end);

    expect(slices).toHaveLength(3);
    expect(slices[0].part.id).toBe('p0');
    expect(slices[0].partRelativeStart).toBe(GIB_2 - 1000n);
    expect(slices[0].partRelativeEnd).toBe(GIB_2 - 1n);
    expect(slices[0].exactLength).toBe(1000n);
    expect(slices[0].alignedOffset % 4096n).toBe(0n);

    expect(slices[1].part.id).toBe('p1');
    expect(slices[1].partRelativeStart).toBe(0n);
    expect(slices[1].partRelativeEnd).toBe(GIB_2 - 1n);
    expect(slices[1].exactLength).toBe(GIB_2);

    expect(slices[2].part.id).toBe('p2');
    expect(slices[2].partRelativeStart).toBe(0n);
    expect(slices[2].partRelativeEnd).toBe(1999n);
    expect(slices[2].exactLength).toBe(2000n);

    const totalPlanned = slices.reduce((acc, item) => acc + item.exactLength, 0n);
    expect(totalPlanned).toBe(end - start + 1n);
  });
});
