const REPLAY_STEP_SEC = 1 / 15; // 15 fps -> ~45 frames in 3s calibration, ~200ms object detector every 3 frames

function seekVideo(videoEl, timeSec) {
  if (Math.abs(videoEl.currentTime - timeSec) < 1e-4) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      videoEl.removeEventListener("seeked", done);
      resolve();
    };
    videoEl.addEventListener("seeked", done);
    videoEl.currentTime = timeSec;
    setTimeout(done, 500);
  });
}

function loadVideoUrl(videoEl, url) {
  return new Promise((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Failed to load replay video: ${url}`));
    };
    const cleanup = () => {
      videoEl.removeEventListener("loadeddata", onLoaded);
      videoEl.removeEventListener("error", onError);
    };
    videoEl.srcObject = null;
    videoEl.src = url;
    videoEl.load();
    videoEl.addEventListener("loadeddata", onLoaded);
    videoEl.addEventListener("error", onError);
  });
}

function summarizeMetrics(samples) {
  if (!samples.length) {
    return null;
  }
  const vals = (key) =>
    samples
      .map((s) => s[key])
      .filter((v) => typeof v === "number" && Number.isFinite(v));
  const stat = (arr) =>
    arr.length
      ? {
          min: Number(Math.min(...arr).toFixed(3)),
          max: Number(Math.max(...arr).toFixed(3)),
        }
      : null;

  return {
    H: stat(vals("H")),
    T: stat(vals("T")),
    W: stat(vals("W")),
    E: stat(vals("E")),
    F: stat(vals("F")),
    noseOffsetRatio: stat(vals("noseOffsetRatio")),
  };
}

export function mountDevReplay(ctx) {
  const topbarActions = document.querySelector(".topbar-actions, .header-actions");
  if (!topbarActions) {
    return;
  }

  const replayBtn = document.createElement("button");
  replayBtn.type = "button";
  replayBtn.className = "ctrl-btn";
  replayBtn.textContent = "Dev Replay";
  topbarActions.prepend(replayBtn);

  const panel = document.createElement("section");
  panel.style.cssText =
    "position:fixed;bottom:14px;right:14px;width:min(460px,calc(100vw - 28px));max-height:70vh;overflow:auto;z-index:9999;background:#0b1220;border:1px solid #2b3c5a;border-radius:12px;padding:12px;font-family:ui-monospace,monospace;font-size:12px;color:#eef4ff;box-shadow:0 16px 40px rgba(0,0,0,0.6);display:none;";
  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <strong style="color:#38bdf8;">DEV REPLAY (Excluded from prod)</strong>
      <button id="dev-replay-close" type="button" style="background:#1e293b;color:#eef4ff;border:1px solid #334155;border-radius:6px;padding:2px 8px;cursor:pointer;">Close</button>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
      <select id="dev-clip-select" style="flex:1;background:#111a2a;color:#eef4ff;border:1px solid #334155;border-radius:6px;padding:4px 6px;"></select>
      <button id="dev-run-one" type="button" style="background:#1e293b;color:#eef4ff;border:1px solid #334155;border-radius:6px;padding:4px 8px;cursor:pointer;">Run Clip</button>
      <button id="dev-run-all" type="button" style="background:#38bdf8;color:#05111b;font-weight:700;border:none;border-radius:6px;padding:4px 10px;cursor:pointer;">Run All Clips</button>
    </div>
    <input id="dev-file-input" type="file" accept="video/*" style="margin-bottom:8px;width:100%;font-size:11px;" />
    <pre id="dev-replay-log" style="margin:0;white-space:pre-wrap;word-break:break-word;color:#cbd5e1;max-height:42vh;overflow:auto;"></pre>
  `;
  document.body.appendChild(panel);

  const selectEl = panel.querySelector("#dev-clip-select");
  const runOneBtn = panel.querySelector("#dev-run-one");
  const runAllBtn = panel.querySelector("#dev-run-all");
  const closeBtn = panel.querySelector("#dev-replay-close");
  const fileInput = panel.querySelector("#dev-file-input");
  const logEl = panel.querySelector("#dev-replay-log");

  const log = (msg) => {
    logEl.textContent += `${msg}\n`;
    logEl.scrollTop = logEl.scrollHeight;
    console.log("[DEV_REPLAY]", msg);
  };

  async function fetchClipList() {
    try {
      const res = await fetch("/__dev/clips");
      const data = await res.json();
      selectEl.innerHTML = "";
      for (const clip of data.clips || []) {
        const opt = document.createElement("option");
        opt.value = `/test-clips/${clip}`;
        opt.textContent = clip;
        selectEl.appendChild(opt);
      }
      return data.clips || [];
    } catch {
      return [];
    }
  }

  async function runSingleClip(url, name, { calibrate = false, trace = false } = {}) {
    await ctx.ensureModels();
    ctx.stopLoopAndStream();
    ctx.setReplayActive(true);
    ctx.showStage();

    ctx.postureTracker.setMode("demo");
    ctx.blinkTracker.setMode("demo");
    ctx.updateModeButton();

    if (calibrate) {
      ctx.resetRun({ keepBaseline: false });
    } else {
      ctx.resetRun({ keepBaseline: true });
    }

    await loadVideoUrl(ctx.videoEl, url);
    const duration = ctx.videoEl.duration;
    const baseTs = Math.max(ctx.getLastTimestampMs() + 100, performance.now());

    if (calibrate) {
      ctx.postureTracker.startCalibration(baseTs);
    }

    const statesSeen = new Set();
    const signalsSeen = new Set();
    const pauseReasonsSeen = new Set();
    const triggerReasonsSeen = new Set();
    const rawSamples = [];
    const traceLog = [];
    let enteredBad = false;
    let straightenUpSeen = false;
    let lookingAwaySeen = false;
    let eyeWarnSeen = false;
    let coolantFlushes = 0;
    let minShield = 100;
    let minHull = 100;
    let maxBadHoldMs = 0;
    let maxBlinks = 0;
    let maxForwardVisibleMs = 0;
    let finalSnapshot = null;

    const t0 = performance.now();
    let totalSeekMs = 0;
    let totalInferMs = 0;
    let framesProcessed = 0;

    for (
      let tSec = 0;
      tSec < Math.max(0, duration - 0.02);
      tSec += REPLAY_STEP_SEC
    ) {
      const s0 = performance.now();
      await seekVideo(ctx.videoEl, tSec);
      const s1 = performance.now();
      totalSeekMs += s1 - s0;
      const ts = baseTs + Math.round(tSec * 1000);
      const frame = ctx.processVideoFrame(ts);
      const inferNow = performance.now() - s1;
      totalInferMs += inferNow;
      framesProcessed += 1;
      if (framesProcessed <= 3 || framesProcessed % 30 === 0) {
        log(`  [${name}] frame=${framesProcessed} t=${tSec.toFixed(2)}s seek=${Math.round(s1 - s0)}ms infer=${Math.round(inferNow)}ms state=${frame.postureSnapshot.state}`);
      }
      const p = frame.postureSnapshot;
      const d = frame.drinkSnapshot;
      const b = frame.blinkSnapshot;
      finalSnapshot = frame;

      statesSeen.add(p.state);
      signalsSeen.add(p.signal);
      if (p.pauseReason) pauseReasonsSeen.add(p.pauseReason);
      for (const r of p.triggerReasons) triggerReasonsSeen.add(r);
      if (p.enteredBad) enteredBad = true;
      if (p.straightenUp) straightenUpSeen = true;
      if (p.lookingAway) lookingAwaySeen = true;
      if (b.warn) eyeWarnSeen = true;
      if (frame.drinkTriggeredThisFrame) coolantFlushes += 1;

      minShield = Math.min(minShield, p.shield);
      minHull = Math.min(minHull, p.hull);
      maxBadHoldMs = Math.max(maxBadHoldMs, p.badHoldMs);
      maxBlinks = Math.max(maxBlinks, b.totalBlinks);
      maxForwardVisibleMs = Math.max(maxForwardVisibleMs, b.visibleMs);

      if (p.rawMetrics) {
        rawSamples.push({ tSec: Number(tSec.toFixed(2)), ...p.rawMetrics });
      }
      if (trace) {
        traceLog.push({
          t: Number(tSec.toFixed(2)),
          st: p.state,
          sig: p.signal,
          pause: p.pauseReason,
          lookAway: p.lookingAway,
          badHold: p.badHoldMs,
          H: p.rawMetrics?.H !== null && p.rawMetrics?.H !== undefined ? Number(p.rawMetrics.H.toFixed(3)) : null,
          W: p.rawMetrics?.W !== null && p.rawMetrics?.W !== undefined ? Number(p.rawMetrics.W.toFixed(3)) : null,
          E: p.rawMetrics?.E !== null && p.rawMetrics?.E !== undefined ? Number(p.rawMetrics.E.toFixed(3)) : null,
          T: p.rawMetrics?.T !== null && p.rawMetrics?.T !== undefined ? Number(p.rawMetrics.T.toFixed(1)) : null,
          noseY: p.rawMetrics?.noseYNorm !== null && p.rawMetrics?.noseYNorm !== undefined ? Number(p.rawMetrics.noseYNorm.toFixed(3)) : null,
          face: d.faceSource,
          detCount: d.detections.length,
          dist: d.closestDistancePx !== null ? Number(d.closestDistancePx.toFixed(1)) : null,
          thr: d.thresholdPx !== null ? Number(d.thresholdPx.toFixed(1)) : null,
          near: d.objectNearMouth,
          ready: d.ready,
          hits: `${d.nearHits}/${d.windowCount}`,
          flush: frame.drinkTriggeredThisFrame,
        });
      }
    }

    return {
      name,
      durationSec: Number(duration.toFixed(2)),
      calibrated: Boolean(ctx.postureTracker.baseline),
      baseline: ctx.postureTracker.baseline,
      calibrationError: finalSnapshot?.postureSnapshot?.calibration?.error || null,
      statesSeen: [...statesSeen],
      signalsSeen: [...signalsSeen],
      pauseReasonsSeen: [...pauseReasonsSeen],
      triggerReasonsSeen: [...triggerReasonsSeen],
      enteredBad,
      straightenUpSeen,
      lookingAwaySeen,
      eyeWarnSeen,
      coolantFlushes,
      streak: finalSnapshot?.postureSnapshot?.streak ?? 0,
      minShield: Number(minShield.toFixed(2)),
      minHull: Number(minHull.toFixed(2)),
      maxBadHoldMs,
      maxBlinks,
      maxForwardVisibleMs,
      framesProcessed,
      totalSeekMs: Math.round(totalSeekMs),
      totalInferMs: Math.round(totalInferMs),
      elapsedMs: Math.round(performance.now() - t0),
      metricRanges: summarizeMetrics(rawSamples),
      ...(trace ? { traceLog } : {}),
    };
  }

  function evaluateClipExpectation(clipName, r) {
    const base = clipName.replace(/\.[^.]+$/, "");
    if (base === "upright") {
      const ok =
        r.statesSeen.length === 1 &&
        r.statesSeen[0] === "GOOD" &&
        r.minShield === 100 &&
        r.minHull === 100;
      return { expected: "GOOD throughout", pass: ok };
    }
    if (base === "slouch" || base === "lean-in" || base === "tilt") {
      const ok = r.statesSeen.includes("BAD") && r.minShield < 100;
      return { expected: "BAD", pass: ok };
    }
    if (base === "look-sideways" || base === "bend" || base === "stretch") {
      const ok =
        !r.statesSeen.includes("BAD") &&
        r.minShield === 100 &&
        r.minHull === 100;
      return { expected: "no damage", pass: ok };
    }
    if (base === "drink") {
      const ok = r.coolantFlushes === 1 && r.streak === 1;
      return { expected: "exactly 1 Coolant Flush", pass: ok };
    }
    if (base === "no-blink") {
      const ok = r.eyeWarnSeen === true;
      return { expected: "eye warning in Demo mode", pass: ok };
    }
    return { expected: "unknown", pass: true };
  }

  async function runAllClips() {
    logEl.textContent = "";
    const clips = await fetchClipList();
    if (!clips.length) {
      log("No clips found in test-clips/.");
      return null;
    }

    const uprightClip = clips.find((c) => /^upright\./i.test(c));
    if (!uprightClip) {
      log("Missing upright clip for calibration.");
      return null;
    }

    log(`Calibrating from ${uprightClip}...`);
    const calibResult = await runSingleClip(
      `/test-clips/${uprightClip}`,
      `${uprightClip} (calibrate)`,
      { calibrate: true },
    );
    log(
      `Calibration result: calibrated=${calibResult.calibrated}, error=${calibResult.calibrationError || "none"}, baseline=${JSON.stringify(calibResult.baseline)}`,
    );

    const results = [];
    for (const clip of clips) {
      log(`Running ${clip}...`);
      const res = await runSingleClip(`/test-clips/${clip}`, clip, {
        calibrate: false,
      });
      const evalRes = evaluateClipExpectation(clip, res);
      const entry = { ...res, ...evalRes };
      results.push(entry);
      log(
        `  -> ${entry.pass ? "PASS" : "FAIL"} | expected=${entry.expected} | states=${entry.statesSeen.join(",")} | shieldMin=${entry.minShield} | hullMin=${entry.minHull} | maxBadHoldMs=${entry.maxBadHoldMs} | pauses=${entry.pauseReasonsSeen.join(",") || "none"} | lookAway=${entry.lookingAwaySeen} | flushes=${entry.coolantFlushes} | eyeWarn=${entry.eyeWarnSeen} (${entry.maxBlinks} blinks in ${(entry.maxForwardVisibleMs / 1000).toFixed(1)}s) | triggers=${entry.triggerReasonsSeen.join(";") || "none"}`,
      );
    }

    const report = { calibration: calibResult, results };
    window.__REPLAY_REPORT__ = report;
    console.log("DEV_REPLAY_REPORT", JSON.stringify(report));
    return report;
  }

  replayBtn.addEventListener("click", () => {
    panel.style.display = panel.style.display === "none" ? "block" : "none";
    fetchClipList();
  });
  closeBtn.addEventListener("click", () => {
    panel.style.display = "none";
  });
  runOneBtn.addEventListener("click", async () => {
    const url = selectEl.value;
    const name = selectEl.options[selectEl.selectedIndex]?.textContent || url;
    if (!url) return;
    const needCalib = !ctx.postureTracker.baseline;
    const res = await runSingleClip(url, name, { calibrate: needCalib });
    log(JSON.stringify(res, null, 2));
  });
  runAllBtn.addEventListener("click", () => {
    runAllClips();
  });
  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobUrl = URL.createObjectURL(file);
    const needCalib = !ctx.postureTracker.baseline;
    const res = await runSingleClip(blobUrl, file.name, { calibrate: needCalib });
    URL.revokeObjectURL(blobUrl);
    log(JSON.stringify(res, null, 2));
  });

  window.__DEV_REPLAY__ = { runAllClips, runSingleClip };

  if (new URLSearchParams(window.location.search).get("replay") === "autorun") {
    panel.style.display = "block";
    runAllClips();
  }
}
