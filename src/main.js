import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/instrument-sans/400.css";
import "@fontsource/instrument-sans/500.css";
import "@fontsource/instrument-sans/600.css";
import "@fontsource/instrument-sans/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "./style.css";
import {
  FaceLandmarker,
  FilesetResolver,
  ObjectDetector,
  PoseLandmarker,
} from "@mediapipe/tasks-vision";
import {
  CALIBRATION_DURATION_MS,
  CALIBRATION_MAX_T_DEG,
  LANDMARK_INDEX,
  PostureTracker,
  evaluateFrame,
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
import { MECH_LEVELS, ProgressionTracker } from "./progression.js";
import {
  MissionGoalTracker,
  SessionHistoryStore,
  SessionStatsTracker,
  SettingsStore,
} from "./session.js";
import {
  BUDDY_CONDITION_LABELS,
  BUDDY_STATES,
  BotReactionTracker,
  BuddySpeechController,
  resolveBuddyState,
  resolveHealthMood,
} from "./buddy.js";
import { Bot3DController } from "./buddy-3d.js";
import { createHomeAnimations } from "./home-animations.js";
import { SessionCoachController } from "./coach.js";
import {
  BuddyPipController,
  isDocumentPipSupported,
  shouldContinueTracking,
} from "./pip.js";
import { PlayerProfileManager } from "./profile.js";
import { GlobalLeaderboardClient, rankLocalProfiles } from "./leaderboard.js";

const WASM_BASE_PATH = "./wasm";
const POSE_MODEL_PATH = "./models/pose_landmarker_lite.task";
const OBJECT_MODEL_PATH = "./models/efficientdet_lite0.tflite";
const FACE_MODEL_PATH = "./models/face_landmarker.task";

const TRACKED_POINTS = [
  { index: LANDMARK_INDEX.NOSE, label: "Nose", color: "#4d7656" },
  { index: LANDMARK_INDEX.LEFT_EAR, label: "L Ear", color: "#f8f8f6" },
  { index: LANDMARK_INDEX.RIGHT_EAR, label: "R Ear", color: "#f8f8f6" },
  { index: LANDMARK_INDEX.LEFT_SHOULDER, label: "L Shoulder", color: "#4d7656" },
  { index: LANDMARK_INDEX.RIGHT_SHOULDER, label: "R Shoulder", color: "#4d7656" },
];

const MIN_DRAW_VISIBILITY = 0.6;
const LIGHT_CHECK_INTERVAL_MS = 500;

const ROUTES = ["home", "setup", "leaderboard", "mission", "summary", "history", "settings"];

// DOM Elements
const primaryNavEl = document.getElementById("primary-nav");
const mobileMenuBtnEl = document.getElementById("mobile-menu-btn");
const navLinks = [...document.querySelectorAll(".nav-link[data-route]")];
const navStartLinkEl = document.querySelector('.nav-link[data-route="start"]');
const pageViews = new Map(
  [...document.querySelectorAll(".page-view[data-page]")].map((el) => [
    el.dataset.page,
    el,
  ]),
);
const navProfileBtnEl = document.getElementById("nav-profile-btn");
const navXpPillEl = document.getElementById("nav-xp-pill");
const installPwaBtnEl = document.getElementById("install-pwa-btn");
const setupPlayerPillEl = document.getElementById("setup-player-pill");
const setupSwitchPlayerBtnEl = document.getElementById("setup-switch-player-btn");
const historyPlayerLabelEl = document.getElementById("history-player-label");

// Home Hero Demo & Canvas Animations
const heroDemoBadgeEl = document.getElementById("hero-demo-badge");
const heroBuddyMountEl = document.getElementById("hero-buddy-mount");
const heroBuddySpeechEl = document.getElementById("hero-buddy-speech");
const homeStartBtnEl = document.getElementById("home-start-btn");
const heroChangingWordEl = document.getElementById("hero-changing-word");
const heroSphereCanvasEl = document.getElementById("hero-sphere-canvas");
const footerWaveCanvasEl = document.getElementById("footer-wave-canvas");
const ctaTetraCanvasEl = document.getElementById("cta-tetra-canvas");

// Shared Media Elements
const sharedMediaStageEl = document.getElementById("shared-media-stage");
const videoEl = document.getElementById("webcam");
const canvasEl = document.getElementById("overlay");
const ctx = canvasEl.getContext("2d");

// Setup Page
const setupRedirectNoteEl = document.getElementById("setup-redirect-note");
const setupPermissionGateEl = document.getElementById("setup-permission-gate");
const setupModelStatusEl = document.getElementById("setup-model-status");
const enableCameraBtnEl = document.getElementById("enable-camera-btn");
const setupErrorBoxEl = document.getElementById("setup-error-box");
const setupErrorTitleEl = document.getElementById("setup-error-title");
const setupErrorMessageEl = document.getElementById("setup-error-message");
const setupRetryBtnEl = document.getElementById("setup-retry-btn");
const setupVideoSlotEl = document.getElementById("setup-video-slot");
const chkFaceEl = document.getElementById("chk-face");
const chkFaceValEl = document.getElementById("chk-face-val");
const chkShouldersEl = document.getElementById("chk-shoulders");
const chkShouldersValEl = document.getElementById("chk-shoulders-val");
const chkLightingEl = document.getElementById("chk-lighting");
const chkLightingValEl = document.getElementById("chk-lighting-val");
const chkLevelEl = document.getElementById("chk-level");
const chkLevelValEl = document.getElementById("chk-level-val");
const calibFeedbackEl = document.getElementById("calib-feedback");
const calibrateBtnEl = document.getElementById("calibrate-btn");
const calibDisabledReasonEl = document.getElementById("calib-disabled-reason");

// Mission Page
const missionVideoSlotEl = document.getElementById("mission-video-slot");
const statusBadgeEl = document.getElementById("status-badge");
const missionTimerEl = document.getElementById("mission-timer");
const missionModeChipEl = document.getElementById("mission-mode-chip");
const missionPipBtnEl = document.getElementById("mission-pip-btn");
const missionPauseBtnEl = document.getElementById("mission-pause-btn");
const missionMuteBtnEl = document.getElementById("mission-mute-btn");
const missionEndBtnEl = document.getElementById("mission-end-btn");
const glitchOverlayEl = document.getElementById("glitch-overlay");
const shieldValueEl = document.getElementById("shield-value");
const shieldBarEl = document.getElementById("shield-bar");
const hullValueEl = document.getElementById("hull-value");
const hullBarEl = document.getElementById("hull-bar");
const streakValueEl = document.getElementById("streak-value");
const bestStreakValueEl = document.getElementById("best-streak-value");
const buddyLevelBadgeEl = document.getElementById("buddy-level-badge");
const missionXpModeBadgeEl = document.getElementById("mission-xp-mode-badge");
const buddyStateLabelEl = document.getElementById("buddy-state-label");
const missionBuddySpeechSlotEl = document.getElementById("mission-buddy-speech-slot");
const missionBuddySlotEl = document.getElementById("mission-buddy-slot");
const missionBuddyPoppedNoteEl = document.getElementById("mission-buddy-popped-note");
const missionBuddyMountEl = document.getElementById("mission-buddy-mount");
const floatingXpLayerEl = document.getElementById("floating-xp-layer");
const missionBuddySpeechEl = document.getElementById("mission-buddy-speech");
const missionXpReadoutEl = document.getElementById("mission-xp-readout");
const missionXpBarEl = document.getElementById("mission-xp-bar");
const missionStatusLineEl = document.getElementById("mission-status-line");
const goalStatusTextEl = document.getElementById("goal-status-text");
const goalLabelEl = document.getElementById("goal-label");
const goalUprightReadoutEl = document.getElementById("goal-upright-readout");
const goalDrinkReadoutEl = document.getElementById("goal-drink-readout");
const goalBarEl = document.getElementById("goal-bar");
const missionVictoryBannerEl = document.getElementById("mission-victory-banner");
const victorySummaryEl = document.getElementById("victory-summary");
const victorySummaryBtnEl = document.getElementById("victory-summary-btn");
const victoryContinueBtnEl = document.getElementById("victory-continue-btn");
const missionFailedBannerEl = document.getElementById("mission-failed-banner");
const failSummaryEl = document.getElementById("fail-summary");
const failSummaryBtnEl = document.getElementById("fail-summary-btn");
const failRestartBtnEl = document.getElementById("fail-restart-btn");

// Summary Page
const summaryEmptyEl = document.getElementById("summary-empty");
const summaryContentEl = document.getElementById("summary-content");
const summaryEyebrowEl = document.getElementById("summary-eyebrow");
const summaryHeadingEl = document.getElementById("summary-heading");
const summaryCoachLabelEl = document.getElementById("summary-coach-label");
const summaryConditionBadgeEl = document.getElementById("summary-condition-badge");
const summaryBuddySpeechEl = document.getElementById("summary-buddy-speech");
const summaryBuddyMountEl = document.getElementById("summary-buddy-mount");
const getCoachTipBtnEl = document.getElementById("get-coach-tip-btn");
const summaryCoachNoteEl = document.getElementById("summary-coach-note");
const summaryLevelLabelEl = document.getElementById("summary-level-label");
const summaryXpEarnedEl = document.getElementById("summary-xp-earned");
const summaryXpBarEl = document.getElementById("summary-xp-bar");
const summaryXpNextEl = document.getElementById("summary-xp-next");
const sumDurationEl = document.getElementById("sum-duration");
const sumUprightPctEl = document.getElementById("sum-upright-pct");
const sumSlouchesEl = document.getElementById("sum-slouches");
const sumDrinksEl = document.getElementById("sum-drinks");
const sumLongestEl = document.getElementById("sum-longest");

// History Page
const clearHistoryBtnEl = document.getElementById("clear-history-btn");
const historyTrendLabelEl = document.getElementById("history-trend-label");
const historyTrendChartEl = document.getElementById("history-trend-chart");
const historyEmptyEl = document.getElementById("history-empty");
const historyTableWrapEl = document.getElementById("history-table-wrap");
const historyTbodyEl = document.getElementById("history-tbody");

// Leaderboard Page
const lbRefreshBtnEl = document.getElementById("lb-refresh-btn");
const lbSwitchBtnEl = document.getElementById("lb-switch-btn");
const lbSyncBadgeEl = document.getElementById("lb-sync-badge");
const lbYourSummaryEl = document.getElementById("lb-your-summary");
const lbTotalPlayersEl = document.getElementById("lb-total-players");
const lbEmptyEl = document.getElementById("lb-empty");
const lbTableWrapEl = document.getElementById("lb-table-wrap");
const lbTbodyEl = document.getElementById("lb-tbody");

// Player Profile Modal
const profileModalEl = document.getElementById("profile-modal");
const profileModalTitleEl = document.getElementById("profile-modal-title");
const profileLoginFormEl = document.getElementById("profile-login-form");
const profileNameInputEl = document.getElementById("profile-name-input");
const profileErrorMsgEl = document.getElementById("profile-error-msg");
const profileSavedSectionEl = document.getElementById("profile-saved-section");
const profileSavedListEl = document.getElementById("profile-saved-list");
const profileDismissBtnEl = document.getElementById("profile-dismiss-btn");
const profileLogoutBtnEl = document.getElementById("profile-logout-btn");

// Settings Page
const setModeDemoBtnEl = document.getElementById("set-mode-demo");
const setModeWorkBtnEl = document.getElementById("set-mode-work");
const setSoundToggleEl = document.getElementById("set-sound-toggle");
const setVolumeRangeEl = document.getElementById("set-volume-range");
const setEyeToggleEl = document.getElementById("set-eye-toggle");
const setDebugToggleEl = document.getElementById("set-debug-toggle");

// Debug Panel
const debugPanelEl = document.getElementById("debug-panel");
const dbgStateEl = document.getElementById("dbg-state");
const dbgContentEl = document.getElementById("dbg-content");

// Core Trackers & Stores
const profileManager = new PlayerProfileManager();
const leaderboardClient = new GlobalLeaderboardClient({ profileManager });
const settingsStore = new SettingsStore();
const historyStore = new SessionHistoryStore(profileManager.scopedStorage);
const progression = new ProgressionTracker(
  profileManager.scopedStorage,
  settingsStore.get().mode,
);
const sessionStats = new SessionStatsTracker();
const buddySpeech = new BuddySpeechController();
const reactionTracker = new BotReactionTracker();
const bot3d = new Bot3DController();
const coachController = new SessionCoachController();
const pipSupported = isDocumentPipSupported();
const pipController = new BuddyPipController({
  onClose: () => handlePipClosedByUser(),
});
if (missionPipBtnEl) {
  missionPipBtnEl.classList.toggle("hidden", !pipSupported);
}

let workerTimer = null;
let workerTimerRunning = false;

function ensureWorkerTimer() {
  if (workerTimer || typeof Worker === "undefined") {
    return workerTimer;
  }
  const code = `
    let id = null;
    self.onmessage = (e) => {
      if (e.data === "start") {
        if (id) clearInterval(id);
        id = setInterval(() => self.postMessage("tick"), 66);
      } else if (e.data === "stop") {
        if (id) clearInterval(id);
        id = null;
      }
    };
  `;
  const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
  workerTimer = new Worker(url);
  workerTimer.onmessage = () => {
    if (
      workerTimerRunning &&
      pipController.isOpen() &&
      document.hidden &&
      !replayActive &&
      mediaStream
    ) {
      stepLiveCameraFrame();
    }
  };
  return workerTimer;
}

function stopWorkerTimer() {
  workerTimerRunning = false;
  if (workerTimer) {
    workerTimer.postMessage("stop");
  }
}

function pauseTrackersForHidden() {
  if (
    postureTracker.state === "GOOD" ||
    postureTracker.state === "BAD" ||
    postureTracker.state === "CALIBRATING"
  ) {
    postureTracker.pauseForHiddenTab();
    blinkTracker.pauseForHiddenTab();
    sessionStats.pause();
    progression.pauseForHiddenTab();
    hiddenPausedNotice = true;
  }
}

function scheduleTrackingLoop() {
  if (
    !poseLandmarker ||
    !objectDetector ||
    !faceLandmarker ||
    !mediaStream ||
    replayActive
  ) {
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    stopWorkerTimer();
    return;
  }

  const pipOpen = pipController.isOpen();
  if (!shouldContinueTracking({ documentHidden: document.hidden, pipOpen })) {
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    stopWorkerTimer();
    return;
  }

  if (document.hidden && pipOpen) {
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
    const w = ensureWorkerTimer();
    if (w && !workerTimerRunning) {
      workerTimerRunning = true;
      w.postMessage("start");
    }
    return;
  }

  stopWorkerTimer();
  if (animationFrameId === null) {
    animationFrameId = requestAnimationFrame(renderFrame);
  }
}

function syncPipUiChrome() {
  const open = pipController.isOpen();
  if (missionPipBtnEl) {
    missionPipBtnEl.classList.toggle("hidden", !pipSupported);
    missionPipBtnEl.textContent = open ? "Return buddy" : "Pop out buddy";
    missionPipBtnEl.classList.toggle("is-active", open);
  }
  missionBuddyPoppedNoteEl?.classList.toggle("hidden", !open);
  missionBuddySlotEl?.classList.toggle("hidden", open);
}

function handlePipClosedByUser() {
  syncPipUiChrome();
  bot3d.mount(missionBuddyMountEl);
  if (
    document.hidden &&
    !shouldContinueTracking({ documentHidden: true, pipOpen: false })
  ) {
    pauseTrackersForHidden();
  }
  scheduleTrackingLoop();
  renderUI(postureTracker.getSnapshot());
}
const homeAnimations = createHomeAnimations({
  sphereCanvas: heroSphereCanvasEl,
  waveCanvas: footerWaveCanvasEl,
  tetraCanvas: ctaTetraCanvasEl,
});

const initialSettings = settingsStore.get();
progression.setMode(initialSettings.mode);
const missionGoal = new MissionGoalTracker(initialSettings.mode);
const postureTracker = new PostureTracker(
  profileManager.scopedStorage,
  initialSettings.mode,
);
const drinkDetector = new DrinkDetector();
const blinkTracker = new BlinkTracker(initialSettings.mode);
const cockpitAudio = new CockpitAudio();
cockpitAudio.setMuted(!initialSettings.soundEnabled);
cockpitAudio.setVolume(initialSettings.volume);

let poseLandmarker = null;
let objectDetector = null;
let faceLandmarker = null;
let modelsLoadingPromise = null;
let modelsReady = false;

let mediaStream = null;
let animationFrameId = null;
let lastVideoTime = -1;
let lastTimestampMs = 0;
let lastObjectDetectMs = null;
let coolantFlushUntilMs = 0;
let levelUpUntilMs = 0;
let damageSpeechPending = false;
let victoryDismissed = false;
let redirectedToSetupFromMission = false;
let setupReadyForCalib = { ready: false, reason: "Turn on your camera first so we can check your position." };
let activeFloaters = [];
let replayActive = false;
let manualPaused = false;
let hiddenPausedNotice = false;
let missionSavedForCurrentRun = false;
let latestSummary = historyStore.getLatest();
let currentRoute = "home";
let clearConfirmPending = false;
let deferredInstallPrompt = null;

let frameTimestampsMs = [];
let currentFps = 0;
let lastLightCheckMs = 0;
let lastLightingState = { status: "neutral", text: "Checking…" };
const lumaCanvas = document.createElement("canvas");
lumaCanvas.width = 64;
lumaCanvas.height = 36;
const lumaCtx = lumaCanvas.getContext("2d", { willReadFrequently: true });

let heroDemoTimerId = null;
let heroDemoIndex = 0;
let lastLeaderboardSyncMs = 0;

const HERO_DEMO_SEQUENCE = [
  { state: BUDDY_STATES.HAPPY, label: "UPRIGHT", cls: "status-good", hull: 100, line: '"Sitting tall! Health is topping up!"' },
  { state: BUDDY_STATES.NERVOUS, label: "STRAIGHTEN UP", cls: "status-warn", hull: 92, line: '"Careful, sit tall so Armour stays safe!"' },
  { state: BUDDY_STATES.WORRIED, label: "HEALTH 70", cls: "status-warn", hull: 70, line: '"My armour took a few bumps there."' },
  { state: BUDDY_STATES.DIZZY, label: "HEALTH 15", cls: "status-bad", hull: 15, line: '"Health is low. Sit back upright!"' },
  { state: BUDDY_STATES.DRINKING, label: "DRINKING", cls: "status-good", hull: 95, line: '"Ahh, water refilled my armour!"' },
  { state: BUDDY_STATES.SLEEPY, label: "REST EYES", cls: "status-warn", hull: 95, line: '"Yawn… blink a few times to rest your eyes."' },
  { state: BUDDY_STATES.LEVEL_UP, label: "LEVEL UP", cls: "status-good", hull: 100, line: '"Level up! Check out the new gear!"' },
];

// Utility formatting helpers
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

function fmtDuration(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Vision Model Loading (Lazy on Setup open)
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

async function createVisionModels(onProgress) {
  if (poseLandmarker && objectDetector && faceLandmarker) {
    modelsReady = true;
    return;
  }
  if (modelsLoadingPromise) {
    return modelsLoadingPromise;
  }

  modelsLoadingPromise = (async () => {
    onProgress?.("Loading MediaPipe WASM runtime…");
    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);

    if (!poseLandmarker) {
      onProgress?.("Loading Pose Landmarker (lite)…");
      poseLandmarker = await createTaskWithFallback(PoseLandmarker, vision, {
        baseOptions: { modelAssetPath: POSE_MODEL_PATH },
        runningMode: "VIDEO",
        numPoses: 2,
      });
    }

    if (!faceLandmarker) {
      onProgress?.("Loading Face Landmarker…");
      faceLandmarker = await createTaskWithFallback(FaceLandmarker, vision, {
        baseOptions: { modelAssetPath: FACE_MODEL_PATH },
        runningMode: "VIDEO",
        numFaces: 2,
        outputFaceBlendshapes: true,
      });
    }

    if (!objectDetector) {
      onProgress?.("Loading Drink Object Detector…");
      objectDetector = await createTaskWithFallback(ObjectDetector, vision, {
        baseOptions: { modelAssetPath: OBJECT_MODEL_PATH },
        runningMode: "VIDEO",
        categoryAllowlist: [...ALLOWED_DRINK_CATEGORIES],
        scoreThreshold: MIN_OBJECT_SCORE,
      });
    }

    modelsReady = true;
  })().finally(() => {
    modelsLoadingPromise = null;
  });

  return modelsLoadingPromise;
}

// Camera Helpers
async function requestCameraStream() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const err = new Error(
      "This browser does not support webcam capture (navigator.mediaDevices.getUserMedia).",
    );
    err.name = "UnsupportedBrowserError";
    throw err;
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
      reject(new Error("Failed to read webcam stream."));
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
}

function stopLoopAndStream() {
  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
  stopWorkerTimer();
  pipController.close();
  syncPipUiChrome();

  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      track.stop();
    }
    mediaStream = null;
  }

  videoEl.srcObject = null;
  sharedMediaStageEl.classList.add("hidden");
  lastVideoTime = -1;
  lastObjectDetectMs = null;
  frameTimestampsMs = [];
  currentFps = 0;
}

function mountMediaStageInto(slotEl) {
  if (slotEl && sharedMediaStageEl.parentElement !== slotEl) {
    slotEl.appendChild(sharedMediaStageEl);
  }
  sharedMediaStageEl.classList.remove("hidden");
  if (videoEl.srcObject && videoEl.paused) {
    videoEl.play().catch(() => {});
  }
}

function showSetupError(err) {
  setupPermissionGateEl.classList.add("hidden");
  setupVideoSlotEl.classList.add("hidden");
  setupErrorBoxEl.classList.remove("hidden");

  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    setupErrorTitleEl.textContent = "Camera Permission Denied";
    setupErrorMessageEl.textContent =
      "Camera access was blocked. Allow webcam access in browser site settings, then click Retry Camera.";
  } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    setupErrorTitleEl.textContent = "No Camera Detected";
    setupErrorMessageEl.textContent =
      "No webcam hardware was found. Connect or enable a camera device and click Retry Camera.";
  } else if (name === "NotReadableError" || name === "TrackStartError") {
    setupErrorTitleEl.textContent = "Camera Busy";
    setupErrorMessageEl.textContent =
      "Another app or tab is currently using your webcam. Close it and click Retry Camera.";
  } else if (name === "UnsupportedBrowserError") {
    setupErrorTitleEl.textContent = "Unsupported Browser";
    setupErrorMessageEl.textContent =
      "Use a modern browser (Chrome, Edge, Safari, or Firefox) over HTTPS or localhost with webcam support.";
  } else if (name === "SecurityError") {
    setupErrorTitleEl.textContent = "Secure Context Required";
    setupErrorMessageEl.textContent =
      "Webcam capture requires HTTPS or localhost.";
  } else {
    setupErrorTitleEl.textContent = "Camera Unavailable";
    setupErrorMessageEl.textContent =
      err?.message || "Could not start camera preview.";
  }
}

// Drawing Overlay
function isLandmarkDrawable(lm) {
  return Boolean(
    lm &&
      typeof lm.visibility === "number" &&
      lm.visibility >= MIN_DRAW_VISIBILITY,
  );
}

function drawLandmarks(landmarks, drinkSnapshot) {
  const width = canvasEl.width;
  const height = canvasEl.height;
  ctx.clearRect(0, 0, width, height);

  if (drinkSnapshot?.mouthPx) {
    const mx = width - drinkSnapshot.mouthPx.x;
    const my = drinkSnapshot.mouthPx.y;
    ctx.save();
    ctx.beginPath();
    ctx.arc(mx, my, drinkSnapshot.thresholdPx || 30, 0, Math.PI * 2);
    ctx.strokeStyle = drinkSnapshot.objectNearMouth
      ? "rgba(77, 118, 86, 0.9)"
      : "rgba(248, 248, 246, 0.35)";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  }

  for (const det of drinkSnapshot?.latestDetections || []) {
    const box = det.boundingBox;
    const mirroredX = width - (box.originX + box.width);
    ctx.save();
    ctx.strokeStyle = drinkSnapshot.objectNearMouth ? "#4d7656" : "#b45309";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(mirroredX, box.originY, box.width, box.height);
    const label = `${det.categoryName} ${(det.score * 100).toFixed(0)}%`;
    ctx.font = "600 12px 'Instrument Sans', sans-serif";
    ctx.fillStyle = "#f8f8f6";
    ctx.strokeStyle = "rgba(23, 23, 21, 0.9)";
    ctx.lineWidth = 3;
    ctx.strokeText(label, mirroredX + 4, Math.max(14, box.originY - 6));
    ctx.fillText(label, mirroredX + 4, Math.max(14, box.originY - 6));
    ctx.restore();
  }

  if (!landmarks) {
    return;
  }

  const toMirrored = (lm) => ({ x: (1 - lm.x) * width, y: lm.y * height });

  const sL = landmarks[LANDMARK_INDEX.LEFT_SHOULDER];
  const sR = landmarks[LANDMARK_INDEX.RIGHT_SHOULDER];
  if (isLandmarkDrawable(sL) && isLandmarkDrawable(sR)) {
    const p1 = toMirrored(sL);
    const p2 = toMirrored(sR);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = "rgba(77, 118, 86, 0.85)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  const eL = landmarks[LANDMARK_INDEX.LEFT_EAR];
  const eR = landmarks[LANDMARK_INDEX.RIGHT_EAR];
  if (isLandmarkDrawable(eL) && isLandmarkDrawable(eR)) {
    const p1 = toMirrored(eL);
    const p2 = toMirrored(eR);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = "rgba(248, 248, 246, 0.65)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  for (const point of TRACKED_POINTS) {
    const lm = landmarks[point.index];
    if (!isLandmarkDrawable(lm)) continue;
    const { x, y } = toMirrored(lm);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = point.color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#171715";
    ctx.stroke();
    ctx.restore();
  }
}

// Lighting Sampling for Setup Checklist
function checkVideoLighting(nowMs) {
  if (nowMs - lastLightCheckMs < LIGHT_CHECK_INTERVAL_MS) {
    return lastLightingState;
  }
  if (
    !videoEl.videoWidth ||
    !videoEl.videoHeight ||
    videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
  ) {
    return lastLightingState;
  }
  lastLightCheckMs = nowMs;
  try {
    lumaCtx.drawImage(videoEl, 0, 0, lumaCanvas.width, lumaCanvas.height);
    const data = lumaCtx.getImageData(
      0,
      0,
      lumaCanvas.width,
      lumaCanvas.height,
    ).data;
    let sum = 0;
    const pixels = lumaCanvas.width * lumaCanvas.height;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const mean = sum / pixels;
    if (mean < 38) {
      lastLightingState = { status: "warn", text: `Low (${Math.round(mean)})` };
    } else if (mean > 230) {
      lastLightingState = { status: "warn", text: `Bright (${Math.round(mean)})` };
    } else {
      lastLightingState = { status: "ok", text: `Good (${Math.round(mean)})` };
    }
  } catch {
    lastLightingState = { status: "neutral", text: "Unavailable" };
  }
  return lastLightingState;
}

function setCheckRow(rowEl, valEl, state, text) {
  rowEl.classList.remove("is-ok", "is-warn");
  if (state === "ok") rowEl.classList.add("is-ok");
  else if (state === "warn") rowEl.classList.add("is-warn");
  valEl.textContent = text;
}

function updateSetupChecklist(poseLandmarks, nowMs) {
  if (currentRoute !== "setup" || !videoEl.videoWidth || !videoEl.videoHeight) {
    return;
  }
  const ev = evaluateFrame(
    poseLandmarks,
    videoEl.videoWidth,
    videoEl.videoHeight,
    null,
  );
  const lmNose = poseLandmarks?.[LANDMARK_INDEX.NOSE];
  const lmEarL = poseLandmarks?.[LANDMARK_INDEX.LEFT_EAR];
  const lmEarR = poseLandmarks?.[LANDMARK_INDEX.RIGHT_EAR];
  const earsVisible =
    Boolean(lmEarL?.visibility >= 0.6 && lmEarR?.visibility >= 0.6);
  const noseVisible = Boolean(lmNose?.visibility >= 0.6);

  let ready = true;
  let reason = "Ready! Click Calibrate and hold tall for 3 seconds.";

  if (!poseLandmarks) {
    setCheckRow(chkFaceEl, chkFaceValEl, "warn", "Waiting");
    setCheckRow(chkShouldersEl, chkShouldersValEl, "warn", "Waiting");
    setCheckRow(chkLevelEl, chkLevelValEl, "warn", "Waiting");
    ready = false;
    reason = "Waiting to spot you in the camera frame.";
  } else {
    if (earsVisible && noseVisible && !ev.lookingAway) {
      setCheckRow(chkFaceEl, chkFaceValEl, "ok", "Clear");
    } else if (ev.lookingAway) {
      setCheckRow(chkFaceEl, chkFaceValEl, "warn", "Face forward");
      ready = false;
      reason = "Turn your face directly toward the camera.";
    } else {
      setCheckRow(chkFaceEl, chkFaceValEl, "warn", "Hidden");
      ready = false;
      reason = "Make sure your nose and both ears are clearly visible.";
    }

    if (ev.hasShoulders) {
      setCheckRow(chkShouldersEl, chkShouldersValEl, "ok", "In view");
    } else {
      setCheckRow(chkShouldersEl, chkShouldersValEl, "warn", "Move back slightly");
      if (ready) {
        ready = false;
        reason = "Step or slide back slightly so both shoulders are in view.";
      }
    }

    const tVal = ev.metrics?.T;
    if (typeof tVal === "number") {
      if (Math.abs(tVal) <= CALIBRATION_MAX_T_DEG) {
        setCheckRow(chkLevelEl, chkLevelValEl, "ok", "Level");
      } else {
        setCheckRow(chkLevelEl, chkLevelValEl, "warn", "Tilt a bit");
        if (ready) {
          ready = false;
          reason = "Level your shoulders slightly before calibrating.";
        }
      }
    } else {
      setCheckRow(chkLevelEl, chkLevelValEl, "warn", "Waiting");
      if (ready) {
        ready = false;
        reason = "Waiting to measure level shoulders.";
      }
    }
  }

  const light = checkVideoLighting(nowMs);
  setCheckRow(chkLightingEl, chkLightingValEl, light.status, light.text);
  setupReadyForCalib = { ready, reason };
}

// FPS helper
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

// Header & Settings Sync
function renderProgressionChip() {
  const prog = progression.getSnapshot();
  navXpPillEl.textContent = `LV ${prog.level} • ${prog.totalXp} XP`;
}

function applySettingsToRuntime(settings) {
  postureTracker.setMode(settings.mode);
  blinkTracker.setMode(settings.mode);
  progression.setMode(settings.mode);
  missionGoal.setMode(settings.mode);
  cockpitAudio.setMuted(!settings.soundEnabled);
  cockpitAudio.setVolume(settings.volume);
  debugPanelEl.classList.toggle("hidden", !settings.debugPanelEnabled);
  renderSettingsPage();
  renderMissionHeaderChips();
}

function renderMissionHeaderChips() {
  const settings = settingsStore.get();
  missionModeChipEl.textContent =
    settings.mode === "work" ? "WORK MODE" : "DEMO MODE";
  missionXpModeBadgeEl.textContent =
    settings.mode === "work" ? "Work 1x XP" : "Demo 10x XP";
  missionMuteBtnEl.textContent = settings.soundEnabled ? "Sound: On" : "Sound: Muted";
  missionMuteBtnEl.classList.toggle("is-active", !settings.soundEnabled);
  missionPauseBtnEl.textContent = manualPaused ? "Resume" : "Pause";
  missionPauseBtnEl.classList.toggle("is-active", manualPaused);
}

function renderSettingsPage() {
  const s = settingsStore.get();
  setModeDemoBtnEl.classList.toggle("is-active", s.mode === "demo");
  setModeWorkBtnEl.classList.toggle("is-active", s.mode === "work");
  setSoundToggleEl.textContent = s.soundEnabled ? "Sound: On" : "Sound: Muted";
  setSoundToggleEl.classList.toggle("is-active", !s.soundEnabled);
  setVolumeRangeEl.value = String(Math.round(s.volume * 100));
  setEyeToggleEl.textContent = s.eyeRemindersEnabled ? "Enabled" : "Disabled";
  setEyeToggleEl.classList.toggle("is-active", s.eyeRemindersEnabled);
  setDebugToggleEl.textContent = s.debugPanelEnabled ? "Visible" : "Hidden";
  setDebugToggleEl.classList.toggle("is-active", s.debugPanelEnabled);
}

// Floating -1 / +1 & +XP pills (grouped so they don't pile up)
function spawnFloatingPill(text, kind = "gain", amount = 1, nowMs = performance.now()) {
  if (!floatingXpLayerEl) return;

  // Group rapid -1 / +1 ticks within 350ms into existing active floater of same kind
  if (kind === "loss" || kind === "gain") {
    const existing = activeFloaters.find(
      (item) => item.kind === kind && nowMs - item.createdAt < 350 && item.el.isConnected,
    );
    if (existing) {
      existing.totalAmount += amount;
      existing.createdAt = nowMs;
      const sign = existing.totalAmount > 0 ? "+" : "";
      existing.el.textContent = `${sign}${existing.totalAmount}`;
      return;
    }
  }

  // Cap concurrent floaters to avoid visual pileup
  while (activeFloaters.length >= 3) {
    const oldest = activeFloaters.shift();
    oldest?.el?.remove();
  }

  const el = document.createElement("div");
  el.className = `xp-float-item is-${kind}`;
  el.textContent = text;
  floatingXpLayerEl.appendChild(el);

  const entry = { kind, totalAmount: amount, createdAt: nowMs, el };
  activeFloaters.push(entry);

  setTimeout(() => {
    el.remove();
    activeFloaters = activeFloaters.filter((item) => item !== entry);
  }, 1500);
}

// Render Mission & Setup UI
function renderUI(
  snapshot,
  drinkSnapshot = drinkDetector.getSnapshot(lastTimestampMs || performance.now()),
  blinkSnapshot = blinkTracker.getSnapshot(),
  nowMs = lastTimestampMs || performance.now(),
) {
  const settings = settingsStore.get();
  const drinkFlushActive = nowMs <= coolantFlushUntilMs;

  // Calibration feedback & disabled reason (Setup Page)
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
      calibrateBtnEl.textContent = `Checking posture… ${remaining.toFixed(1)}s`;
    } else {
      const timeoutLeft = Math.max(0, (timeoutMs - elapsedMs) / 1000);
      calibrateBtnEl.textContent = `Collecting frames… ${frameCount}/${minFrames} (${timeoutLeft.toFixed(1)}s left)`;
    }
    calibDisabledReasonEl.textContent =
      "Checking your upright posture now — stay comfortably tall.";
    calibFeedbackEl.textContent = `Sit upright & look forward: ${frameCount}/${minFrames}+ good frames • ${(elapsedMs / 1000).toFixed(1)}s / ${(timeoutMs / 1000).toFixed(0)}s • ${fpsText} • Top reason: ${topReasonText}`;
    calibFeedbackEl.className = "calib-feedback";
  } else if (snapshot.state === "UNCALIBRATED") {
    const hasStream = Boolean(mediaStream || replayActive);
    const canCalibrate = hasStream && (setupReadyForCalib.ready || replayActive);
    calibrateBtnEl.disabled = !canCalibrate;
    calibrateBtnEl.textContent = "Step 3: Calibrate & Start";

    if (!hasStream) {
      calibDisabledReasonEl.textContent =
        "Turn on your camera first so we can check your position.";
    } else {
      calibDisabledReasonEl.textContent = setupReadyForCalib.reason;
    }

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

  // Mission HUD (plain labels: Armour = Shield, Health = Hull)
  const isNoSignal = snapshot.signal === "NO SIGNAL";
  const showBadGlitch =
    snapshot.state === "BAD" &&
    !snapshot.frozen &&
    !snapshot.damagePaused &&
    !manualPaused;

  glitchOverlayEl.classList.toggle("hidden", !showBadGlitch);

  const shieldVal = Math.max(0, Math.min(100, snapshot.shield));
  const hullVal = Math.max(0, Math.min(100, snapshot.hull));
  shieldValueEl.textContent = String(Math.round(shieldVal));
  shieldBarEl.style.width = `${shieldVal.toFixed(1)}%`;
  hullValueEl.textContent = String(Math.round(hullVal));
  hullBarEl.style.width = `${hullVal.toFixed(1)}%`;
  hullBarEl.classList.toggle("is-warn", hullVal < 50 && hullVal >= 25);
  hullBarEl.classList.toggle("is-danger", hullVal < 25);

  streakValueEl.textContent = String(snapshot.streak);
  bestStreakValueEl.textContent = `Best: ${snapshot.bestStreak}`;

  const statsSnap = sessionStats.getSnapshot();
  missionTimerEl.textContent = fmtDuration(statsSnap.durationMs);

  // Mission Goal Progress
  const goalSnap = missionGoal.getSnapshot();
  goalLabelEl.textContent = goalSnap.label;
  goalUprightReadoutEl.textContent = `Upright: ${fmtDuration(goalSnap.uprightMs)} / ${fmtDuration(goalSnap.uprightTargetMs)}`;
  goalDrinkReadoutEl.textContent = `Drinks: ${Math.min(goalSnap.drinks, goalSnap.drinkTarget)} / ${goalSnap.drinkTarget}`;
  goalBarEl.style.width = `${goalSnap.progressPct}%`;
  goalStatusTextEl.textContent = goalSnap.achieved
    ? "Goal Complete!"
    : `${goalSnap.progressPct}%`;
  missionVictoryBannerEl.classList.toggle(
    "hidden",
    !goalSnap.achieved || victoryDismissed || snapshot.state === "MISSION_FAILED",
  );
  if (goalSnap.achieved) {
    victorySummaryEl.textContent = `You stayed upright for ${fmtDuration(goalSnap.uprightTargetMs)} and had ${goalSnap.drinks} drink${goalSnap.drinks === 1 ? "" : "s"}!`;
  }

  statusBadgeEl.className = "status-badge";
  if (snapshot.state === "MISSION_FAILED") {
    statusBadgeEl.textContent = "POWERED DOWN";
    statusBadgeEl.classList.add("status-bad");
  } else if (manualPaused) {
    statusBadgeEl.textContent = "PAUSED";
    statusBadgeEl.classList.add("status-neutral");
  } else if (snapshot.state === "CALIBRATING") {
    statusBadgeEl.textContent = "CHECKING POSTURE";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.state === "UNCALIBRATED") {
    statusBadgeEl.textContent = "READY";
    statusBadgeEl.classList.add("status-neutral");
  } else if (isNoSignal) {
    statusBadgeEl.textContent = "OUT OF VIEW";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.settling) {
    statusBadgeEl.textContent = "SETTLING";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.damagePaused) {
    statusBadgeEl.textContent = snapshot.pauseReason
      ? snapshot.pauseReason.toUpperCase()
      : "PAUSED";
    statusBadgeEl.classList.add("status-warn");
  } else if (snapshot.lookingAway) {
    statusBadgeEl.textContent =
      snapshot.state === "BAD" ? "LOOKING AWAY (SLOUCHING)" : "LOOKING AWAY";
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
    statusBadgeEl.textContent = "SLOUCHING";
    statusBadgeEl.classList.add("status-bad");
  }

  if (missionStatusLineEl) {
    if (snapshot.state === "MISSION_FAILED") {
      missionStatusLineEl.textContent = "Health reached 0. Take a short break and restart when ready.";
    } else if (manualPaused) {
      missionStatusLineEl.textContent = "Paused. Click Resume whenever you are ready to continue.";
    } else if (isNoSignal) {
      missionStatusLineEl.textContent = "Move back into camera view with both face and shoulders visible.";
    } else if (snapshot.settling) {
      missionStatusLineEl.textContent = "Welcome back — settling your posture check now.";
    } else if (snapshot.damagePaused) {
      missionStatusLineEl.textContent = snapshot.pauseReason
        ? `Health & Armour paused while ${snapshot.pauseReason.toLowerCase()}.`
        : "Health & Armour paused while moving.";
    } else if (snapshot.lookingAway) {
      missionStatusLineEl.textContent =
        snapshot.state === "BAD"
          ? "Sit upright and face forward to stop losing Health and Armour."
          : "Face the camera again to keep healing Health and earning XP.";
    } else if (snapshot.straightenUp) {
      missionStatusLineEl.textContent = "Warning: sit tall now before Armour starts draining.";
    } else if (snapshot.state === "BAD") {
      missionStatusLineEl.textContent = "Slouching — straighten up or take a sip of water to refill Armour.";
    } else if (blinkSnapshot.warn && settings.eyeRemindersEnabled) {
      missionStatusLineEl.textContent = "Sit tall — blink gently a few times to rest your eyes.";
    } else {
      missionStatusLineEl.textContent = "Sitting tall — Health restores slowly and XP is building.";
    }
  }

  // 3D Bot Companion & Unified Speech Bubble
  const levelUpActive = nowMs <= levelUpUntilMs;
  const buddyState = resolveBuddyState({
    postureSnapshot: snapshot,
    drinkFlushActive,
    levelUpActive,
    blinkWarn: blinkSnapshot.warn,
    eyeRemindersEnabled: settings.eyeRemindersEnabled,
    manualPaused,
  });
  const prog = progression.getSnapshot();
  renderProgressionChip();

  buddyLevelBadgeEl.textContent = `LV ${prog.level} • ${prog.currentPart}`;
  missionXpModeBadgeEl.textContent =
    prog.xpMultiplier > 1 ? `Demo ${prog.xpMultiplier}x XP` : "Work 1x XP";
  buddyStateLabelEl.textContent = BUDDY_CONDITION_LABELS[buddyState] || buddyState;

  const speechText = buddySpeech.update(buddyState, {
    nowMs,
    damageMilestoneCrossed: damageSpeechPending,
  });
  damageSpeechPending = false;
  missionBuddySpeechEl.textContent = speechText;

  if (currentRoute === "mission") {
    bot3d.mount(missionBuddyMountEl);
    bot3d.setState({
      mood: buddyState,
      level: prog.level,
      shield: shieldVal,
      hull: hullVal,
    });
  }

  if (prog.nextMinXp !== null) {
    missionXpReadoutEl.textContent = `${prog.totalXp} / ${prog.nextMinXp} XP (+${prog.sessionXpEarned} now)`;
  } else {
    missionXpReadoutEl.textContent = `${prog.totalXp} XP (MAX LV • +${prog.sessionXpEarned} now)`;
  }
  missionXpBarEl.style.width = `${(prog.progressRatio * 100).toFixed(1)}%`;

  // Mission Failed banner
  const isFailed = snapshot.state === "MISSION_FAILED";
  missionFailedBannerEl.classList.toggle("hidden", !isFailed);
  if (isFailed) {
    failSummaryEl.textContent = `Drinks: ${snapshot.streak} • Upright: ${statsSnap.uprightPct}% • Earned: +${prog.sessionXpEarned} XP`;
  }

  pipController.updateTelemetry({
    statusText: statusBadgeEl.textContent,
    statusClass: statusBadgeEl.className,
    hull: hullVal,
    shield: shieldVal,
  });

  // Developer Details Panel (D key or Settings)
  if (settings.debugPanelEnabled) {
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
        <div class="debug-section-title">Cockpit &amp; XP</div>
        <div class="debug-row"><span>Mode / Hold</span><span>${escapeHtml(snapshot.mode)} (${(snapshot.badHoldLimitMs / 1000).toFixed(0)}s)</span></div>
        <div class="debug-row"><span>FPS / Paused</span><span>${currentFps.toFixed(1)} / ${manualPaused ? "YES" : "NO"}</span></div>
        <div class="debug-row"><span>Level / XP</span><span>LV ${prog.level} / ${prog.totalXp} (+${prog.sessionXpEarned})</span></div>
        <div class="debug-row"><span>Shield / Hull</span><span>${shieldVal.toFixed(1)} / ${hullVal.toFixed(1)}</span></div>
      </div>
      <div class="debug-section">
        <div class="debug-section-title">Calibration (${snapshot.calibration.frameCount}/30+)</div>
        <div class="debug-row"><span>Elapsed</span><span>${(snapshot.calibration.elapsedMs / 1000).toFixed(1)}s</span></div>
        <div class="debug-row"><span>Top Reject</span><span>${escapeHtml(snapshot.calibration.topRejectionReason || "none")} (${snapshot.calibration.topRejectionCount})</span></div>
      </div>
      <div class="debug-section">
        <div class="debug-section-title">1s Rolling Median (${roll?.count ?? 0}f)</div>
        <div class="debug-row"><span>H / Base</span><span>${fmt(roll?.H, 3)} (${base && typeof roll?.H === "number" ? fmtPct(roll.H / base.H) : "—"})</span></div>
        <div class="debug-row"><span>T / Diff</span><span>${typeof raw?.T === "number" ? `${fmt(raw.T, 1)}°` : "—"} (${base && typeof roll?.T === "number" ? `${fmt(Math.abs(roll.T - base.T), 1)}°` : "—"})</span></div>
        <div class="debug-row"><span>W / E / F</span><span>${fmt(roll?.W, 3)} / ${fmt(roll?.E, 3)} / ${fmt(roll?.F, 3)}</span></div>
      </div>
      <div class="debug-section">
        <div class="debug-section-title">Triggers (${(snapshot.badHoldMs / 1000).toFixed(2)}s bad)</div>
        ${
          reasons.length > 0
            ? reasons.map((r) => `<div class="debug-reason">• ${escapeHtml(r)}</div>`).join("")
            : `<div class="debug-muted">No active violations</div>`
        }
      </div>
      <div class="debug-section">
        <div class="debug-section-title">Drink &amp; Blink</div>
        <div class="debug-row"><span>Near / Hits</span><span>${drinkSnapshot.objectNearMouth ? "YES" : "NO"} (${drinkSnapshot.nearHits}/${drinkSnapshot.windowCount} of 6)</span></div>
        <div class="debug-row"><span>Blink Vis / Count</span><span>${(blinkSnapshot.visibleMs / 1000).toFixed(1)}s / ${blinkSnapshot.recentBlinks}</span></div>
      </div>
    `;
  }
}

// Finalize & Record Mission Summary
function finalizeCurrentMission(endReason = "ended") {
  if (missionSavedForCurrentRun) {
    return latestSummary;
  }
  const snap = postureTracker.getSnapshot();
  if (!snap.baseline && sessionStats.durationMs <= 0) {
    return latestSummary;
  }
  missionSavedForCurrentRun = true;

  const stats = sessionStats.getSnapshot();
  const prog = progression.getSnapshot();
  const effectiveReason =
    endReason === "hull_zero" || snap.state === "MISSION_FAILED" || snap.hull <= 0
      ? "hull_zero"
      : missionGoal.achieved
        ? "victory"
        : endReason;
  const finalCondition =
    effectiveReason === "hull_zero"
      ? BUDDY_STATES.POWERED_DOWN
      : resolveHealthMood(snap.hull);

  latestSummary = historyStore.recordSession({
    mode: snap.mode,
    durationMs: stats.durationMs,
    uprightPct: stats.uprightPct,
    slouchCount: stats.slouchCount,
    drinks: Math.max(stats.drinks, snap.streak),
    longestUprightMs: stats.longestUprightMs,
    eyeWarnings: stats.eyeWarnings || 0,
    xpEarned: prog.sessionXpEarned,
    endLevel: prog.level,
    finalCondition,
    endReason: effectiveReason,
  });

  profileManager.recordCompletedMissionStats({
    uprightMs: stats.uprightMs,
    drinks: Math.max(stats.drinks, snap.streak),
  });
  if (profileManager.hasActivePlayer()) {
    leaderboardClient.syncCurrentPlayer().then((res) => {
      if (res?.mergedRemote) {
        syncRuntimeStoresAfterProfileChange({ preserveSession: true });
      }
      if (currentRoute === "leaderboard") {
        renderLeaderboardPage(res);
      }
    });
  }

  return latestSummary;
}

// Summary & History Rendering
function renderSummaryPage() {
  const summary = latestSummary || historyStore.getLatest();
  if (!summary) {
    summaryEmptyEl.classList.remove("hidden");
    summaryContentEl.classList.add("hidden");
    return;
  }

  summaryEmptyEl.classList.add("hidden");
  summaryContentEl.classList.remove("hidden");

  if (summary.endReason === "victory") {
    summaryEyebrowEl.textContent = "MISSION VICTORY";
    summaryHeadingEl.textContent = "Goal Complete!";
  } else if (summary.endReason === "hull_zero") {
    summaryEyebrowEl.textContent = "BOT POWERED DOWN";
    summaryHeadingEl.textContent = "Mission Summary";
  } else {
    summaryEyebrowEl.textContent = "SESSION RECAP";
    summaryHeadingEl.textContent = "Mission Summary";
  }

  const cond = summary.finalCondition || BUDDY_STATES.HAPPY;
  summaryConditionBadgeEl.textContent = BUDDY_CONDITION_LABELS[cond] || cond;
  summaryConditionBadgeEl.className = "status-badge";
  if (cond === BUDDY_STATES.POWERED_DOWN || cond === BUDDY_STATES.DIZZY) {
    summaryConditionBadgeEl.classList.add("status-bad");
  } else if (cond === BUDDY_STATES.WORRIED || cond === BUDDY_STATES.SAD || cond === BUDDY_STATES.SLEEPY) {
    summaryConditionBadgeEl.classList.add("status-warn");
  } else {
    summaryConditionBadgeEl.classList.add("status-good");
  }

  const prog = progression.getSnapshot();
  if (currentRoute === "summary") {
    bot3d.mount(summaryBuddyMountEl);
    bot3d.setHeadTarget(0, 0);
    bot3d.setState({
      mood: cond,
      level: prog.level,
      shield: cond === BUDDY_STATES.POWERED_DOWN ? 0 : 100,
      hull: cond === BUDDY_STATES.POWERED_DOWN ? 0 : 100,
    });
  }

  summaryLevelLabelEl.textContent = `Level ${prog.level} • ${prog.currentPart}`;
  summaryXpEarnedEl.textContent = `+${summary.xpEarned} XP earned`;
  summaryXpBarEl.style.width = `${(prog.progressRatio * 100).toFixed(1)}%`;
  summaryXpNextEl.textContent =
    prog.nextMinXp !== null
      ? `${prog.xpNeededForNext} XP to Lv ${prog.nextLevel} (${prog.nextPart})`
      : "Maximum bot level reached (Lv 5)";

  sumDurationEl.textContent = fmtDuration(summary.durationMs);
  sumUprightPctEl.textContent = `${summary.uprightPct}%`;
  sumSlouchesEl.textContent = String(summary.slouchCount);
  sumDrinksEl.textContent = String(summary.drinks);
  sumLongestEl.textContent = fmtDuration(summary.longestUprightMs);

  const cachedTip = coachController.getCached(summary.id);
  if (cachedTip) {
    summaryCoachLabelEl.textContent = cachedTip.label.toUpperCase();
    summaryBuddySpeechEl.textContent = `"${cachedTip.text}"`;
    getCoachTipBtnEl.disabled = true;
    getCoachTipBtnEl.textContent = "Tip shown for this session";
    summaryCoachNoteEl.textContent =
      cachedTip.source === "ai"
        ? "Generated from your 6 session numbers."
        : "Standard built-in tip (no AI response used).";
  } else {
    summaryCoachLabelEl.textContent = "BUDDY CONDITION";
    summaryBuddySpeechEl.textContent =
      '"Nice work finishing! Press below for a coach tip from your numbers."';
    getCoachTipBtnEl.disabled = coachController.hasUsedSession(summary.id);
    getCoachTipBtnEl.textContent = getCoachTipBtnEl.disabled
      ? "Checking numbers…"
      : "Get coach tip";
    summaryCoachNoteEl.textContent =
      "Sends only session numbers to Google when pressed (once per session).";
  }
}

function renderHistoryPage() {
  const sessions = historyStore.list();
  const trend = historyStore.getTrend();
  historyTrendLabelEl.textContent = trend.label;

  // Render simple trend bars for up to last 12 sessions (oldest -> newest)
  if (sessions.length >= 2) {
    const recent = [...sessions.slice(0, 12)].reverse();
    const w = 240;
    const h = 54;
    const step = w / recent.length;
    const bars = recent
      .map((s, idx) => {
        const pct = Math.max(4, Math.min(100, s.uprightPct || 0));
        const barH = Math.round((pct / 100) * (h - 8));
        const x = Math.round(idx * step + 2);
        const bw = Math.max(8, Math.round(step - 4));
        const y = h - barH - 2;
        const fill = pct >= 70 ? "#2f6f44" : pct >= 45 ? "#b45309" : "#b91c1c";
        return `<rect x="${x}" y="${y}" width="${bw}" height="${barH}" rx="2" fill="${fill}" />`;
      })
      .join("");
    historyTrendChartEl.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Session upright percentage trend">${bars}</svg>`;
  } else {
    historyTrendChartEl.innerHTML = "";
  }

  if (sessions.length === 0) {
    historyEmptyEl.classList.remove("hidden");
    historyTableWrapEl.classList.add("hidden");
    clearHistoryBtnEl.disabled = true;
    return;
  }

  clearHistoryBtnEl.disabled = false;
  historyEmptyEl.classList.add("hidden");
  historyTableWrapEl.classList.remove("hidden");

  historyTbodyEl.innerHTML = sessions
    .map((s) => {
      const dateStr = new Date(s.endedAtIso).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
      const condText =
        s.endReason === "victory"
          ? `Victory (${BUDDY_CONDITION_LABELS[s.finalCondition] || s.finalCondition})`
          : BUDDY_CONDITION_LABELS[s.finalCondition] || s.finalCondition;
      return `
        <tr>
          <td data-label="When">${escapeHtml(dateStr)}</td>
          <td data-label="Mode">${escapeHtml(s.mode.toUpperCase())}</td>
          <td data-label="Time">${fmtDuration(s.durationMs)}</td>
          <td data-label="% Upright">${s.uprightPct}%</td>
          <td data-label="Slouches">${s.slouchCount}</td>
          <td data-label="Drinks">${s.drinks}</td>
          <td data-label="XP">+${s.xpEarned} XP (Lv ${s.endLevel})</td>
          <td data-label="Result">${escapeHtml(condText)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderPlayerIdentityUi() {
  const player = profileManager.getActivePlayer();
  if (navProfileBtnEl) {
    navProfileBtnEl.textContent = player ? player.displayName : "Sign in";
    navProfileBtnEl.classList.toggle("is-active", Boolean(player));
  }
  if (setupPlayerPillEl) {
    setupPlayerPillEl.textContent = player
      ? `Saving as ${player.displayName}`
      : "Guest (not saved)";
  }
  if (historyPlayerLabelEl) {
    historyPlayerLabelEl.textContent = player ? player.displayName : "This device";
  }
}

function syncRuntimeStoresAfterProfileChange({ preserveSession = false } = {}) {
  progression.reloadFromStorage({ preserveSession });
  historyStore.reloadFromStorage();
  postureTracker.reloadFromStorage();
  latestSummary = historyStore.getLatest();
  renderPlayerIdentityUi();
  renderProgressionChip();
  if (currentRoute === "history") {
    renderHistoryPage();
  }
  if (currentRoute === "summary") {
    renderSummaryPage();
  }
  if (currentRoute === "mission") {
    renderUI(postureTracker.getSnapshot());
  }
  if (currentRoute === "home") {
    updateHeroDemo(heroDemoIndex);
  }
}

function renderSavedProfileChips() {
  if (!profileSavedListEl || !profileSavedSectionEl) return;
  const profiles = profileManager.listProfiles();
  if (profiles.length === 0) {
    profileSavedSectionEl.classList.add("hidden");
    profileSavedListEl.innerHTML = "";
    return;
  }
  profileSavedSectionEl.classList.remove("hidden");
  const active = profileManager.getActivePlayer();
  profileSavedListEl.innerHTML = profiles
    .map((p) => {
      const isActive = active && active.key === p.key;
      return `<button class="pill ctrl-btn profile-chip-btn${isActive ? " is-active" : ""}" type="button" data-profile-name="${escapeHtml(p.displayName)}">${escapeHtml(p.displayName)} &middot; Lv ${p.level} (${p.totalXp} XP)</button>`;
    })
    .join("");
}

function openProfileModal() {
  if (!profileModalEl) return;
  const active = profileManager.getActivePlayer();
  if (profileModalTitleEl) {
    profileModalTitleEl.textContent = active ? "Switch player." : "Enter your name.";
  }
  if (profileErrorMsgEl) {
    profileErrorMsgEl.textContent = "";
    profileErrorMsgEl.classList.add("hidden");
  }
  if (profileDismissBtnEl) {
    profileDismissBtnEl.textContent = active ? "Cancel" : "Browse without saving";
  }
  if (profileLogoutBtnEl) {
    profileLogoutBtnEl.classList.toggle("hidden", !active);
  }
  renderSavedProfileChips();
  profileModalEl.classList.remove("hidden");
  if (profileNameInputEl) {
    profileNameInputEl.value = active ? active.displayName : "";
    requestAnimationFrame(() => {
      profileNameInputEl.focus();
      profileNameInputEl.select();
    });
  }
}

function closeProfileModal() {
  profileModalEl?.classList.add("hidden");
}

async function signInWithPlayerName(rawName) {
  const result = profileManager.login(rawName);
  if (!result.ok) {
    if (profileErrorMsgEl) {
      profileErrorMsgEl.textContent = result.error;
      profileErrorMsgEl.classList.remove("hidden");
    }
    return false;
  }

  closeProfileModal();
  syncRuntimeStoresAfterProfileChange();

  const syncRes = await leaderboardClient.syncCurrentPlayer();
  if (syncRes?.mergedRemote) {
    syncRuntimeStoresAfterProfileChange();
  }
  if (currentRoute === "leaderboard") {
    renderLeaderboardPage(syncRes);
  }
  return true;
}

function renderLeaderboardPage(resultOverride = null) {
  const data = resultOverride || leaderboardClient.lastResult || {
    source: "local",
    statusText: "Loading global leaderboard…",
    entries: rankLocalProfiles(profileManager.listProfiles()),
    totalPlayers: profileManager.listProfiles().length,
    playerEntry: null,
  };

  const active = profileManager.getActivePlayer();
  let entries = Array.isArray(data.entries) ? data.entries.map((e) => ({ ...e })) : [];
  if (active) {
    const existingIdx = entries.findIndex((item) => item.key === active.key);
    const localUprightSec = Math.round((active.totalUprightMs || 0) / 1000);
    if (existingIdx >= 0) {
      const cur = entries[existingIdx];
      entries[existingIdx] = {
        ...cur,
        name: active.displayName,
        totalXp: Math.max(cur.totalXp || 0, active.totalXp || 0),
        level: Math.max(cur.level || 1, active.level || 1),
        bestStreak: Math.max(cur.bestStreak || 0, active.bestStreak || 0),
        totalUprightSec: Math.max(cur.totalUprightSec || 0, localUprightSec),
      };
    } else {
      entries.push({
        rank: entries.length + 1,
        key: active.key,
        name: active.displayName,
        totalXp: active.totalXp || 0,
        level: active.level || 1,
        bestStreak: active.bestStreak || 0,
        totalUprightSec: localUprightSec,
      });
    }
    entries.sort((a, b) => {
      if ((b.totalXp || 0) !== (a.totalXp || 0)) return (b.totalXp || 0) - (a.totalXp || 0);
      if ((b.bestStreak || 0) !== (a.bestStreak || 0)) return (b.bestStreak || 0) - (a.bestStreak || 0);
      return (b.totalUprightSec || 0) - (a.totalUprightSec || 0);
    });
    entries = entries.map((e, i) => ({ ...e, rank: i + 1 }));
  }
  const totalCount = Math.max(Number(data.totalPlayers) || 0, entries.length);

  if (lbSyncBadgeEl) {
    lbSyncBadgeEl.textContent = (data.statusText || "GLOBAL STANDINGS").toUpperCase();
  }
  if (lbTotalPlayersEl) {
    lbTotalPlayersEl.textContent = `${totalCount} ${totalCount === 1 ? "player" : "players"}`;
  }

  if (lbYourSummaryEl) {
    if (!active) {
      lbYourSummaryEl.textContent = "Sign in with your name to save stats and appear on the board.";
    } else {
      const selfEntry = entries.find((item) => item.key === active.key) || data.playerEntry || null;
      if (selfEntry) {
        lbYourSummaryEl.textContent = `${active.displayName} · Rank #${selfEntry.rank} · ${selfEntry.totalXp} XP · Lv ${selfEntry.level}`;
      } else {
        lbYourSummaryEl.textContent = `${active.displayName} · ${active.totalXp} XP · Lv ${active.level} (finish or sync to rank)`;
      }
    }
  }

  if (entries.length === 0) {
    lbEmptyEl?.classList.remove("hidden");
    lbTableWrapEl?.classList.add("hidden");
    if (lbTbodyEl) lbTbodyEl.innerHTML = "";
    return;
  }

  lbEmptyEl?.classList.add("hidden");
  lbTableWrapEl?.classList.remove("hidden");

  if (lbTbodyEl) {
    lbTbodyEl.innerHTML = entries
      .map((entry) => {
        const isYou = Boolean(active && active.key === entry.key);
        const uprightMs = Math.max(0, Math.round((Number(entry.totalUprightSec) || 0) * 1000));
        return `
          <tr class="${isYou ? "lb-row-you" : ""}">
            <td data-label="Rank">#${entry.rank}</td>
            <td data-label="Player">${escapeHtml(entry.name)}${isYou ? '<span class="lb-you-tag">YOU</span>' : ""}</td>
            <td data-label="Level">Lv ${entry.level}</td>
            <td data-label="Total XP">${entry.totalXp} XP</td>
            <td data-label="Best Streak">${entry.bestStreak}</td>
            <td data-label="Upright Time">${fmtDuration(uprightMs)}</td>
          </tr>
        `;
      })
      .join("");
  }
}

// Home Demo Animation
function updateHeroDemo(stepIdx = heroDemoIndex) {
  const item = HERO_DEMO_SEQUENCE[stepIdx % HERO_DEMO_SEQUENCE.length];
  const prog = progression.getSnapshot();
  heroDemoBadgeEl.textContent = item.label;
  heroDemoBadgeEl.className = `status-badge ${item.cls}`;
  heroBuddySpeechEl.textContent = item.line;
  if (currentRoute === "home") {
    bot3d.mount(heroBuddyMountEl);
    bot3d.setHeadTarget(0, 0);
    bot3d.setState({
      mood: item.state,
      level: prog.level,
      shield: item.hull < 50 ? 0 : 100,
      hull: item.hull,
    });
  }
}

const HERO_WORDS = ["grow", "win", "level up"];
let heroWordTimerId = null;
let heroWordIndex = 0;

function renderHeroChangingWord(word, animate = true) {
  if (!heroChangingWordEl) return;
  if (!animate) {
    heroChangingWordEl.textContent = word;
    return;
  }
  heroChangingWordEl.innerHTML = [...word]
    .map(
      (ch, i) =>
        `<span class="hero-char" style="animation-delay:${i * 50}ms">${
          ch === " " ? "&nbsp;" : escapeHtml(ch)
        }</span>`,
    )
    .join("");
}

function startHeroDemo() {
  stopHeroDemo();
  updateHeroDemo(0);
  const reducedMotion = Boolean(
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
  );
  renderHeroChangingWord(HERO_WORDS[0], !reducedMotion);
  if (reducedMotion) {
    return;
  }
  heroDemoTimerId = setInterval(() => {
    if (document.hidden || currentRoute !== "home") return;
    heroDemoIndex = (heroDemoIndex + 1) % HERO_DEMO_SEQUENCE.length;
    updateHeroDemo(heroDemoIndex);
  }, 2600);
  heroWordIndex = 0;
  heroWordTimerId = setInterval(() => {
    if (document.hidden || currentRoute !== "home") return;
    heroWordIndex = (heroWordIndex + 1) % HERO_WORDS.length;
    renderHeroChangingWord(HERO_WORDS[heroWordIndex], true);
  }, 2500);
}

function stopHeroDemo() {
  if (heroDemoTimerId !== null) {
    clearInterval(heroDemoTimerId);
    heroDemoTimerId = null;
  }
  if (heroWordTimerId !== null) {
    clearInterval(heroWordTimerId);
    heroWordTimerId = null;
  }
}

// Core Video Processing Pipeline (shared by Setup preview, Mission, & Dev Replay)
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

  // If manually paused during mission, draw landmarks only without advancing timers/drain
  if (manualPaused && postureTracker.state !== "CALIBRATING") {
    const snap = postureTracker.getSnapshot();
    const drinkSnap = drinkDetector.getSnapshot(safeTs);
    const blinkSnap = blinkTracker.getSnapshot();
    drawLandmarks(poseLandmarks, drinkSnap);
    renderUI(snap, drinkSnap, blinkSnap, safeTs);
    return {
      timestampMs: safeTs,
      postureSnapshot: snap,
      drinkSnapshot: drinkSnap,
      blinkSnapshot: blinkSnap,
      drinkTriggeredThisFrame: false,
    };
  }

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
  const gameRunningBefore =
    postureTracker.state === "GOOD" || postureTracker.state === "BAD";
  // Skip ObjectDetector during CALIBRATING to maximize pose/landmark FPS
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
    if (drinkUpdate.drinkTriggered && gameRunningBefore) {
      drinkTriggeredThisFrame = true;
      coolantFlushUntilMs = safeTs + 2500;
      postureTracker.applyDrinkBonus();
      cockpitAudio.playDrinkChime();
    }
  }

  const drinkSnapshot = drinkDetector.getSnapshot(safeTs);
  drawLandmarks(poseLandmarks, drinkSnapshot);

  const prevState = postureTracker.state;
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

  // Handle Setup checklist live update
  if (currentRoute === "setup") {
    updateSetupChecklist(poseLandmarks, safeTs);
  }

  // Follow user's head position smoothly with bot's glowing eyes & head
  const lmNose = poseLandmarks?.[LANDMARK_INDEX.NOSE];
  if (lmNose && lmNose.visibility >= 0.5) {
    const mirroredNoseX = (1 - lmNose.x - 0.5) * 2.2;
    const headY = (0.45 - lmNose.y) * 2.0;
    bot3d.setHeadTarget(mirroredNoseX, headY);
  }

  // Transition CALIBRATING -> GOOD enters Mission cleanly
  if (prevState === "CALIBRATING" && postureSnapshot.state === "GOOD") {
    const activeMode = settingsStore.get().mode;
    drinkDetector.reset();
    lastObjectDetectMs = null;
    sessionStats.start();
    progression.startMission({ mode: activeMode });
    missionGoal.start(activeMode);
    reactionTracker.reset(postureSnapshot.shield, postureSnapshot.hull);
    missionSavedForCurrentRun = false;
    victoryDismissed = false;
    manualPaused = false;
    damageSpeechPending = false;
    buddySpeech.reset();
    if (!replayActive && currentRoute === "setup") {
      window.location.hash = "#/mission";
    }
  }

  const isGameActive =
    postureSnapshot.state === "GOOD" || postureSnapshot.state === "BAD";

  // React to every Armour/Health point lost (flinch + -1) or gained (+1), grouped cleanly
  if (isGameActive || postureSnapshot.state === "MISSION_FAILED") {
    const rx = reactionTracker.update({
      shield: postureSnapshot.shield,
      hull: postureSnapshot.hull,
    });
    if (rx.flinch) {
      bot3d.triggerFlinch();
    }
    if (rx.damageMilestoneCrossed) {
      damageSpeechPending = true;
    }
    for (const ev of rx.reactions) {
      spawnFloatingPill(ev.label, ev.kind, ev.amount, safeTs);
    }
  }

  const blinkSnapshot = blinkTracker.update(selectedBlendshapes, safeTs, {
    isForward: drinkDetector.isFaceForward,
    isGameActive,
  });

  // Track session stats, mission goal & XP during active game
  if (isGameActive) {
    const { dtMs, snapshot: statsNow } = sessionStats.update({
      nowMs: safeTs,
      postureSnapshot,
      manualPaused,
      eyeWarn: blinkSnapshot.warn && settingsStore.get().eyeRemindersEnabled,
    });
    const goalNow = missionGoal.update({
      uprightMs: statsNow.uprightMs,
      drinks: Math.max(statsNow.drinks, postureSnapshot.streak),
    });
    if (goalNow.justAchieved) {
      cockpitAudio.playDrinkChime();
      levelUpUntilMs = safeTs + 2500;
      buddySpeech.announce(
        "Victory! We completed our mission goal together!",
        BUDDY_STATES.LEVEL_UP,
        safeTs,
      );
    }

    const xpResult = progression.update({
      dtMs,
      postureState: postureSnapshot.state,
      frozen: postureSnapshot.frozen,
      damagePaused: postureSnapshot.damagePaused,
      lookingAway: postureSnapshot.lookingAway,
      drinkTriggered: drinkTriggeredThisFrame,
      eyeWarn: blinkSnapshot.warn && settingsStore.get().eyeRemindersEnabled,
      nowMs: safeTs,
    });

    for (const ev of xpResult.xpEvents) {
      const multTag = ev.multiplier > 1 ? " • Demo 10x" : "";
      spawnFloatingPill(`+${ev.amount} XP (${ev.reason}${multTag})`, "xp", 0, safeTs);
    }
    if (xpResult.xpEvents.length > 0) {
      const shouldSyncNow =
        !replayActive &&
        profileManager.hasActivePlayer() &&
        (drinkTriggeredThisFrame ||
          xpResult.leveledUp ||
          safeTs - lastLeaderboardSyncMs >= 15000);
      if (shouldSyncNow) {
        lastLeaderboardSyncMs = safeTs;
        leaderboardClient.syncCurrentPlayer();
      }
    }
    if (xpResult.leveledUp) {
      levelUpUntilMs = safeTs + 2500;
      buddySpeech.announce(
        `Level ${xpResult.level} unlocked! Thanks for taking care of us!`,
        BUDDY_STATES.LEVEL_UP,
        safeTs,
      );
    }
  }

  if (postureSnapshot.state === "MISSION_FAILED" && !replayActive) {
    finalizeCurrentMission("hull_zero");
    renderUI(postureSnapshot, drinkSnapshot, blinkSnapshot, safeTs);
    stopLoopAndStream();
  } else {
    renderUI(postureSnapshot, drinkSnapshot, blinkSnapshot, safeTs);
  }

  return {
    timestampMs: safeTs,
    postureSnapshot,
    drinkSnapshot,
    blinkSnapshot,
    drinkTriggeredThisFrame,
  };
}

function stepLiveCameraFrame() {
  if (
    !poseLandmarker ||
    !objectDetector ||
    !faceLandmarker ||
    !mediaStream ||
    replayActive
  ) {
    return;
  }

  if (
    shouldContinueTracking({
      documentHidden: document.hidden,
      pipOpen: pipController.isOpen(),
    }) &&
    videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    videoEl.videoWidth > 0 &&
    videoEl.videoHeight > 0 &&
    videoEl.currentTime !== lastVideoTime
  ) {
    lastVideoTime = videoEl.currentTime;
    processVideoFrame(performance.now());
  }
}

function renderFrame() {
  animationFrameId = null;
  if (
    !poseLandmarker ||
    !objectDetector ||
    !faceLandmarker ||
    !mediaStream ||
    replayActive ||
    document.hidden
  ) {
    scheduleTrackingLoop();
    return;
  }

  stepLiveCameraFrame();
  if (
    mediaStream &&
    !document.hidden &&
    !replayActive
  ) {
    animationFrameId = requestAnimationFrame(renderFrame);
  } else {
    scheduleTrackingLoop();
  }
}

// Setup Camera Flow
async function prepareSetupPage() {
  enableCameraBtnEl.disabled = true;
  if (!mediaStream) {
    setupPermissionGateEl.classList.remove("hidden");
    setupErrorBoxEl.classList.add("hidden");
    setupVideoSlotEl.classList.add("hidden");
  } else {
    mountMediaStageInto(setupVideoSlotEl);
    setupPermissionGateEl.classList.add("hidden");
    setupErrorBoxEl.classList.add("hidden");
    setupVideoSlotEl.classList.remove("hidden");
  }

  try {
    await createVisionModels((msg) => {
      setupModelStatusEl.textContent = msg;
    });
    setupModelStatusEl.textContent =
      "Posture checks are ready on your device. Click Turn On Camera when ready.";
    enableCameraBtnEl.disabled = false;
  } catch (err) {
    showSetupError(err);
  }
}

async function startCameraInSetup() {
  try {
    enableCameraBtnEl.disabled = true;
    setupModelStatusEl.textContent = "Loading sensors & requesting webcam…";
    await createVisionModels((msg) => {
      setupModelStatusEl.textContent = msg;
    });

    stopLoopAndStream();
    replayActive = false;
    videoEl.removeAttribute("src");
    mediaStream = await requestCameraStream();
    videoEl.srcObject = mediaStream;
    await videoEl.play();
    await waitForVideoReady(videoEl);
    syncCanvasToVideo();

    setupPermissionGateEl.classList.add("hidden");
    setupErrorBoxEl.classList.add("hidden");
    setupVideoSlotEl.classList.remove("hidden");
    mountMediaStageInto(setupVideoSlotEl);

    if (postureTracker.state === "MISSION_FAILED" || postureTracker.baseline) {
      postureTracker.restart();
      drinkDetector.reset();
      blinkTracker.reset();
    }
    setupReadyForCalib = {
      ready: false,
      reason: "Waiting to spot your face and shoulders.",
    };
    renderUI(postureTracker.getSnapshot());
    scheduleTrackingLoop();
  } catch (err) {
    stopLoopAndStream();
    showSetupError(err);
  } finally {
    enableCameraBtnEl.disabled = false;
  }
}

// Hash Routing Engine
function parseRouteFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0].toLowerCase();
  if (!raw) return "home";
  return ROUTES.includes(raw) ? raw : "home";
}

function navigateTo(route) {
  const target = ROUTES.includes(route) ? route : "home";
  const nextHash = target === "home" ? "#/" : `#/${target}`;
  if (window.location.hash !== nextHash) {
    window.location.hash = nextHash;
  } else {
    handleRouteChange();
  }
}

function handleRouteChange() {
  let route = parseRouteFromHash();

  // Close compact mobile drawer on navigation
  if (primaryNavEl) {
    primaryNavEl.classList.remove("is-open");
    mobileMenuBtnEl?.setAttribute("aria-expanded", "false");
  }

  // Guard Mission if no calibrated posture check yet (unless replay active)
  if (route === "mission" && !postureTracker.baseline && !replayActive) {
    redirectedToSetupFromMission = true;
    window.location.hash = "#/setup";
    return;
  }

  currentRoute = route;
  clearConfirmPending = false;
  clearHistoryBtnEl.textContent = "Clear Data";
  primaryNavEl.classList.remove("is-open");
  mobileMenuBtnEl?.setAttribute("aria-expanded", "false");

  // Unified Start link targets Mission when active, otherwise Setup
  const startHref = postureTracker.baseline ? "#/mission" : "#/setup";
  if (navStartLinkEl) navStartLinkEl.setAttribute("href", startHref);
  if (homeStartBtnEl) homeStartBtnEl.setAttribute("href", startHref);

  // Show active page & nav highlight
  for (const [key, el] of pageViews.entries()) {
    el.classList.toggle("hidden", key !== route);
  }
  for (const link of navLinks) {
    const linkRoute = link.dataset.route;
    const isActive =
      linkRoute === route ||
      (linkRoute === "start" && (route === "setup" || route === "mission"));
    link.classList.toggle("is-active", isActive);
    if (isActive) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }

  if (route === "setup") {
    setupRedirectNoteEl.classList.toggle("hidden", !redirectedToSetupFromMission);
    redirectedToSetupFromMission = false;
  } else {
    setupRedirectNoteEl.classList.add("hidden");
  }

  // Save & stop webcam when leaving Setup and Mission
  if (route !== "setup" && route !== "mission" && !replayActive) {
    if (postureTracker.baseline && !missionSavedForCurrentRun) {
      finalizeCurrentMission("ended");
    }
    stopLoopAndStream();
    if (postureTracker.state === "CALIBRATING") {
      postureTracker.restart();
    }
  }

  if (route === "home") {
    homeAnimations.setRouteActive(true);
    startHeroDemo();
  } else {
    homeAnimations.setRouteActive(false);
    stopHeroDemo();
  }

  if (route === "setup" && !replayActive) {
    bot3d.setActive(false);
    prepareSetupPage();
  } else if (route === "history" || route === "settings" || route === "leaderboard") {
    bot3d.setActive(false);
  }

  if (route === "mission") {
    mountMediaStageInto(missionVideoSlotEl);
    bot3d.mount(missionBuddyMountEl);
    renderMissionHeaderChips();
    renderUI(postureTracker.getSnapshot());
  }

  if (route === "summary") {
    renderSummaryPage();
  }

  if (route === "history") {
    renderHistoryPage();
  }

  if (route === "leaderboard") {
    renderLeaderboardPage();
    const loader = profileManager.hasActivePlayer()
      ? leaderboardClient.syncCurrentPlayer()
      : leaderboardClient.fetchLeaderboard();
    loader.then((res) => {
      if (res?.mergedRemote) {
        syncRuntimeStoresAfterProfileChange();
      }
      if (currentRoute === "leaderboard") {
        renderLeaderboardPage(res);
      }
    });
  }

  if (route === "settings") {
    renderSettingsPage();
  }

  renderPlayerIdentityUi();
  renderProgressionChip();
}

// Event Listeners
enableCameraBtnEl.addEventListener("click", () => {
  startCameraInSetup();
});

setupRetryBtnEl.addEventListener("click", () => {
  startCameraInSetup();
});

calibrateBtnEl.addEventListener("click", () => {
  cockpitAudio.unlock();
  const now = performance.now();
  if (postureTracker.startCalibration(now)) {
    renderUI(postureTracker.getSnapshot());
  }
});

missionPipBtnEl?.addEventListener("click", async () => {
  if (!pipSupported) return;
  if (pipController.isOpen()) {
    pipController.close();
    handlePipClosedByUser();
    return;
  }
  try {
    await pipController.open({
      sourceDoc: document,
      buddyMountEl: missionBuddyMountEl,
      buddySpeechEl: missionBuddySpeechEl,
      returnBuddySlot: missionBuddySlotEl,
      returnSpeechSlot: missionBuddySpeechSlotEl,
      onBuddyMoved: () => {
        bot3d.mount(missionBuddyMountEl);
      },
    });
    syncPipUiChrome();
    renderUI(postureTracker.getSnapshot());
    scheduleTrackingLoop();
  } catch {
    handlePipClosedByUser();
  }
});

missionPauseBtnEl.addEventListener("click", () => {
  manualPaused = !manualPaused;
  if (manualPaused) {
    postureTracker.pauseForHiddenTab();
    blinkTracker.pauseForHiddenTab();
    sessionStats.pause();
    progression.pauseForHiddenTab();
  }
  renderMissionHeaderChips();
  renderUI(postureTracker.getSnapshot());
});

missionMuteBtnEl.addEventListener("click", () => {
  cockpitAudio.unlock();
  const nextSound = !settingsStore.get().soundEnabled;
  const s = settingsStore.update({ soundEnabled: nextSound });
  applySettingsToRuntime(s);
});

missionEndBtnEl.addEventListener("click", () => {
  finalizeCurrentMission("ended");
  stopLoopAndStream();
  manualPaused = false;
  navigateTo("summary");
});

victorySummaryBtnEl.addEventListener("click", () => {
  finalizeCurrentMission("victory");
  stopLoopAndStream();
  manualPaused = false;
  navigateTo("summary");
});

victoryContinueBtnEl.addEventListener("click", () => {
  victoryDismissed = true;
  missionVictoryBannerEl.classList.add("hidden");
});

failSummaryBtnEl.addEventListener("click", () => {
  finalizeCurrentMission("hull_zero");
  stopLoopAndStream();
  navigateTo("summary");
});

failRestartBtnEl.addEventListener("click", () => {
  postureTracker.restart();
  drinkDetector.reset();
  blinkTracker.reset();
  sessionStats.reset();
  missionGoal.start(settingsStore.get().mode);
  reactionTracker.reset(100, 100);
  buddySpeech.reset();
  damageSpeechPending = false;
  victoryDismissed = false;
  levelUpUntilMs = 0;
  coolantFlushUntilMs = 0;
  missionSavedForCurrentRun = false;
  manualPaused = false;
  navigateTo("setup");
});

getCoachTipBtnEl?.addEventListener("click", async () => {
  const summary = latestSummary || historyStore.getLatest();
  if (!summary || coachController.hasUsedSession(summary.id)) {
    return;
  }
  getCoachTipBtnEl.disabled = true;
  getCoachTipBtnEl.textContent = "Checking numbers…";
  summaryCoachLabelEl.textContent = "COACH";

  await coachController.requestTip(summary);
  if (currentRoute === "summary") {
    renderSummaryPage();
  }
});

mobileMenuBtnEl?.addEventListener("click", () => {
  const open = primaryNavEl.classList.toggle("is-open");
  mobileMenuBtnEl.setAttribute("aria-expanded", String(open));
});

const HOME_STEP_DETAILS = [
  {
    tag: "STEP I · CALIBRATE",
    title: "Sit straight for 3 seconds.",
    body: "Allow camera access in Setup, line up your face and shoulders inside the frame, and click Calibrate. Your personal baseline locks in cleanly before the mission starts.",
    status: "On-device camera check",
  },
  {
    tag: "STEP II · PLAY",
    title: "Your habits power your buddy.",
    body: "Sit upright to heal Health, lift a cup or bottle to refill Armour back to 100, and blink regularly to keep your buddy bright and rested.",
    status: "Live posture, water & eye care",
  },
  {
    tag: "STEP III · LEVEL UP",
    title: "Win missions and earn upgrades.",
    body: "Meet your upright and hydration goal to trigger Victory, stack XP across sessions, and unlock new visible mech parts up to Level 5.",
    status: "Progress saved on your device",
  },
];

const processSteps = [...document.querySelectorAll(".process .step[data-step]")];
const stepPreviewTagEl = document.getElementById("step-preview-tag");
const stepPreviewTitleEl = document.getElementById("step-preview-title");
const stepPreviewBodyEl = document.getElementById("step-preview-body");
const stepPreviewStatusEl = document.getElementById("step-preview-status");
for (const btn of processSteps) {
  btn.addEventListener("click", () => {
    const idx = Number(btn.dataset.step) || 0;
    const item = HOME_STEP_DETAILS[idx];
    if (!item) return;
    processSteps.forEach((b, i) => {
      const active = i === idx;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    if (stepPreviewTagEl) stepPreviewTagEl.textContent = item.tag;
    if (stepPreviewTitleEl) stepPreviewTitleEl.textContent = item.title;
    if (stepPreviewBodyEl) stepPreviewBodyEl.textContent = item.body;
    if (stepPreviewStatusEl) stepPreviewStatusEl.textContent = item.status;
  });
}

clearHistoryBtnEl.addEventListener("click", () => {
  if (!clearConfirmPending) {
    clearConfirmPending = true;
    clearHistoryBtnEl.textContent = "Confirm Clear?";
    return;
  }
  clearConfirmPending = false;
  clearHistoryBtnEl.textContent = "Clear Data";
  historyStore.clear();
  latestSummary = null;
  renderHistoryPage();
});

// Profile Login, Switch & Leaderboard Listeners
navProfileBtnEl?.addEventListener("click", () => openProfileModal());
setupSwitchPlayerBtnEl?.addEventListener("click", () => openProfileModal());
lbSwitchBtnEl?.addEventListener("click", () => openProfileModal());

lbRefreshBtnEl?.addEventListener("click", async () => {
  if (lbRefreshBtnEl) lbRefreshBtnEl.disabled = true;
  if (lbSyncBadgeEl) lbSyncBadgeEl.textContent = "SYNCING GLOBAL STANDINGS…";
  const res = profileManager.hasActivePlayer()
    ? await leaderboardClient.syncCurrentPlayer()
    : await leaderboardClient.fetchLeaderboard();
  if (res?.mergedRemote) {
    syncRuntimeStoresAfterProfileChange();
  }
  renderLeaderboardPage(res);
  if (lbRefreshBtnEl) lbRefreshBtnEl.disabled = false;
});

profileLoginFormEl?.addEventListener("submit", async (event) => {
  event.preventDefault();
  await signInWithPlayerName(profileNameInputEl?.value || "");
});

profileSavedListEl?.addEventListener("click", async (event) => {
  const chip = event.target?.closest?.("button[data-profile-name]");
  if (!chip) return;
  await signInWithPlayerName(chip.dataset.profileName || "");
});

profileDismissBtnEl?.addEventListener("click", () => {
  closeProfileModal();
});

profileLogoutBtnEl?.addEventListener("click", () => {
  profileManager.logout();
  syncRuntimeStoresAfterProfileChange();
  openProfileModal();
});

profileModalEl?.addEventListener("click", (event) => {
  if (event.target === profileModalEl) {
    closeProfileModal();
  }
});

// Settings Controls
setModeDemoBtnEl.addEventListener("click", () => {
  applySettingsToRuntime(settingsStore.update({ mode: "demo" }));
});
setModeWorkBtnEl.addEventListener("click", () => {
  applySettingsToRuntime(settingsStore.update({ mode: "work" }));
});
setSoundToggleEl.addEventListener("click", () => {
  cockpitAudio.unlock();
  const next = !settingsStore.get().soundEnabled;
  applySettingsToRuntime(settingsStore.update({ soundEnabled: next }));
});
setVolumeRangeEl.addEventListener("input", () => {
  cockpitAudio.unlock();
  const vol = Number(setVolumeRangeEl.value) / 100;
  applySettingsToRuntime(settingsStore.update({ volume: vol }));
});
setVolumeRangeEl.addEventListener("change", () => {
  cockpitAudio.playDrinkChime();
});
setEyeToggleEl.addEventListener("click", () => {
  const next = !settingsStore.get().eyeRemindersEnabled;
  applySettingsToRuntime(settingsStore.update({ eyeRemindersEnabled: next }));
});
setDebugToggleEl.addEventListener("click", () => {
  const next = !settingsStore.get().debugPanelEnabled;
  applySettingsToRuntime(settingsStore.update({ debugPanelEnabled: next }));
});

// Tab Visibility Pause (keep running only while Document PiP is open)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (!shouldContinueTracking({ documentHidden: true, pipOpen: pipController.isOpen() })) {
      pauseTrackersForHidden();
    }
    scheduleTrackingLoop();
  } else {
    scheduleTrackingLoop();
    if (hiddenPausedNotice && currentRoute === "mission") {
      hiddenPausedNotice = false;
      buddySpeech.announce(
        "Welcome back! I paused while the tab was hidden to protect your stats.",
        BUDDY_STATES.CURIOUS,
        performance.now(),
      );
      renderUI(postureTracker.getSnapshot());
    }
  }
});

// Keyboard Debug Shortcut (D key)
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && profileModalEl && !profileModalEl.classList.contains("hidden")) {
    closeProfileModal();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (event.key === "d" || event.key === "D") {
    const next = !settingsStore.get().debugPanelEnabled;
    applySettingsToRuntime(settingsStore.update({ debugPanelEnabled: next }));
    renderUI(postureTracker.getSnapshot());
  }
});

// Cleanup on unload
window.addEventListener("beforeunload", () => {
  stopLoopAndStream();
  if (workerTimer) {
    workerTimer.terminate();
    workerTimer = null;
  }
  bot3d.dispose();
  for (const runner of [poseLandmarker, objectDetector, faceLandmarker]) {
    if (runner) runner.close();
  }
  poseLandmarker = null;
  objectDetector = null;
  faceLandmarker = null;
});

window.addEventListener("resize", () => {
  bot3d.resize();
});

window.addEventListener("hashchange", handleRouteChange);

// PWA Install Prompt + Production SW Registration
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  installPwaBtnEl.classList.remove("hidden");
});

installPwaBtnEl.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice.catch(() => {});
  deferredInstallPrompt = null;
  installPwaBtnEl.classList.add("hidden");
});

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// Initial App Boot
applySettingsToRuntime(initialSettings);
renderPlayerIdentityUi();
if (!window.location.hash) {
  window.location.hash = "#/";
}
handleRouteChange();
if (
  !profileManager.hasActivePlayer() &&
  !window.location.search.includes("replay=1")
) {
  openProfileModal();
} else if (profileManager.hasActivePlayer()) {
  leaderboardClient.syncCurrentPlayer().then((res) => {
    if (res?.mergedRemote) {
      syncRuntimeStoresAfterProfileChange();
    }
  });
}

// Dev Replay Hook (completely excluded from production build)
if (import.meta.env.DEV) {
  import("./dev-replay.js").then(({ mountDevReplay }) => {
    mountDevReplay({
      videoEl,
      ensureModels: () => createVisionModels(),
      stopLoopAndStream,
      showStage: () => {
        currentRoute = "mission";
        for (const [key, el] of pageViews.entries()) {
          el.classList.toggle("hidden", key !== "mission");
        }
        mountMediaStageInto(missionVideoSlotEl);
        bot3d.mount(missionBuddyMountEl);
      },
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
        levelUpUntilMs = 0;
        manualPaused = false;
        victoryDismissed = false;
        damageSpeechPending = false;
        missionSavedForCurrentRun = false;
        frameTimestampsMs = [];
        currentFps = 0;
        sessionStats.start();
        progression.startMission({ mode: postureTracker.mode });
        missionGoal.start(postureTracker.mode);
        reactionTracker.reset(100, 100);
        buddySpeech.reset();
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
      updateModeButton: renderMissionHeaderChips,
    });
  });
}
