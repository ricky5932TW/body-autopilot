(() => {
  'use strict';

  const RESAMPLE_LEN = 64;
  const DTW_BAND = 6;

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length & 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  }

  function mean(arr) {
    if (!arr.length) return 0;
    let s = 0;
    for (let i = 0; i < arr.length; i += 1) s += arr[i];
    return s / arr.length;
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
  function bandedDtwDistance(curveA, curveB, sigmaBands = null, bandWidth = DTW_BAND) {
    const numCh = curveA.length;
    const M = curveA[0].length;
    const INF = 1e12;
    let prev = new Float64Array(M).fill(INF);
    let curr = new Float64Array(M).fill(INF);

    for (let i = 0; i < M; i += 1) {
      curr.fill(INF);
      const jStart = Math.max(0, i - bandWidth);
      const jEnd = Math.min(M - 1, i + bandWidth);
      for (let j = jStart; j <= jEnd; j += 1) {
        let d2 = 0;
        for (let c = 0; c < numCh; c += 1) {
          const diff = curveA[c][i] - curveB[c][j];
          const sig = sigmaBands ? Math.max(0.14, sigmaBands[c][j]) : 0.28;
          d2 += (diff / sig) * (diff / sig);
        }
        const localCost = Math.sqrt(d2 / numCh);
        let bestPrev = 0;
        if (i === 0 && j === 0) {
          bestPrev = 0;
        } else {
          const a = i > 0 ? prev[j] : INF;
          const b = j > 0 ? curr[j - 1] : INF;
          const c = i > 0 && j > 0 ? prev[j - 1] : INF;
          bestPrev = Math.min(a, b, c);
        }
        curr[j] = localCost + bestPrev;
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[M - 1] / M;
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

    // 1. Find alternating local extrema (top/bottom turnarounds) with hysteresis prominence
    const promMin = Math.max(10, totalSpan * 0.22);
    const extrema = []; // { idx, type: 'top' | 'bot', val }
    let lookingFor = 'bot'; // In image coords, smaller y is higher (top), larger y is lower (bottom)

    // Determine initial direction from first prominent move
    let initMin = ySmooth[0];
    let initMax = ySmooth[0];
    let initMinIdx = 0;
    let initMaxIdx = 0;
    for (let i = 1; i < ySmooth.length; i += 1) {
      if (ySmooth[i] < initMin) { initMin = ySmooth[i]; initMinIdx = i; }
      if (ySmooth[i] > initMax) { initMax = ySmooth[i]; initMaxIdx = i; }
      if (initMax - ySmooth[0] > promMin) {
        // Went down first (eccentric start, e.g., squat/bench)
        extrema.push({ idx: initMinIdx, type: 'top', val: initMin });
        lookingFor = 'bot';
        break;
      }
      if (ySmooth[0] - initMin > promMin) {
        // Went up first (concentric start, e.g., deadlift/row)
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

    // Flush the trailing final turnaround extremum at the end of the last rep
    if (extrema.length > 0 && candIdx > extrema[extrema.length - 1].idx) {
      const lastExt = extrema[extrema.length - 1];
      if (Math.abs(candVal - lastExt.val) >= promMin) {
        extrema.push({ idx: candIdx, type: lookingFor, val: candVal });
      }
    }

    // Refine start & end turnaround indices (snap out of flat dwell regions at start/end)
    // A rep is spanned by extrema[k] -> extrema[k+1] -> extrema[k+2] (same type at both ends)
    const rawReps = [];
    for (let k = 0; k + 2 < extrema.length; k += 2) {
      const eStart = extrema[k];
      const eMid = extrema[k + 1];
      const eEnd = extrema[k + 2];

      // Trim idle plateau before eStart / after eEnd by snapping toward active slope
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

    // 2. Edge unrack/rerack outlier rejection when we have >= 3 candidate reps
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
      // Normalized vertical position: 0 = bottom (maxY), 1 = top (minY)
      yNorm[i] = (maxY - pts[i].y) / rom;
      dxNorm[i] = (pts[i].x - meanX) / rom;
      const aVert = Number.isFinite(pts[i].aVert) ? pts[i].aVert : 0;
      aNorm[i] = aVert;
    }
    const maxAbsA = Math.max(1e-3, ...aNorm.map((v) => Math.abs(v)));
    const aScaled = aNorm.map((v) => v / maxAbsA);

    const resampled = resampleMultiChannel([yNorm, dxNorm, aScaled], RESAMPLE_LEN);
    const midRel = rep.midIdx !== undefined
      ? clamp((rep.midIdx - rep.startIdx) / Math.max(1, rep.endIdx - rep.startIdx), 0.15, 0.85)
      : 0.5;

    return {
      channels: resampled, // [yNorm[64], dxNorm[64], aScaled[64]]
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

    // 1. Shape & Path DTW distance (0..100)
    const dtwDist = bandedDtwDistance(feat.channels, template.mu, template.sigma, DTW_BAND);
    const shapeScore = Math.round(clamp(100 * Math.exp(-0.55 * Math.max(0, dtwDist - 0.18)), 0, 100));

    // 2. Tempo & Split Consistency (0..100)
    const durErr = Math.abs(feat.durSec - template.meanDurSec) / Math.max(0.4, template.meanDurSec);
    const splitErr = Math.abs(feat.splitRatio - template.meanSplitRatio);
    const tempoScore = Math.round(clamp(100 * Math.exp(-1.5 * durErr - 2.2 * splitErr), 0, 100));

    // 3. ROM & Accel Intensity Consistency (0..100)
    const romErr = Math.abs(feat.romPx - template.meanRomPx) / Math.max(12, template.meanRomPx);
    const accErr = Math.abs(feat.peakAccel - template.meanPeakAccel) / Math.max(20, template.meanPeakAccel);
    const intensityScore = Math.round(clamp(100 * Math.exp(-1.4 * romErr - 0.85 * accErr), 0, 100));

    const total = Math.round(0.50 * shapeScore + 0.25 * tempoScore + 0.25 * intensityScore);
    return { total, shapeScore, tempoScore, intensityScore, durSec: feat.durSec, romPx: feat.romPx };
  }

  // ---------- 2. MMC / Inertial Accelerometer Signal Definition, Trimming & Segmentation ----------
  /**
   * Trim leading/trailing dead-time from raw [{ tSec, aDom, jerk }] samples and segment clean reps.
   * Uses adaptive noise floor sigmaNoise to gate active intervals, snaps to zero crossings,
   * and rejects partial setup/put-down edge reps.
   */
  function trimAndSegmentMmc(samples, sigmaNoise = 0.10) {
    if (!Array.isArray(samples) || samples.length < 24) {
      return { trimmedSamples: [], reps: [], trimSummary: { totalSamples: samples?.length || 0, keptSamples: 0, droppedEdgeReps: 0 } };
    }

    const noise = clamp(sigmaNoise || 0.10, 0.04, 0.45);
    const absVals = samples.map((s) => Math.abs(s.aDom));
    const maxAbs = Math.max(...absVals);
    if (maxAbs < Math.max(0.55, 4.5 * noise)) {
      return { trimmedSamples: [], reps: [], trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 } };
    }

    const gateEnter = Math.max(4.2 * noise, 0.22 * maxAbs);
    const gateExit = Math.max(2.0 * noise, 0.10 * maxAbs);

    // 1. Find global active span [firstActive, lastActive] snapped outward to zero-crossings / quiet points
    let firstActive = -1;
    let hold = 0;
    for (let i = 0; i < samples.length; i += 1) {
      if (Math.abs(samples[i].aDom) >= gateEnter) {
        hold += 1;
        if (hold >= 2) {
          firstActive = i - 1;
          break;
        }
      } else {
        hold = 0;
      }
    }
    if (firstActive < 0) {
      return { trimmedSamples: [], reps: [], trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 } };
    }

    let lastActive = -1;
    hold = 0;
    for (let i = samples.length - 1; i >= firstActive; i -= 1) {
      if (Math.abs(samples[i].aDom) >= gateEnter) {
        hold += 1;
        if (hold >= 2) {
          lastActive = i + 1;
          break;
        }
      } else {
        hold = 0;
      }
    }
    if (lastActive <= firstActive) lastActive = samples.length - 1;

    // Snap outward to nearest zero crossing or quiet point (<= gateExit) within 0.45s
    while (firstActive > 0 && Math.abs(samples[firstActive].aDom) > gateExit) {
      if (samples[firstActive].aDom * samples[firstActive - 1].aDom <= 0) break;
      firstActive -= 1;
    }
    while (lastActive < samples.length - 1 && Math.abs(samples[lastActive].aDom) > gateExit) {
      if (samples[lastActive].aDom * samples[lastActive + 1].aDom <= 0) break;
      lastActive += 1;
    }

    const active = samples.slice(firstActive, lastActive + 1);
    if (active.length < 18) {
      return { trimmedSamples: [], reps: [], trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 } };
    }

    // 2. Segment bipolar cycles (positive concentric impulse -> negative eccentric braking -> return)
    // Determine dominant first-impulse sign from first major excursion
    let domSign = 1;
    for (let i = 0; i < active.length; i += 1) {
      if (Math.abs(active[i].aDom) >= gateEnter) {
        domSign = active[i].aDom >= 0 ? 1 : -1;
        break;
      }
    }

    const reps = [];
    let state = 'WAIT';
    let repStart = 0;
    let peakPos = 0;
    let peakNeg = 0;
    let exitCount = 0;

    for (let i = 0; i < active.length; i += 1) {
      const sa = active[i].aDom * domSign;
      if (state === 'WAIT') {
        if (sa > gateEnter) {
          // Walk back slightly to nearest zero crossing for clean onset
          repStart = i;
          while (repStart > 0 && active[repStart].aDom * domSign > gateExit * 0.5) {
            repStart -= 1;
          }
          state = 'POS';
          peakPos = sa;
          peakNeg = 0;
          exitCount = 0;
        }
      } else if (state === 'POS') {
        if (sa > peakPos) peakPos = sa;
        if (sa < -gateEnter) {
          state = 'NEG';
          peakNeg = -sa;
          exitCount = 0;
        }
      } else if (state === 'NEG') {
        if (-sa > peakNeg) peakNeg = -sa;
        if (Math.abs(sa) < gateExit) exitCount += 1;
        else exitCount = 0;

        const nextRepStart = sa > gateEnter;
        const durSec = active[i].tSec - active[repStart].tSec;
        if ((exitCount >= 3 || nextRepStart) && durSec >= 0.45) {
          reps.push({
            startIdx: firstActive + repStart,
            endIdx: firstActive + i,
            durSec,
            peakPos,
            peakNeg,
            domSign,
            slice: active.slice(repStart, i + 1),
          });
          if (nextRepStart) {
            repStart = i;
            while (repStart > 0 && active[repStart].aDom * domSign > gateExit * 0.5 && repStart > i - 4) {
              repStart -= 1;
            }
            state = 'POS';
            peakPos = sa;
            peakNeg = 0;
            exitCount = 0;
          } else {
            state = 'WAIT';
          }
        }
      }
    }

    // Close trailing NEG segment at end of active span if valid
    if (state === 'NEG' && active.length - 1 > repStart) {
      const durSec = active[active.length - 1].tSec - active[repStart].tSec;
      if (durSec >= 0.45 && peakNeg >= gateEnter) {
        reps.push({
          startIdx: firstActive + repStart,
          endIdx: lastActive,
          durSec,
          peakPos,
          peakNeg,
          domSign,
          slice: active.slice(repStart),
        });
      }
    }

    if (reps.length === 0) {
      return { trimmedSamples: [], reps: [], trimSummary: { totalSamples: samples.length, keptSamples: 0, droppedEdgeReps: 0 } };
    }

    // 3. Reject edge setup/put-down outlier reps
    let cleanReps = reps;
    let droppedEdgeReps = 0;
    if (reps.length >= 3) {
      const medPos = median(reps.map((r) => r.peakPos));
      const medDur = median(reps.map((r) => r.durSec));
      const isOutlier = (r) => (
        r.peakPos < medPos * 0.48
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

    const trimmedSamples = cleanReps.flatMap((r) => r.slice);
    return {
      trimmedSamples,
      reps: cleanReps,
      trimSummary: {
        totalSamples: samples.length,
        keptSamples: trimmedSamples.length,
        droppedEdgeReps,
      },
    };
  }

  function extractMmcRepFeatures(rep) {
    const pts = rep.slice || rep;
    const n = pts.length;
    const domSign = rep.domSign || 1;
    const durSec = Math.max(0.2, pts[n - 1].tSec - pts[0].tSec);

    // Integrate signed acceleration to get relative velocity proxy (zero-mean detrended)
    const aArr = pts.map((p) => p.aDom * domSign);
    const vArr = new Array(n).fill(0);
    for (let i = 1; i < n; i += 1) {
      const dt = clamp(pts[i].tSec - pts[i - 1].tSec, 0.004, 0.1);
      vArr[i] = vArr[i - 1] + 0.5 * (aArr[i] + aArr[i - 1]) * dt;
    }
    // Linear baseline drift removal on vArr
    const vEnd = vArr[n - 1];
    for (let i = 0; i < n; i += 1) {
      vArr[i] -= (i / Math.max(1, n - 1)) * vEnd;
    }

    const peakPos = Math.max(0.2, ...aArr);
    const peakNeg = Math.max(0.2, ...aArr.map((v) => -v));
    const scaleA = Math.max(peakPos, peakNeg);
    const scaleV = Math.max(0.05, ...vArr.map((v) => Math.abs(v)));

    const aNorm = aArr.map((v) => v / scaleA);
    const vNorm = vArr.map((v) => v / scaleV);

    // RMS normalized jerk (smoothness penalty)
    const rmsJerk = Math.sqrt(mean(pts.map((p) => (p.jerk || 0) * (p.jerk || 0))));

    return {
      channels: resampleMultiChannel([aNorm, vNorm], RESAMPLE_LEN),
      durSec,
      peakPos,
      peakNeg,
      rmsJerk,
    };
  }

  function buildMmcTemplate(reps) {
    if (!Array.isArray(reps) || reps.length === 0) return null;
    const feats = reps.map(extractMmcRepFeatures);
    const numCh = 2;
    const mu = Array.from({ length: numCh }, () => new Array(RESAMPLE_LEN).fill(0));
    const sigma = Array.from({ length: numCh }, () => new Array(RESAMPLE_LEN).fill(0.24));

    for (let c = 0; c < numCh; c += 1) {
      for (let i = 0; i < RESAMPLE_LEN; i += 1) {
        const vals = feats.map((f) => f.channels[c][i]);
        const m = mean(vals);
        mu[c][i] = Number(m.toFixed(4));
        if (vals.length >= 2) {
          const v = vals.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (vals.length - 1);
          sigma[c][i] = Number(clamp(Math.sqrt(v), 0.14, 0.65).toFixed(4));
        } else {
          sigma[c][i] = 0.24;
        }
      }
    }

    return {
      kind: 'mmc',
      repCount: feats.length,
      createdAt: new Date().toISOString(),
      mu,
      sigma,
      meanDurSec: Number(mean(feats.map((f) => f.durSec)).toFixed(2)),
      meanPeakPos: Number(mean(feats.map((f) => f.peakPos)).toFixed(2)),
      meanPeakNeg: Number(mean(feats.map((f) => f.peakNeg)).toFixed(2)),
      meanRmsJerk: Number(mean(feats.map((f) => f.rmsJerk)).toFixed(2)),
    };
  }

  function scoreMmcRep(rep, template) {
    if (!template || !template.mu) return null;
    const feat = extractMmcRepFeatures(rep);

    // 1. Waveform & Velocity Profile Similarity (0..100)
    const dtwDist = bandedDtwDistance(feat.channels, template.mu, template.sigma, DTW_BAND);
    const shapeScore = Math.round(clamp(100 * Math.exp(-0.55 * Math.max(0, dtwDist - 0.18)), 0, 100));

    // 2. Tempo Consistency (0..100)
    const durErr = Math.abs(feat.durSec - template.meanDurSec) / Math.max(0.4, template.meanDurSec);
    const tempoScore = Math.round(clamp(100 * Math.exp(-1.7 * durErr), 0, 100));

    // 3. Force / Eccentric Control Consistency (0..100)
    const posErr = Math.abs(feat.peakPos - template.meanPeakPos) / Math.max(0.5, template.meanPeakPos);
    const negErr = Math.abs(feat.peakNeg - template.meanPeakNeg) / Math.max(0.5, template.meanPeakNeg);
    const intensityScore = Math.round(clamp(100 * Math.exp(-1.1 * posErr - 1.1 * negErr), 0, 100));

    const total = Math.round(0.45 * shapeScore + 0.25 * tempoScore + 0.30 * intensityScore);
    return {
      total,
      shapeScore,
      tempoScore,
      intensityScore,
      durSec: feat.durSec,
      peakPos: feat.peakPos,
      peakNeg: feat.peakNeg,
    };
  }

  const api = {
    RESAMPLE_LEN,
    trimAndSegmentBarPath,
    extractBarPathRepFeatures,
    buildBarPathTemplate,
    scoreBarPathRep,
    trimAndSegmentMmc,
    extractMmcRepFeatures,
    buildMmcTemplate,
    scoreMmcRep,
  };

  if (typeof window !== 'undefined') window.SignalTemplate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
