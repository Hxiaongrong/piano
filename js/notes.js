/**
 * 乐理工具：音名、频率、88 键布局。
 * 只做纯计算，不触碰 DOM 与音频，方便在 Node 中直接测试。
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

/** 标准钢琴的第一键 A0 与最后一键 C8（MIDI 编号）。 */
export const PIANO_MIN_MIDI = 21;
export const PIANO_MAX_MIDI = 108;

/** C 大调音阶相对主音的半音数。 */
export const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];

export const MIN_OCTAVE = 1;
export const MAX_OCTAVE = 7;
export const DEFAULT_OCTAVE = 4;

export const A4_FREQUENCY = 440;
export const A4_MIDI = 69;

export function isBlackKey(midi) {
    return BLACK_PITCH_CLASSES.has(midi % 12);
}

export function midiToNoteName(midi) {
    const pitchClass = NOTE_NAMES[midi % 12];
    const octave = Math.floor(midi / 12) - 1;
    return `${pitchClass}${octave}`;
}

export function midiToFrequency(midi) {
    return A4_FREQUENCY * Math.pow(2, (midi - A4_MIDI) / 12);
}

/** 某个八度的 C 音 MIDI 编号，例如 C4 -> 60。 */
export function octaveBaseMidi(octave) {
    return (octave + 1) * 12;
}

export function clampOctave(octave) {
    return Math.min(MAX_OCTAVE, Math.max(MIN_OCTAVE, Math.round(octave)));
}

/**
 * 88 键布局：把每个键换算成在琴键容器中的百分比位置。
 * 白键等宽平铺，黑键半叠在相邻白键的交界处。
 */
export class KeyboardLayout {
    constructor({minMidi = PIANO_MIN_MIDI, maxMidi = PIANO_MAX_MIDI, blackWidthRatio = 0.62} = {}) {
        this.minMidi = minMidi;
        this.maxMidi = maxMidi;
        this.blackWidthRatio = blackWidthRatio;
        this.keys = this.build();
    }

    build() {
        let whiteCount = 0;
        for (let midi = this.minMidi; midi <= this.maxMidi; midi++) {
            if (!isBlackKey(midi)) {
                whiteCount++;
            }
        }

        const whiteWidth = 100 / whiteCount;
        const blackWidth = whiteWidth * this.blackWidthRatio;
        const keys = [];
        let whitesPlaced = 0;

        for (let midi = this.minMidi; midi <= this.maxMidi; midi++) {
            const black = isBlackKey(midi);
            const name = midiToNoteName(midi);

            if (black) {
                // 黑键骑在「前一个白键」和「后一个白键」的交界上
                keys.push({
                    midi,
                    name,
                    black,
                    left: whitesPlaced * whiteWidth - blackWidth / 2,
                    width: blackWidth,
                });
            }
            else {
                keys.push({
                    midi,
                    name,
                    black,
                    left: whitesPlaced * whiteWidth,
                    width: whiteWidth,
                });
                whitesPlaced++;
            }
        }

        return keys;
    }

    get whiteCount() {
        return this.keys.filter((key) => !key.black).length;
    }

    getKey(midi) {
        return this.keys.find((key) => key.midi === midi) || null;
    }
}
