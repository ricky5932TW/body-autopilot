(() => {
  'use strict';

  const DEFAULT_OPTS = {
    width: 380,
    height: 250,
    patchSize: 21,
    lkWinSize: 15,
    fbMaxErr: 1.5,
    znccLockMin: 0.55,
    znccReacqMin: 0.72,
    maxLostFrames: 15,
    oneEuroMinCutoff: 3.0,
    oneEuroBeta: 0.06,
    oneEuroDCutoff: 1.0,
    kalmanQ: 1000000,
  };

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function median(arr, len) {
    if (len <= 0) return 0;
    const copy = arr.slice(0, len).sort((a, b) => a - b);
    const mid = len >> 1;
    return len & 1 ? copy[mid] : 0.5 * (copy[mid - 1] + copy[mid]);
  }

  function rgbaToGray(rgba, outGray, pixelCount) {
    for (let i = 0, j = 0; i < pixelCount; i += 1, j += 4) {
      outGray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    }
  }

  // ---------- Pure-JS 3-Level Gaussian Pyramid & Bouguet PyrLK Fallback ----------
  function downsample2x(src, sw, sh, dst) {
    const dw = sw >> 1;
    const dh = sh >> 1;
    for (let y = 0; y < dh; y += 1) {
      const sy = y << 1;
      const sy1 = sy + 1 < sh ? sy + 1 : sy;
      const row0 = sy * sw;
      const row1 = sy1 * sw;
      const drow = y * dw;
      for (let x = 0; x < dw; x += 1) {
        const sx = x << 1;
        const sx1 = sx + 1 < sw ? sx + 1 : sx;
        dst[drow + x] = (src[row0 + sx] + src[row0 + sx1] + src[row1 + sx] + src[row1 + sx1] + 2) >> 2;
      }
    }
  }

  function sampleBilinear(img, w, h, x, y) {
    const cx = clamp(x, 0, w - 1.001);
    const cy = clamp(y, 0, h - 1.001);
    const x0 = cx | 0;
    const y0 = cy | 0;
    const fx = cx - x0;
    const fy = cy - y0;
    const idx = y0 * w + x0;
    const i00 = img[idx];
    const i10 = img[idx + 1];
    const i01 = img[idx + w];
    const i11 = img[idx + w + 1];
    return (i00 * (1 - fx) + i10 * fx) * (1 - fy) + (i01 * (1 - fx) + i11 * fx) * fy;
  }

  function trackPyrLkFallback(prevLevels, currLevels, widths, heights, prevPts, currPts, count, winSize, maxIter, eps, minEigen, statusOut) {
    const halfWin = winSize >> 1;
    const numLevels = prevLevels.length;

    for (let i = 0; i < count; i += 1) {
      const px0 = prevPts[i * 2];
      const py0 = prevPts[i * 2 + 1];
      let gx = 0;
      let gy = 0;
      let valid = true;

      for (let lvl = numLevels - 1; lvl >= 0; lvl -= 1) {
        const scale = 1 / (1 << lvl);
        const w = widths[lvl];
        const h = heights[lvl];
        const prevImg = prevLevels[lvl];
        const currImg = currLevels[lvl];
        const lx = px0 * scale;
        const ly = py0 * scale;

        if (lx < 1 || lx > w - 2 || ly < 1 || ly > h - 2) {
          valid = false;
          break;
        }

        // Compute spatial gradients & structure tensor on prevImg window
        let gxx = 0;
        let gxy = 0;
        let gyy = 0;
        const winR = Math.max(3, halfWin >> (lvl > 0 ? 1 : 0));
        const patchLen = (2 * winR + 1) * (2 * winR + 1);
        const ixArr = new Float32Array(patchLen);
        const iyArr = new Float32Array(patchLen);
        const iPrevArr = new Float32Array(patchLen);

        let k = 0;
        for (let dy = -winR; dy <= winR; dy += 1) {
          for (let dx = -winR; dx <= winR; dx += 1) {
            const sx = lx + dx;
            const sy = ly + dy;
            const ip = sampleBilinear(prevImg, w, h, sx, sy);
            const ix = 0.5 * (sampleBilinear(prevImg, w, h, sx + 1, sy) - sampleBilinear(prevImg, w, h, sx - 1, sy));
            const iy = 0.5 * (sampleBilinear(prevImg, w, h, sx, sy + 1) - sampleBilinear(prevImg, w, h, sx, sy - 1));
            iPrevArr[k] = ip;
            ixArr[k] = ix;
            iyArr[k] = iy;
            gxx += ix * ix;
            gxy += ix * iy;
            gyy += iy * iy;
            k += 1;
          }
        }

        const trace = gxx + gyy;
        const det = gxx * gyy - gxy * gxy;
        const disc = Math.sqrt(Math.max(0, trace * trace - 4 * det));
        const eigMin = 0.5 * (trace - disc);
        if (det < 1e-4 || eigMin < minEigen * patchLen * 255 * 255 * 0.01) {
          // Low-texture region check (allow gentle fallback unless completely flat)
          if (det < 1e-6) {
            valid = false;
            break;
          }
        }

        const invDet = 1 / det;
        let vx = 0;
        let vy = 0;

        for (let it = 0; it < maxIter; it += 1) {
          let bx = 0;
          let by = 0;
          let idx = 0;
          for (let dy = -winR; dy <= winR; dy += 1) {
            for (let dx = -winR; dx <= winR; dx += 1) {
              const cx = lx + gx + vx + dx;
              const cy = ly + gy + vy + dy;
              const diff = iPrevArr[idx] - sampleBilinear(currImg, w, h, cx, cy);
              bx += diff * ixArr[idx];
              by += diff * iyArr[idx];
              idx += 1;
            }
          }
          const dvx = (gyy * bx - gxy * by) * invDet;
          const dvy = (-gxy * bx + gxx * by) * invDet;
          vx += dvx;
          vy += dvy;
          if (dvx * dvx + dvy * dvy < eps * eps) break;
          if (Math.abs(vx) > winR * 2 || Math.abs(vy) > winR * 2) break;
        }

        if (lvl > 0) {
          gx = 2 * (gx + vx);
          gy = 2 * (gy + vy);
        } else {
          gx += vx;
          gy += vy;
        }
      }

      const fx = px0 + gx;
      const fy = py0 + gy;
      const w0 = widths[0];
      const h0 = heights[0];
      if (!valid || !Number.isFinite(fx) || !Number.isFinite(fy) || fx < 0 || fx >= w0 || fy < 0 || fy >= h0) {
        statusOut[i] = 0;
        currPts[i * 2] = px0;
        currPts[i * 2 + 1] = py0;
      } else {
        statusOut[i] = 1;
        currPts[i * 2] = fx;
        currPts[i * 2 + 1] = fy;
      }
    }
  }

  // ---------- 1D One-Euro Filter ----------
  class OneEuroAxis {
    constructor(minCutoff, beta, dCutoff) {
      this.minCutoff = minCutoff;
      this.beta = beta;
      this.dCutoff = dCutoff;
      this.initialized = false;
      this.xPrev = 0;
      this.dxPrev = 0;
    }

    reset(val = 0) {
      this.initialized = true;
      this.xPrev = val;
      this.dxPrev = 0;
    }

    alpha(cutoff, dt) {
      const r = 2 * Math.PI * cutoff * dt;
      return r / (r + 1);
    }

    filter(x, dt) {
      if (!this.initialized) {
        this.reset(x);
        return x;
      }
      const ad = this.alpha(this.dCutoff, dt);
      const dx = (x - this.xPrev) / dt;
      const dxHat = ad * dx + (1 - ad) * this.dxPrev;
      const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
      const a = this.alpha(cutoff, dt);
      const xHat = a * x + (1 - a) * this.xPrev;
      this.xPrev = xHat;
      this.dxPrev = dxHat;
      return xHat;
    }
  }

  class BarPathTracker {
    constructor(opts = {}) {
      this.opts = { ...DEFAULT_OPTS, ...opts };
      this.w = this.opts.width;
      this.h = this.opts.height;
      this.patchSize = this.opts.patchSize | 1;
      this.halfPatch = this.patchSize >> 1;
      this.gridN = 9;

      const hasJsfeat = typeof window !== 'undefined'
        && window.jsfeat
        && window.jsfeat.optical_flow_lk
        && window.jsfeat.pyramid_t
        && window.jsfeat.imgproc;

      this.backend = hasJsfeat ? 'jsfeat' : 'fallback-pyrlk';

      // Pre-allocated buffers
      this.grayBuf = new Uint8Array(this.w * this.h);
      if (hasJsfeat) {
        this.jsfeat = window.jsfeat;
        this.prevPyr = new this.jsfeat.pyramid_t(3);
        this.currPyr = new this.jsfeat.pyramid_t(3);
        this.prevPyr.allocate(this.w, this.h, this.jsfeat.U8_t | this.jsfeat.C1_t);
        this.currPyr.allocate(this.w, this.h, this.jsfeat.U8_t | this.jsfeat.C1_t);
      } else {
        this.widths = [this.w, this.w >> 1, this.w >> 2];
        this.heights = [this.h, this.h >> 1, this.h >> 2];
        this.prevLevels = this.widths.map((lw, i) => new Uint8Array(lw * this.heights[i]));
        this.currLevels = this.widths.map((lw, i) => new Uint8Array(lw * this.heights[i]));
      }

      this.prevPts = new Float32Array(this.gridN * 2);
      this.currPts = new Float32Array(this.gridN * 2);
      this.backPts = new Float32Array(this.gridN * 2);
      this.fwdStatus = new Uint8Array(this.gridN);
      this.bwdStatus = new Uint8Array(this.gridN);
      this.dxScratch = new Float32Array(this.gridN);
      this.dyScratch = new Float32Array(this.gridN);

      this.template = new Float32Array(this.patchSize * this.patchSize);
      this.templateMean = 0;
      this.templateNorm = 0;

      // 2D Constant-Velocity Kalman state: [x, y, vx, vy] & 4x4 covariance P
      this.xk = new Float64Array(4);
      this.P = new Float64Array(16);

      this.euroX = new OneEuroAxis(this.opts.oneEuroMinCutoff, this.opts.oneEuroBeta, this.opts.oneEuroDCutoff);
      this.euroY = new OneEuroAxis(this.opts.oneEuroMinCutoff, this.opts.oneEuroBeta, this.opts.oneEuroDCutoff);

      this.reset();
    }

    reset() {
      this.status = 'idle';
      this.x = 0;
      this.y = 0;
      this.rawX = 0;
      this.rawY = 0;
      this.vx = 0;
      this.vy = 0;
      this.confidence = 0;
      this.zncc = 0;
      this.inlierCount = 0;
      this.lostFrames = 0;
      this.prevMs = 0;
      this.euroX.initialized = false;
      this.euroY.initialized = false;
    }

    getState() {
      return {
        status: this.status,
        x: this.x,
        y: this.y,
        rawX: this.rawX,
        rawY: this.rawY,
        vx: this.vx,
        vy: this.vy,
        confidence: this.confidence,
        zncc: this.zncc,
        inlierCount: this.inlierCount,
        lostFrames: this.lostFrames,
        backend: this.backend,
      };
    }

    buildPyramidInto(imageData, isPrev) {
      const rgba = imageData.data;
      const w = this.w;
      const h = this.h;
      if (this.backend === 'jsfeat') {
        const pyr = isPrev ? this.prevPyr : this.currPyr;
        this.jsfeat.imgproc.grayscale(rgba, w, h, pyr.data[0]);
        pyr.build(pyr.data[0], true);
      } else {
        const levels = isPrev ? this.prevLevels : this.currLevels;
        rgbaToGray(rgba, levels[0], w * h);
        downsample2x(levels[0], this.widths[0], this.heights[0], levels[1]);
        downsample2x(levels[1], this.widths[1], this.heights[1], levels[2]);
      }
    }

    swapPyramids() {
      if (this.backend === 'jsfeat') {
        const tmp = this.prevPyr;
        this.prevPyr = this.currPyr;
        this.currPyr = tmp;
      } else {
        const tmp = this.prevLevels;
        this.prevLevels = this.currLevels;
        this.currLevels = tmp;
      }
    }

    getCurrGray() {
      return this.backend === 'jsfeat' ? this.currPyr.data[0].data : this.currLevels[0];
    }

    getPrevGray() {
      return this.backend === 'jsfeat' ? this.prevPyr.data[0].data : this.prevLevels[0];
    }

    seedGrid(cx, cy) {
      const margin = this.halfPatch + 2;
      const clampedX = clamp(cx, margin, this.w - 1 - margin);
      const clampedY = clamp(cy, margin, this.h - 1 - margin);
      const spacing = 5;
      let idx = 0;
      for (let gy = -1; gy <= 1; gy += 1) {
        for (let gx = -1; gx <= 1; gx += 1) {
          this.prevPts[idx * 2] = clamp(clampedX + gx * spacing, 2, this.w - 3);
          this.prevPts[idx * 2 + 1] = clamp(clampedY + gy * spacing, 2, this.h - 3);
          idx += 1;
        }
      }
    }

    extractTemplate(gray, cx, cy) {
      const hw = this.halfPatch;
      const ps = this.patchSize;
      const icx = Math.round(clamp(cx, hw, this.w - 1 - hw));
      const icy = Math.round(clamp(cy, hw, this.h - 1 - hw));

      let sum = 0;
      let k = 0;
      for (let dy = -hw; dy <= hw; dy += 1) {
        const rowOffset = (icy + dy) * this.w;
        for (let dx = -hw; dx <= hw; dx += 1) {
          const v = gray[rowOffset + icx + dx];
          this.template[k] = v;
          sum += v;
          k += 1;
        }
      }
      const mean = sum / (ps * ps);
      let sqSum = 0;
      for (let i = 0; i < ps * ps; i += 1) {
        const d = this.template[i] - mean;
        sqSum += d * d;
      }
      this.templateMean = mean;
      this.templateNorm = Math.sqrt(sqSum);
    }

    adaptTemplate(gray, cx, cy) {
      const hw = this.halfPatch;
      const ps = this.patchSize;
      const icx = Math.round(clamp(cx, hw, this.w - 1 - hw));
      const icy = Math.round(clamp(cy, hw, this.h - 1 - hw));

      let sum = 0;
      let k = 0;
      for (let dy = -hw; dy <= hw; dy += 1) {
        const rowOffset = (icy + dy) * this.w;
        for (let dx = -hw; dx <= hw; dx += 1) {
          const v = 0.95 * this.template[k] + 0.05 * gray[rowOffset + icx + dx];
          this.template[k] = v;
          sum += v;
          k += 1;
        }
      }
      const mean = sum / (ps * ps);
      let sqSum = 0;
      for (let i = 0; i < ps * ps; i += 1) {
        const d = this.template[i] - mean;
        sqSum += d * d;
      }
      this.templateMean = mean;
      this.templateNorm = Math.sqrt(sqSum);
    }

    computeZncc(gray, cx, cy) {
      const hw = this.halfPatch;
      const ps = this.patchSize;
      const icx = Math.round(cx);
      const icy = Math.round(cy);
      if (icx < hw || icx >= this.w - hw || icy < hw || icy >= this.h - hw) return -1;
      if (this.templateNorm < 1e-3) return 0;

      const n = ps * ps;
      let sumW = 0;
      let k = 0;
      for (let dy = -hw; dy <= hw; dy += 1) {
        const rowOffset = (icy + dy) * this.w;
        for (let dx = -hw; dx <= hw; dx += 1) {
          sumW += gray[rowOffset + icx + dx];
          k += 1;
        }
      }
      const meanW = sumW / n;

      let cross = 0;
      let normW2 = 0;
      k = 0;
      for (let dy = -hw; dy <= hw; dy += 1) {
        const rowOffset = (icy + dy) * this.w;
        for (let dx = -hw; dx <= hw; dx += 1) {
          const dw = gray[rowOffset + icx + dx] - meanW;
          const dt = this.template[k] - this.templateMean;
          cross += dt * dw;
          normW2 += dw * dw;
          k += 1;
        }
      }
      const denom = this.templateNorm * Math.sqrt(normW2) + 1e-6;
      return cross / denom;
    }

    reacquireZncc(gray, predX, predY, radius) {
      const hw = this.halfPatch;
      const minX = Math.max(hw, Math.floor(predX - radius));
      const maxX = Math.min(this.w - 1 - hw, Math.ceil(predX + radius));
      const minY = Math.max(hw, Math.floor(predY - radius));
      const maxY = Math.min(this.h - 1 - hw, Math.ceil(predY + radius));

      let bestScore = -1;
      let bestX = predX;
      let bestY = predY;

      // Coarse pass (stride 4)
      for (let y = minY; y <= maxY; y += 4) {
        for (let x = minX; x <= maxX; x += 4) {
          const s = this.computeZncc(gray, x, y);
          if (s > bestScore) {
            bestScore = s;
            bestX = x;
            bestY = y;
          }
        }
      }

      // Fine pass (stride 1 around best coarse hit)
      const fMinX = Math.max(hw, bestX - 4);
      const fMaxX = Math.min(this.w - 1 - hw, bestX + 4);
      const fMinY = Math.max(hw, bestY - 4);
      const fMaxY = Math.min(this.h - 1 - hw, bestY + 4);
      for (let y = fMinY; y <= fMaxY; y += 1) {
        for (let x = fMinX; x <= fMaxX; x += 1) {
          const s = this.computeZncc(gray, x, y);
          if (s > bestScore) {
            bestScore = s;
            bestX = x;
            bestY = y;
          }
        }
      }

      return { score: bestScore, x: bestX, y: bestY };
    }

    runLkPair() {
      const win = this.opts.lkWinSize;
      if (this.backend === 'jsfeat') {
        this.jsfeat.optical_flow_lk.track(
          this.prevPyr, this.currPyr,
          this.prevPts, this.currPts,
          this.gridN, win, 20, this.fwdStatus, 0.01, 0.001
        );
        this.jsfeat.optical_flow_lk.track(
          this.currPyr, this.prevPyr,
          this.currPts, this.backPts,
          this.gridN, win, 20, this.bwdStatus, 0.01, 0.001
        );
      } else {
        trackPyrLkFallback(
          this.prevLevels, this.currLevels, this.widths, this.heights,
          this.prevPts, this.currPts, this.gridN, win, 20, 0.01, 0.001, this.fwdStatus
        );
        trackPyrLkFallback(
          this.currLevels, this.prevLevels, this.widths, this.heights,
          this.currPts, this.backPts, this.gridN, win, 20, 0.01, 0.001, this.bwdStatus
        );
      }
    }

    kalmanInit(x0, y0) {
      this.xk[0] = x0;
      this.xk[1] = y0;
      this.xk[2] = 0;
      this.xk[3] = 0;
      this.P.fill(0);
      this.P[0] = 4;
      this.P[5] = 4;
      this.P[10] = 25;
      this.P[15] = 25;
    }

    kalmanPredict(dt) {
      const x = this.xk[0];
      const y = this.xk[1];
      const vx = this.xk[2];
      const vy = this.xk[3];
      this.xk[0] = x + vx * dt;
      this.xk[1] = y + vy * dt;

      // P = F * P * F^T + Q
      const P = this.P;
      const p00 = P[0], p01 = P[1], p02 = P[2], p03 = P[3];
      const p10 = P[4], p11 = P[5], p12 = P[6], p13 = P[7];
      const p20 = P[8], p21 = P[9], p22 = P[10], p23 = P[11];
      const p30 = P[12], p31 = P[13], p32 = P[14], p33 = P[15];

      const dt2 = dt * dt;
      const dt3 = dt2 * dt * 0.5;
      const dt4 = dt2 * dt2 * 0.25;
      const q = this.opts.kalmanQ;

      P[0] = p00 + dt * (p20 + p02) + dt2 * p22 + q * dt4;
      P[1] = p01 + dt * (p21 + p03) + dt2 * p23;
      P[2] = p02 + dt * p22 + q * dt3;
      P[3] = p03 + dt * p23;

      P[4] = p10 + dt * (p30 + p12) + dt2 * p32;
      P[5] = p11 + dt * (p31 + p13) + dt2 * p33 + q * dt4;
      P[6] = p12 + dt * p32;
      P[7] = p13 + dt * p33 + q * dt3;

      P[8] = p20 + dt * p22 + q * dt3;
      P[9] = p21 + dt * p23;
      P[10] = p22 + q * dt2;
      P[11] = p23;

      P[12] = p30 + dt * p32;
      P[13] = p31 + dt * p33 + q * dt3;
      P[14] = p32;
      P[15] = p33 + q * dt2;
    }

    kalmanMahalanobisSq(zx, zy, rMeas) {
      const ix = zx - this.xk[0];
      const iy = zy - this.xk[1];
      const s00 = this.P[0] + rMeas;
      const s01 = this.P[1];
      const s11 = this.P[5] + rMeas;
      const det = s00 * s11 - s01 * s01;
      if (det <= 1e-9) return 0;
      return (s11 * ix * ix - 2 * s01 * ix * iy + s00 * iy * iy) / det;
    }

    kalmanUpdate(zx, zy, rMeas) {
      const P = this.P;
      const s00 = P[0] + rMeas;
      const s01 = P[1];
      const s10 = P[4];
      const s11 = P[5] + rMeas;
      const det = s00 * s11 - s01 * s10;
      if (Math.abs(det) < 1e-9) return;
      const invDet = 1 / det;
      const is00 = s11 * invDet;
      const is01 = -s01 * invDet;
      const is10 = -s10 * invDet;
      const is11 = s00 * invDet;

      // K = P * H^T * S^-1 (4x2)
      const k00 = P[0] * is00 + P[1] * is10;
      const k01 = P[0] * is01 + P[1] * is11;
      const k10 = P[4] * is00 + P[5] * is10;
      const k11 = P[4] * is01 + P[5] * is11;
      const k20 = P[8] * is00 + P[9] * is10;
      const k21 = P[8] * is01 + P[9] * is11;
      const k30 = P[12] * is00 + P[13] * is10;
      const k31 = P[12] * is01 + P[13] * is11;

      const ix = zx - this.xk[0];
      const iy = zy - this.xk[1];

      this.xk[0] += k00 * ix + k01 * iy;
      this.xk[1] += k10 * ix + k11 * iy;
      this.xk[2] += k20 * ix + k21 * iy;
      this.xk[3] += k30 * ix + k31 * iy;

      // P = (I - K * H) * P
      const p00 = P[0], p01 = P[1], p02 = P[2], p03 = P[3];
      const p10 = P[4], p11 = P[5], p12 = P[6], p13 = P[7];
      const rows = [
        [1 - k00, -k01, 0, 0],
        [-k10, 1 - k11, 0, 0],
        [-k20, -k21, 1, 0],
        [-k30, -k31, 0, 1],
      ];
      const pCopy = P.slice();
      for (let r = 0; r < 4; r += 1) {
        const a0 = rows[r][0], a1 = rows[r][1], a2 = rows[r][2], a3 = rows[r][3];
        for (let c = 0; c < 4; c += 1) {
          P[r * 4 + c] = a0 * pCopy[c] + a1 * pCopy[4 + c] + a2 * pCopy[8 + c] + a3 * pCopy[12 + c];
        }
      }
    }

    init(imageData, x0, y0, timestampMs = (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
      const cx = clamp(x0, 0, this.w - 1);
      const cy = clamp(y0, 0, this.h - 1);

      this.buildPyramidInto(imageData, true);
      this.seedGrid(cx, cy);
      this.extractTemplate(this.getPrevGray(), cx, cy);
      this.kalmanInit(cx, cy);

      this.euroX.reset(cx);
      this.euroY.reset(cy);

      this.status = 'tracking';
      this.x = cx;
      this.y = cy;
      this.rawX = cx;
      this.rawY = cy;
      this.vx = 0;
      this.vy = 0;
      this.confidence = 1;
      this.zncc = 1;
      this.inlierCount = this.gridN;
      this.lostFrames = 0;
      this.prevMs = timestampMs;

      return this.getState();
    }

    update(imageData, timestampMs = (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
      if (this.status === 'idle') return this.getState();

      const dt = clamp((timestampMs - this.prevMs) / 1000, 0.008, 0.1);
      this.prevMs = timestampMs;

      this.buildPyramidInto(imageData, false);
      this.kalmanPredict(dt);
      const predX = clamp(this.xk[0], 0, this.w - 1);
      const predY = clamp(this.xk[1], 0, this.h - 1);

      const currGray = this.getCurrGray();
      let locked = false;

      if (this.status === 'tracking') {
        this.runLkPair();

        let inliers = 0;
        const maxFb2 = this.opts.fbMaxErr * this.opts.fbMaxErr;
        for (let i = 0; i < this.gridN; i += 1) {
          if (this.fwdStatus[i] !== 1 || this.bwdStatus[i] !== 1) continue;
          const px = this.prevPts[i * 2];
          const py = this.prevPts[i * 2 + 1];
          const bx = this.backPts[i * 2];
          const by = this.backPts[i * 2 + 1];
          const fb2 = (px - bx) * (px - bx) + (py - by) * (py - by);
          if (fb2 <= maxFb2) {
            this.dxScratch[inliers] = this.currPts[i * 2] - px;
            this.dyScratch[inliers] = this.currPts[i * 2 + 1] - py;
            inliers += 1;
          }
        }

        this.inlierCount = inliers;

        if (inliers >= 3) {
          const medDx = median(this.dxScratch, inliers);
          const medDy = median(this.dyScratch, inliers);
          const zx = clamp(this.rawX + medDx, 0, this.w - 1);
          const zy = clamp(this.rawY + medDy, 0, this.h - 1);

          const rho = this.computeZncc(currGray, zx, zy);
          const conf = 0.5 * (inliers / this.gridN) + 0.5 * Math.max(0, rho);
          const rMeas = 1.5 / Math.max(conf, 0.2);
          const maha2 = this.kalmanMahalanobisSq(zx, zy, rMeas);

          this.zncc = rho;
          this.confidence = conf;

          if (rho >= this.opts.znccLockMin && maha2 <= 16.0) {
            locked = true;
            this.lostFrames = 0;
            this.rawX = zx;
            this.rawY = zy;
            this.kalmanUpdate(zx, zy, rMeas);

            if (inliers < 5) {
              this.seedGrid(this.xk[0], this.xk[1]);
            } else {
              for (let i = 0; i < this.gridN * 2; i += 1) {
                this.prevPts[i] = this.currPts[i];
              }
            }
            if (conf > 0.85) {
              this.adaptTemplate(currGray, zx, zy);
            }
          }
        }
      }

      if (!locked) {
        this.lostFrames += 1;
        this.inlierCount = 0;
        const searchR = Math.min(80, 24 + 4 * this.lostFrames);
        const reacq = this.reacquireZncc(currGray, predX, predY, searchR);
        this.zncc = reacq.score;

        if (reacq.score >= this.opts.znccReacqMin) {
          locked = true;
          this.lostFrames = 0;
          this.status = 'tracking';
          this.rawX = reacq.x;
          this.rawY = reacq.y;
          this.confidence = 0.5 + 0.5 * reacq.score;
          this.P[0] = Math.max(this.P[0], 16);
          this.P[5] = Math.max(this.P[5], 16);
          this.kalmanUpdate(reacq.x, reacq.y, 1.0);
          this.euroX.reset(this.xk[0]);
          this.euroY.reset(this.xk[1]);
          this.seedGrid(reacq.x, reacq.y);
        } else if (this.lostFrames <= this.opts.maxLostFrames) {
          this.status = 'coasting';
          this.confidence = Math.max(0, 0.4 * (1 - this.lostFrames / this.opts.maxLostFrames));
          this.rawX = predX;
          this.rawY = predY;
        } else {
          this.status = 'lost';
          this.confidence = 0;
        }
      } else {
        this.status = 'tracking';
      }

      this.xk[0] = clamp(this.xk[0], 0, this.w - 1);
      this.xk[1] = clamp(this.xk[1], 0, this.h - 1);
      this.vx = this.xk[2];
      this.vy = this.xk[3];

      if (this.status === 'tracking' || this.status === 'coasting') {
        this.x = clamp(this.euroX.filter(this.xk[0], dt), 0, this.w - 1);
        this.y = clamp(this.euroY.filter(this.xk[1], dt), 0, this.h - 1);
      }

      this.swapPyramids();
      return this.getState();
    }
  }

  if (typeof window !== 'undefined') {
    window.BarPathTracker = BarPathTracker;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BarPathTracker };
  }
})();
