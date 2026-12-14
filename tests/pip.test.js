import test from "node:test";
import assert from "node:assert/strict";
import {
  BuddyPipController,
  isDocumentPipSupported,
  shouldContinueTracking,
} from "../src/pip.js";

function createFakeEl(id = "") {
  const el = {
    id,
    className: "",
    textContent: "",
    style: {},
    children: [],
    parentElement: null,
    classList: {
      tokens: new Set(),
      toggle(name, force) {
        if (force === undefined) {
          if (this.tokens.has(name)) this.tokens.delete(name);
          else this.tokens.add(name);
        } else if (force) {
          this.tokens.add(name);
        } else {
          this.tokens.delete(name);
        }
      },
    },
    appendChild(child) {
      if (child.parentElement) {
        child.parentElement.children = child.parentElement.children.filter(
          (c) => c !== child,
        );
      }
      child.parentElement = el;
      el.children.push(child);
      return child;
    },
  };
  return el;
}

function createFakePipDocument() {
  const nodes = {
    "pip-status-badge": createFakeEl("pip-status-badge"),
    "pip-speech-slot": createFakeEl("pip-speech-slot"),
    "pip-buddy-slot": createFakeEl("pip-buddy-slot"),
    "pip-hull-value": createFakeEl("pip-hull-value"),
    "pip-hull-bar": createFakeEl("pip-hull-bar"),
    "pip-shield-value": createFakeEl("pip-shield-value"),
    "pip-shield-bar": createFakeEl("pip-shield-bar"),
  };
  const doc = {
    title: "",
    head: createFakeEl("head"),
    body: {
      className: "",
      _html: "",
      set innerHTML(val) {
        this._html = val;
      },
      get innerHTML() {
        return this._html;
      },
    },
    getElementById(id) {
      return nodes[id] || null;
    },
    adoptNode(node) {
      node.ownerDocument = doc;
      return node;
    },
  };
  return { doc, nodes };
}

test("isDocumentPipSupported and shouldContinueTracking rules hold", () => {
  assert.equal(isDocumentPipSupported({}), false);
  assert.equal(isDocumentPipSupported({ documentPictureInPicture: {} }), false);
  assert.equal(
    isDocumentPipSupported({
      documentPictureInPicture: { requestWindow: () => {} },
    }),
    true,
  );

  assert.equal(shouldContinueTracking({ documentHidden: false, pipOpen: false }), true);
  assert.equal(shouldContinueTracking({ documentHidden: false, pipOpen: true }), true);
  assert.equal(shouldContinueTracking({ documentHidden: true, pipOpen: true }), true);
  assert.equal(shouldContinueTracking({ documentHidden: true, pipOpen: false }), false);
});

test("BuddyPipController moves buddy & speech to PiP, mirrors Health & Armour, and restores on close", async () => {
  const { doc: pipDoc, nodes } = createFakePipDocument();
  const listeners = new Map();
  let winClosed = false;

  const fakePipWindow = {
    document: pipDoc,
    get closed() {
      return winClosed;
    },
    addEventListener(ev, fn) {
      listeners.set(ev, fn);
    },
    close() {
      winClosed = true;
      listeners.get("pagehide")?.();
    },
  };

  const mainReturnBuddySlot = createFakeEl("return-buddy");
  const mainReturnSpeechSlot = createFakeEl("return-speech");
  const buddyMount = createFakeEl("buddy-mount");
  const speechBubble = createFakeEl("speech-bubble");
  mainReturnBuddySlot.appendChild(buddyMount);
  mainReturnSpeechSlot.appendChild(speechBubble);

  const mainDoc = {
    defaultView: { name: "main" },
    adoptNode(node) {
      node.ownerDocument = mainDoc;
      return node;
    },
  };

  let closeCallbackCount = 0;
  let movedWindows = [];

  const controller = new BuddyPipController({
    getPipApi: () => ({ requestWindow: async () => fakePipWindow }),
    copyStyles: () => {},
    onClose: () => {
      closeCallbackCount += 1;
    },
  });

  await controller.open({
    sourceDoc: mainDoc,
    buddyMountEl: buddyMount,
    buddySpeechEl: speechBubble,
    returnBuddySlot: mainReturnBuddySlot,
    returnSpeechSlot: mainReturnSpeechSlot,
    onBuddyMoved: (win) => movedWindows.push(win),
  });

  assert.equal(controller.isOpen(), true);
  assert.equal(buddyMount.parentElement, nodes["pip-buddy-slot"]);
  assert.equal(speechBubble.parentElement, nodes["pip-speech-slot"]);
  assert.equal(movedWindows.length, 1);

  controller.updateTelemetry({
    statusText: "SLOUCHING",
    statusClass: "status-badge status-bad",
    hull: 22,
    shield: 0,
  });
  assert.equal(nodes["pip-status-badge"].textContent, "SLOUCHING");
  assert.equal(nodes["pip-hull-value"].textContent, "22");
  assert.equal(nodes["pip-hull-bar"].style.width, "22.0%");
  assert.equal(nodes["pip-hull-bar"].classList.tokens.has("is-danger"), true);
  assert.equal(nodes["pip-shield-value"].textContent, "0");

  // Simulate user closing the PiP window directly
  winClosed = true;
  listeners.get("pagehide")();

  assert.equal(controller.isOpen(), false);
  assert.equal(closeCallbackCount, 1);
  assert.equal(buddyMount.parentElement, mainReturnBuddySlot);
  assert.equal(speechBubble.parentElement, mainReturnSpeechSlot);
  assert.equal(movedWindows.length, 2);
});
