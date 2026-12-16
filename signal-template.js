(() => {
  'use strict';

  const RESAMPLE_LEN = 64;
  const DTW_BAND = 6;
  const FS_TARGET = 50; // 50 Hz uniform resampling rate for IMU DSP

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length & 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  }

  function percentile(arr, p) {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = clamp((p / 100) * (sorted.length - 1), 0, sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(sorted.length - 1, lo + 1);
    const frac = idx - lo;
    return sorted[lo] * (1 - frac) + sorted[hi] * frac;
  }

  function mean(arr) {
    if (!arr.length) return 0;
    let s = 0;
    for (let i = 0; i < arr.length; i += 1) s += arr[i];
    return s / arr.length;
  }

  function stdDev(arr, m) {
    if (arr.length < 2) return 0;
    let s2 = 0;
    for (let i = 0; i < arr.length; i += 1) {
      const d = arr[i] - m;
      s2 += d * d;
    }
    return Math.sqrt(s2 / arr.length);
  }

  function zNormalize(arr) {
    const m = mean(arr);
    const sd = Math.max(0.1, stdDev(arr, m));
    return arr.map((v) => (v - m) / sd);
  }

  function resampleArray(values, outLen = RESAMPLE_LEN) {
    if (!values || values.length === 0) return new Array(outLen).fill(0);
    if (values.length === 1) return new Array(outLen).fill(values[0]);
    const out = new Array(outLen);
    const lastIdx = values.length - 1;
    for (let i = 0; i < outLen; i += 1) {
      const pos = (i / (outLen - 1)) * lastIdx;
      const idx0 = Math.floor(pos);
      const idx1 = Math.min(lastIdx, idx0 + 1);
      const frac = pos - idx0;
      out[i] = values[idx0] * (1 - frac) + values[idx1] * frac;
    }
    return out;
  }

  function resampleMultiChannel(channels, outLen = RESAMPLE_LEN) {
    return channels.map((ch) => resampleArray(ch, outLen));
  }

  // Banded DTW between two multi-channel resampled curves: A[ch][M], B[ch][M], optional sigma[ch][M]
  // Returns both normalized distance and warping path [[rIdx, tIdx], ...]
  function bandedDtwWithPath(curveA, curveB, sigmaBands = null, bandWidth = DTW_BAND) {
    const numCh = curveA.length;
    const M = curveA[0].length;
    const INF = 1e12;
    const cost = new Float64Array(M * M).fill(INF);
    const dir = new Uint8Array(M * M); // 1: up (i-1,j), 2: left (i,j-1), 3: diag (i-1,j-1)

    for (let i = 0; i < M; i += 1) {
      const jStart = Math.max(0, i - bandWidth);
      const jEnd = Math.min(M - 1, i + bandWidth);
      const rowOff = i * M;
      for (let j = jStart; j <= jEnd; j += 1) {
        let d2 = 0;
        for (let c = 0; c < numCh; c += 1) {
          const diff = curveA[c][i] - curveB[c][j];
          const sig = sigmaBands ? Math.max(0.22, sigmaBands[c][j]) : 0.45;
          d2 += (diff / sig) * (diff / sig);
        }
        const localCost = Math.sqrt(d2 / numCh);
        if (i === 0 && j === 0) {
          cost[0] = localCost;
          dir[0] = 0;
        } else {
          const a = i > 0 ? cost[(i - 1) * M + j] : INF;
          const b = j > 0 ? cost[rowOff + j - 1] : INF;
          const d = i > 0 && j > 0 ? cost[(i - 1) * M + j - 1] : INF;
          let bestPrev = d;
          let step = 3;
          if (a < bestPrev) { bestPrev = a; step = 1; }
          if (b < bestPrev) { bestPrev = b; step = 2; }
          cost[rowOff + j] = localCost + bestPrev;
          dir[rowOff + j] = step;
        }
      }
    }

    const path = [];
    let i = M - 1;
    let j = M - 1;
    while (i >= 0 && j >= 0) {
      path.push([i, j]);
      if (i === 0 && j === 0) break;
      const step = dir[i * M + j];
      if (step === 3) { i -= 1; j -= 1; }
      else if (step === 1) { i -= 1; }
      else if (step === 2) { j -= 1; }
      else break;
    }
    path.reverse();

    return {
      dist: cost[(M - 1) * M + (M - 1)] / M,
      path,
    };
  }

  function bandedDtwDistance(curveA, curveB, sigmaBands = null, bandWidth = DTW_BAND) {
    return bandedDtwWithPath(curveA, curveB, sigmaBands, bandWidth).dist;
  }

  // ---------- 1. Bar Path Signal Definition, Trimming & Segmentation ----------
  function smooth1D(arr, alpha = 0.35) {
    if (!arr.length) return [];
    const out = new Array(arr.length);
    out[0] = arr[0];
    for (let i = 1; i < arr.length; i += 1) {
      out[i] = alpha * arr[i] + (1 - alpha) * out[i - 1];
    }
    return out;
  }

  /**
   * Trim leading/trailing dead-time & setup/rerack outliers, then segment clean reps.
   * Each point: { x, y, t, vy?, ay?, aVert? }
   */
  function trimAndSegmentBarPath(points) {
    if (!Array.isArray(points) || points.length < 12) {
      return { trimmedPoints: [], reps: [], trimSummary: { totalPts: points?.length || 0, keptPts: 0, droppedEdgeReps: 0 } };
    }

    const rawY = points.map((p) => p.y);
    const ySmooth = smooth1D(rawY, 0.35);

    let yMin = Infinity;
    let yMax = -Infinity;
    for (let i = 0; i < ySmooth.length; i += 1) {
      if (ySmooth[i] < yMin) yMin = ySmooth[i];
      if (ySmooth[i] > yMax) yMax = ySmooth[i];
    }
    const totalSpan = yMax - yMin;
    if (totalSpan < 14) {
      return { trimmedPoints: [], reps: [], trimSummary: { totalPts: points.length, keptPts: 0, droppedEdgeReps: 0 } };
    }

    const promMin = Math.max(10, totalSpan * 0.22);
    const extrema = [];
    let lookingFor = 'bot';

    let initMin = ySmooth[0];
    let initMax = ySmooth[0];
    let initMinIdx = 0;
    let initMaxIdx = 0;
    for (let i = 1; i < ySmooth.length; i += 1) {
      if (ySmooth[i] < initMin) { initMin = ySmooth[i]; initMinIdx = i; }
      if (ySmooth[i] > initMax) { initMax = ySmooth[i]; initMaxIdx = i; }
      if (initMax - ySmooth[0] > promMin) {
        extrema.push({ idx: initMinIdx, type: 'top', val: initMin });
        lookingFor = 'bot';
        break;
      }
      if (ySmooth[0] - initMin > promMin) {
        extrema.push({ idx: initMaxIdx, type: 'bot', val: initMax });
        lookingFor = 'top';
        break;
      }
    }

    if (extrema.length === 0) {
      return { trimmedPoints: [], reps: [], trimSummary: { totalPts: points.length, keptPts: 0, droppedEdgeReps: 0 } };
    }

    let candIdx = extrema[0].idx;
    let candVal = extrema[0].val;
    for (let i = extrema[0].idx + 1; i < ySmooth.length; i += 1) {
      const v = ySmooth[i];
      if (lookingFor === 'bot') {
        if (v >= candVal) {
          candVal = v;
          candIdx = i;
        } else if (candVal - v >= promMin) {
          extrema.push({ idx: candIdx, type: 'bot', val: candVal });
          lookingFor = 'top';
          candVal = v;
          candIdx = i;
        }
      } else {
        if (v <= candVal) {
          candVal = v;
          candIdx = i;
        } else if (v - candVal >= promMin) {
          extrema.push({ idx: candIdx, type: 'top', val: candVal });
          lookingFor = 'bot';
          candVal = v;
          candIdx = i;
        }
      }
    }

    if (extrema.length > 0 && candIdx > extrema[extrema.length - 1].idx) {
      const lastExt = extrema[extrema.length - 1];
      if (Math.abs(candVal - lastExt.val) >= promMin) {
        extrema.push({ idx: candIdx, type: lookingFor, val: candVal });
      }
    }

    const rawReps = [];
    for (let k = 0; k + 2 < extrema.length; k += 2) {
      const eStart = extrema[k];
      const eMid = extrema[k + 1];
      const eEnd = extrema[k + 2];

      const spanA = Math.abs(eMid.val - eStart.val);
      const spanB = Math.abs(eEnd.val - eMid.val);
      const repRom = Math.max(spanA, spanB);
      const gateThresh = repRom * 0.06;

      let startIdx = eStart.idx;
      while (startIdx < eMid.idx && Math.abs(ySmooth[startIdx] - eStart.val) < gateThresh) {
        startIdx += 1;
      }
      startIdx = Math.max(eStart.idx, startIdx - 1);

      let endIdx = eEnd.idx;
      while (endIdx > eMid.idx && Math.abs(ySmooth[endIdx] - eEnd.val) < gateThresh) {
        endIdx -= 1;
      }
      endIdx = Math.min(eEnd.idx, endIdx + 1);

      const durSec = (points[endIdx].t - points[startIdx].t) / 1000;
      if (durSec >= 0.45 && durSec <= 12.0 && repRom >= 12) {
        rawReps.push({
          startIdx,
          midIdx: eMid.idx,
          endIdx,
          romPx: repRom,
          durSec,
          startType: eStart.type,
          slice: points.slice(startIdx, endIdx + 1),
        });
      }
    }

    if (rawReps.length === 0) {
      return { trimmedPoints: [], reps: [], trimSummary: { totalPts: points.length, keptPts: 0, droppedEdgeReps: 0 } };
    }

    let cleanReps = rawReps;
    let droppedEdgeReps = 0;
    if (rawReps.length >= 3) {
      const medRom = median(rawReps.map((r) => r.romPx));
      const medDur = median(rawReps.map((r) => r.durSec));
      const isOutlier = (r) => (
        r.romPx < medRom * 0.55
        || r.romPx > medRom * 1.75
        || r.durSec < medDur * 0.42
        || r.durSec > medDur * 2.4
      );
      if (cleanReps.length >= 3 && isOutlier(cleanReps[0])) {
        cleanReps = cleanReps.slice(1);
        droppedEdgeReps += 1;
      }
      if (cleanReps.length >= 3 && isOutlier(cleanReps[cleanReps.length - 1])) {
        cleanReps = cleanReps.slice(0, -1);
        droppedEdgeReps += 1;
      }
    }

    const trimmedPoints = cleanReps.flatMap((r) => r.slice);
    return {
      trimmedPoints,
      reps: cleanReps,
      trimSummary: {
        totalPts: points.length,
        keptPts: trimmedPoints.length,
        droppedEdgeReps,
      },
    };
  }

  function extractBarPathRepFeatures(rep) {
    const pts = rep.slice || rep;
    const n = pts.length;
    const meanX = mean(pts.map((p) => p.x));
    let minY = Infinity;
    let maxY = -Infinity;
    let maxDrift = 0;
    for (let i = 0; i < n; i += 1) {
      if (pts[i].y < minY) minY = pts[i].y;
      if (pts[i].y > maxY) maxY = pts[i].y;
      const d = Math.abs(pts[i].x - meanX);
      if (d > maxDrift) maxDrift = d;
    }
    const rom = Math.max(1, maxY - minY);
    const durSec = Math.max(0.2, (pts[n - 1].t - pts[0].t) / 1000);

    const yNorm = new Array(n);
    const dxNorm = new Array(n);
    const aNorm = new Array(n);
    for (let i = 0; i < n; i += 1) {
      yNorm[i] = (maxY - pts[i].y) / rom;
      dxNorm[i] = (pts[i].x - meanX) / rom;
      aNorm[i] = Number.isFinite(pts[i].aVert) ? pts[i].aVert : 0;
    }
    const maxAbsA = Math.max(1e-3, ...aNorm.map((v) => Math.abs(v)));
    const aScaled = aNorm.map((v) => v / maxAbsA);

    const resampled = resampleMultiChannel([yNorm, dxNorm, aScaled], RESAMPLE_LEN);
    const midRel = rep.midIdx !== undefined
      ? clamp((rep.midIdx - rep.startIdx) / Math.max(1, rep.endIdx - rep.startIdx), 0.15, 0.85)
      : 0.5;

    return {
      channels: resampled,
      durSec,
      romPx: rom,
      maxDriftPx: maxDrift,
      peakAccel: maxAbsA,
      splitRatio: midRel,
    };
  }

  function buildBarPathTemplate(reps) {
    if (!Array.isArray(reps) || reps.length === 0) return null;
    const feats = reps.map(extractBarPathRepFeatures);
    const numCh = 3;
    const mu = Array.from({ length: numCh }, () => new Array(RESAMPLE_LEN).fill(0));
    const sigma = Array.from({ length: numCh }, () => new Array(RESAMPLE_LEN).fill(0.22));

    for (let c = 0; c < numCh; c += 1) {
      for (let i = 0; i < RESAMPLE_LEN; i += 1) {
        const vals = feats.map((f) => f.channels[c][i]);
        const m = mean(vals);
        mu[c][i] = Number(m.toFixed(4));
        if (vals.length >= 2) {
          const v = vals.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (vals.length - 1);
          sigma[c][i] = Number(clamp(Math.sqrt(v), 0.14, 0.65).toFixed(4));
        } else {
          sigma[c][i] = c === 1 ? 0.16 : 0.24;
        }
      }
    }

    return {
      kind: 'barpath',
      repCount: feats.length,
      createdAt: new Date().toISOString(),
      mu,
      sigma,
      meanDurSec: Number(mean(feats.map((f) => f.durSec)).toFixed(2)),
      meanRomPx: Number(mean(feats.map((f) => f.romPx)).toFixed(1)),
      meanDriftPx: Number(mean(feats.map((f) => f.maxDriftPx)).toFixed(1)),
      meanPeakAccel: Number(mean(feats.map((f) => f.peakAccel)).toFixed(1)),
      meanSplitRatio: Number(mean(feats.map((f) => f.splitRatio)).toFixed(2)),
    };
  }

  function scoreBarPathRep(rep, template) {
    if (!template || !template.mu) return null;
    const feat = extractBarPathRepFeatures(rep);

    const dtwDist = bandedDtwDistance(feat.channels, template.mu, template.sigma, DTW_BAND);
    const shapeScore = Math.round(clamp(100 * Math.exp(-0.55 * Math.max(0, dtwDist - 0.18)), 0, 100));

    const durErr = Math.abs(feat.durSec - template.meanDurSec) / Math.max(0.4, template.meanDurSec);
    const splitErr = Math.abs(feat.splitRatio - template.meanSplitRatio);
    const tempoScore = Math.round(clamp(100 * Math.exp(-1.5 * durErr - 2.2 * splitErr), 0, 100));

    const romErr = Math.abs(feat.romPx - template.meanRomPx) / Math.max(12, template.meanRomPx);
    const accErr = Math.abs(feat.peakAccel - template.meanPeakAccel) / Math.max(20, template.meanPeakAccel);
    const intensityScore = Math.round(clamp(100 * Math.exp(-1.4 * romErr - 0.85 * accErr), 0, 100));

    const total = Math.round(0.50 * shapeScore + 0.25 * tempoScore + 0.25 * intensityScore);
    return { total, shapeScore, tempoScore, intensityScore, durSec: feat.durSec, romPx: feat.romPx };
  }

  // ---------- 2. Principled DSP MMC Segmentation (Butterworth Filtfilt + PCA + RecoFit ACF + Z-DTW) ----------

  // Second-order Butterworth biquad coefficients via Bilinear Transform
  function designButterworth2(type, fc, fs) {
    const omega = 2 * Math.PI * fc / fs;
    const sn = Math.sin(omega);
    const cs = Math.cos(omega);
    const alpha = sn / (2 * Math.SQRT1_2); // Q = 1/sqrt(2) for maximally flat Butterworth

    let b0; let b1; let b2;
    if (type === 'lowpass') {
      b0 = (1 - cs) * 0.5;
      b1 = 1 - cs;
      b2 = (1 - cs) * 0.5;
    } else {
      b0 = (1 + cs) * 0.5;
      b1 = -(1 + cs);
      b2 = (1 + cs) * 0.5;
    }
    const a0 = 1 + alpha;
    const a1 = -2 * cs;
    const a2 = 1 - alpha;

    return {
      b0: b0 / a0,
      b1: b1 / a0,
      b2: b2 / a0,
      a1: a1 / a0,
      a2: a2 / a0,
    };
  }

  function applyBiquad(x, coef) {
    const n = x.length;
    const y = new Float64Array(n);
    // Exact Direct Form II Transposed steady-state initialization for DC input x[0]
    const dc = x[0];
    const denom = 1 + coef.a1 + coef.a2;
    const gain = Math.abs(denom) > 1e-9 ? (coef.b0 + coef.b1 + coef.b2) / denom : 0;
    let z2 = (coef.b2 - coef.a2 * gain) * dc;
    let z1 = (coef.b1 - coef.a1 * gain) * dc + z2;
    for (let i = 0; i < n; i += 1) {
      const xi = x[i];
      const yi = coef.b0 * xi + z1;
      z1 = coef.b1 * xi - coef.a1 * yi + z2;
      z2 = coef.b2 * xi - coef.a2 * yi;
      y[i] = yi;
    }
    return y;
  }

  // Zero-phase forward-backward IIR filtering (filtfilt) with odd-reflected boundary padding
  function filtfiltBiquad(signal, coef) {
    const n = signal.length;
    if (n < 6) return Float64Array.from(signal);
    const padLen = Math.min(75, n - 1);
    const padded = new Float64Array(n + padLen * 2);

    const x0 = signal[0];
    const xEnd = signal[n - 1];
    for (let i = 0; i < padLen; i += 1) {
      padded[i] = 2 * x0 - signal[padLen - i];
    }
    for (let i = 0; i < n; i += 1) {
      padded[padLen + i] = signal[i];
    }
    for (let i = 0; i < padLen; i += 1) {
      padded[padLen + n + i] = 2 * xEnd - signal[n - 2 - i];
    }

    const fwd = applyBiquad(padded, coef);
    fwd.reverse();
    const bwd = applyBiquad(fwd, coef);
    bwd.reverse();

    return bwd.slice(padLen, padLen + n);
  }

  const HPF_015 = designButterworth2('highpass', 0.15, FS_TARGET);
  const LPF_350 = designButterworth2('lowpass', 3.50, FS_TARGET);

  function bandpassZeroPhase(signal) {
    // Remove static gravity/DC mean first so HPF boundary transients are zero
    const m = mean(signal);
    const centered = new Float64Array(signal.length);
    for (let i = 0; i < signal.length; i += 1) centered[i] = signal[i] - m;
    const hp = filtfiltBiquad(centered, HPF_015);
    return filtfiltBiquad(hp, LPF_350);
  }

  // Resample irregular-timestamp samples to uniform 50 Hz grid
  function resampleUniform50Hz(samples) {
    const t0 = samples[0].tSec;
    const tEnd = samples[samples.length - 1].tSec;
    const dur = tEnd - t0;
    if (dur < 0.5) return null;

    const dt = 1 / FS_TARGET;
    const N = Math.floor(dur * FS_TARGET) + 1;
    const has3Axis = Number.isFinite(samples[0].ax)
      && Number.isFinite(samples[0].ay)
      && Number.isFinite(samples[0].az);

    const tGrid = new Float64Array(N);
    const ax = has3Axis ? new Float64Array(N) : null;
    const ay = has3Axis ? new Float64Array(N) : null;
    const az = has3Axis ? new Float64Array(N) : null;
    const aDom = new Float64Array(N);
    const jerk = new Float64Array(N);

    let srcIdx = 0;
    for (let i = 0; i < N; i += 1) {
      const t = t0 + i * dt;
      tGrid[i] = t;
      while (srcIdx + 1 < samples.length - 1 && samples[srcIdx + 1].tSec < t) {
        srcIdx += 1;
      }
      const s0 = samples[srcIdx];
      const s1 = samples[Math.min(samples.length - 1, srcIdx + 1)];
      const span = s1.tSec - s0.tSec;
      const frac = span > 1e-6 ? clamp((t - s0.tSec) / span, 0, 1) : 0;

      aDom[i] = (s0.aDom || 0) * (1 - frac) + (s1.aDom || 0) * frac;
      jerk[i] = (s0.jerk || 0) * (1 - frac) + (s1.jerk || 0) * frac;
      if (has3Axis) {
        ax[i] = s0.ax * (1 - frac) + s1.ax * frac;
        ay[i] = s0.ay * (1 - frac) + s1.ay * frac;
        az[i] = s0.az * (1 - frac) + s1.az * frac;
      }
    }

    return { N, tGrid, has3Axis, ax, ay, az, aDom, jerk };
  }

  // Symmetric 3x3 Jacobi eigendecomposition -> returns principal eigenvector v1
  function principalAxisPca3(x, y, z) {
    const n = x.length;
    const mx = mean(x);
    const my = mean(y);
    const mz = mean(z);

    let c00 = 0; let c01 = 0; let c02 = 0;
    let c11 = 0; let c12 = 0; let c22 = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = x[i] - mx;
      const dy = y[i] - my;
      const dz = z[i] - mz;
      c00 += dx * dx;
      c01 += dx * dy;
      c02 += dx * dz;
      c11 += dy * dy;
      c12 += dy * dz;
      c22 += dz * dz;
    }

    const A = [
      [c00, c01, c02],
      [c01, c11, c12],
      [c02, c12, c22],
    ];
    const V = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];

    for (let sweep = 0; sweep < 15; sweep += 1) {
      const pairs = [[0, 1], [0, 2], [1, 2]];
      for (const [p, q] of pairs) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-12) continue;
        const tau = (A[q][q] - A[p][p]) / (2 * apq);
        const t = tau >= 0
          ? 1 / (tau + Math.sqrt(1 + tau * tau))
          : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        const app = A[p][p];
        const aqq = A[q][q];
        A[p][p] = app - t * apq;
        A[q][q] = aqq + t * apq;
        A[p][q] = 0;
        A[q][p] = 0;

        for (let r = 0; r < 3; r += 1) {
          if (r === p || r === q) continue;
          const arp = A[r][p];
          const arq = A[r][q];
          A[r][p] = c * arp - s * arq;
          A[p][r] = A[r][p];
          A[r][q] = s * arp + c * arq;
          A[q][r] = A[r][q];
        }

        for (let r = 0; r < 3; r += 1) {
          const vrp = V[r][p];
          const vrq = V[r][q];
          V[r][p] = c * vrp - s * vrq;
          V[r][q] = s * vrp + c * vrq;
        }
      }
    }

    let bestCol = 0;
    if (A[1][1] > A[bestCol][bestCol]) bestCol = 1;
    if (A[2][2] > A[bestCol][bestCol]) bestCol = 2;

    const axis = [V[0][bestCol], V[1][bestCol], V[2][bestCol]];
    const norm = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    return [axis[0] / norm, axis[1] / norm, axis[2] / norm];
  }

  // Unbiased normalized autocorrelation period estimator (Morris et al., CHI 2014 RecoFit)
  function estimatePeriodAcf(signal, fs = FS_TARGET) {
    const n = signal.length;
    const minLag = Math.round(0.5 * fs);
    const maxLag = Math.min(Math.round(8.0 * fs), Math.floor(n * 0.65));
    if (maxLag <= minLag + 4) return null;

    const m = mean(signal);
    const centered = new Float64Array(n);
    let varSum = 0;
    for (let i = 0; i < n; i += 1) {
      const d = signal[i] - m;
      centered[i] = d;
      varSum += d * d;
    }
    if (varSum < 1e-6) return null;

    const acf = new Float64Array(maxLag + 1);
    for (let lag = minLag; lag <= maxLag; lag += 1) {
      let num = 0;
      let normA = 0;
      let normB = 0;
      const limit = n - lag;
      for (let i = 0; i < limit; i += 1) {
        const a = centered[i];
        const b = centered[i + lag];
        num += a * b;
        normA += a * a;
        normB += b * b;
      }
      const denom = Math.sqrt(normA * normB);
      acf[lag] = denom > 1e-9 ? num / denom : 0;
    }

    const peaks = [];
    for (let lag = minLag + 1; lag < maxLag; lag += 1) {
      if (acf[lag] > acf[lag - 1] && acf[lag] >= acf[lag + 1] && acf[lag] >= 0.20) {
        peaks.push({ lag, val: acf[lag] });
      }
    }
    if (peaks.length === 0) return null;

    const maxPeak = Math.max(...peaks.map((p) => p.val));
    // Choose the FIRST prominent peak >= 65% of global ACF max to avoid locking onto 2*T0 harmonic
    const fundamental = peaks.find((p) => p.val >= 0.65 * maxPeak) || peaks[0];
    return fundamental.lag / fs;
  }

  // Standard prominence + min-distance peak detector
  function detectProminentPeaks(signal, minDistSamples, minProminence, promWindowSamples = minDistSamples) {
    const n = signal.length;
    const candidates = [];
    for (let i = 1; i < n - 1; i += 1) {
      if (signal[i] > signal[i - 1] && signal[i] >= signal[i + 1]) {
        // Compute topographic prominence within a +/- promWindowSamples neighborhood
        let leftMin = signal[i];
        for (let l = i - 1; l >= Math.max(0, i - promWindowSamples); l -= 1) {
          if (signal[l] < leftMin) leftMin = signal[l];
          if (signal[l] > signal[i]) break;
        }
        let rightMin = signal[i];
        for (let r = i + 1; r <= Math.min(n - 1, i + promWindowSamples); r += 1) {
          if (signal[r] < rightMin) rightMin = signal[r];
          if (signal[r] > signal[i]) break;
        }
        const prom = signal[i] - Math.max(leftMin, rightMin);
        if (prom >= minProminence) {
          candidates.push({ idx: i, val: signal[i], prom });
        }
      }
    }

    // Greedy non-maximum suppression by peak value
    candidates.sort((a, b) => b.val - a.val);
    const chosen = [];
    for (const cand of candidates) {
      if (chosen.every((p) => Math.abs(p.idx - cand.idx) >= minDistSamples)) {
        chosen.push(cand);
      }
    }
    chosen.sort((a, b) => a.idx - b.idx);
    return chosen;
  }

  /**
   * Principled DSP trimming & cycle segmentation for IMU sets
   * (handles symmetric AND asymmetric fast-concentric + slow-eccentric lifts).
   */
  function trimAndSegmentMmc(samples, _sigmaNoise = 0.10, opts = {}) {
    if (!Array.isArray(samples) || samples.length < 20) {
      return {
        trimmedSamples: [],
        reps: [],
        periodSec: null,
        pcaAxis: null,
        trimSummary: { totalSamples: samples?.length || 0, keptSamples: 0, droppedEdgeReps: 0 },
      };
    }

    const uniform = resampleUniform50Hz(samples);
    if (!uniform || uniform.N < 35) {
      return {
        trimmedSamples: [],
        reps: [],
        periodSec: null,
        pcaAxis: null,
        trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 },
      };
    }

    const { N, tGrid, has3Axis, ax, ay, az, aDom, jerk } = uniform;

    // 1. Zero-phase 0.15 - 3.5 Hz Butterworth Bandpass Filter on every axis
    let sig;
    let pcaAxis = null;
    if (has3Axis) {
      const fx = bandpassZeroPhase(ax);
      const fy = bandpassZeroPhase(ay);
      const fz = bandpassZeroPhase(az);
      pcaAxis = principalAxisPca3(fx, fy, fz);
      sig = new Float64Array(N);
      for (let i = 0; i < N; i += 1) {
        sig[i] = fx[i] * pcaAxis[0] + fy[i] * pcaAxis[1] + fz[i] * pcaAxis[2];
      }
    } else {
      sig = bandpassZeroPhase(aDom);
    }

    // Canonical polarity alignment: dominant impulse (higher 98th vs 2nd percentile magnitude) is positive
    const p98 = percentile(sig, 98);
    const p02 = percentile(sig, 2);
    if (Math.abs(p02) > Math.abs(p98) * 1.05) {
      for (let i = 0; i < N; i += 1) sig[i] = -sig[i];
      if (pcaAxis) pcaAxis = [-pcaAxis[0], -pcaAxis[1], -pcaAxis[2]];
    }

    // 2. Short-time RMS energy envelope (0.5s centered window) for Start/End Trimming
    const halfWin = Math.round(0.25 * FS_TARGET); // 12 samples -> 25-sample window (0.5s)
    const rmsEnv = new Float64Array(N);
    for (let i = 0; i < N; i += 1) {
      const lo = Math.max(0, i - halfWin);
      const hi = Math.min(N - 1, i + halfWin);
      let s2 = 0;
      for (let k = lo; k <= hi; k += 1) s2 += sig[k] * sig[k];
      rmsEnv[i] = Math.sqrt(s2 / (hi - lo + 1));
    }

    const gateNoise = percentile(rmsEnv, 15);
    const peakRms = percentile(rmsEnv, 95);
    if (peakRms < Math.max(0.14, gateNoise * 1.6)) {
      return {
        trimmedSamples: [],
        reps: [],
        periodSec: null,
        pcaAxis,
        trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 },
      };
    }

    const safeSigma = Number.isFinite(_sigmaNoise) && _sigmaNoise > 0 ? _sigmaNoise : 0.10;
    const trimNoise = Math.min(percentile(rmsEnv, 5), safeSigma);
    const eThresh = Math.max(1.5 * trimNoise, 0.08 * peakRms);
    let activeStart = -1;
    let activeEnd = -1;
    for (let i = 0; i < N; i += 1) {
      if (rmsEnv[i] >= eThresh) {
        activeStart = i;
        break;
      }
    }
    for (let i = N - 1; i >= 0; i -= 1) {
      if (rmsEnv[i] >= eThresh) {
        activeEnd = i;
        break;
      }
    }

    if (activeStart < 0 || activeEnd - activeStart < Math.round(0.35 * FS_TARGET)) {
      return {
        trimmedSamples: [],
        reps: [],
        periodSec: null,
        pcaAxis,
        trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 },
      };
    }

    // Snap outward up to 0.5s to local energy minima
    const snapMax = Math.round(0.5 * FS_TARGET);
    let bestStart = activeStart;
    for (let i = activeStart; i >= Math.max(0, activeStart - snapMax); i -= 1) {
      if (rmsEnv[i] <= rmsEnv[bestStart]) bestStart = i;
      if (rmsEnv[i] < trimNoise * 1.2) { bestStart = i; break; }
    }
    let bestEnd = activeEnd;
    for (let i = activeEnd; i <= Math.min(N - 1, activeEnd + snapMax); i += 1) {
      if (rmsEnv[i] <= rmsEnv[bestEnd]) bestEnd = i;
      if (rmsEnv[i] < trimNoise * 1.2) { bestEnd = i; break; }
    }

    const activeSig = sig.slice(bestStart, bestEnd + 1);
    const activeN = activeSig.length;

    // 3. RecoFit Normalized Autocorrelation Period Estimation
    const acfPeriod = estimatePeriodAcf(activeSig, FS_TARGET);
    const hintPeriod = opts.periodHintSec && opts.periodHintSec > 0.5 ? opts.periodHintSec : null;
    const T0 = acfPeriod || hintPeriod;

    // 4. Period-guided Peak Detection
    const minDist = Math.max(
      Math.round(0.50 * FS_TARGET),
      T0 ? Math.round(0.45 * T0 * FS_TARGET) : Math.round(0.60 * FS_TARGET)
    );
    const p95 = percentile(activeSig, 95);
    const p05 = percentile(activeSig, 5);
    const minProm = Math.max(0.14, 0.11 * (p95 - p05));
    const promWin = Math.max(Math.round(1.5 * minDist), Math.round(1.2 * FS_TARGET));

    const peaks = detectProminentPeaks(activeSig, minDist, minProm, promWin);
    if (peaks.length === 0) {
      return {
        trimmedSamples: [],
        reps: [],
        periodSec: T0,
        pcaAxis,
        trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 },
      };
    }

    // 5. Concentric-Onset Cycle Segmentation (captures fast concentric + slow eccentric uniformly)
    const onsets = [];
    const maxLookback = Math.round((T0 ? Math.min(0.60 * T0, 1.4) : 1.1) * FS_TARGET);
    for (let k = 0; k < peaks.length; k += 1) {
      const pk = peaks[k];
      const onsetLevel = Math.max(0.10 * pk.val, 0.07);
      const minBound = k > 0 ? Math.max(peaks[k - 1].idx + 4, pk.idx - maxLookback) : Math.max(0, pk.idx - maxLookback);

      let onsetIdx = pk.idx;
      let minVal = pk.val;
      let minIdx = pk.idx;
      for (let i = pk.idx - 1; i >= minBound; i -= 1) {
        if (activeSig[i] < minVal) {
          minVal = activeSig[i];
          minIdx = i;
        }
        if (activeSig[i] <= onsetLevel) {
          onsetIdx = i;
          // Step back slightly until local slope flattens or reverses
          while (onsetIdx > minBound && activeSig[onsetIdx - 1] < activeSig[onsetIdx] && activeSig[onsetIdx - 1] > -onsetLevel) {
            onsetIdx -= 1;
          }
          break;
        }
        onsetIdx = minIdx;
      }
      onsets.push(onsetIdx);
    }

    const interOnsetDurs = [];
    for (let k = 0; k + 1 < onsets.length; k += 1) {
      interOnsetDurs.push((onsets[k + 1] - onsets[k]) / FS_TARGET);
    }
    const typicalDurSec = interOnsetDurs.length > 0 ? median(interOnsetDurs) : (T0 || 2.0);
    const estPeriodSec = T0 || typicalDurSec;

    const rawReps = [];
    for (let k = 0; k < onsets.length; k += 1) {
      const sIdx = onsets[k];
      let eIdx;
      if (k + 1 < onsets.length) {
        eIdx = onsets[k + 1] - 1;
      } else {
        const expectedLen = Math.round(typicalDurSec * FS_TARGET);
        eIdx = Math.min(activeN - 1, sIdx + expectedLen);
      }

      const durSec = (eIdx - sIdx) / FS_TARGET;
      if (durSec < 0.30 || durSec > 15.0) continue;

      const slice = [];
      let peakPos = -Infinity;
      let peakNeg = -Infinity;
      for (let i = sIdx; i <= eIdx; i += 1) {
        const gIdx = bestStart + i;
        const v = activeSig[i];
        if (v > peakPos) peakPos = v;
        if (-v > peakNeg) peakNeg = -v;
        slice.push({
          tSec: tGrid[gIdx],
          aDom: v,
          jerk: jerk[gIdx],
        });
      }

      rawReps.push({
        startIdx: bestStart + sIdx,
        endIdx: bestStart + eIdx,
        durSec,
        peakPos: Math.max(0.1, peakPos),
        peakNeg: Math.max(0.1, peakNeg),
        domSign: 1,
        slice,
      });
    }

    if (rawReps.length === 0) {
      return {
        trimmedSamples: [],
        reps: [],
        periodSec: estPeriodSec,
        pcaAxis,
        trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 },
      };
    }

    // 6. Edge outlier rejection when >= 3 reps
    let cleanReps = rawReps;
    let droppedEdgeReps = 0;
    if (rawReps.length >= 3) {
      const medPos = median(rawReps.map((r) => r.peakPos));
      const medDur = median(rawReps.map((r) => r.durSec));
      const isOutlier = (r) => (
        (r.peakPos < medPos * 0.25 && (r.durSec < medDur * 0.45 || r.durSec > medDur * 2.2))
        || r.peakPos < medPos * 0.15
        || r.durSec < medDur * 0.25
        || r.durSec > medDur * 3.5
      );
      if (cleanReps.length >= 3 && isOutlier(cleanReps[0])) {
        cleanReps = cleanReps.slice(1);
        droppedEdgeReps += 1;
      }
      if (cleanReps.length >= 3 && isOutlier(cleanReps[cleanReps.length - 1])) {
        cleanReps = cleanReps.slice(0, -1);
        droppedEdgeReps += 1;
      }
    }

    const trimmedSamples = cleanReps.flatMap((r) => r.slice);
    return {
      trimmedSamples,
      reps: cleanReps,
      periodSec: Number(estPeriodSec.toFixed(2)),
      pcaAxis,
      trimSummary: {
        totalSamples: samples.length,
        keptSamples: trimmedSamples.length,
        droppedEdgeReps,
      },
    };
  }

  /**
   * Estimate concentric / eccentric phase durations by integrating signed acceleration
   * along the principal axis to velocity v(t) = ∫ a(t) dt, enforcing zero net velocity
   * over a closed rep cycle (positive & negative impulse areas should balance), and
   * locating the primary velocity zero-crossing between global extrema.
   */
  function estimateRepPhases(aArr, pts, phaseOrder = 'con_first') {
    const n = aArr.length;
    const t0 = pts[0].tSec;
    const T = Math.max(0.2, pts[n - 1].tSec - t0);
    const vArr = new Array(n).fill(0);
    let posArea = 0;
    let negArea = 0;

    for (let i = 1; i < n; i += 1) {
      const dt = clamp(pts[i].tSec - pts[i - 1].tSec, 0.004, 0.1);
      const avgA = 0.5 * (aArr[i] + aArr[i - 1]);
      vArr[i] = vArr[i - 1] + avgA * dt;
      if (avgA >= 0) posArea += avgA * dt;
      else negArea += -avgA * dt;
    }

    // Linear drift removal enforcing v(0) = v(T) = 0 (closed-cycle area balance)
    const vEnd = vArr[n - 1];
    let iMax = 0;
    let iMin = 0;
    for (let i = 0; i < n; i += 1) {
      const frac = clamp((pts[i].tSec - t0) / T, 0, 1);
      vArr[i] -= vEnd * frac;
      if (vArr[i] > vArr[iMax]) iMax = i;
      if (vArr[i] < vArr[iMin]) iMin = i;
    }

    const lo = Math.min(iMax, iMin);
    const hi = Math.max(iMax, iMin);
    let splitT = T * 0.5;
    let foundZc = false;
    for (let i = lo; i < hi; i += 1) {
      if (vArr[i] === 0 || (vArr[i] > 0) !== (vArr[i + 1] > 0)) {
        const f = Math.abs(vArr[i]) / (Math.abs(vArr[i]) + Math.abs(vArr[i + 1]) + 1e-9);
        splitT = (pts[i].tSec + f * (pts[i + 1].tSec - pts[i].tSec)) - t0;
        foundZc = true;
        break;
      }
    }

    const areaBalanceRatio = Math.min(posArea, negArea) / Math.max(posArea, negArea, 1e-6);
    const phaseConfidence = (foundZc && areaBalanceRatio >= 0.65 && vArr[iMax] > 0 && vArr[iMin] < 0) ? 'high' : 'low';
    const estPhase1Sec = Number(clamp(splitT, 0.05, Math.max(0.1, T - 0.05)).toFixed(2));
    const estPhase2Sec = Number(Math.max(0.05, T - estPhase1Sec).toFixed(2));
    const phaseSplitRatio = Number(clamp(estPhase1Sec / T, 0.05, 0.95).toFixed(3));
    const estConSec = phaseOrder === 'ecc_first' ? estPhase2Sec : estPhase1Sec;
    const estEccSec = phaseOrder === 'ecc_first' ? estPhase1Sec : estPhase2Sec;

    return {
      vArr,
      posArea: Number(posArea.toFixed(3)),
      negArea: Number(negArea.toFixed(3)),
      areaBalanceRatio: Number(areaBalanceRatio.toFixed(3)),
      phaseConfidence,
      estPhase1Sec,
      estPhase2Sec,
      phaseSplitRatio,
      estConSec,
      estEccSec,
    };
  }

  function extractMmcRepFeatures(rep, opts = {}) {
    const pts = rep.slice || rep;
    const n = pts.length;
    const domSign = rep.domSign || 1;
    const phaseOrder = opts.phaseOrder || 'con_first';
    const durSec = Math.max(0.2, pts[n - 1].tSec - pts[0].tSec);

    const aArr = pts.map((p) => p.aDom * domSign);
    const phases = estimateRepPhases(aArr, pts, phaseOrder);
    const { vArr } = phases;

    const peakPos = Math.max(0.15, ...aArr);
    const peakNeg = Math.max(0.1, ...aArr.map((v) => -v));
    const rmsEnergy = Math.sqrt(mean(aArr.map((v) => v * v)));
    const rmsJerk = Math.sqrt(mean(pts.map((p) => (p.jerk || 0) * (p.jerk || 0))));

    // Z-normalized channels (Rakthanmanon et al., KDD 2012) for invariant waveform DTW
    const aZ = zNormalize(aArr);
    const vZ = zNormalize(vArr);

    return {
      channels: resampleMultiChannel([aZ, vZ], RESAMPLE_LEN),
      startT: pts[0].tSec,
      endT: pts[n - 1].tSec,
      durSec: Number(durSec.toFixed(2)),
      peakPos: Number(peakPos.toFixed(2)),
      peakNeg: Number(peakNeg.toFixed(2)),
      rmsEnergy: Number(rmsEnergy.toFixed(3)),
      rmsJerk: Number(rmsJerk.toFixed(2)),
      posArea: phases.posArea,
      negArea: phases.negArea,
      areaBalanceRatio: phases.areaBalanceRatio,
      phaseConfidence: phases.phaseConfidence,
      estPhase1Sec: phases.estPhase1Sec,
      estPhase2Sec: phases.estPhase2Sec,
      phaseSplitRatio: phases.phaseSplitRatio,
      estConSec: phases.estConSec,
      estEccSec: phases.estEccSec,
    };
  }

  function buildMmcTemplate(reps, meta = {}) {
    if (!Array.isArray(reps) || reps.length === 0) return null;
    const phaseOrder = meta.phaseOrder || 'con_first';
    const feats = reps.map((r) => extractMmcRepFeatures(r, { phaseOrder }));
    const M = feats.length;
    const numCh = 2;
    const mu = Array.from({ length: numCh }, () => new Array(RESAMPLE_LEN).fill(0));
    const sigma = Array.from({ length: numCh }, () => new Array(RESAMPLE_LEN).fill(0.45));

    // Empirical small-sample floors when M < 5 demo reps to prevent corridor collapse
    const sigmaFloor = M < 5 ? Number(Math.max(0.25, 0.45 - 0.04 * M).toFixed(4)) : 0.25;

    for (let c = 0; c < numCh; c += 1) {
      for (let i = 0; i < RESAMPLE_LEN; i += 1) {
        const vals = feats.map((f) => f.channels[c][i]);
        const m = mean(vals);
        mu[c][i] = Number(m.toFixed(4));
        if (vals.length >= 2) {
          const v = vals.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (vals.length - 1);
          sigma[c][i] = Number(clamp(Math.sqrt(v), sigmaFloor, 1.25).toFixed(4));
        } else {
          sigma[c][i] = 0.45;
        }
      }
    }

    // Leave-One-Out (LOO) DTW calibration from the demo set's own intra-set variance
    let looDtwMean = 0.35;
    let looDtwSd = 0.18;
    if (M >= 2) {
      const looDists = feats.map((f) => {
        const looMu = mu.map((chMu, c) => chMu.map((mVal, i) => (mVal * M - f.channels[c][i]) / (M - 1)));
        return bandedDtwDistance(f.channels, looMu, sigma, DTW_BAND);
      });
      const rawLooMean = mean(looDists);
      looDtwMean = Math.max(rawLooMean, M < 5 ? 0.22 : 0.15);
      const sampleVar = looDists.reduce((acc, d) => acc + (d - rawLooMean) * (d - rawLooMean), 0) / (M - 1);
      const rawLooSd = Math.sqrt(sampleVar);
      const sMin = M < 5 ? Math.max(0.22 * looDtwMean, 0.18) : Math.max(0.15 * looDtwMean, 0.12);
      looDtwSd = Math.max(rawLooSd, sMin);
    }

    return {
      kind: 'mmc',
      repCount: M,
      smallSampleMode: M < 5,
      createdAt: new Date().toISOString(),
      phaseOrder,
      periodSec: meta.periodSec || Number(mean(feats.map((f) => f.durSec)).toFixed(2)),
      pcaAxis: meta.pcaAxis || null,
      mu,
      sigma,
      looDtwMean: Number(looDtwMean.toFixed(4)),
      looDtwSd: Number(looDtwSd.toFixed(4)),
      meanDurSec: Number(mean(feats.map((f) => f.durSec)).toFixed(2)),
      meanPhase1Sec: Number(mean(feats.map((f) => f.estPhase1Sec)).toFixed(2)),
      meanPhase2Sec: Number(mean(feats.map((f) => f.estPhase2Sec)).toFixed(2)),
      meanEstConSec: Number(mean(feats.map((f) => f.estConSec)).toFixed(2)),
      meanEstEccSec: Number(mean(feats.map((f) => f.estEccSec)).toFixed(2)),
      meanPhaseSplitRatio: Number(mean(feats.map((f) => f.phaseSplitRatio)).toFixed(3)),
      meanAreaBalance: Number(mean(feats.map((f) => f.areaBalanceRatio)).toFixed(3)),
      meanPeakPos: Number(mean(feats.map((f) => f.peakPos)).toFixed(2)),
      meanPeakNeg: Number(mean(feats.map((f) => f.peakNeg)).toFixed(2)),
      meanRmsEnergy: Number(mean(feats.map((f) => f.rmsEnergy)).toFixed(3)),
      meanRmsJerk: Number(mean(feats.map((f) => f.rmsJerk)).toFixed(2)),
    };
  }

  function scoreMmcRep(rep, template, cfg = {}) {
    if (!template || !template.mu) return null;
    const phaseOrder = cfg.phaseOrder || template.phaseOrder || 'con_first';
    const kStrict = Number.isFinite(cfg.kStrict) ? cfg.kStrict : 2.5;
    const maxExceedPct = Number.isFinite(cfg.maxExceedPct) ? cfg.maxExceedPct : 20;
    const maxLogJerk = Number.isFinite(cfg.maxLogJerk) ? cfg.maxLogJerk : 0.45;

    const feat = extractMmcRepFeatures(rep, { phaseOrder });
    const { dist: dtwDist, path } = bandedDtwWithPath(feat.channels, template.mu, template.sigma, DTW_BAND);

    // Map current rep acceleration channel onto template index via DTW warping path
    const M = template.mu[0].length;
    const sumA = new Float64Array(M);
    const cnt = new Uint16Array(M);
    for (let p = 0; p < path.length; p += 1) {
      const rIdx = path[p][0];
      const tIdx = path[p][1];
      sumA[tIdx] += feat.channels[0][rIdx];
      cnt[tIdx] += 1;
    }
    const alignedA = new Array(M);
    const outOfCorridor = new Array(M);
    let exceedCnt = 0;
    for (let i = 0; i < M; i += 1) {
      const val = cnt[i] > 0 ? sumA[i] / cnt[i] : feat.channels[0][i];
      alignedA[i] = Number(val.toFixed(4));
      const sig = template.sigma && template.sigma[0] ? template.sigma[0][i] : 0.45;
      const out = Math.abs(val - template.mu[0][i]) > kStrict * sig ? 1 : 0;
      outOfCorridor[i] = out;
      if (out) exceedCnt += 1;
    }
    const corridorExceedPct = Number(((exceedCnt / M) * 100).toFixed(1));

    // Symmetric log-ratios for multiplicative tempo, intensity & jerk deviations
    const refDur = Number.isFinite(template.meanDurSec) ? template.meanDurSec : 1;
    const refPeak = Number.isFinite(template.meanPeakPos) ? template.meanPeakPos : 0.5;
    const refJerk = Number.isFinite(template.meanRmsJerk) ? template.meanRmsJerk : 1;
    const logDurRatio = Number(Math.log(Math.max(feat.durSec, 0.05) / Math.max(refDur, 0.05)).toFixed(3));
    const logPeakRatio = Number(Math.log(Math.max(feat.peakPos, 0.05) / Math.max(refPeak, 0.05)).toFixed(3));
    const logJerkRatio = Number(Math.log(Math.max(feat.rmsJerk, 0.05) / Math.max(refJerk, 0.05)).toFixed(3));

    const looMean = Number.isFinite(template.looDtwMean) ? template.looDtwMean : 0.35;
    const looSd = Number.isFinite(template.looDtwSd) ? Math.max(template.looDtwSd, 0.12) : 0.18;
    const dtwThreshold = looMean + kStrict * looSd;
    const dtwZ = Number(((dtwDist - looMean) / looSd).toFixed(2));

    const anomalyReasons = [];
    if (dtwDist > dtwThreshold) anomalyReasons.push('DTW_SHAPE');
    if (corridorExceedPct > maxExceedPct) anomalyReasons.push('CORRIDOR_EXCEED');
    if (logJerkRatio > maxLogJerk) anomalyReasons.push('JERK_SPIKE');
    const isAnomaly = anomalyReasons.length > 0;

    const shapeScore = Math.round(clamp(100 * Math.exp(-0.52 * Math.max(0, dtwDist - 0.18)), 0, 100));
    const tempoScore = Math.round(clamp(100 * Math.exp(-1.7 * Math.abs(logDurRatio)), 0, 100));
    const rmsRef = template.meanRmsEnergy || template.meanPeakPos * 0.4;
    const logRmsRatio = Math.log(Math.max(feat.rmsEnergy, 0.05) / Math.max(rmsRef, 0.05));
    const intensityScore = Math.round(clamp(100 * Math.exp(-1.2 * Math.abs(logPeakRatio) - 1.0 * Math.abs(logRmsRatio)), 0, 100));
    const total = Math.round(0.45 * shapeScore + 0.25 * tempoScore + 0.30 * intensityScore);

    return {
      total,
      shapeScore,
      tempoScore,
      intensityScore,
      dtwDist: Number(dtwDist.toFixed(3)),
      dtwThreshold: Number(dtwThreshold.toFixed(3)),
      dtwZ,
      corridorExceedPct,
      logDurRatio,
      logPeakRatio,
      logJerkRatio,
      isAnomaly,
      anomalyReasons,
      alignedA,
      outOfCorridor,
      startT: feat.startT,
      endT: feat.endT,
      durSec: feat.durSec,
      estPhase1Sec: feat.estPhase1Sec,
      estPhase2Sec: feat.estPhase2Sec,
      phaseSplitRatio: feat.phaseSplitRatio,
      estConSec: feat.estConSec,
      estEccSec: feat.estEccSec,
      posArea: feat.posArea,
      negArea: feat.negArea,
      areaBalanceRatio: feat.areaBalanceRatio,
      phaseConfidence: feat.phaseConfidence,
      peakPos: feat.peakPos,
      peakNeg: feat.peakNeg,
      rmsEnergy: feat.rmsEnergy,
      rmsJerk: feat.rmsJerk,
    };
  }

  /**
   * Classify rep-level fatigue and form status against the set's best of reps 1-2.
   * - 10-20% peak accel drop: moderate fatigue
   * - >=20% peak accel drop: high fatigue
   * - Both drop (>=10%) and anomaly: form_breakdown
   * - Anomaly without drop: form_drift
   * - Drop without anomaly: fatiguing (clean fatigue)
   * - Neither: on_form
   */
  function classifyMmcRepFatigue(repScore, setBestPeak, cfg = {}) {
    const moderateDropPct = Number.isFinite(cfg.moderateDropPct) ? cfg.moderateDropPct : 10;
    const highDropPct = Number.isFinite(cfg.highDropPct) ? cfg.highDropPct : 20;
    const repPeak = Number.isFinite(repScore?.peakPos) ? repScore.peakPos : 0;
    const baseline = Math.max(0.05, Number.isFinite(setBestPeak) ? setBestPeak : repPeak);
    const rawDropPct = ((baseline - repPeak) / baseline) * 100;
    const dropPctFromSetBest = Number(Math.max(0, rawDropPct).toFixed(1));

    let fatigueLevel = 'none';
    if (dropPctFromSetBest >= highDropPct) fatigueLevel = 'high';
    else if (dropPctFromSetBest >= moderateDropPct) fatigueLevel = 'moderate';

    const isAnomaly = Boolean(repScore?.isAnomaly);
    let status = 'on_form';
    if (isAnomaly && dropPctFromSetBest >= moderateDropPct) status = 'form_breakdown';
    else if (isAnomaly) status = 'form_drift';
    else if (dropPctFromSetBest >= moderateDropPct) status = 'fatiguing';

    return {
      status,
      fatigueLevel,
      dropPctFromSetBest,
    };
  }

  /**
   * Pure set-level efficacy & fatigue aggregator for MMC scored reps.
   */
  function computeMmcSetSummary(scoredReps, template = null, cfg = {}) {
    if (!Array.isArray(scoredReps) || scoredReps.length === 0) {
      return {
        repCount: 0,
        setBestPeak: 0,
        totalSetSec: 0,
        activeTutSec: 0,
        meanDurSec: 0,
        meanEstConSec: 0,
        meanEstEccSec: 0,
        peakToFinalDropPct: 0,
        corridorMatchRate: 0,
        anomalyCount: 0,
        cleanFatigueCount: 0,
        formDriftCount: 0,
        formBreakdownCount: 0,
        setOutcome: 'empty',
        reps: [],
      };
    }

    const repCount = scoredReps.length;
    const baselineCandidates = scoredReps
      .slice(0, Math.min(2, repCount))
      .map((r) => (Number.isFinite(r?.peakPos) ? r.peakPos : 0));
    const setBestPeak = Number(Math.max(0.05, ...baselineCandidates).toFixed(2));

    const activeTutSec = Number(
      scoredReps.reduce((acc, r) => acc + (Number.isFinite(r?.durSec) ? r.durSec : 0), 0).toFixed(2)
    );
    const firstStart = scoredReps[0]?.startT;
    const lastEnd = scoredReps[repCount - 1]?.endT;
    const spanSec = Number.isFinite(firstStart) && Number.isFinite(lastEnd) && lastEnd >= firstStart
      ? lastEnd - firstStart
      : activeTutSec;
    const totalSetSec = Number(Math.max(activeTutSec, spanSec).toFixed(2));

    const meanDurSec = Number(mean(scoredReps.map((r) => (Number.isFinite(r?.durSec) ? r.durSec : 0))).toFixed(2));
    const meanEstConSec = Number(mean(scoredReps.map((r) => (Number.isFinite(r?.estConSec) ? r.estConSec : 0))).toFixed(2));
    const meanEstEccSec = Number(mean(scoredReps.map((r) => (Number.isFinite(r?.estEccSec) ? r.estEccSec : 0))).toFixed(2));

    const finalPeak = Number.isFinite(scoredReps[repCount - 1]?.peakPos) ? scoredReps[repCount - 1].peakPos : 0;
    const peakToFinalDropPct = Number(Math.max(0, ((setBestPeak - finalPeak) / setBestPeak) * 100).toFixed(1));

    const corridorMatchRate = Number(
      mean(scoredReps.map((r) => clamp(100 - (Number.isFinite(r?.corridorExceedPct) ? r.corridorExceedPct : 0), 0, 100))).toFixed(1)
    );

    let anomalyCount = 0;
    let cleanFatigueCount = 0;
    let formDriftCount = 0;
    let formBreakdownCount = 0;

    const reps = scoredReps.map((r, idx) => {
      const cls = classifyMmcRepFatigue(r, setBestPeak, cfg);
      if (r?.isAnomaly) anomalyCount += 1;
      if (cls.status === 'fatiguing') cleanFatigueCount += 1;
      else if (cls.status === 'form_drift') formDriftCount += 1;
      else if (cls.status === 'form_breakdown') formBreakdownCount += 1;

      return {
        ...r,
        repIndex: idx + 1,
        status: cls.status,
        fatigueLevel: cls.fatigueLevel,
        dropPctFromSetBest: cls.dropPctFromSetBest,
      };
    });

    let setOutcome = 'on_form';
    if (formBreakdownCount > 0) setOutcome = 'form_breakdown';
    else if (formDriftCount > 0) setOutcome = 'form_drift';
    else if (cleanFatigueCount > 0) setOutcome = 'clean_fatigue';

    return {
      repCount,
      setBestPeak,
      totalSetSec,
      activeTutSec,
      meanDurSec,
      meanEstConSec,
      meanEstEccSec,
      peakToFinalDropPct,
      corridorMatchRate,
      anomalyCount,
      cleanFatigueCount,
      formDriftCount,
      formBreakdownCount,
      setOutcome,
      templatePhaseOrder: template?.phaseOrder || cfg.phaseOrder || 'con_first',
      reps,
    };
  }

  /**
   * Neutral MMC rep alignment helper: extracts kinematic features and aligns
   * the Z-normalized acceleration curve onto the template via banded DTW when
   * a template is provided (or returns the resampled curve when no template).
   */
  function alignMmcRepToTemplate(rep, template = null, cfg = {}) {
    const pts = rep?.slice || rep;
    if (!Array.isArray(pts) || pts.length === 0) return null;

    const safeCfg = cfg || {};
    const phaseOrder = safeCfg.phaseOrder || template?.phaseOrder || 'con_first';
    const feat = extractMmcRepFeatures(rep, { ...safeCfg, phaseOrder });

    let alignedA;
    const hasTemplate = Boolean(
      template
      && Array.isArray(template.mu)
      && Array.isArray(template.mu[0])
      && template.mu[0].length === feat.channels[0].length
    );

    if (hasTemplate) {
      const { path } = bandedDtwWithPath(feat.channels, template.mu, template.sigma || null, DTW_BAND);
      const M = template.mu[0].length;
      const sumA = new Float64Array(M);
      const cnt = new Uint16Array(M);
      for (let p = 0; p < path.length; p += 1) {
        const rIdx = path[p][0];
        const tIdx = path[p][1];
        sumA[tIdx] += feat.channels[0][rIdx];
        cnt[tIdx] += 1;
      }
      alignedA = new Array(M);
      for (let i = 0; i < M; i += 1) {
        const val = cnt[i] > 0 ? sumA[i] / cnt[i] : feat.channels[0][i];
        alignedA[i] = Number(val.toFixed(4));
      }
    } else {
      alignedA = feat.channels[0].map((v) => Number(v.toFixed(4)));
    }

    return {
      alignedA,
      ...feat,
    };
  }

  /**
   * Neutral set-level kinematic summary for MMC reps (no scores, fatigue,
   * quality, or anomaly labels/thresholds).
   */
  function summarizeMmcSetKinematics(repFeatures, template = null, cfg = {}) {
    void template;
    void cfg;
    if (!Array.isArray(repFeatures) || repFeatures.length === 0) {
      return {
        repCount: 0,
        totalSetSec: 0,
        activeTutSec: 0,
        meanDurSec: 0,
        meanEstConSec: 0,
        meanEstEccSec: 0,
        reps: [],
      };
    }

    const repCount = repFeatures.length;
    const activeTutSec = Number(
      repFeatures.reduce((acc, r) => acc + (Number.isFinite(r?.durSec) ? r.durSec : 0), 0).toFixed(2)
    );
    const firstStart = repFeatures[0]?.startT;
    const lastEnd = repFeatures[repCount - 1]?.endT;
    const spanSec = Number.isFinite(firstStart) && Number.isFinite(lastEnd) && lastEnd >= firstStart
      ? lastEnd - firstStart
      : activeTutSec;
    const totalSetSec = Number(Math.max(activeTutSec, spanSec).toFixed(2));

    const meanDurSec = Number(mean(repFeatures.map((r) => (Number.isFinite(r?.durSec) ? r.durSec : 0))).toFixed(2));
    const meanEstConSec = Number(mean(repFeatures.map((r) => (Number.isFinite(r?.estConSec) ? r.estConSec : 0))).toFixed(2));
    const meanEstEccSec = Number(mean(repFeatures.map((r) => (Number.isFinite(r?.estEccSec) ? r.estEccSec : 0))).toFixed(2));

    const reps = repFeatures.map((r, idx) => {
      const item = {
        repIndex: idx + 1,
        startT: r?.startT,
        endT: r?.endT,
        durSec: Number.isFinite(r?.durSec) ? r.durSec : 0,
        estPhase1Sec: Number.isFinite(r?.estPhase1Sec) ? r.estPhase1Sec : 0,
        estPhase2Sec: Number.isFinite(r?.estPhase2Sec) ? r.estPhase2Sec : 0,
        phaseSplitRatio: Number.isFinite(r?.phaseSplitRatio) ? r.phaseSplitRatio : 0.5,
        estConSec: Number.isFinite(r?.estConSec) ? r.estConSec : 0,
        estEccSec: Number.isFinite(r?.estEccSec) ? r.estEccSec : 0,
        posArea: Number.isFinite(r?.posArea) ? r.posArea : 0,
        negArea: Number.isFinite(r?.negArea) ? r.negArea : 0,
        areaBalanceRatio: Number.isFinite(r?.areaBalanceRatio) ? r.areaBalanceRatio : 0,
        phaseConfidence: r?.phaseConfidence || 'low',
        peakPos: Number.isFinite(r?.peakPos) ? r.peakPos : 0,
        peakNeg: Number.isFinite(r?.peakNeg) ? r.peakNeg : 0,
        rmsEnergy: Number.isFinite(r?.rmsEnergy) ? r.rmsEnergy : 0,
        rmsJerk: Number.isFinite(r?.rmsJerk) ? r.rmsJerk : 0,
      };
      if (Array.isArray(r?.alignedA)) item.alignedA = r.alignedA;
      if (Array.isArray(r?.channels)) item.channels = r.channels;
      return item;
    });

    return {
      repCount,
      totalSetSec,
      activeTutSec,
      meanDurSec,
      meanEstConSec,
      meanEstEccSec,
      reps,
    };
  }

  const api = {
    RESAMPLE_LEN,
    FS_TARGET,
    bandedDtwDistance,
    bandedDtwWithPath,
    estimateRepPhases,
    trimAndSegmentBarPath,
    extractBarPathRepFeatures,
    buildBarPathTemplate,
    scoreBarPathRep,
    trimAndSegmentMmc,
    extractMmcRepFeatures,
    buildMmcTemplate,
    alignMmcRepToTemplate,
    summarizeMmcSetKinematics,
    scoreMmcRep,
    classifyMmcRepFatigue,
    computeMmcSetSummary,
  };

  if (typeof window !== 'undefined') window.SignalTemplate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
