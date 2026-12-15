(() => {
  'use strict';

  // Fixed 256-color palette: 6x6x6 RGB cube (216 colors, indices 0..215) + 40-step grayscale ramp (216..255)
  function buildPalette() {
    const pal = new Uint8Array(256 * 3);
    const levels = [0, 51, 102, 153, 204, 255];
    let idx = 0;
    for (let r = 0; r < 6; r += 1) {
      for (let g = 0; g < 6; g += 1) {
        for (let b = 0; b < 6; b += 1) {
          pal[idx * 3] = levels[r];
          pal[idx * 3 + 1] = levels[g];
          pal[idx * 3 + 2] = levels[b];
          idx += 1;
        }
      }
    }
    for (let i = 0; i < 40; i += 1) {
      const v = Math.round((i / 39) * 255);
      pal[idx * 3] = v;
      pal[idx * 3 + 1] = v;
      pal[idx * 3 + 2] = v;
      idx += 1;
    }
    return pal;
  }

  const GLOBAL_PALETTE = buildPalette();

  // O(1) quantization with mild luminance-preserving grayscale snap for near-neutral pixels
  function quantizeRgba(rgba, width, height) {
    const n = width * height;
    const out = new Uint8Array(n);
    for (let i = 0, p = 0; i < n; i += 1, p += 4) {
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (maxC - minC <= 14) {
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        out[i] = 216 + Math.min(39, Math.round((lum / 255) * 39));
      } else {
        const ri = Math.round((r / 255) * 5);
        const gi = Math.round((g / 255) * 5);
        const bi = Math.round((b / 255) * 5);
        out[i] = ri * 36 + gi * 6 + bi;
      }
    }
    return out;
  }

  function lzwEncode(indices, minCodeSize) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    const MAX_CODE = 4096;

    // Flat hash-free trie using Int32Array: nextCode slots x 256? Too large; use Open-Addressing hash table (size 8192)
    const TABLE_SIZE = 8192;
    const keys = new Int32Array(TABLE_SIZE);
    const vals = new Int16Array(TABLE_SIZE);
    keys.fill(-1);

    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;
    let maxCodeForSize = 1 << codeSize;

    const subBlocks = [];
    let curBlock = new Uint8Array(256);
    let blockPos = 0;
    let bitBuf = 0;
    let bitCnt = 0;

    function flushByte(b) {
      curBlock[blockPos++] = b & 0xff;
      if (blockPos === 255) {
        subBlocks.push(255);
        for (let i = 0; i < 255; i += 1) subBlocks.push(curBlock[i]);
        blockPos = 0;
      }
    }

    function writeBits(code, size) {
      bitBuf |= (code << bitCnt);
      bitCnt += size;
      while (bitCnt >= 8) {
        flushByte(bitBuf & 0xff);
        bitBuf >>= 8;
        bitCnt -= 8;
      }
    }

    function resetTable() {
      keys.fill(-1);
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
      maxCodeForSize = 1 << codeSize;
    }

    function lookup(prefix, ch) {
      const key = (prefix << 8) | ch;
      let h = ((key * 2654435761) >>> 19) & (TABLE_SIZE - 1);
      while (keys[h] !== -1) {
        if (keys[h] === key) return vals[h];
        h = (h + 1) & (TABLE_SIZE - 1);
      }
      return -1;
    }

    function insert(prefix, ch, code) {
      const key = (prefix << 8) | ch;
      let h = ((key * 2654435761) >>> 19) & (TABLE_SIZE - 1);
      while (keys[h] !== -1) {
        h = (h + 1) & (TABLE_SIZE - 1);
      }
      keys[h] = key;
      vals[h] = code;
    }

    writeBits(clearCode, codeSize);
    if (indices.length > 0) {
      let prefix = indices[0];
      for (let i = 1; i < indices.length; i += 1) {
        const ch = indices[i];
        const found = lookup(prefix, ch);
        if (found !== -1) {
          prefix = found;
        } else {
          writeBits(prefix, codeSize);
          if (nextCode < MAX_CODE) {
            insert(prefix, ch, nextCode);
            if (nextCode === maxCodeForSize && codeSize < 12) {
              codeSize += 1;
              maxCodeForSize = 1 << codeSize;
            }
            nextCode += 1;
          } else {
            writeBits(clearCode, codeSize);
            resetTable();
          }
          prefix = ch;
        }
      }
      writeBits(prefix, codeSize);
    }

    writeBits(eoiCode, codeSize);
    if (bitCnt > 0) {
      flushByte(bitBuf & 0xff);
    }
    if (blockPos > 0) {
      subBlocks.push(blockPos);
      for (let i = 0; i < blockPos; i += 1) subBlocks.push(curBlock[i]);
    }
    subBlocks.push(0); // Block terminator
    return new Uint8Array(subBlocks);
  }

  function pushUint16LE(out, v) {
    out.push(v & 0xff, (v >> 8) & 0xff);
  }

  /**
   * Encode frames into a GIF89a Uint8Array.
   * @param {Array<{ rgba: Uint8ClampedArray|Uint8Array, delayMs?: number }>} frames
   * @param {number} width
   * @param {number} height
   * @param {{ loop?: number, defaultDelayMs?: number }} [opts]
   * @returns {Uint8Array}
   */
  function encodeGif(frames, width, height, opts = {}) {
    if (!Array.isArray(frames) || frames.length === 0) {
      throw new Error('encodeGif requires at least one frame');
    }
    const loopCount = opts.loop ?? 0; // 0 = infinite
    const defaultDelayMs = opts.defaultDelayMs ?? 120;
    const out = [];

    // Header: GIF89a
    out.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);

    // Logical Screen Descriptor
    pushUint16LE(out, width);
    pushUint16LE(out, height);
    // GCT flag (1), color res (7 -> 8-bit), sort (0), size of GCT (7 -> 2^(7+1) = 256)
    out.push(0xf7, 0x00, 0x00);

    // Global Color Table (256 * 3 bytes)
    for (let i = 0; i < GLOBAL_PALETTE.length; i += 1) {
      out.push(GLOBAL_PALETTE[i]);
    }

    // Netscape 2.0 Application Extension for looping
    out.push(
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01
    );
    pushUint16LE(out, loopCount);
    out.push(0x00);

    const minCodeSize = 8;

    for (let f = 0; f < frames.length; f += 1) {
      const frame = frames[f];
      const delayCs = Math.max(2, Math.round((frame.delayMs ?? defaultDelayMs) / 10));

      // Graphic Control Extension
      out.push(0x21, 0xf9, 0x04, 0x04); // disposal = 1 (do not dispose)
      pushUint16LE(out, delayCs);
      out.push(0x00, 0x00);

      // Image Descriptor
      out.push(0x2c);
      pushUint16LE(out, 0);
      pushUint16LE(out, 0);
      pushUint16LE(out, width);
      pushUint16LE(out, height);
      out.push(0x00); // No local color table, non-interlaced

      // Image Data
      out.push(minCodeSize);
      const indices = quantizeRgba(frame.rgba, width, height);
      const lzw = lzwEncode(indices, minCodeSize);
      for (let i = 0; i < lzw.length; i += 1) {
        out.push(lzw[i]);
      }
    }

    // GIF Trailer
    out.push(0x3b);
    return new Uint8Array(out);
  }

  function encodeGifBlob(frames, width, height, opts = {}) {
    const bytes = encodeGif(frames, width, height, opts);
    return new Blob([bytes], { type: 'image/gif' });
  }

  const api = { encodeGif, encodeGifBlob };
  if (typeof window !== 'undefined') window.SimpleGifEncoder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
