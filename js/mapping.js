import {
    MAJOR_SCALE,
    DEFAULT_OCTAVE,
    clampOctave,
    octaveBaseMidi,
} from './notes.js';

const DIGIT_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'];
const NUMPAD_CODES = ['Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7'];

/**
 * 电脑键盘映射：数字键 1-7 演奏当前八度的 C 大调音阶。
 * 其他按键暂不映射，保留为后续扩展点。
 */
export class ComputerKeyboardMap {
    constructor({octave = DEFAULT_OCTAVE} = {}) {
        this.octave = clampOctave(octave);
        this.digitCodes = [...DIGIT_CODES, ...NUMPAD_CODES];
    }

    get baseMidi() {
        return octaveBaseMidi(this.octave);
    }

    /** event.code -> MIDI，未映射的键返回 null。 */
    resolve(code) {
        const index = this.digitCodes.indexOf(code);
        if (index < 0) {
            return null;
        }
        return this.baseMidi + MAJOR_SCALE[index % MAJOR_SCALE.length];
    }

    setOctave(octave) {
        this.octave = clampOctave(octave);
        return this.octave;
    }

    shiftOctave(delta) {
        return this.setOctave(this.octave + delta);
    }

    /** 当前八度里哪些键有数字标记：MIDI -> "1" ... "7"。 */
    get noteLabels() {
        const labels = new Map();
        MAJOR_SCALE.forEach((semitone, index) => {
            labels.set(this.baseMidi + semitone, String(index + 1));
        });
        return labels;
    }
}
