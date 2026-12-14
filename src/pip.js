export function isDocumentPipSupported(win = typeof window !== "undefined" ? window : null) {
  return Boolean(
    win &&
      win.documentPictureInPicture &&
      typeof win.documentPictureInPicture.requestWindow === "function",
  );
}

/**
 * Tracking continues while the tab is visible OR while the Document PiP pop-out is open.
 */
export function shouldContinueTracking({ documentHidden = false, pipOpen = false } = {}) {
  return !documentHidden || Boolean(pipOpen);
}

/**
 * Copies styles from the main document into the Document Picture-in-Picture window.
 */
export function copyDocumentStyles(sourceDoc, targetDoc) {
  if (!sourceDoc || !targetDoc || !targetDoc.head) return;

  for (const sheet of [...(sourceDoc.styleSheets || [])]) {
    try {
      const cssRules = [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
      const style = targetDoc.createElement("style");
      style.textContent = cssRules;
      targetDoc.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = targetDoc.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        targetDoc.head.appendChild(link);
      }
    }
  }
}

/**
 * Manages the Document Picture-in-Picture buddy pop-out window lifecycle
 * and returns elements back to the main Mission page on close.
 */
export class BuddyPipController {
  constructor({
    onClose,
    getPipApi = () =>
      typeof window !== "undefined" ? window.documentPictureInPicture : null,
    copyStyles = copyDocumentStyles,
  } = {}) {
    this.onClose = onClose;
    this.getPipApi = getPipApi;
    this.copyStyles = copyStyles;

    this.pipWindow = null;
    this.els = null;
    this.closingInternally = false;
  }

  isOpen() {
    return Boolean(this.pipWindow && !this.pipWindow.closed);
  }

  async open({
    sourceDoc = document,
    buddyMountEl,
    buddySpeechEl,
    returnBuddySlot,
    returnSpeechSlot,
    onBuddyMoved,
  }) {
    if (this.isOpen()) {
      return this.pipWindow;
    }

    const api = this.getPipApi();
    if (!api || typeof api.requestWindow !== "function") {
      throw new Error("Document Picture-in-Picture is not supported.");
    }

    const pipWindow = await api.requestWindow({
      width: 340,
      height: 410,
    });

    this.pipWindow = pipWindow;
    this.copyStyles(sourceDoc, pipWindow.document);

    pipWindow.document.title = "Upright — Buddy";
    pipWindow.document.body.className = "pip-body";
    pipWindow.document.body.innerHTML = `
      <main class="pip-shell">
        <div class="pip-top">
          <span class="mono">UPRIGHT</span>
          <span id="pip-status-badge" class="status-badge status-good">UPRIGHT</span>
        </div>
        <div id="pip-speech-slot" class="pip-speech-slot"></div>
        <div id="pip-buddy-slot" class="pip-buddy-slot"></div>
        <div class="pip-bars">
          <div class="pip-meter">
            <div class="meter-head">
              <span class="mono">HEALTH</span>
              <span id="pip-hull-value" class="mono pip-num">100</span>
            </div>
            <div class="bar-track bar-track-lg">
              <div id="pip-hull-bar" class="bar-fill bar-hull" style="width: 100%"></div>
            </div>
          </div>
          <div class="pip-meter">
            <div class="meter-head">
              <span class="mono">ARMOUR</span>
              <span id="pip-shield-value" class="mono pip-num">100</span>
            </div>
            <div class="bar-track bar-track-lg">
              <div id="pip-shield-bar" class="bar-fill bar-shield" style="width: 100%"></div>
            </div>
          </div>
        </div>
      </main>
    `;

    const pipDoc = pipWindow.document;
    const speechSlot = pipDoc.getElementById("pip-speech-slot");
    const buddySlot = pipDoc.getElementById("pip-buddy-slot");

    if (buddySpeechEl && speechSlot) {
      const node = pipDoc.adoptNode ? pipDoc.adoptNode(buddySpeechEl) : buddySpeechEl;
      speechSlot.appendChild(node);
    }
    if (buddyMountEl && buddySlot) {
      const node = pipDoc.adoptNode ? pipDoc.adoptNode(buddyMountEl) : buddyMountEl;
      buddySlot.appendChild(node);
    }

    this.els = {
      sourceDoc,
      buddyMountEl,
      buddySpeechEl,
      returnBuddySlot,
      returnSpeechSlot,
      onBuddyMoved,
      statusBadge: pipDoc.getElementById("pip-status-badge"),
      hullValue: pipDoc.getElementById("pip-hull-value"),
      hullBar: pipDoc.getElementById("pip-hull-bar"),
      shieldValue: pipDoc.getElementById("pip-shield-value"),
      shieldBar: pipDoc.getElementById("pip-shield-bar"),
    };

    onBuddyMoved?.(pipWindow);

    pipWindow.addEventListener("pagehide", () => {
      this.#restoreToMain();
      this.pipWindow = null;
      const internal = this.closingInternally;
      this.closingInternally = false;
      if (!internal) {
        this.onClose?.();
      }
    });

    return pipWindow;
  }

  updateTelemetry({ statusText, statusClass, hull, shield }) {
    if (!this.isOpen() || !this.els) return;
    const { statusBadge, hullValue, hullBar, shieldValue, shieldBar } = this.els;

    if (statusBadge) {
      statusBadge.className = statusClass || "status-badge";
      statusBadge.textContent = statusText || "UPRIGHT";
    }
    const hullVal = Math.max(0, Math.min(100, Number(hull) || 0));
    const shieldVal = Math.max(0, Math.min(100, Number(shield) || 0));

    if (hullValue) hullValue.textContent = String(Math.round(hullVal));
    if (hullBar) {
      hullBar.style.width = `${hullVal.toFixed(1)}%`;
      hullBar.classList.toggle("is-warn", hullVal < 50 && hullVal >= 25);
      hullBar.classList.toggle("is-danger", hullVal < 25);
    }
    if (shieldValue) shieldValue.textContent = String(Math.round(shieldVal));
    if (shieldBar) {
      shieldBar.style.width = `${shieldVal.toFixed(1)}%`;
    }
  }

  close() {
    if (!this.pipWindow) {
      this.#restoreToMain();
      return;
    }
    this.closingInternally = true;
    this.#restoreToMain();
    try {
      if (!this.pipWindow.closed) {
        this.pipWindow.close();
      }
    } catch {
      // Ignore close error on already-closed PiP window.
    }
    this.pipWindow = null;
  }

  #restoreToMain() {
    if (!this.els) return;
    const {
      sourceDoc,
      buddyMountEl,
      buddySpeechEl,
      returnBuddySlot,
      returnSpeechSlot,
      onBuddyMoved,
    } = this.els;
    this.els = null;

    if (buddySpeechEl && returnSpeechSlot && sourceDoc) {
      const node = sourceDoc.adoptNode ? sourceDoc.adoptNode(buddySpeechEl) : buddySpeechEl;
      returnSpeechSlot.appendChild(node);
    }
    if (buddyMountEl && returnBuddySlot && sourceDoc) {
      const node = sourceDoc.adoptNode ? sourceDoc.adoptNode(buddyMountEl) : buddyMountEl;
      returnBuddySlot.appendChild(node);
    }

    onBuddyMoved?.(sourceDoc?.defaultView || (typeof window !== "undefined" ? window : null));
  }
}
