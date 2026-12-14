import "./style.css";
import {
  FaceLandmarker,
  FilesetResolver,
  ObjectDetector,
  PoseLandmarker,
} from "@mediapipe/tasks-vision";
import {
  BAD_POSTURE_HOLD_MS,
  CALIBRATION_DURATION_MS,
  GOOD_RECOVERY_HOLD_MS,
  LANDMARK_INDEX,
  PostureTracker,
  selectWidestShouldersPose,
} from "./posture.js";
import {
  ALLOWED_DRINK_CATEGORIES,
  DrinkDetector,
  MIN_OBJECT_SCORE,
  OBJECT_DETECT_INTERVAL_MS,
  selectLargestFace,
} from "./drink.js";
import { BlinkTracker } from "./blink.js";
import { CockpitAudio } from "./audio.js";

const WASM_BASE_PATH = "/wasm";
const POSE_MODEL_PATH = "/models/pose_landmarker_lite.task";
const OBJECT_MODEL_PATH = "/models/efficientdet_lite0.tflite";
const FACE_MODEL_PATH = "/models/face_landmarker.task";

const TRACKED_POINTS = [
  { index: LANDMARK_INDEX.NOSE, label: "Nose", color: "#38bdf8" },
  { index: LANDMARK_INDEX.LEFT_EAR, label: "L Ear", color: "#a78bfa" },
  { index: LANDMARK_INDEX.RIGHT_EAR, label: "R Ear", color: "#a78bfa" },
  { index: LANDMARK_INDEX.LEFT_SHOULDER, label: "L Shoulder", color: "#34d399" },
  { index: LANDMARK_INDEX.RIGHT_SHOULDER, label: "R Shoulder", color: "#34d399" },
];

const MIN_DRAW_VISIBILITY = 0.6;

const stageEl = document.getElementById("stage");
const videoEl = document.getElementById("webcam");
const canvasEl = document.getElementById("overlay");
const ctx = canvasEl.getContext("2d");

const loadingScreenEl = document.getElementById("loading-screen");
const loadingMessageEl = document.getElementById("loading-message");
const cameraDeniedScreenEl = document.getElementById("camera-denied-screen");
const noCameraScreenEl = document.getElementById("no-camera-screen");
const noCameraTitleEl = document.getElementById("no-camera-title");
const noCameraMessageEl = document.getElementById("no-camera-message");
const deniedRetryBtnEl = document.getElementById("denied-retry-btn");
const nocamRetryBtnEl = document.getElementById("nocam-retry-btn");

const statusBadgeEl = document.getElementById("status-badge");
const modeBtnEl = document.getElementById("mode-btn");
const muteBtnEl = document.getElementById("mute-btn");
const restartBtnEl = document.getElementById("restart-btn");
const shieldValueEl = document.getElementById("shield-value");
const shieldBarEl = document.getElementById("shield-bar");
const hullValueEl = document.getElementById("hull-value");
const hullBarEl = document.getElementById("hull-bar");
const streakValueEl = document.getElementById("streak-value");
const bestStreakValueEl = document.getElementById("best-streak-value");
const hudStatusValueEl = document.getElementById("hud-status-value");

const glitchOverlayEl = document.getElementById("glitch-overlay");
const noSignalPillEl = document.getElementById("no-signal-pill");
const lookingAwayPillEl = document.getElementById("looking-away-pill");
const straightenPillEl = document.getElementById("straighten-pill");
const eyeWarningPillEl = document.getElementById("eye-warning-pill");
const coolantPillEl = document.getElementById("coolant-pill");

const startOverlayEl = document.getElementById("start-overlay");
const step2El = document.getElementById("step-2");
const step3El = document.getElementById("step-3");
const calibFeedbackEl = document.getElementById("calib-feedback");
const calibrateBtnEl = document.getElementById("calibrate-btn");

const missionFailedOverlayEl = document.getElementById("mission-failed-overlay");
const failSummaryEl = document.getElementById("fail-summary");
const failRestartBtnEl = document.getElementById("fail-restart-btn");

const debugPanelEl = document.getElementById("debug-panel");
const dbgStateEl = document.getElementById("dbg-state");
const dbgContentEl = document.getElementById("dbg-content");

const postureTracker = new PostureTracker();
const drinkDetector = new DrinkDetector();
const blinkTracker = new BlinkTracker();
const cockpitAudio = new CockpitAudio();

let poseLandmarker = null;
let objectDetector = null;
let faceLandmarker = null;
let mediaStream = null;
let animationFrameId = null;
let lastVideoTime = -1;
let lastTimestampMs = 0;
let lastObjectDetectMs = null;
let coolantFlushUntilMs = 0;
let replayActive = false;
let debugVisible = false;
let frameTimestampsMs = [];
let currentFps = 0;

function hideAllScreens() {
  loadingScreenEl.classList.add("hidden");
  cameraDeniedScreenEl.classList.add("hidden");
  noCameraScreenEl.classList.add("hidden");
  stageEl.classList.add("hidden");
}

function showLoading(message) {
  hideAllScreens();
  loadingMessageEl.textContent = message;
  loadingScreenEl.classList.remove("hidden");
  restartBtnEl.disabled = true;
}

function showCameraError(err) {
  hideAllScreens();
  restartBtnEl.disabled = true;
  const name = err?.name || "";

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    cameraDeniedScreenEl.classList.remove("hidden");
    return;
  }

  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    noCameraTitleEl.textContent = "No Camera Found";
    noCameraMessageEl.textContent =
      "No webcam was detected on this device. Connect or enable a camera and try again.";
  } else if (name === "NotReadableError" || name === "TrackStartError") {
    noCameraTitleEl.textContent = "Camera In Use";
    noCameraMessageEl.textContent =
      "Another application is using your webcam. Close it and try again.";
  } else if (name === "SecurityError") {
    noCameraTitleEl.textContent = "Secure Context Required";
    noCameraMessageEl.textContent =
      "Webcam access is only available over HTTPS or localhost.";
  } else {
    noCameraTitleEl.textContent = "Camera / Sensor Unavailable";
    noCameraMessageEl.textContent =
      err?.message || "Could not initialize webcam or vision models.";
  }
  noCameraScreenEl.classList.remove("hidden");
}

function showStage() {
  hideAllScreens();
  stageEl.classList.remove("hidden");
  restartBtnEl.disabled = false;
}

async function createTaskWithFallback(TaskClass, vision, options) {
  try {
    return await TaskClass.createFromOptions(vision, {
      ...options,
      baseOptions: { ...options.baseOptions, delegate: "GPU" },
    });
  } catch {
    return await TaskClass.createFromOptions(vision, {
      ...options,
      baseOptions: { ...options.baseOptions, delegate: "CPU" },
    });
  }
}

async function createVisionModels() {
  if (poseLandmarker && objectDetector && faceLandmarker) {
    return;
  }

  const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);

  if (!poseLandmarker) {
    poseLandmarker = await createTaskWithFallback(PoseLandmarker, vision, {
      baseOptions: { modelAssetPath: POSE_MODEL_PATH },
      runningMode: "VIDEO",
      numPoses: 2,
    });
  }

  if (!objectDetector) {
    objectDetector = await createTaskWithFallback(ObjectDetector, vision, {
      baseOptions: { modelAssetPath: OBJECT_MODEL_PATH },
      runningMode: "VIDEO",
      categoryAllowlist: [...ALLOWED_DRINK_CATEGORIES],
      scoreThreshold: MIN_OBJECT_SCORE,
    });
  }

  if (!faceLandmarker) {
    faceLandmarker = await createTaskWithFallback(FaceLandmarker, vision, {
      baseOptions: { modelAssetPath: FACE_MODEL_PATH },
      runningMode: "VIDEO",
      numFaces: 2,
      outputFaceBlendshapes: true,
    });
  }
}

async function requestCameraStream() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "This browser does not support webcam capture (getUserMedia).",
    );
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false,
    });
  } catch (err) {
    if (err?.name === "OverconstrainedError") {
      return await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    }
    throw err;
  }
}

function waitForVideoReady(video) {
  return new Promise((resolve, reject) => {
    const onLoadedData = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Failed to load webcam video stream."));
    };
    const cleanup = () => {
      video.removeEventListener("loadeddata", onLoadedData);
      video.removeEventListener("error", onError);
    };

    if (
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0
    ) {
      resolve();
      return;
    }

    video.addEventListener("loadeddata", onLoadedData);
    video.addEventListener("error", onError);
  });
}

function syncCanvasToVideo() {
  const { videoWidth, videoHeight } = videoEl;
  if (!videoWidth || !videoHeight) {
    return;
  }

  if (canvasEl.width !== videoWidth || canvasEl.height !== videoHeight) {
    canvasEl.width = videoWidth;
    canvasEl.height = videoHeight;
  }

  stageEl.style.setProperty("--video-aspect", `${videoWidth} / ${videoHeight}`);
}

function isLandmarkDrawable(lm) {
  return Boolean(
    lm &&
      (lm.visibility === undefined || lm.visibility >= MIN_DRAW_VISIBILITY) &&
      lm.x >= 0 &&
      lm.x <= 1 &&
      lm.y >= 0 &&
      lm.y <= 1,
  );
}

function toMirroredCanvasPoint(landmark) {
  // Video display is mirrored with CSS scaleX(-1), so mirror X when drawing
  // while keeping unmirrored pixel coordinates for all calculations.
  return {
    x: (1 - landmark.x) * canvasEl.width,
    y: landmark.y * canvasEl.height,
  };
}

function drawLandmarks(landmarks, drinkSnapshot) {
  ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);

  if (drinkSnapshot?.detections?.length) {
    for (const det of drinkSnapshot.detections) {
      const box = det.boundingBox;
      const mirroredX = canvasEl.width - (box.originX + box.width);
      const isNear = drinkSnapshot.objectNearMouth;

      ctx.save();
      ctx.strokeStyle = isNear ? "#34d399" : "#fbbf24";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(mirroredX, box.originY, box.width, box.height);

      const label = `${det.categoryName} ${(det.score * 100).toFixed(0)}%`;
      ctx.font = "600 12px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = isNear ? "#34d399" : "#fbbf24";
      ctx.strokeStyle = "rgba(7, 11, 18, 0.85)";
      ctx.lineWidth = 3;
      const textY = Math.max(14, box.originY - 6);
      ctx.strokeText(label, mirroredX + 4, textY);
      ctx.fillText(label, mirroredX + 4, textY);
      ctx.restore();
    }
  }

  if (drinkSnapshot?.mouthPx) {
    const mouthX = canvasEl.width - drinkSnapshot.mouthPx.x;
    const mouthY = drinkSnapshot.mouthPx.y;
    ctx.save();
    ctx.beginPath();
    ctx.arc(mouthX, mouthY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle =
      drinkSnapshot.faceSource === "cached" ? "#fbbf24" : "#f472b6";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#070b12";
    ctx.stroke();
    ctx.restore();
  }

  if (!landmarks || landmarks.length === 0) {
    return;
  }

  const leftShoulder = landmarks[LANDMARK_INDEX.LEFT_SHOULDER];
  const rightShoulder = landmarks[LANDMARK_INDEX.RIGHT_SHOULDER];
  if (isLandmarkDrawable(leftShoulder) && isLandmarkDrawable(rightShoulder)) {
    const p1 = toMirroredCanvasPoint(leftShoulder);
    const p2 = toMirroredCanvasPoint(rightShoulder);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = "rgba(52, 211, 153, 0.75)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  const leftEar = landmarks[LANDMARK_INDEX.LEFT_EAR];
  const rightEar = landmarks[LANDMARK_INDEX.RIGHT_EAR];
  if (isLandmarkDrawable(leftEar) && isLandmarkDrawable(rightEar)) {
    const p1 = toMirroredCanvasPoint(leftEar);
    const p2 = toMirroredCanvasPoint(rightEar);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = "rgba(167, 139, 250, 0.6)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  for (const point of TRACKED_POINTS) {
    const lm = landmarks[point.index];
    if (!isLandmarkDrawable(lm)) {
      continue;
    }

    const { x, y } = toMirroredCanvasPoint(lm);

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fillStyle = point.color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#070b12";
    ctx.stroke();

    ctx.font = "600 12px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "#eef4ff";
    ctx.strokeStyle = "rgba(7, 11, 18, 0.85)";
    ctx.lineWidth = 3;
    ctx.strokeText(point.label, x + 10, y + 4);
    ctx.fillText(point.label, x + 10, y + 4);
    ctx.restore();
  }
}

function fmt(value, digits = 3) {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "—";
}

function fmtPct(ratio) {
  return typeof ratio === "number" && Number.isFinite(ratio)
    ? `${(ratio * 100).toFixed(1)}%`
    : "—";
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function updateAudioButton() {
  const muted = cockpitAudio.muted;
  muteBtnEl.textContent = muted ? "Audio: Muted" : "Audio: On";
  muteBtnEl.classList.toggle("is-muted", muted);
}

function updateModeButton() {
  const isWork = postureTracker.mode === "work";
  modeBtnEl.textContent = isWork ? "Mode: Work (15s)" : "Mode: Demo (3s)";
  modeBtnEl.classList.toggle("is-work", isWork);
}

function renderUI(
  snapshot,
  drinkSnapshot = drinkDetector.getSnapshot(lastTimestampMs || performance.now()),
  blinkSnapshot = blinkTracker.getSnapshot(),
) {
  const isNoSignal = snapshot.signal === "NO SIGNAL";
  const inGameOrCalib =
    snapshot.state !== "UNCALIBRATED" && snapshot.state !== "MISSION_FAILED";
  const showBadGlitch =
    snapshot.state === "BAD" && !snapshot.frozen && !snapshot.damagePaused;

  glitchOverlayEl.classList.toggle("hidden", !showBadGlitch);
  noSignalPillEl.classList.toggle("hidden", !isNoSignal || !inGameOrCalib);
  lookingAwayPillEl.classList.toggle(
    "hidden",
    !snapshot.lookingAway || isNoSignal || !inGameOrCalib,
  );
  straightenPillEl.classList.toggle(
    "hidden",
    !snapshot.straightenUp || snapshot.state !== "GOOD" || snapshot.frozen,
  );
  eyeWarningPillEl.classList.toggle("hidden", !blinkSnapshot.warn);
  const currentTs = lastTimestampMs || performance.now();
  coolantPillEl.classList.toggle("hidden", currentTs > coolantFlushUntilMs);

  const shieldVal = Math.max(0, Math.min(100, snapshot.shield));
  const hullVal = Math.max(0, Math.min(100, snapshot.hull));
  shieldValueEl.textContent = String(Math.round(shieldVal));
  shieldBarEl.style.width = `${shieldVal.toFixed(1)}%`;
  hullValueEl.textContent = String(Math.round(hullVal));
  hullBarEl.style.width = `${hullVal.toFixed(1)}%`;
  streakValueEl.textContent = String(snapshot.streak);
  bestStreakValueEl.textContent = `Best: ${snapshot.bestStreak}`;
  hudStatusValueEl.textContent = snapshot.status;

  statusBadgeEl.className = "status-badge";
  if (snapshot.state === "MISSION_FAILED") {
    statusBadgeEl.textContent = "MISSION FAILED";
    statusBadgeEl.classList.add("status-bad");
  } else if (snapshot.state === "CALIBRATING") {
    const { elapsedMs, minDurationMs, timeoutMs, frameCount, minFrames } =
      snapshot.calibration;
    if (elapsedMs < minDurationMs) {
      const remaining = Math.max(0, (minDurationMs - elapsedMs) / 1000);
      statusBadgeEl.textContent = `CALIBRATING ${remaining.toFixed(1)}s`;
    } else {
      const timeoutLeft = Math.max(0, (timeoutMs - elapsedMs) / 1000);
      statusBadgeEl.textContent = `CALIBRATING ${frameCount}/${minFrames}f (${timeoutLeft.toFixed(1)}s)`;
    }
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.state === "UNCALIBRATED") {
    statusBadgeEl.textContent = "STANDBY";
    statusBadgeEl.classList.add("status-neutral");
  } else if (isNoSignal) {
    statusBadgeEl.textContent = "NO SIGNAL";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.settling) {
    statusBadgeEl.textContent = "SETTLING";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.damagePaused) {
    statusBadgeEl.textContent = snapshot.pauseReason
      ? `PAUSED (${snapshot.pauseReason.toUpperCase()})`
      : "DAMAGE PAUSED";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.lookingAway) {
    statusBadgeEl.textContent =
      snapshot.state === "BAD" ? "LOOKING AWAY (BAD)" : "LOOKING AWAY";
    statusBadgeEl.classList.add(
      snapshot.state === "BAD" ? "status-bad" : "status-warn",
    );
  } else if (snapshot.straightenUp) {
    statusBadgeEl.textContent = "STRAIGHTEN UP";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.state === "GOOD") {
    statusBadgeEl.textContent = "UPRIGHT";
    statusBadgeEl.classList.add("status-good");
  } else if (snapshot.state === "BAD") {
    statusBadgeEl.textContent = "BAD POSTURE";
    statusBadgeEl.classList.add("status-bad");
  }

  // 3-step start overlay shown only before calibration finishes (no recalibration during game)
  const showStartOverlay =
    snapshot.state === "UNCALIBRATED" || snapshot.state === "CALIBRATING";
  startOverlayEl.classList.toggle("hidden", !showStartOverlay);

  if (snapshot.state === "CALIBRATING") {
    const {
      elapsedMs,
      minDurationMs,
      timeoutMs,
      frameCount,
      minFrames,
      topRejectionReason,
      topRejectionCount,
    } = snapshot.calibration;
    const fpsText = `${Math.round(currentFps)} FPS`;
    const topReasonText = topRejectionReason
      ? `${topRejectionReason} (${topRejectionCount})`
      : "none";
    calibrateBtnEl.disabled = true;
    if (elapsedMs < minDurationMs) {
      const remaining = Math.max(0, (minDurationMs - elapsedMs) / 1000);
      calibrateBtnEl.textContent = `Calibrating… ${remaining.toFixed(1)}s`;
    } else {
      const timeoutLeft = Math.max(0, (timeoutMs - elapsedMs) / 1000);
      calibrateBtnEl.textContent = `Collecting frames… ${frameCount}/${minFrames} (${timeoutLeft.toFixed(1)}s left)`;
    }
    step2El.className = "step-item step-active";
    step3El.className = "step-item";
    calibFeedbackEl.textContent = `Hold upright (|T| <= 10°): ${frameCount}/${minFrames}+ valid frames • ${(elapsedMs / 1000).toFixed(1)}s / ${(timeoutMs / 1000).toFixed(0)}s • ${fpsText} • Top reason: ${topReasonText}`;
    calibFeedbackEl.className = "calib-feedback";
  } else if (snapshot.state === "UNCALIBRATED") {
    calibrateBtnEl.disabled = false;
    calibrateBtnEl.textContent = "Calibrate & Enable Audio (3s)";
    step2El.className = "step-item step-active";
    step3El.className = "step-item";
    if (snapshot.calibration.error) {
      const fpsText = `${Math.round(currentFps)} FPS`;
      const topReasonText = snapshot.calibration.topRejectionReason
        ? `${snapshot.calibration.topRejectionReason} (${snapshot.calibration.topRejectionCount})`
        : "none";
      calibFeedbackEl.textContent = `${snapshot.calibration.error} • ${fpsText} • Top reason: ${topReasonText}`;
      calibFeedbackEl.className = "calib-feedback is-error";
    } else {
      calibFeedbackEl.className = "calib-feedback hidden";
    }
  }

  // Mission Failed overlay
  const showFail = snapshot.state === "MISSION_FAILED";
  missionFailedOverlayEl.classList.toggle("hidden", !showFail);
  if (showFail) {
    failSummaryEl.textContent = `Drinks this game: ${snapshot.streak} • Best streak: ${snapshot.bestStreak}`;
  }

  if (!debugVisible) {
    return;
  }

  dbgStateEl.textContent = `${snapshot.state} | ${snapshot.signal}`;
  const raw = snapshot.rawMetrics;
  const roll = snapshot.rollingMetrics;
  const base = snapshot.baseline;
  const reasons =
    snapshot.triggerReasons.length > 0
      ? snapshot.triggerReasons
      : snapshot.activeReasons;

  dbgContentEl.innerHTML = `
    <div class="debug-section">
      <div class="debug-section-title">Game & Audio</div>
      <div class="debug-row"><span>Mode / Hold</span><span>${escapeHtml(snapshot.mode)} (${(snapshot.badHoldLimitMs / 1000).toFixed(0)}s)</span></div>
      <div class="debug-row"><span>FPS</span><span>${currentFps.toFixed(1)}</span></div>
      <div class="debug-row"><span>Status</span><span>${escapeHtml(snapshot.status)}</span></div>
      <div class="debug-row"><span>Pause Reason</span><span>${escapeHtml(snapshot.pauseReason || (snapshot.lookingAway ? "Looking away" : "None"))}</span></div>
      <div class="debug-row"><span>Shield / Hull</span><span>${shieldVal.toFixed(1)} / ${hullVal.toFixed(1)}</span></div>
      <div class="debug-row"><span>Streak / Best</span><span>${snapshot.streak} / ${snapshot.bestStreak}</span></div>
      <div class="debug-row"><span>Audio</span><span>${cockpitAudio.muted ? "Muted" : cockpitAudio.ctx?.state || "Locked"}</span></div>
    </div>

    <div class="debug-section">
      <div class="debug-section-title">Signal & Reason</div>
      <div class="debug-row"><span>Signal</span><span>${escapeHtml(snapshot.signal)}</span></div>
      ${
        snapshot.noSignalReason
          ? `<div class="debug-reason">${escapeHtml(snapshot.noSignalReason)}</div>`
          : ""
      }
      <div class="debug-row"><span>Nose Offset</span><span>${fmtPct(raw?.noseOffsetRatio)}</span></div>
      <div class="debug-row"><span>Ear / Shoulder px</span><span>${fmt(raw?.earDistPx, 1)} / ${fmt(raw?.shoulderWidthPx, 1)}</span></div>
    </div>

    <div class="debug-section">
      <div class="debug-section-title">Current Frame (px maths)</div>
      <div class="debug-row"><span>H / T</span><span>${fmt(raw?.H, 3)} / ${raw?.T !== null && raw?.T !== undefined ? `${fmt(raw.T, 1)}°` : "—"}</span></div>
      <div class="debug-row"><span>W / E / F</span><span>${fmt(raw?.W, 3)} / ${fmt(raw?.E, 3)} / ${fmt(raw?.F, 3)}</span></div>
    </div>

    <div class="debug-section">
      <div class="debug-section-title">1s Rolling Median (${roll?.count ?? 0}f)</div>
      <div class="debug-row"><span>H (ratio)</span><span>${fmt(roll?.H, 3)} ${base && roll?.H !== null ? `(${fmtPct(roll.H / base.H)})` : ""}</span></div>
      <div class="debug-row"><span>T (diff)</span><span>${roll?.T !== null && roll?.T !== undefined ? `${fmt(roll.T, 1)}°` : "—"} ${base && roll?.T !== null ? `(${fmt(Math.abs(roll.T - base.T), 1)}°)` : ""}</span></div>
      <div class="debug-row"><span>W (ratio)</span><span>${fmt(roll?.W, 3)} ${base && roll?.W !== null ? `(${fmtPct(roll.W / base.W)})` : ""}</span></div>
      <div class="debug-row"><span>E (ratio)</span><span>${fmt(roll?.E, 3)} ${base && roll?.E !== null ? `(${fmtPct(roll.E / base.E)})` : ""}</span></div>
      <div class="debug-row"><span>F (ratio)</span><span>${fmt(roll?.F, 3)} ${base && roll?.F !== null ? `(${fmtPct(roll.F / base.F)})` : ""}</span></div>
    </div>

    <div class="debug-section">
      <div class="debug-section-title">Baseline ${base ? `(${base.frameCount}f, std ${(base.hStdRatio * 100).toFixed(1)}%)` : ""}</div>
      <div class="debug-row"><span>H / T</span><span>${fmt(base?.H, 3)} / ${base ? `${fmt(base.T, 1)}°` : "—"}</span></div>
      <div class="debug-row"><span>W / E / F</span><span>${fmt(base?.W, 3)} / ${fmt(base?.E, 3)} / ${fmt(base?.F, 3)}</span></div>
    </div>

    <div class="debug-section">
      <div class="debug-section-title">Posture Triggers & Timers</div>
      <div class="debug-row"><span>Bad / Recov Hold</span><span>${(snapshot.badHoldMs / 1000).toFixed(2)}s / ${(snapshot.goodHoldMs / 1000).toFixed(2)}s</span></div>
      ${
        reasons.length > 0
          ? reasons
              .map((r) => `<div class="debug-reason">• ${escapeHtml(r)}</div>`)
              .join("")
          : `<div class="debug-muted">No active violations</div>`
      }
    </div>

    <div class="debug-section">
      <div class="debug-section-title">Drinking & Blinks</div>
      <div class="debug-row"><span>Mouth (${escapeHtml(drinkSnapshot.faceSource)})</span><span>${drinkSnapshot.mouthPx ? `(${fmt(drinkSnapshot.mouthPx.x, 0)}, ${fmt(drinkSnapshot.mouthPx.y, 0)})` : "—"}</span></div>
      <div class="debug-row"><span>Dist / 0.5×FaceW</span><span>${fmt(drinkSnapshot.closestDistancePx, 1)} / ${fmt(drinkSnapshot.thresholdPx, 1)} px</span></div>
      <div class="debug-row"><span>Near / Hits</span><span>${drinkSnapshot.objectNearMouth ? "YES" : "NO"} (${drinkSnapshot.nearHits}/${drinkSnapshot.windowCount} of 6)</span></div>
      <div class="debug-row"><span>Ready / Cooldown</span><span>${drinkSnapshot.ready ? "YES" : "NO"} / ${(drinkSnapshot.cooldownRemainingMs / 1000).toFixed(1)}s</span></div>
      <div class="debug-row"><span>Pause (10s max)</span><span>${drinkSnapshot.pauseActive ? `${(drinkSnapshot.pauseElapsedMs / 1000).toFixed(1)}s` : drinkSnapshot.pauseLockedUntilLeave ? "LOCKED" : "OFF"}</span></div>
      <div class="debug-row"><span>Blink L/R (Avg)</span><span>${fmt(blinkSnapshot.scores?.left, 2)}/${fmt(blinkSnapshot.scores?.right, 2)} (${fmt(blinkSnapshot.scores?.average, 2)})</span></div>
      <div class="debug-row"><span>Fwd Vis / Blinks</span><span>${(blinkSnapshot.visibleMs / 1000).toFixed(1)}s / ${blinkSnapshot.recentBlinks} (min ${blinkSnapshot.minBlinks}/${(blinkSnapshot.windowMs / 1000).toFixed(0)}s)</span></div>
      <div class="debug-row"><span>Eye Warn</span><span>${blinkSnapshot.warn ? "Rest your eyes" : "OK"}</span></div>
    </div>
  `;
}

function stopLoopAndStream() {
  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      track.stop();
    }
    mediaStream = null;
  }

  videoEl.srcObject = null;
  lastVideoTime = -1;
  lastObjectDetectMs = null;
  frameTimestampsMs = [];
  currentFps = 0;
}

function updateFpsMetric(safeTs) {
  frameTimestampsMs.push(safeTs);
  while (
    frameTimestampsMs.length > 0 &&
    safeTs - frameTimestampsMs[0] > 1000
  ) {
    frameTimestampsMs.shift();
  }
  if (frameTimestampsMs.length >= 2) {
    const spanMs = safeTs - frameTimestampsMs[0];
    currentFps =
      spanMs > 0 ? ((frameTimestampsMs.length - 1) * 1000) / spanMs : 0;
  } else {
    currentFps = 0;
  }
}

function processVideoFrame(timestampMs) {
  const safeTs = timestampMs > lastTimestampMs ? timestampMs : lastTimestampMs + 1;
  lastTimestampMs = safeTs;
  updateFpsMetric(safeTs);

  syncCanvasToVideo();

  const poseResult = poseLandmarker.detectForVideo(videoEl, safeTs);
  const poseLandmarks = selectWidestShouldersPose(
    poseResult.landmarks,
    videoEl.videoWidth,
    videoEl.videoHeight,
  );

  const faceResult = faceLandmarker.detectForVideo(videoEl, safeTs);
  const selectedFace = selectLargestFace(
    faceResult.faceLandmarks,
    videoEl.videoWidth,
    videoEl.videoHeight,
  );
  const faceIndex = selectedFace
    ? faceResult.faceLandmarks.indexOf(selectedFace)
    : -1;
  const selectedBlendshapes =
    faceIndex >= 0 ? faceResult.faceBlendshapes?.[faceIndex] : undefined;

  drinkDetector.updateFace(
    selectedFace,
    videoEl.videoWidth,
    videoEl.videoHeight,
    safeTs,
  );

  let drinkTriggeredThisFrame = false;
  // Skip ObjectDetector during CALIBRATING to maximize pose/landmark frame rate.
  if (
    postureTracker.state !== "CALIBRATING" &&
    (lastObjectDetectMs === null ||
      safeTs - lastObjectDetectMs >= OBJECT_DETECT_INTERVAL_MS)
  ) {
    lastObjectDetectMs = safeTs;
    const objectResult = objectDetector.detectForVideo(videoEl, safeTs);
    const drinkUpdate = drinkDetector.updateDetections(
      objectResult.detections,
      safeTs,
    );
    if (drinkUpdate.drinkTriggered) {
      drinkTriggeredThisFrame = true;
      coolantFlushUntilMs = safeTs + 2500;
      postureTracker.applyDrinkBonus();
      cockpitAudio.playDrinkChime();
    }
  }

  const drinkSnapshot = drinkDetector.getSnapshot(safeTs);
  drawLandmarks(poseLandmarks, drinkSnapshot);

  const postureSnapshot = postureTracker.update(
    poseLandmarks,
    videoEl.videoWidth,
    videoEl.videoHeight,
    safeTs,
    { pausePostureDamage: drinkSnapshot.pauseActive },
  );
  if (postureSnapshot.enteredBad) {
    cockpitAudio.playBadAlarm();
  }

  const isGameActive =
    postureSnapshot.state === "GOOD" || postureSnapshot.state === "BAD";
  const blinkSnapshot = blinkTracker.update(selectedBlendshapes, safeTs, {
    isForward: drinkDetector.isFaceForward,
    isGameActive,
  });

  renderUI(postureSnapshot, drinkSnapshot, blinkSnapshot);

  return {
    timestampMs: safeTs,
    postureSnapshot,
    drinkSnapshot,
    blinkSnapshot,
    drinkTriggeredThisFrame,
  };
}

function renderFrame() {
  if (!poseLandmarker || !objectDetector || !faceLandmarker || !mediaStream || replayActive) {
    return;
  }

  if (
    !document.hidden &&
    videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    videoEl.videoWidth > 0 &&
    videoEl.videoHeight > 0 &&
    videoEl.currentTime !== lastVideoTime
  ) {
    lastVideoTime = videoEl.currentTime;
    processVideoFrame(performance.now());
  }

  animationFrameId = requestAnimationFrame(renderFrame);
}

async function startApp() {
  stopLoopAndStream();
  showLoading("Loading MediaPipe WASM and vision models…");

  try {
    await createVisionModels();
  } catch (err) {
    showCameraError(err);
    return;
  }

  if (
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).has("replay")
  ) {
    showStage();
    updateAudioButton();
    updateModeButton();
    renderUI(postureTracker.getSnapshot());
    return;
  }

  showLoading("Requesting webcam access…");

  try {
    mediaStream = await requestCameraStream();
    videoEl.srcObject = mediaStream;
    await videoEl.play();
    await waitForVideoReady(videoEl);
    syncCanvasToVideo();
    showStage();
    updateAudioButton();
    updateModeButton();
    renderUI(postureTracker.getSnapshot());
    animationFrameId = requestAnimationFrame(renderFrame);
  } catch (err) {
    stopLoopAndStream();
    showCameraError(err);
  }
}

function handleRestart() {
  drinkDetector.reset();
  blinkTracker.reset();
  lastObjectDetectMs = null;
  coolantFlushUntilMs = 0;
  frameTimestampsMs = [];
  currentFps = 0;
  const snapshot = postureTracker.restart();
  renderUI(snapshot);
}

calibrateBtnEl.addEventListener("click", () => {
  cockpitAudio.unlock();
  updateAudioButton();
  const now = performance.now();
  if (postureTracker.startCalibration(now)) {
    renderUI(postureTracker.getSnapshot());
  }
});

modeBtnEl.addEventListener("click", () => {
  const nextMode = postureTracker.mode === "work" ? "demo" : "work";
  postureTracker.setMode(nextMode);
  blinkTracker.setMode(nextMode);
  updateModeButton();
  renderUI(postureTracker.getSnapshot());
});

muteBtnEl.addEventListener("click", () => {
  cockpitAudio.unlock();
  cockpitAudio.toggleMuted();
  updateAudioButton();
  renderUI(postureTracker.getSnapshot());
});

restartBtnEl.addEventListener("click", handleRestart);
failRestartBtnEl.addEventListener("click", handleRestart);
deniedRetryBtnEl.addEventListener("click", () => startApp());
nocamRetryBtnEl.addEventListener("click", () => startApp());

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    postureTracker.pauseForHiddenTab();
    blinkTracker.pauseForHiddenTab();
  }
});

window.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return;
  }
  if (event.key === "d" || event.key === "D") {
    debugVisible = !debugVisible;
    debugPanelEl.classList.toggle("hidden", !debugVisible);
    if (debugVisible) {
      renderUI(postureTracker.getSnapshot());
    }
  }
});

window.addEventListener("beforeunload", () => {
  stopLoopAndStream();
  for (const runner of [poseLandmarker, objectDetector, faceLandmarker]) {
    if (runner) {
      runner.close();
    }
  }
  poseLandmarker = null;
  objectDetector = null;
  faceLandmarker = null;
});

startApp();

if (import.meta.env.DEV) {
  import("./dev-replay.js").then(({ mountDevReplay }) => {
    mountDevReplay({
      videoEl,
      ensureModels: createVisionModels,
      stopLoopAndStream,
      showStage,
      processVideoFrame,
      getLastTimestampMs: () => lastTimestampMs,
      setReplayActive: (active) => {
        replayActive = Boolean(active);
      },
      resetRun: ({ keepBaseline = false } = {}) => {
        drinkDetector.reset();
        blinkTracker.reset();
        lastObjectDetectMs = null;
        coolantFlushUntilMs = 0;
        frameTimestampsMs = [];
        currentFps = 0;
        const snap = keepBaseline
          ? postureTracker.resetRunKeepingBaseline()
          : postureTracker.restart();
        renderUI(snap);
        return snap;
      },
      postureTracker,
      drinkDetector,
      blinkTracker,
      renderUI,
      updateModeButton,
    });
  });
}
