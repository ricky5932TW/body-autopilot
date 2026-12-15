(() => {
  'use strict';

  // Reserved exact HUD & trajectory colors (indices 0..7)
  const RESERVED_COLORS = [
    [16, 21, 27],     // #10151B
    [255, 255, 255],  // #FFFFFF
    [209, 250, 229],  // #D1FAE5
    [37, 99, 235],    // #2563EB
    [14, 165, 233],   // #0EA5E9
    [15, 122, 82],    // #0F7A52
    [217, 119, 6],    // #D97706
    [220, 38, 38],    // #DC2626
  ];

  function clampByte(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v | 0;
  }

  /**
   * Build a 256-color adaptive palette using Heckbert Median-Cut (1982)
   * on a 5-bit RGB histogram (32x32x32 bins) while preserving 8 HUD/path colors.
   */
  function buildMedianCutPalette(frames, width, height) {
    const hist = new Uint32Array(32768);
    const frameStride = frames.length > 12 ? 2 : 1;
    const pixelCount = width * height;

    for (let f = 0; f < frames.length; f += 1) {
      const rgba = frames[f].rgba;
      for (let i = 0; i < pixelCount; i += frameStride) {
        const p = i << 2;
        const r5 = rgba[p] >> 3;
        const g5 = rgba[p + 1] >> 3;
        const b5 = rgba[p + 2] >> 3;
        hist[(r5 << 10) | (g5 << 5) | b5] += 1;
      }
    }

    const bins = [];
    for (let idx = 0; idx < 32768; idx += 1) {
      const count = hist[idx];
      if (count > 0) {
        bins.push({
          r: (idx >> 10) & 31,
          g: (idx >> 5) & 31,
          b: idx & 31,
          count,
        });
      }
    }

    function makeBox(list) {
      let rMin = 31; let rMax = 0;
      let gMin = 31; let gMax = 0;
      let bMin = 31; let bMax = 0;
      let total = 0;
      for (let i = 0; i < list.length; i += 1) {
        const c = list[i];
        if (c.r < rMin) rMin = c.r;
        if (c.r > rMax) rMax = c.r;
        if (c.g < gMin) gMin = c.g;
        if (c.g > gMax) gMax = c.g;
        if (c.b < bMin) bMin = c.b;
        if (c.b > bMax) bMax = c.b;
        total += c.count;
      }
      const rSpan = rMax - rMin;
      const gSpan = gMax - gMin;
      const bSpan = bMax - bMin;
      const maxSpan = Math.max(rSpan, gSpan, bSpan);
      return { list, rSpan, gSpan, bSpan, maxSpan, total };
    }

    const maxAdaptive = 256 - RESERVED_COLORS.length;
    const boxes = bins.length > 0 ? [makeBox(bins)] : [];

    while (boxes.length < maxAdaptive) {
      let bestIdx = -1;
      let bestScore = 0;
      for (let i = 0; i < boxes.length; i += 1) {
        const box = boxes[i];
        if (box.list.length > 1 && box.maxSpan > 0) {
          const score = box.maxSpan * Math.sqrt(box.total);
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
      }
      if (bestIdx === -1) break;

      const target = boxes.splice(bestIdx, 1)[0];
      const ch = target.rSpan >= target.gSpan && target.rSpan >= target.bSpan
        ? 'r'
        : target.gSpan >= target.bSpan
          ? 'g'
          : 'b';
      target.list.sort((a, b) => a[ch] - b[ch]);

      let half = target.total * 0.5;
      let acc = 0;
      let split = 1;
      for (let i = 0; i < target.list.length - 1; i += 1) {
        acc += target.list[i].count;
        if (acc >= half) {
          split = i + 1;
          break;
        }
      }

      const left = target.list.slice(0, split);
      const right = target.list.slice(split);
      if (left.length > 0) boxes.push(makeBox(left));
      if (right.length > 0) boxes.push(makeBox(right));
    }

    const palette = new Uint8Array(256 * 3);
    let colorCount = 0;

    for (let i = 0; i < RESERVED_COLORS.length; i += 1) {
      palette[colorCount * 3] = RESERVED_COLORS[i][0];
      palette[colorCount * 3 + 1] = RESERVED_COLORS[i][1];
      palette[colorCount * 3 + 2] = RESERVED_COLORS[i][2];
      colorCount += 1;
    }

    for (let i = 0; i < boxes.length && colorCount < 256; i += 1) {
      const list = boxes[i].list;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let total = 0;
      for (let j = 0; j < list.length; j += 1) {
        const c = list[j];
        sumR += ((c.r << 3) | (c.r >> 2)) * c.count;
        sumG += ((c.g << 3) | (c.g >> 2)) * c.count;
        sumB += ((c.b << 3) | (c.b >> 2)) * c.count;
        total += c.count;
      }
      if (total > 0) {
        palette[colorCount * 3] = Math.round(sumR / total);
        palette[colorCount * 3 + 1] = Math.round(sumG / total);
        palette[colorCount * 3 + 2] = Math.round(sumB / total);
        colorCount += 1;
      }
    }

    // Fill any unused trailing slots with neutral grayscale
    while (colorCount < 256) {
      const v = Math.round(((colorCount - RESERVED_COLORS.length) / Math.max(1, maxAdaptive - 1)) * 255);
      palette[colorCount * 3] = v;
      palette[colorCount * 3 + 1] = v;
      palette[colorCount * 3 + 2] = v;
      colorCount += 1;
    }

    return palette;
  }

  function createPaletteMapper(palette) {
    const lut = new Int16Array(32768);
    lut.fill(-1);

    function nearestIndex5(r5, g5, b5) {
      const key = (r5 << 10) | (g5 << 5) | b5;
      const cached = lut[key];
      if (cached !== -1) return cached;

      const r = (r5 << 3) | (r5 >> 2);
      const g = (g5 << 3) | (g5 >> 2);
      const b = (b5 << 3) | (b5 >> 2);

      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < 256; i += 1) {
        const dr = r - palette[i * 3];
        const dg = g - palette[i * 3 + 1];
        const db = b - palette[i * 3 + 2];
        // Perceptual luma-weighted distance
        const d = dr * dr * 2 + dg * dg * 4 + db * db * 1;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
          if (d === 0) break;
        }
      }
      lut[key] = bestIdx;
      return bestIdx;
    }

    function quantizeFrame(rgba, width, height, dither = true) {
      const n = width * height;
      const out = new Uint8Array(n);

      if (!dither) {
        for (let i = 0, p = 0; i < n; i += 1, p += 4) {
          out[i] = nearestIndex5(rgba[p] >> 3, rgba[p + 1] >> 3, rgba[p + 2] >> 3);
        }
        return out;
      }

      // 2-row Floyd-Steinberg error buffers (current row + next row, 3 channels each)
      let errCurr = new Float32Array((width + 2) * 3);
      let errNext = new Float32Array((width + 2) * 3);

      for (let y = 0; y < height; y += 1) {
        errNext.fill(0);
        const rowOffset = y * width;
        for (let x = 0; x < width; x += 1) {
          const i = rowOffset + x;
          const p = i << 2;
          const eb = (x + 1) * 3;

          const origR = rgba[p];
          const origG = rgba[p + 1];
          const origB = rgba[p + 2];

          const r = clampByte(origR + errCurr[eb]);
          const g = clampByte(origG + errCurr[eb + 1]);
          const b = clampByte(origB + errCurr[eb + 2]);

          const idx = nearestIndex5(r >> 3, g >> 3, b >> 3);
          out[i] = idx;

          const pr = palette[idx * 3];
          const pg = palette[idx * 3 + 1];
          const pb = palette[idx * 3 + 2];

          // Skip error diffusion on exact/near-exact HUD & line pixels so text stays crisp
          if (Math.abs(origR - pr) <= 12 && Math.abs(origG - pg) <= 12 && Math.abs(origB - pb) <= 12) {
            continue;
          }

          const er = r - pr;
          const eg = g - pg;
          const ebDiff = b - pb;

          // Right (7/16)
          const rOff = (x + 2) * 3;
          errCurr[rOff] += er * 0.4375;
          errCurr[rOff + 1] += eg * 0.4375;
          errCurr[rOff + 2] += ebDiff * 0.4375;

          // Bottom-left (3/16)
          const blOff = x * 3;
          errNext[blOff] += er * 0.1875;
          errNext[blOff + 1] += eg * 0.1875;
          errNext[blOff + 2] += ebDiff * 0.1875;

          // Bottom (5/16)
          errNext[eb] += er * 0.3125;
          errNext[eb + 1] += eg * 0.3125;
          errNext[eb + 2] += ebDiff * 0.3125;

          // Bottom-right (1/16)
          errNext[rOff] += er * 0.0625;
          errNext[rOff + 1] += eg * 0.0625;
          errNext[rOff + 2] += ebDiff * 0.0625;
        }
        const tmp = errCurr;
        errCurr = errNext;
        errNext = tmp;
      }

      return out;
    }

    return { quantizeFrame };
  }

  function lzwEncode(indices, minCodeSize) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    const MAX_CODE = 4096;

    const TABLE_SIZE = 8192;
    const keys = new Int32Array(TABLE_SIZE);
    const vals = new Int16Array(TABLE_SIZE);
    keys.fill(-1);

    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;
    let maxCodeForSize = 1 << codeSize;

    const subBlocks = [];
    const curBlock = new Uint8Array(256);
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
    subBlocks.push(0);
    return new Uint8Array(subBlocks);
  }

  function pushUint16LE(out, v) {
    out.push(v & 0xff, (v >> 8) & 0xff);
  }

  /**
   * Encode frames into a GIF89a Uint8Array using Median-Cut + Floyd-Steinberg dithering.
   */
  function encodeGif(frames, width, height, opts = {}) {
    if (!Array.isArray(frames) || frames.length === 0) {
      throw new Error('encodeGif requires at least one frame');
    }
    const loopCount = opts.loop ?? 0;
    const defaultDelayMs = opts.defaultDelayMs ?? 120;
    const dither = opts.dither !== false;

    const palette = buildMedianCutPalette(frames, width, height);
    const mapper = createPaletteMapper(palette);
    const out = [];

    // Header: GIF89a
    out.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);

    // Logical Screen Descriptor
    pushUint16LE(out, width);
    pushUint16LE(out, height);
    out.push(0xf7, 0x00, 0x00);

    // Global Color Table (256 * 3 bytes)
    for (let i = 0; i < palette.length; i += 1) {
      out.push(palette[i]);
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
      out.push(0x21, 0xf9, 0x04, 0x04);
      pushUint16LE(out, delayCs);
      out.push(0x00, 0x00);

      // Image Descriptor
      out.push(0x2c);
      pushUint16LE(out, 0);
      pushUint16LE(out, 0);
      pushUint16LE(out, width);
      pushUint16LE(out, height);
      out.push(0x00);

      // Image Data
      out.push(minCodeSize);
      const indices = mapper.quantizeFrame(frame.rgba, width, height, dither);
      const lzw = lzwEncode(indices, minCodeSize);
      for (let i = 0; i < lzw.length; i += 1) {
        out.push(lzw[i]);
      }
    }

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
