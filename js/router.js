/**
 * 音符路由：把「鼠标按住某个键」「数字键按住某个音」这类来源
 * 归一成「这个音是否有人在按」。同一个音被多个来源按住时只响一次，
 * 最后一个来源松开时才真正松键。
 */
export class NoteRouter {
    constructor({synth, onChange = () => {}} = {}) {
        this.synth = synth;
        this.onChange = onChange;
        this.holders = new Map();
    }

    press(midi, source, velocity = 0.8) {
        let holders = this.holders.get(midi);
        if (holders) {
            if (holders.has(source)) {
                return;
            }
        }
        else {
            holders = new Set();
            this.holders.set(midi, holders);
        }

        holders.add(source);
        if (holders.size === 1) {
            this.synth.noteOn(midi, velocity);
            this.onChange();
        }
    }

    release(midi, source) {
        const holders = this.holders.get(midi);
        if (!holders) {
            return;
        }

        holders.delete(source);
        if (holders.size > 0) {
            return;
        }

        this.holders.delete(midi);
        this.synth.noteOff(midi);
        this.onChange();
    }

    releaseSource(source) {
        for (const midi of [...this.holders.keys()]) {
            this.release(midi, source);
        }
    }

    releaseAll() {
        if (this.holders.size === 0) {
            return;
        }
        this.holders.clear();
        this.synth.allOff(true);
        this.onChange();
    }

    get activeMidis() {
        return [...this.holders.keys()].sort((a, b) => a - b);
    }
}
