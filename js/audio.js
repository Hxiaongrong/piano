import {midiToFrequency} from './notes.js';

/**
 * 钢琴音色：加法合成。
 * 基频上叠 8 个谐波，每个谐波独立衰减（高次谐波衰减更快），
 * 再补一小段带通噪声当作琴槌敲击声，最后走干声 + 卷积混响。
 */

const PARTIAL_WEIGHTS = [1, 0.56, 0.36, 0.22, 0.15, 0.1, 0.07, 0.05];
const INHARMONICITY = 0.00035;
const C4_FREQUENCY = midiToFrequency(60);
const MIN_DECAY = 0.4;
const MAX_DECAY = 4.2;
const MAX_PARTIAL_SECONDS = 10;

function createImpulseResponse(context, seconds = 1.9, decay = 3.2) {
    const rate = context.sampleRate;
    const length = Math.max(1, Math.floor(rate * seconds));
    const buffer = context.createBuffer(2, length, rate);

    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < length; i++) {
            const progress = i / length;
            data[i] = (Math.random() * 2 - 1) * Math.pow(1 - progress, decay);
        }
    }

    return buffer;
}

function createNoiseBuffer(context, seconds = 0.08) {
    const rate = context.sampleRate;
    const length = Math.max(1, Math.floor(rate * seconds));
    const buffer = context.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
    }

    return buffer;
}

/** 单个音符：一组谐波振荡器 + 一个总输出增益（用于松键消音）。 */
export class PianoVoice {
    /** when 为绝对音频时间；传入后可以提前排期，供曲谱播放使用。 */
    constructor(context, destination, midi, velocity, noiseBuffer, when = null) {
        this.context = context;
        this.midi = midi;
        this.velocity = Math.min(1, Math.max(0.05, velocity));
        this.frequency = midiToFrequency(midi);
        this.released = false;
        this.oscillators = [];
        this.startedAt = 0;
        this.stoppedAt = Infinity;

        this.output = context.createGain();
        this.output.gain.value = 1;
        this.output.connect(destination);

        this.build(noiseBuffer, when);
    }

    build(noiseBuffer, when = null) {
        const context = this.context;
        const now = context.currentTime;
        const start = when === null ? now + 0.005 : Math.max(when, now + 0.001);
        const nyquist = context.sampleRate * 0.45;
        const attack = 0.005;
        // 低音延音长、高音衰减快
        const decay = Math.min(
            MAX_DECAY,
            Math.max(MIN_DECAY, 2.6 * Math.sqrt(C4_FREQUENCY / this.frequency))
        );

        this.startedAt = start;

        PARTIAL_WEIGHTS.forEach((weight, index) => {
            const harmonic = index + 1;
            const frequency = this.frequency * harmonic * Math.sqrt(1 + INHARMONICITY * harmonic ** 2);
            if (frequency > nyquist) {
                return;
            }

            const oscillator = context.createOscillator();
            oscillator.type = 'sine';
            oscillator.frequency.setValueAtTime(frequency, start);
            // 轻微失谐，避免纯正弦叠加带来的电子感
            oscillator.detune.setValueAtTime((Math.random() - 0.5) * 5, start);

            const partialDecay = Math.max(attack + 0.04, decay / Math.pow(harmonic, 0.62));
            const stopAt = start + Math.min(partialDecay * 3.2, MAX_PARTIAL_SECONDS);
            const peak = Math.max(0.0004, weight * this.velocity * 0.24);

            const gain = context.createGain();
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.exponentialRampToValueAtTime(peak, start + attack);
            gain.gain.exponentialRampToValueAtTime(0.0001, stopAt);

            oscillator.connect(gain).connect(this.output);
            oscillator.start(start);
            oscillator.stop(stopAt);
            this.oscillators.push(oscillator);
        });

        this.addHammerNoise(noiseBuffer, start);
    }

    /** 琴槌敲击：极短的一段带通白噪声，给音头一点颗粒感。 */
    addHammerNoise(buffer, start) {
        if (!buffer) {
            return;
        }

        const context = this.context;
        const source = context.createBufferSource();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();

        source.buffer = buffer;
        filter.type = 'bandpass';
        filter.frequency.value = Math.min(9000, Math.max(600, this.frequency * 3.2));
        filter.Q.value = 0.8;

        const peak = 0.05 * (0.4 + 0.6 * this.velocity);
        gain.gain.setValueAtTime(peak, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.06);

        source.connect(filter).connect(gain).connect(this.output);
        source.start(start);
        source.stop(start + 0.08);
    }

    /** 松键：按音高给不同长度的阻尼时间（低音更悠长）。when 可用于预约松键。 */
    release(fast = false, when = null) {
        if (this.released) {
            return;
        }

        this.released = true;

        const context = this.context;
        const now = context.currentTime;
        const at = Math.max(now, when ?? now, this.startedAt);
        const releaseTime = fast
            ? 0.09
            : Math.min(0.7, Math.max(0.12, 0.12 + 0.5 * Math.pow(C4_FREQUENCY / this.frequency, 0.4)));
        const stopAt = at + releaseTime + 0.12;
        this.stoppedAt = stopAt;

        const gain = this.output.gain;
        if (gain.cancelAndHoldAtTime) {
            gain.cancelAndHoldAtTime(at);
        }
        else {
            gain.cancelScheduledValues(at);
        }
        gain.setValueAtTime(1, at);
        gain.exponentialRampToValueAtTime(0.0001, at + releaseTime);

        for (const oscillator of this.oscillators) {
            try {
                oscillator.stop(stopAt);
            }
            catch {
                // 已经自然结束的振荡器无需再停一次
            }
        }
    }

    /** 立即掐断：用于停止曲谱播放，连还没开始的音一起作废。 */
    cancel() {
        this.released = true;

        const context = this.context;
        const now = context.currentTime;
        const gain = this.output.gain;

        try {
            if (gain.cancelAndHoldAtTime) {
                gain.cancelAndHoldAtTime(now);
            }
            else {
                gain.cancelScheduledValues(now);
            }
            gain.setValueAtTime(gain.value, now);
            gain.linearRampToValueAtTime(0, now + 0.04);
        }
        catch {
            // 某些浏览器对参数自动化较严格，失败时直接停振荡器也够用
        }

        for (const oscillator of this.oscillators) {
            try {
                oscillator.stop(now + 0.05);
            }
            catch {
                // 忽略已经停止的振荡器
            }
        }

        this.stoppedAt = now;
    }
}

/** 音频引擎：负责 AudioContext 生命周期、复音管理、混音与混响。 */
export class PianoSynth {
    constructor({volume = 0.85, maxVoices = 24} = {}) {
        this.volume = volume;
        this.maxVoices = maxVoices;
        this.context = null;
        this.bus = null;
        this.noiseBuffer = null;
        this.failed = false;
        this.voices = new Map();
    }

    /** 必须在用户手势里调用（浏览器自动播放策略），重复调用安全。 */
    start() {
        if (this.failed) {
            return null;
        }

        try {
            if (!this.context) {
                this.createGraph();
            }
            if (this.context.state === 'suspended') {
                this.context.resume().catch(() => {});
            }
            return this.context;
        }
        catch (error) {
            this.failed = true;
            console.error('音频初始化失败：', error);
            return null;
        }
    }

    createGraph() {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) {
            throw new Error('当前浏览器不支持 Web Audio');
        }

        const context = new AudioContextClass();
        this.context = context;

        this.master = context.createGain();
        this.master.gain.value = this.volume;

        this.compressor = context.createDynamicsCompressor();
        this.compressor.threshold.value = -16;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 3.2;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.22;

        this.master.connect(this.compressor);
        this.compressor.connect(context.destination);

        // 干声 + 混响并行
        this.bus = context.createGain();
        this.dry = context.createGain();
        this.dry.gain.value = 0.94;
        this.wet = context.createGain();
        this.wet.gain.value = 0.2;
        this.reverb = context.createConvolver();
        this.reverb.buffer = createImpulseResponse(context);

        this.bus.connect(this.dry).connect(this.master);
        this.bus.connect(this.reverb).connect(this.wet).connect(this.master);

        this.noiseBuffer = createNoiseBuffer(context);
    }

    noteOn(midi, velocity = 0.8) {
        if (!this.start()) {
            return null;
        }

        const existing = this.voices.get(midi);
        if (existing) {
            existing.release(true);
            this.voices.delete(midi);
        }

        if (this.voices.size >= this.maxVoices) {
            this.stealVoice();
        }

        const voice = new PianoVoice(this.context, this.bus, midi, velocity, this.noiseBuffer);
        this.voices.set(midi, voice);
        return voice;
    }

    noteOff(midi) {
        const voice = this.voices.get(midi);
        if (!voice) {
            return;
        }
        voice.release();
        this.voices.delete(midi);
    }

    /**
     * 曲谱播放专用：不在实时复音表里登记，避免与手弹的琴键互相抢占、
     * 也允许把发声时间排到未来。
     */
    createScheduledVoice(midi, velocity, when) {
        if (!this.start()) {
            return null;
        }
        return new PianoVoice(this.context, this.bus, midi, velocity, this.noiseBuffer, when);
    }

    allOff(fast = false) {
        for (const voice of this.voices.values()) {
            voice.release(fast);
        }
        this.voices.clear();
    }

    /** 复音数超限时，先掐掉最早按下的音。 */
    stealVoice() {
        let oldestMidi = null;
        let oldestTime = Infinity;

        for (const [midi, voice] of this.voices) {
            if (voice.startedAt < oldestTime) {
                oldestTime = voice.startedAt;
                oldestMidi = midi;
            }
        }

        if (oldestMidi !== null) {
            this.voices.get(oldestMidi).release(true);
            this.voices.delete(oldestMidi);
        }
    }

    get activeNotes() {
        return [...this.voices.keys()].sort((a, b) => a - b);
    }
}
