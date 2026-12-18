export const MTPROTO_ALIGNMENT_BYTES = 4096n;

export interface ParsedByteRange {
  start: bigint;
  end: bigint;
  isPartial: boolean;
}

export interface FilePartSpan {
  id: string;
  partIndex: number;
  telegramMessageId: number;
  sizeBytes: bigint;
  offsetStart: bigint;
  offsetEnd: bigint;
}

export interface PlannedPartSlice {
  part: FilePartSpan;
  /** Inclusive byte offset within this part */
  partRelativeStart: bigint;
  /** Inclusive byte offset within this part */
  partRelativeEnd: bigint;
  /** Exact bytes to emit to the HTTP consumer from this part */
  exactLength: bigint;
  /** MTProto 4 KB floored offset within this part */
  alignedOffset: bigint;
  /** MTProto 4 KB ceiled fetch length starting from alignedOffset */
  alignedLimit: bigint;
  /** Leading padding bytes to discard from the aligned MTProto stream */
  trimStart: bigint;
  /** Exact bytes to keep after discarding trimStart */
  trimEndLength: bigint;
}

/**
 * Parses an HTTP Range header against a known total file size.
 * Rejects multi-ranges, malformed headers, and out-of-bounds intervals with 'INVALID' (HTTP 416).
 */
export function parseRangeHeader(
  rangeHeader: string | undefined,
  totalSize: bigint,
): ParsedByteRange | 'INVALID' {
  if (totalSize < 0n) {
    return 'INVALID';
  }

  if (!rangeHeader || !rangeHeader.trim()) {
    if (totalSize === 0n) {
      return { start: 0n, end: -1n, isPartial: false };
    }
    return { start: 0n, end: totalSize - 1n, isPartial: false };
  }

  const trimmed = rangeHeader.trim();
  const match = /^bytes=([^,]+)$/i.exec(trimmed);
  if (!match) {
    return 'INVALID';
  }

  if (totalSize === 0n) {
    return 'INVALID';
  }

  const spec = match[1].trim();
  const dashIndex = spec.indexOf('-');
  if (dashIndex === -1) {
    return 'INVALID';
  }

  const startStr = spec.slice(0, dashIndex).trim();
  const endStr = spec.slice(dashIndex + 1).trim();

  if (startStr === '' && endStr === '') {
    return 'INVALID';
  }

  // Suffix range: bytes=-N
  if (startStr === '') {
    if (!/^\d+$/.test(endStr)) return 'INVALID';
    const suffixLength = BigInt(endStr);
    if (suffixLength === 0n) return 'INVALID';
    const start = suffixLength >= totalSize ? 0n : totalSize - suffixLength;
    return { start, end: totalSize - 1n, isPartial: true };
  }

  if (!/^\d+$/.test(startStr)) return 'INVALID';
  const start = BigInt(startStr);
  if (start >= totalSize) {
    return 'INVALID';
  }

  // Open-ended range: bytes=N-
  if (endStr === '') {
    return { start, end: totalSize - 1n, isPartial: true };
  }

  if (!/^\d+$/.test(endStr)) return 'INVALID';
  const parsedEnd = BigInt(endStr);
  if (parsedEnd < start) {
    return 'INVALID';
  }

  const end = parsedEnd >= totalSize ? totalSize - 1n : parsedEnd;
  return { start, end, isPartial: true };
}

/**
 * Maps a global byte interval [rangeStart, rangeEnd] across ordered FileParts,
 * aligning each part's start offset and fetch length to Telegram's 4 KB MTProto boundaries.
 */
export function planPartSlices(
  parts: FilePartSpan[],
  rangeStart: bigint,
  rangeEnd: bigint,
): PlannedPartSlice[] {
  if (rangeEnd < rangeStart || parts.length === 0) {
    return [];
  }

  const ordered = [...parts].sort((a, b) => a.partIndex - b.partIndex);
  const slices: PlannedPartSlice[] = [];

  for (const part of ordered) {
    if (part.offsetEnd < rangeStart || part.offsetStart > rangeEnd) {
      continue;
    }

    const globalOverlapStart = rangeStart > part.offsetStart ? rangeStart : part.offsetStart;
    const globalOverlapEnd = rangeEnd < part.offsetEnd ? rangeEnd : part.offsetEnd;

    const partRelativeStart = globalOverlapStart - part.offsetStart;
    const partRelativeEnd = globalOverlapEnd - part.offsetStart;
    const exactLength = partRelativeEnd - partRelativeStart + 1n;

    const alignedOffset = (partRelativeStart / MTPROTO_ALIGNMENT_BYTES) * MTPROTO_ALIGNMENT_BYTES;
    const trimStart = partRelativeStart - alignedOffset;
    const rawRequiredLength = partRelativeEnd - alignedOffset + 1n;
    const remainder = rawRequiredLength % MTPROTO_ALIGNMENT_BYTES;
    const alignedLimit =
      remainder === 0n
        ? rawRequiredLength
        : rawRequiredLength + (MTPROTO_ALIGNMENT_BYTES - remainder);

    slices.push({
      part,
      partRelativeStart,
      partRelativeEnd,
      exactLength,
      alignedOffset,
      alignedLimit,
      trimStart,
      trimEndLength: exactLength,
    });
  }

  return slices;
}
