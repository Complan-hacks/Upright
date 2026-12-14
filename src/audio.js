export class CockpitAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volume = 0.8;
  }

  setVolume(volume) {
    const num = Number(volume);
    if (Number.isFinite(num)) {
      this.volume = Math.max(0, Math.min(1, num));
    }
    return this.volume;
  }

  unlock() {
    if (typeof window === "undefined") {
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return;
    }
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    return this.muted;
  }

  toggleMuted() {
    this.muted = !this.muted;
    return this.muted;
  }

  playBadAlarm() {
    if (this.muted || !this.ctx || this.ctx.state !== "running") {
      return;
    }

    const now = this.ctx.currentTime;
    const notes = [440, 310];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const start = now + idx * 0.14;

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, start);

      const peakGain = Math.max(0.002, 0.14 * this.volume);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.13);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.14);
    });
  }

  playDrinkChime() {
    if (this.muted || !this.ctx || this.ctx.state !== "running") {
      return;
    }

    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const start = now + idx * 0.08;

      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, start);

      const peakGain = Math.max(0.002, 0.16 * this.volume);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }
}
