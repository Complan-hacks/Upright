import * as THREE from "three";
import { BUDDY_STATES, renderFallbackBotMarkup } from "./buddy.js";

const BOT_FPS_CAP = 30;
const BOT_FRAME_INTERVAL_MS = 1000 / BOT_FPS_CAP;
const MAX_PIXEL_RATIO = 1.5;

function createGroundShadowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, "rgba(23, 23, 21, 0.34)");
  grad.addColorStop(0.55, "rgba(23, 23, 21, 0.14)");
  grad.addColorStop(1, "rgba(23, 23, 21, 0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function drawStar(ctx, cx, cy, outerR, innerR, color) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawSpiral(ctx, cx, cy, maxR, phase, color) {
  ctx.save();
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  const turns = 2.4;
  const steps = 42;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * Math.PI * 2 + phase;
    const r = t * maxR;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

export class Bot3DController {
  constructor() {
    this.mountEl = null;
    this.webglFailed = false;
    this.active = false;
    this.rafId = null;
    this.rafWindow = null;
    this.hostWindow = typeof window !== "undefined" ? window : null;
    this.lastRenderMs = 0;

    this.state = {
      mood: BUDDY_STATES.HAPPY,
      level: 1,
      shield: 100,
      hull: 100,
    };

    // Head tracking & idle life state
    this.targetLookX = 0;
    this.targetLookY = 0;
    this.smoothLookX = 0;
    this.smoothLookY = 0;
    this.flinchStrength = 0;
    this.nextBlinkMs = 2600;
    this.blinkProgress = 0;
    this.prevMood = null;
    this.eventStartMs = 0;
    this.faceDrawMs = 0;

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.faceCanvas = null;
    this.faceCtx = null;
    this.faceTexture = null;

    this.onVisibilityChange = () => {
      if (this.#isHostHidden()) {
        this.#stopLoop();
      } else if (this.active && this.mountEl && !this.webglFailed) {
        this.#startLoop();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
  }

  #isHostHidden() {
    const doc = this.hostWindow?.document || (typeof document !== "undefined" ? document : null);
    return Boolean(doc?.hidden);
  }

  mount(containerEl) {
    if (!containerEl) return;
    const nextWindow =
      containerEl.ownerDocument?.defaultView ||
      (typeof window !== "undefined" ? window : null);
    const sameMount =
      this.mountEl === containerEl && this.hostWindow === nextWindow;
    if (sameMount && (this.renderer || this.webglFailed)) {
      this.resize();
      this.setActive(true);
      return;
    }

    this.#stopLoop();
    this.hostWindow = nextWindow;
    this.lastRenderMs = 0;
    this.faceDrawMs = 0;
    this.mountEl = containerEl;
    containerEl.innerHTML = "";

    if (this.webglFailed) {
      this.#renderFallback();
      return;
    }

    if (!this.renderer) {
      if (!this.#initThree()) {
        this.webglFailed = true;
        this.#renderFallback();
        return;
      }
    }

    const targetDoc = containerEl.ownerDocument;
    if (targetDoc && this.renderer.domElement.ownerDocument !== targetDoc && targetDoc.adoptNode) {
      containerEl.appendChild(targetDoc.adoptNode(this.renderer.domElement));
    } else {
      containerEl.appendChild(this.renderer.domElement);
    }
    this.resize();
    this.setActive(true);
  }

  setActive(active) {
    this.active = Boolean(active);
    if (this.webglFailed) {
      return;
    }
    if (this.active && !this.#isHostHidden() && this.mountEl) {
      this.#startLoop();
    } else {
      this.#stopLoop();
    }
  }

  setState({ mood, level, shield, hull } = {}) {
    const nextMood = mood || this.state.mood;
    if (nextMood !== this.state.mood) {
      this.prevMood = this.state.mood;
      this.eventStartMs = performance.now();
    }
    this.state = {
      mood: nextMood,
      level: Math.max(1, Math.min(5, Math.round(level || 1))),
      shield: Math.max(0, Math.min(100, Number(shield ?? 100))),
      hull: Math.max(0, Math.min(100, Number(hull ?? 100))),
    };

    if (this.webglFailed) {
      this.#renderFallback();
      return;
    }

    this.#syncLevelParts();
  }

  setHeadTarget(xNorm = 0, yNorm = 0) {
    // Clamp eye & head look target within comfortable range (-1..1).
    this.targetLookX = Math.max(-1, Math.min(1, Number(xNorm) || 0));
    this.targetLookY = Math.max(-1, Math.min(1, Number(yNorm) || 0));
  }

  triggerFlinch() {
    this.flinchStrength = 1;
  }

  resize() {
    if (!this.mountEl || !this.renderer || !this.camera) return;
    const rect = this.mountEl.getBoundingClientRect();
    const w = Math.max(140, Math.round(rect.width || 240));
    const h = Math.max(140, Math.round(rect.height || 240));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  #renderFallback() {
    if (!this.mountEl) return;
    this.mountEl.innerHTML = renderFallbackBotMarkup({
      state: this.state.mood,
      level: this.state.level,
      shield: this.state.shield,
      hull: this.state.hull,
    });
  }

  #initThree() {
    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "low-power",
      });
      renderer.setPixelRatio(
        Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO),
      );
      renderer.domElement.className = "bot-3d-canvas";
      renderer.domElement.setAttribute(
        "aria-label",
        "Interactive 3D mech companion",
      );
      renderer.domElement.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        this.webglFailed = true;
        this.#stopLoop();
        this.#renderFallback();
      });

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
      camera.position.set(0, 1.18, 4.15);
      camera.lookAt(0, 1.04, 0);

      // Soft warm studio lighting for light paper backdrop
      const hemi = new THREE.HemisphereLight(0xffffff, 0xc7c6be, 1.45);
      scene.add(hemi);

      const key = new THREE.DirectionalLight(0xfffdf8, 1.35);
      key.position.set(2.4, 3.8, 3.2);
      scene.add(key);

      const rim = new THREE.PointLight(0x4d7656, 0.75, 7);
      rim.position.set(-2.0, 2.0, -1.6);
      scene.add(rim);

      // Materials: glossy warm-white shell, upright sage accent, dark visor, graphite joints
      const shellMat = new THREE.MeshPhysicalMaterial({
        color: 0xf6f6f2,
        roughness: 0.24,
        metalness: 0.05,
        clearcoat: 0.68,
        clearcoatRoughness: 0.18,
      });
      const accentMat = new THREE.MeshStandardMaterial({
        color: 0x4d7656,
        emissive: 0x2f6f44,
        emissiveIntensity: 0.35,
        roughness: 0.3,
        metalness: 0.18,
      });
      const darkJointMat = new THREE.MeshStandardMaterial({
        color: 0x262623,
        roughness: 0.48,
        metalness: 0.3,
      });
      const visorMat = new THREE.MeshPhysicalMaterial({
        color: 0x171715,
        roughness: 0.16,
        metalness: 0.18,
        clearcoat: 0.82,
      });

      // Ground contact shadow
      const shadowGeo = new THREE.CircleGeometry(0.72, 32);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: createGroundShadowTexture(),
        transparent: true,
        depthWrite: false,
      });
      const groundShadow = new THREE.Mesh(shadowGeo, shadowMat);
      groundShadow.rotation.x = -Math.PI / 2;
      groundShadow.position.y = 0.02;
      scene.add(groundShadow);

      // Bot hierarchy
      const botRoot = new THREE.Group();
      scene.add(botRoot);

      const bodyPivot = new THREE.Group();
      bodyPivot.position.set(0, 0.56, 0);
      botRoot.add(bodyPivot);

      // Small round body (~0.52 tall)
      const torsoGeo = new THREE.SphereGeometry(0.36, 28, 22);
      torsoGeo.scale(1.0, 0.88, 0.9);
      const torso = new THREE.Mesh(torsoGeo, shellMat);
      bodyPivot.add(torso);

      // Accent collar ring & chest core
      const collar = new THREE.Mesh(
        new THREE.TorusGeometry(0.24, 0.032, 12, 28),
        accentMat,
      );
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, 0.26, 0);
      bodyPivot.add(collar);

      const chestCore = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.09, 0.05, 20),
        accentMat,
      );
      chestCore.rotation.x = Math.PI / 2;
      chestCore.position.set(0, 0.02, 0.31);
      bodyPivot.add(chestCore);

      // Stubby rounded arms
      const armGeo = new THREE.CapsuleGeometry(0.09, 0.16, 8, 16);
      const leftArmPivot = new THREE.Group();
      leftArmPivot.position.set(-0.39, 0.08, 0.02);
      const leftArm = new THREE.Mesh(armGeo, shellMat);
      leftArm.position.set(0, -0.09, 0);
      leftArm.rotation.z = 0.2;
      leftArmPivot.add(leftArm);
      bodyPivot.add(leftArmPivot);

      const rightArmPivot = new THREE.Group();
      rightArmPivot.position.set(0.39, 0.08, 0.02);
      const rightArm = new THREE.Mesh(armGeo, shellMat);
      rightArm.position.set(0, -0.09, 0);
      rightArm.rotation.z = -0.2;
      rightArmPivot.add(rightArm);
      bodyPivot.add(rightArmPivot);

      // Stubby rounded feet
      const footGeo = new THREE.SphereGeometry(0.14, 20, 16);
      footGeo.scale(0.95, 0.65, 1.25);
      const leftFoot = new THREE.Mesh(footGeo, darkJointMat);
      leftFoot.position.set(-0.17, 0.11, 0.05);
      botRoot.add(leftFoot);

      const rightFoot = new THREE.Mesh(footGeo, darkJointMat);
      rightFoot.position.set(0.17, 0.11, 0.05);
      botRoot.add(rightFoot);

      // Big rounded head (~1.05 tall -> half of total height!)
      const headPivot = new THREE.Group();
      headPivot.position.set(0, 1.33, 0);
      botRoot.add(headPivot);

      const headGeo = new THREE.SphereGeometry(0.56, 32, 24);
      headGeo.scale(1.12, 0.94, 0.94);
      const headMesh = new THREE.Mesh(headGeo, shellMat);
      headPivot.add(headMesh);

      // Rounded side ear pods
      const earPodGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.08, 20);
      earPodGeo.rotateZ(Math.PI / 2);
      const leftEar = new THREE.Mesh(earPodGeo, accentMat);
      leftEar.position.set(-0.62, 0.0, 0);
      headPivot.add(leftEar);
      const rightEar = new THREE.Mesh(earPodGeo, accentMat);
      rightEar.position.set(0.62, 0.0, 0);
      headPivot.add(rightEar);

      // Dark visor shell & animated face display plane
      const visorGeo = new THREE.SphereGeometry(0.50, 28, 22, -Math.PI / 2.2, Math.PI / 1.1, Math.PI * 0.24, Math.PI * 0.52);
      visorGeo.scale(1.06, 0.88, 0.94);
      const visorBack = new THREE.Mesh(visorGeo, visorMat);
      visorBack.position.set(0, -0.02, 0.04);
      headPivot.add(visorBack);

      const faceCanvas = document.createElement("canvas");
      faceCanvas.width = 512;
      faceCanvas.height = 256;
      const faceCtx = faceCanvas.getContext("2d");
      const faceTexture = new THREE.CanvasTexture(faceCanvas);
      faceTexture.colorSpace = THREE.SRGBColorSpace;

      const facePlaneGeo = new THREE.PlaneGeometry(0.84, 0.42);
      const facePlaneMat = new THREE.MeshBasicMaterial({
        map: faceTexture,
        transparent: true,
        depthWrite: false,
      });
      const facePlane = new THREE.Mesh(facePlaneGeo, facePlaneMat);
      facePlane.position.set(0, -0.01, 0.53);
      headPivot.add(facePlane);

      // Antenna
      const antennaGroup = new THREE.Group();
      antennaGroup.position.set(0, 0.52, -0.02);
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024, 0.032, 0.22, 12),
        darkJointMat,
      );
      stem.position.y = 0.1;
      antennaGroup.add(stem);
      const antennaTip = new THREE.Mesh(
        new THREE.SphereGeometry(0.068, 16, 14),
        accentMat,
      );
      antennaTip.position.y = 0.24;
      antennaGroup.add(antennaTip);
      headPivot.add(antennaGroup);

      // Progressive Lv 2-5 visible 3D parts
      const lv2Group = new THREE.Group(); // Shoulder pauldrons
      const padGeo = new THREE.SphereGeometry(0.15, 16, 12);
      padGeo.scale(1.15, 0.72, 1.0);
      const padL = new THREE.Mesh(padGeo, accentMat);
      padL.position.set(-0.42, 0.16, 0);
      padL.rotation.z = 0.35;
      const padR = new THREE.Mesh(padGeo, accentMat);
      padR.position.set(0.42, 0.16, 0);
      padR.rotation.z = -0.35;
      lv2Group.add(padL, padR);
      bodyPivot.add(lv2Group);

      const lv3Group = new THREE.Group(); // Dorsal cooling pods
      const podGeo = new THREE.CapsuleGeometry(0.075, 0.22, 6, 12);
      const podL = new THREE.Mesh(podGeo, darkJointMat);
      podL.position.set(-0.18, 0.04, -0.32);
      const podR = new THREE.Mesh(podGeo, darkJointMat);
      podR.position.set(0.18, 0.04, -0.32);
      lv3Group.add(podL, podR);
      bodyPivot.add(lv3Group);

      const lv4Group = new THREE.Group(); // Brow visor crest fin
      const crest = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.04, 0.12),
        accentMat,
      );
      crest.position.set(0, 0.45, 0.25);
      lv4Group.add(crest);
      headPivot.add(lv4Group);

      const lv5Group = new THREE.Group(); // Halo wing blades
      const wingGeo = new THREE.BoxGeometry(0.46, 0.16, 0.04);
      const wingL = new THREE.Mesh(wingGeo, accentMat);
      wingL.position.set(-0.56, 0.18, -0.26);
      wingL.rotation.z = 0.45;
      const wingR = new THREE.Mesh(wingGeo, accentMat);
      wingR.position.set(0.56, 0.18, -0.26);
      wingR.rotation.z = -0.45;
      lv5Group.add(wingL, wingR);
      bodyPivot.add(lv5Group);

      // Dizzy spark particles
      const sparksGroup = new THREE.Group();
      const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
      const sparkMeshes = [];
      for (let i = 0; i < 4; i++) {
        const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), sparkMat);
        sparksGroup.add(s);
        sparkMeshes.push(s);
      }
      botRoot.add(sparksGroup);

      this.renderer = renderer;
      this.scene = scene;
      this.camera = camera;
      this.botRoot = botRoot;
      this.bodyPivot = bodyPivot;
      this.headPivot = headPivot;
      this.leftArmPivot = leftArmPivot;
      this.rightArmPivot = rightArmPivot;
      this.leftFoot = leftFoot;
      this.rightFoot = rightFoot;
      this.antennaGroup = antennaGroup;
      this.groundShadow = groundShadow;
      this.accentMat = accentMat;
      this.sparksGroup = sparksGroup;
      this.sparkMeshes = sparkMeshes;
      this.lvParts = { lv2Group, lv3Group, lv4Group, lv5Group };
      this.faceCanvas = faceCanvas;
      this.faceCtx = faceCtx;
      this.faceTexture = faceTexture;

      this.#syncLevelParts();
      this.#drawFace(performance.now());
      return true;
    } catch {
      return false;
    }
  }

  #syncLevelParts() {
    if (!this.lvParts) return;
    const lv = this.state.level;
    this.lvParts.lv2Group.visible = lv >= 2;
    this.lvParts.lv3Group.visible = lv >= 3;
    this.lvParts.lv4Group.visible = lv >= 4;
    this.lvParts.lv5Group.visible = lv >= 5;
  }

  #drawFace(nowMs) {
    const c = this.faceCtx;
    if (!c) return;
    const w = 512;
    const h = 256;
    c.clearRect(0, 0, w, h);

    // Subtle dark visor glow gradient
    const mood = this.state.mood;
    let glowColor = "#38bdf8";
    if (mood === BUDDY_STATES.WORRIED || mood === BUDDY_STATES.NERVOUS || mood === BUDDY_STATES.SLEEPY) {
      glowColor = "#fbbf24";
    } else if (mood === BUDDY_STATES.DIZZY) {
      glowColor = "#ef4444";
    } else if (mood === BUDDY_STATES.SAD) {
      glowColor = "#60a5fa";
    } else if (mood === BUDDY_STATES.POWERED_DOWN) {
      glowColor = "#475569";
    }

    c.shadowColor = mood === BUDDY_STATES.POWERED_DOWN ? "transparent" : glowColor;
    c.shadowBlur = 14;
    c.fillStyle = glowColor;
    c.strokeStyle = glowColor;

    // Eye pupil tracking offset (curious sweeps gently side to side)
    let px = this.smoothLookX * 16;
    let py = this.smoothLookY * 10;
    if (mood === BUDDY_STATES.CURIOUS) {
      px = Math.sin(nowMs * 0.0022) * 18;
      py = Math.cos(nowMs * 0.0014) * 5;
    } else if (mood === BUDDY_STATES.NERVOUS) {
      px += Math.sin(nowMs * 0.015) * 4;
    }

    const leftX = 166 + px;
    const rightX = 346 + px;
    const eyeY = 108 + py;

    // Blink openness (1 = open, 0 = closed)
    const blinkScaleY =
      mood === BUDDY_STATES.POWERED_DOWN || mood === BUDDY_STATES.DRINKING || mood === BUDDY_STATES.LEVEL_UP
        ? 1
        : Math.max(0.08, 1 - this.blinkProgress);

    const drawRoundEye = (cx, cy, r = 34, squint = 1) => {
      c.save();
      c.translate(cx, cy);
      c.scale(1, blinkScaleY * squint);
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.fill();
      c.shadowBlur = 0;
      c.fillStyle = "#e0f2fe";
      c.beginPath();
      c.arc(-10, -10, r * 0.28, 0, Math.PI * 2);
      c.fill();
      c.restore();
    };

    // Draw Eyes by mood
    if (mood === BUDDY_STATES.POWERED_DOWN) {
      c.lineWidth = 12;
      c.lineCap = "round";
      for (const cx of [166, 346]) {
        c.beginPath();
        c.moveTo(cx - 26, eyeY - 24);
        c.lineTo(cx + 26, eyeY + 24);
        c.moveTo(cx + 26, eyeY - 24);
        c.lineTo(cx - 26, eyeY + 24);
        c.stroke();
      }
    } else if (mood === BUDDY_STATES.LEVEL_UP) {
      const pulse = 1 + Math.sin(nowMs * 0.01) * 0.1;
      drawStar(c, leftX, eyeY, 42 * pulse, 19 * pulse, "#fde047");
      drawStar(c, rightX, eyeY, 42 * pulse, 19 * pulse, "#fde047");
    } else if (mood === BUDDY_STATES.DIZZY) {
      const phase = nowMs * 0.008;
      drawSpiral(c, leftX, eyeY, 34, phase, glowColor);
      drawSpiral(c, rightX, eyeY, 34, -phase, glowColor);
    } else if (mood === BUDDY_STATES.DRINKING) {
      // Joyful ^ ^ arcs
      c.lineWidth = 11;
      c.lineCap = "round";
      for (const cx of [leftX, rightX]) {
        c.beginPath();
        c.arc(cx, eyeY + 12, 28, Math.PI * 1.15, Math.PI * 1.85);
        c.stroke();
      }
    } else if (mood === BUDDY_STATES.SLEEPY) {
      drawRoundEye(leftX, eyeY + 4, 30, 0.36);
      drawRoundEye(rightX, eyeY + 4, 30, 0.36);
    } else {
      const radius = mood === BUDDY_STATES.NERVOUS ? 37 : 33;
      drawRoundEye(leftX, eyeY, radius, 1);
      drawRoundEye(rightX, eyeY, radius, 1);

      // Raised / tilted eyebrows for worried / nervous / sad
      if (mood === BUDDY_STATES.WORRIED || mood === BUDDY_STATES.NERVOUS) {
        c.lineWidth = 9;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(leftX - 30, eyeY - 38);
        c.lineTo(leftX + 26, eyeY - 52);
        c.moveTo(rightX - 26, eyeY - 52);
        c.lineTo(rightX + 30, eyeY - 38);
        c.stroke();
      } else if (mood === BUDDY_STATES.SAD) {
        // Brows + falling glistening tears
        c.lineWidth = 8;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(leftX - 30, eyeY - 36);
        c.lineTo(leftX + 24, eyeY - 48);
        c.moveTo(rightX - 24, eyeY - 48);
        c.lineTo(rightX + 30, eyeY - 36);
        c.stroke();

        const tearDrop = ((nowMs * 0.05) % 36);
        c.fillStyle = "#38bdf8";
        for (const cx of [leftX - 18, rightX + 18]) {
          c.beginPath();
          c.arc(cx, eyeY + 34 + tearDrop, 7, 0, Math.PI * 2);
          c.fill();
        }
      }
    }

    // Draw Mouth by mood
    c.lineWidth = 9;
    c.lineCap = "round";
    c.strokeStyle = glowColor;
    c.fillStyle = glowColor;
    const mx = 256 + px * 0.5;
    const my = 186 + py * 0.4;

    if (mood === BUDDY_STATES.HAPPY || mood === BUDDY_STATES.LEVEL_UP) {
      c.beginPath();
      c.arc(mx, my - 10, 32, Math.PI * 0.16, Math.PI * 0.84);
      c.stroke();
    } else if (mood === BUDDY_STATES.DRINKING) {
      const gulpR = 12 + Math.abs(Math.sin(nowMs * 0.01)) * 9;
      c.beginPath();
      c.arc(mx, my - 4, gulpR, 0, Math.PI * 2);
      c.stroke();
    } else if (mood === BUDDY_STATES.SLEEPY) {
      const yawn = Math.max(0, Math.sin(nowMs * 0.0022));
      c.beginPath();
      c.ellipse(mx, my - 2, 14 + yawn * 8, 8 + yawn * 18, 0, 0, Math.PI * 2);
      c.fill();
    } else if (mood === BUDDY_STATES.SAD) {
      c.beginPath();
      c.arc(mx, my + 16, 26, Math.PI * 1.18, Math.PI * 1.82);
      c.stroke();
    } else if (mood === BUDDY_STATES.WORRIED || mood === BUDDY_STATES.NERVOUS || mood === BUDDY_STATES.DIZZY) {
      c.beginPath();
      c.moveTo(mx - 28, my);
      c.quadraticCurveTo(mx - 14, my - 10, mx, my);
      c.quadraticCurveTo(mx + 14, my + 10, mx + 28, my);
      c.stroke();
    } else if (mood === BUDDY_STATES.CURIOUS) {
      c.beginPath();
      c.arc(mx + 6, my - 2, 10, 0, Math.PI * 2);
      c.stroke();
    } else {
      c.beginPath();
      c.moveTo(mx - 24, my);
      c.lineTo(mx + 24, my);
      c.stroke();
    }

    this.faceTexture.needsUpdate = true;
  }

  #updateAnimation(nowMs) {
    if (!this.botRoot) return;
    const t = nowMs * 0.001;
    const mood = this.state.mood;
    const eventElapsed = (nowMs - this.eventStartMs) * 0.001;

    // Smooth head/eye gaze tracking
    this.smoothLookX += (this.targetLookX - this.smoothLookX) * 0.16;
    this.smoothLookY += (this.targetLookY - this.smoothLookY) * 0.16;

    // Periodic blink (~every 3.2s)
    if (nowMs >= this.nextBlinkMs) {
      const elapsedBlink = nowMs - this.nextBlinkMs;
      if (elapsedBlink < 140) {
        this.blinkProgress = Math.sin((elapsedBlink / 140) * Math.PI);
      } else {
        this.blinkProgress = 0;
        this.nextBlinkMs = nowMs + 2800 + Math.random() * 1800;
      }
    }

    // Decay hit flinch
    this.flinchStrength = Math.max(0, this.flinchStrength - 0.12);
    const flinchRot = this.flinchStrength * 0.24;
    const flinchDrop = this.flinchStrength * -0.07;

    // Base breathing + defaults
    const breath = Math.sin(t * 2.4) * 0.025;
    let bounceY = 0;
    let bodyTiltX = flinchRot;
    let bodyTiltZ = 0;
    let bodySpinY = 0;
    let headYaw = this.smoothLookX * 0.22;
    let headPitch = this.smoothLookY * 0.14;
    let headRoll = 0;
    let armWaveL = 0;
    let armWaveR = 0;

    // Mood-specific body choreography
    if (mood === BUDDY_STATES.HAPPY) {
      bounceY = Math.abs(Math.sin(t * 3.1)) * 0.07;
      armWaveL = Math.sin(t * 3.1) * 0.18;
      armWaveR = -Math.sin(t * 3.1) * 0.18;
    } else if (mood === BUDDY_STATES.WORRIED) {
      bodyTiltZ = Math.sin(t * 5.0) * 0.05;
      armWaveL = Math.sin(t * 7.5) * 0.22;
      armWaveR = Math.cos(t * 7.5) * 0.22;
    } else if (mood === BUDDY_STATES.SAD) {
      bounceY = -0.05;
      headPitch += 0.22;
      bodyTiltX += 0.08;
    } else if (mood === BUDDY_STATES.DIZZY) {
      headRoll = Math.sin(t * 5.0) * 0.16;
      headYaw += Math.cos(t * 4.0) * 0.18;
      bodyTiltZ = Math.sin(t * 4.5) * 0.09;
    } else if (mood === BUDDY_STATES.POWERED_DOWN) {
      bounceY = -0.08;
      headPitch = 0.34;
      headRoll = 0.14;
    } else if (mood === BUDDY_STATES.NERVOUS) {
      bodyTiltZ = Math.sin(t * 18) * 0.035;
      armWaveL = 0.35 + Math.sin(t * 14) * 0.1;
      armWaveR = -0.35 - Math.sin(t * 14) * 0.1;
    } else if (mood === BUDDY_STATES.DRINKING) {
      bounceY = Math.abs(Math.sin(t * 6.0)) * 0.1;
      bodySpinY = eventElapsed < 1.2 ? (eventElapsed / 1.2) * Math.PI * 2 : 0;
      armWaveL = 0.65;
      armWaveR = -0.45;
    } else if (mood === BUDDY_STATES.LEVEL_UP) {
      bounceY = Math.abs(Math.sin(t * 6.5)) * 0.24;
      armWaveL = 0.85;
      armWaveR = -0.85;
    } else if (mood === BUDDY_STATES.SLEEPY) {
      bounceY = -0.02 + Math.sin(t * 1.4) * 0.02;
      headPitch += 0.14 + Math.sin(t * 1.4) * 0.07;
    } else if (mood === BUDDY_STATES.CURIOUS) {
      headYaw = Math.sin(t * 1.7) * 0.28;
      headRoll = Math.sin(t * 1.7) * 0.12;
    }

    // Accent color reaction (flinch or mood tint)
    if (this.flinchStrength > 0.2) {
      this.accentMat.color.setHex(0xef4444);
      this.accentMat.emissive.setHex(0xef4444);
      this.accentMat.emissiveIntensity = 0.9;
    } else if (mood === BUDDY_STATES.POWERED_DOWN) {
      this.accentMat.color.setHex(0x475569);
      this.accentMat.emissive.setHex(0x1e293b);
      this.accentMat.emissiveIntensity = 0.1;
    } else if (mood === BUDDY_STATES.WORRIED || mood === BUDDY_STATES.NERVOUS || mood === BUDDY_STATES.SLEEPY) {
      this.accentMat.color.setHex(0xf59e0b);
      this.accentMat.emissive.setHex(0xd97706);
      this.accentMat.emissiveIntensity = 0.5;
    } else if (mood === BUDDY_STATES.DIZZY) {
      this.accentMat.color.setHex(0xef4444);
      this.accentMat.emissive.setHex(0xdc2626);
      this.accentMat.emissiveIntensity = 0.7;
    } else {
      this.accentMat.color.setHex(0x38bdf8);
      this.accentMat.emissive.setHex(0x0ea5e9);
      this.accentMat.emissiveIntensity = 0.55;
    }

    // Apply transforms cleanly
    this.botRoot.position.y = Math.max(-0.08, bounceY + flinchDrop);
    this.botRoot.rotation.set(bodyTiltX, bodySpinY, bodyTiltZ);

    this.bodyPivot.scale.set(1 + breath * 0.4, 1 + breath, 1 + breath * 0.4);
    this.headPivot.position.y = 1.33 + breath * 0.7;
    this.headPivot.rotation.set(headPitch + flinchRot * 0.5, headYaw, headRoll);

    this.leftArmPivot.rotation.z = armWaveL;
    this.rightArmPivot.rotation.z = armWaveR;
    this.leftFoot.position.y = 0.11 + Math.max(0, bounceY * 0.35);
    this.rightFoot.position.y = 0.11 + Math.max(0, bounceY * 0.35);
    this.antennaGroup.rotation.z = Math.sin(t * 4.0) * 0.08;

    // Ground shadow scales inversely with hop height
    const shadowScale = Math.max(0.6, 1 - bounceY * 1.1);
    this.groundShadow.scale.set(shadowScale, shadowScale, 1);

    // Sparks visibility & orbit in Dizzy / flinch
    const showSparks = mood === BUDDY_STATES.DIZZY || this.flinchStrength > 0.3;
    this.sparksGroup.visible = showSparks;
    if (showSparks) {
      this.sparkMeshes.forEach((m, idx) => {
        const a = t * 5 + idx * (Math.PI / 2);
        m.position.set(
          Math.cos(a) * 0.75,
          1.15 + Math.sin(t * 8 + idx) * 0.32,
          Math.sin(a) * 0.45,
        );
        m.rotation.set(a, a * 1.4, 0);
      });
    }

    // Update visor face canvas at <= 15-30 fps cleanly
    if (nowMs - this.faceDrawMs >= 33) {
      this.faceDrawMs = nowMs;
      this.#drawFace(nowMs);
    }
  }

  #startLoop() {
    if (this.rafId !== null || this.webglFailed) return;
    const win = this.hostWindow || (typeof window !== "undefined" ? window : null);
    if (!win?.requestAnimationFrame) return;
    this.rafWindow = win;
    const tick = (nowMs) => {
      if (!this.active || this.#isHostHidden() || this.webglFailed || this.hostWindow !== win) {
        this.rafId = null;
        this.rafWindow = null;
        return;
      }
      if (nowMs < this.lastRenderMs) {
        this.lastRenderMs = 0;
        this.faceDrawMs = 0;
      }
      if (nowMs - this.lastRenderMs >= BOT_FRAME_INTERVAL_MS) {
        this.lastRenderMs = nowMs;
        this.#updateAnimation(nowMs);
        this.renderer.render(this.scene, this.camera);
      }
      this.rafId = win.requestAnimationFrame(tick);
    };
    this.#updateAnimation(win.performance ? win.performance.now() : 0);
    this.renderer.render(this.scene, this.camera);
    this.rafId = win.requestAnimationFrame(tick);
  }

  #stopLoop() {
    if (this.rafId !== null) {
      const cancel = this.rafWindow?.cancelAnimationFrame || cancelAnimationFrame;
      cancel(this.rafId);
      this.rafId = null;
      this.rafWindow = null;
    }
  }

  dispose() {
    this.#stopLoop();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
    if (this.faceTexture) this.faceTexture.dispose();
    if (this.renderer) {
      this.renderer.dispose();
    }
  }
}
