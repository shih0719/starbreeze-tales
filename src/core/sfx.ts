import { T } from '../tuning';

// 以 WebAudio 即時合成的佔位音效：M0 不需要音檔也能有打擊回饋。

export class Sfx {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  /** 正在播放的音效的音量倍率（隊友的動作比較小聲） */
  private level = 1;

  /** 瀏覽器要求使用者互動後才能播放音訊 */
  unlock(): void {
    if (!this.ac) {
      this.ac = new AudioContext();
      this.master = this.ac.createGain();
      this.master.connect(this.ac.destination);
      const len = this.ac.sampleRate;
      this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const ch = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (this.ac.state === 'suspended') void this.ac.resume();
  }

  /** 以較小的音量播放 play 裡的音效 */
  at(level: number, play: () => void): void {
    const before = this.level;
    this.level = level;
    play();
    this.level = before;
  }

  private ready(): AudioContext | null {
    if (!T.audio.enabled || !this.ac || !this.master) return null;
    this.master.gain.value = T.audio.volume;
    return this.ac;
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, toFreq?: number): void {
    const ac = this.ready();
    if (!ac) return;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (toFreq) o.frequency.exponentialRampToValueAtTime(toFreq, t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(gain * this.level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, gain: number, type: BiquadFilterType, freq: number, toFreq?: number): void {
    const ac = this.ready();
    if (!ac || !this.noiseBuf) return;
    const t = ac.currentTime;
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ac.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (toFreq) f.frequency.exponentialRampToValueAtTime(toFreq, t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(gain * this.level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  /** speed：武器攻速倍率，越快音越高越短 */
  swing(heavy = false, speed = 1): void {
    const d = 1 / Math.max(0.3, speed);
    if (heavy) this.noise(0.22 * d, 0.35, 'bandpass', 700 * speed, 250 * speed);
    else this.noise(0.12 * d, 0.22, 'bandpass', 1400 * speed, 3200 * speed);
  }

  /** power: 0..1 */
  hit(power: number): void {
    this.tone(180 - power * 80, 0.12 + power * 0.1, 'sine', 0.5 + power * 0.4, 45);
    this.noise(0.07 + power * 0.05, 0.4 + power * 0.3, 'lowpass', 4000, 600);
  }

  charge(level: number): void {
    if (level === 1) this.tone(660, 0.18, 'triangle', 0.22, 880);
    else this.tone(990, 0.22, 'triangle', 0.25, 1320);
  }

  dodge(): void {
    this.noise(0.14, 0.15, 'highpass', 1200, 4000);
  }

  perfect(): void {
    this.tone(1046, 0.35, 'sine', 0.22, 1568);
    this.tone(1568, 0.4, 'triangle', 0.12, 2093);
  }

  breakSfx(): void {
    this.tone(420, 0.5, 'square', 0.12, 110);
    this.noise(0.35, 0.5, 'lowpass', 2500, 300);
    this.tone(1318, 0.6, 'sine', 0.15, 1760);
  }

  enemyStrike(): void {
    this.tone(110, 0.25, 'sawtooth', 0.25, 45);
    this.noise(0.2, 0.3, 'lowpass', 1200, 200);
  }

  bossRoar(): void {
    this.tone(90, 0.9, 'sawtooth', 0.28, 45);
    this.tone(136, 0.8, 'square', 0.08, 60);
    this.noise(0.9, 0.4, 'lowpass', 900, 150);
  }

  coreOpen(): void {
    this.noise(0.6, 0.3, 'highpass', 1500, 5000);
    this.tone(620, 0.5, 'triangle', 0.18, 1240);
  }

  coreHit(): void {
    this.tone(1760, 0.12, 'triangle', 0.14, 1175);
  }

  gale(): void {
    this.noise(1.1, 0.35, 'bandpass', 300, 1800);
  }

  mobDash(): void {
    this.noise(0.35, 0.3, 'bandpass', 400, 1600);
  }

  mobShoot(): void {
    this.tone(520, 0.18, 'triangle', 0.18, 240);
    this.noise(0.08, 0.15, 'highpass', 2500);
  }

  mobDown(big: boolean): void {
    this.tone(big ? 160 : 420, big ? 0.5 : 0.22, 'square', 0.12, big ? 40 : 90);
    this.noise(big ? 0.45 : 0.18, big ? 0.5 : 0.3, 'lowpass', 2200, 200);
  }

  teleWarn(): void {
    this.tone(740, 0.09, 'square', 0.08);
  }

  lumiSwitch(form: number): void {
    const base = [523, 659, 784][form] ?? 659;
    this.tone(base, 0.2, 'triangle', 0.18, base * 1.5);
    this.tone(base * 2, 0.25, 'sine', 0.08);
  }

  block(): void {
    this.tone(880, 0.25, 'square', 0.1, 660);
    this.tone(1760, 0.3, 'sine', 0.15, 1320);
    this.noise(0.12, 0.3, 'highpass', 3000);
  }

  heal(): void {
    this.tone(784, 0.3, 'sine', 0.12, 1046);
    this.tone(1175, 0.35, 'sine', 0.06, 1568);
  }

  lumiHit(): void {
    this.tone(1320, 0.07, 'triangle', 0.12, 880);
    this.noise(0.05, 0.18, 'bandpass', 5000);
  }

  /** 聯攜技發動：上升的和弦 */
  linkStart(form: number): void {
    const root = [392, 440, 523][form] ?? 440;
    const { level } = this;
    [1, 1.25, 1.5, 2].forEach((m, i) => {
      setTimeout(() => this.at(level, () => this.tone(root * m, 0.35, 'triangle', 0.14, root * m * 1.01)), i * 55);
    });
    this.noise(0.5, 0.2, 'bandpass', 800, 4000);
  }

  /** 聯攜技最後一擊 */
  linkFinal(): void {
    this.tone(150, 0.6, 'sine', 0.8, 40);
    this.noise(0.5, 0.7, 'lowpass', 5000, 200);
    this.tone(1568, 0.7, 'sine', 0.12, 2093);
  }

  /** 三座星燈音高不同 */
  lamp(index: number): void {
    const f = [784, 988, 1175][index] ?? 784;
    this.tone(f, 0.6, 'sine', 0.2, f);
    this.tone(f * 2, 0.5, 'triangle', 0.08, f * 2);
  }

  lampOut(): void {
    this.tone(520, 0.35, 'triangle', 0.12, 220);
  }

  /** 紋章發動；heavy = 有份量的招式 */
  crest(heavy: boolean): void {
    this.tone(heavy ? 330 : 587, 0.22, 'triangle', 0.18, heavy ? 495 : 988);
    this.noise(0.25, 0.22, 'bandpass', heavy ? 500 : 1500, heavy ? 1400 : 4200);
  }

  guard(): void {
    this.tone(1480, 0.35, 'square', 0.12, 990);
    this.tone(2960, 0.4, 'sine', 0.12, 2200);
    this.noise(0.15, 0.4, 'highpass', 2600);
  }

  denied(): void {
    this.tone(220, 0.12, 'triangle', 0.14, 165);
  }

  fire(): void {
    this.noise(0.7, 0.35, 'lowpass', 500, 2600);
    this.tone(140, 0.4, 'sawtooth', 0.1, 70);
  }

  ice(): void {
    this.tone(2093, 0.35, 'sine', 0.1, 3136);
    this.noise(0.25, 0.16, 'highpass', 5000);
  }

  thunder(): void {
    this.noise(0.5, 0.7, 'lowpass', 6000, 150);
    this.tone(1200, 0.12, 'sawtooth', 0.16, 90);
  }

  pickup(rare: boolean): void {
    this.tone(1318, 0.12, 'sine', 0.1, 1760);
    if (rare) this.tone(1760, 0.6, 'triangle', 0.16, 2637);
  }

  hurt(): void {
    this.tone(260, 0.18, 'square', 0.15, 120);
  }
}
