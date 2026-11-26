// Background music, generated in the browser with the Web Audio API (no audio
// files). A gentle four-chord loop: a soft pad, a light arpeggio and a bass
// note, with a key, tempo and timbre per theme.

type Quality = "maj" | "min";
type Wave = OscillatorType;

type Tune = {
  /** Beats per minute; the arpeggio plays eighth notes. */
  tempo: number;
  /** Key root as a MIDI note number (60 = middle C). */
  key: number;
  /** One chord per bar: semitones above the key, and major/minor. */
  chords: [number, Quality][];
  /** Which chord tone each eighth note plays (0 root, 1 third, 2 fifth, 3 octave). */
  pattern: number[];
  arpWave: Wave;
  padWave: Wave;
  /** Adds a high overtone to arpeggio notes for a bell sound. */
  bell: boolean;
  /** Pad brightness (low-pass cutoff, Hz). */
  padCutoff: number;
};

const UP = [0, 1, 2, 3, 2, 1, 2, 3];
const ROLL = [0, 2, 1, 3, 0, 2, 1, 2];
const BOUNCE = [0, 2, 3, 2, 1, 2, 3, 2];

const TUNES: Record<string, Tune> = {
  classic: { tempo: 92, key: 60, chords: [[0, "maj"], [9, "min"], [5, "maj"], [7, "maj"]], pattern: UP, arpWave: "triangle", padWave: "sine", bell: false, padCutoff: 1200 },
  thanksgiving: { tempo: 84, key: 55, chords: [[0, "maj"], [5, "maj"], [9, "min"], [7, "maj"]], pattern: ROLL, arpWave: "triangle", padWave: "triangle", bell: false, padCutoff: 900 },
  christmas: { tempo: 104, key: 60, chords: [[0, "maj"], [5, "maj"], [7, "maj"], [0, "maj"]], pattern: BOUNCE, arpWave: "sine", padWave: "sine", bell: true, padCutoff: 1400 },
  winter: { tempo: 76, key: 62, chords: [[0, "maj"], [7, "maj"], [9, "min"], [5, "maj"]], pattern: ROLL, arpWave: "sine", padWave: "sine", bell: true, padCutoff: 1600 },
  birthday: { tempo: 120, key: 65, chords: [[0, "maj"], [7, "maj"], [9, "min"], [5, "maj"]], pattern: BOUNCE, arpWave: "square", padWave: "triangle", bell: false, padCutoff: 1500 },
  halloween: { tempo: 88, key: 57, chords: [[0, "min"], [8, "maj"], [5, "min"], [7, "maj"]], pattern: ROLL, arpWave: "triangle", padWave: "sawtooth", bell: false, padCutoff: 700 },
  newyear: { tempo: 112, key: 58, chords: [[0, "maj"], [9, "min"], [2, "min"], [7, "maj"]], pattern: UP, arpWave: "triangle", padWave: "triangle", bell: true, padCutoff: 1300 },
  valentines: { tempo: 80, key: 63, chords: [[0, "maj"], [4, "min"], [5, "maj"], [7, "maj"]], pattern: ROLL, arpWave: "sine", padWave: "sine", bell: false, padCutoff: 1100 },
  stpatricks: { tempo: 126, key: 62, chords: [[0, "maj"], [5, "maj"], [0, "maj"], [7, "maj"]], pattern: BOUNCE, arpWave: "triangle", padWave: "triangle", bell: false, padCutoff: 1500 },
};

const VOLUME = 0.12;
const DUCKED_VOLUME = 0.04;
const LOOKAHEAD_S = 0.25;

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function chordTones(root: number, quality: Quality): number[] {
  return [root, root + (quality === "maj" ? 4 : 3), root + 7, root + 12];
}

export class BackgroundMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private tune: Tune = TUNES.classic;
  private nextTune: Tune | null = null;
  private step = 0;
  private nextTime = 0;
  private ducked = false;

  get playing(): boolean {
    return this.timer !== null;
  }

  /** Must be called from a user gesture (a click) the first time, or browsers block it. */
  async start(theme: string) {
    this.tune = TUNES[theme] ?? TUNES.classic;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
    }
    await this.ctx.resume();
    if (this.playing) return;
    this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.fadeTo(this.ducked ? DUCKED_VOLUME : VOLUME, 1.5);
    this.timer = setInterval(() => this.schedule(), 100);
    this.schedule();
  }

  stop() {
    if (!this.ctx || !this.playing) return;
    clearInterval(this.timer!);
    this.timer = null;
    this.fadeTo(0, 0.4);
    const ctx = this.ctx;
    setTimeout(() => {
      if (!this.playing) ctx.suspend();
    }, 600);
  }

  /** Switch tune at the start of the next bar, so it doesn't cut off mid-phrase. */
  setTheme(theme: string) {
    const tune = TUNES[theme] ?? TUNES.classic;
    if (tune !== this.tune) this.nextTune = tune;
  }

  /** Quieter while a clue is open, so the host can be heard. */
  setDucked(ducked: boolean) {
    if (ducked === this.ducked) return;
    this.ducked = ducked;
    if (this.playing) this.fadeTo(ducked ? DUCKED_VOLUME : VOLUME, 0.6);
  }

  dispose() {
    this.stop();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    setTimeout(() => ctx?.close(), 700);
  }

  private fadeTo(value: number, seconds: number) {
    if (!this.ctx || !this.master) return;
    const g = this.master.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(value, now + seconds);
  }

  /** Schedule every eighth note that starts within the lookahead window. */
  private schedule() {
    if (!this.ctx) return;
    while (this.nextTime < this.ctx.currentTime + LOOKAHEAD_S) {
      if (this.step % 8 === 0 && this.nextTune) {
        this.tune = this.nextTune;
        this.nextTune = null;
      }
      this.playStep(this.step, this.nextTime);
      this.nextTime += 60 / this.tune.tempo / 2;
      this.step = (this.step + 1) % (8 * this.tune.chords.length);
    }
  }

  private playStep(step: number, t: number) {
    const tune = this.tune;
    const eighth = 60 / tune.tempo / 2;
    const bar = Math.floor(step / 8);
    const [offset, quality] = tune.chords[bar % tune.chords.length];
    const tones = chordTones(tune.key + offset, quality);
    const inBar = step % 8;

    if (inBar === 0) {
      // Pad: the whole chord, held for the bar.
      for (const n of tones.slice(0, 3)) this.note(hz(n - 12), t, eighth * 8, 0.05, tune.padWave, 0.6, tune.padCutoff);
      // Bass on beats 1 and 3.
      this.note(hz(tones[0] - 24), t, eighth * 3.5, 0.11, "sine", 0.02);
    }
    if (inBar === 4) this.note(hz(tones[0] - 24), t, eighth * 3.5, 0.09, "sine", 0.02);

    // Arpeggio.
    const arpNote = tones[tune.pattern[inBar]] + 12;
    const vol = tune.arpWave === "square" ? 0.025 : 0.05;
    this.note(hz(arpNote), t, eighth * 1.6, vol, tune.arpWave, 0.01, 3000);
    if (tune.bell) this.note(hz(arpNote + 19), t, eighth * 1.2, vol * 0.35, "sine", 0.005);
  }

  private note(freq: number, t: number, dur: number, vol: number, wave: Wave, attack: number, cutoff?: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out: AudioNode = gain;
    osc.connect(gain);
    if (cutoff) {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = cutoff;
      gain.connect(filter);
      out = filter;
    }
    out.connect(this.master!);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
}
