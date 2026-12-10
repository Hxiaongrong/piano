import {
    MAJOR_SCALE,
    DEFAULT_OCTAVE,
    PIANO_MIN_MIDI,
    PIANO_MAX_MIDI,
} from './notes.js';

/**
 * 简谱文本格式（DSL）的解析器。
 *
 * 记谱规则：
 *   1 2 3 4 5 6 7   音级（首调），0 为休止
 *   # / b           升 / 降号，写在数字后面，例如 4# / 7b
 *   ' / ,           高八度 / 低八度，可叠加：1'' 高两个八度
 *   _               时值减半，每多一个再减半：5_ 八分音符，5__ 十六分音符
 *   .               附点，时值 ×1.5
 *   -               延长一拍（可叠写：1 - - = 三拍）
 *   ~               连音线，与下一个同音高的音合并成一个长音
 *   |               小节线（用于校验每小节拍数，不发声）
 *   //              行注释
 *
 * 指令：
 *   @title 青花瓷      曲名
 *   @key A            调号，1 = A
 *   @octave 4         不带点的数字所在的八度
 *   @tempo 56         每分钟四分音符数
 *   @time 4/4         拍号
 *   @velocity 0.8     力度（0.05 – 1）
 */

const PITCH_CLASSES = {
    C: 0,
    'C#': 1,
    DB: 1,
    D: 2,
    'D#': 3,
    EB: 3,
    E: 4,
    F: 5,
    'F#': 6,
    GB: 6,
    G: 7,
    'G#': 8,
    AB: 8,
    A: 9,
    'A#': 10,
    BB: 10,
    B: 11,
};

const NOTE_PATTERN = /^([0-7])([#b]?)([',]*)([_.]*)(~?)$/;

const DEFAULTS = {
    title: '未命名曲谱',
    key: 'C',
    octave: DEFAULT_OCTAVE,
    tempo: 90,
    time: {beats: 4, unit: 4},
    velocity: 0.8,
};

function roundBeats(value) {
    return Number(value.toFixed(4));
}

function formatSeconds(seconds) {
    const total = Math.round(seconds);
    const minutes = Math.floor(total / 60);
    return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

export class ScoreParseError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ScoreParseError';
    }
}

/** 解析完成后的曲谱：一串带时间位置的音符 + 小节信息。 */
export class Score {
    constructor({
        title,
        key,
        octave,
        tempo,
        time,
        velocity,
        events,
        bars,
        totalBeats,
        warnings,
    }) {
        this.title = title;
        this.key = key;
        this.octave = octave;
        this.tempo = tempo;
        this.time = time;
        this.velocity = velocity;
        this.events = events;
        this.bars = bars;
        this.totalBeats = totalBeats;
        this.warnings = warnings;
    }

    get secondsPerBeat() {
        return 60 / this.tempo;
    }

    get totalSeconds() {
        return this.totalBeats * this.secondsPerBeat;
    }

    get metaLabel() {
        return `1=${this.key} · ${this.time.beats}/${this.time.unit} · ♩=${this.tempo}`;
    }

    get durationLabel() {
        return formatSeconds(this.totalSeconds);
    }

    /** 当前拍所在的小节序号（从 1 开始）。 */
    barIndexAt(beat) {
        for (const bar of this.bars) {
            if (beat < bar.start + bar.beats) {
                return bar.index;
            }
        }
        return this.bars.length ? this.bars[this.bars.length - 1].index : 1;
    }

    /** 某一拍上正在发声的音高集合（用于点亮琴键）。 */
    activeMidisAt(beat) {
        const midis = new Set();
        for (const event of this.events) {
            if (event.midi === null) {
                continue;
            }
            if (beat >= event.start && beat < event.start + event.duration) {
                midis.add(event.midi);
            }
        }
        return [...midis].sort((a, b) => a - b);
    }
}

export class ScoreParser {
    parse(text) {
        this.meta = {...DEFAULTS, time: {...DEFAULTS.time}};
        this.keyPitchClass = PITCH_CLASSES[this.meta.key];
        this.events = [];
        this.bars = [];
        this.warnings = [];
        this.beat = 0;
        this.barStart = 0;
        this.lastEvent = null;
        this.tie = null;
        this.outOfRange = 0;

        const lines = String(text ?? '').split(/\r?\n/);

        for (const rawLine of lines) {
            const line = rawLine.replace(/\/\/.*$/, '').trim();
            if (!line) {
                continue;
            }
            if (line.startsWith('@')) {
                this.parseMeta(line);
            }
            else {
                this.parseNotes(line);
            }
        }

        this.closeBar();

        if (!this.events.some((event) => event.midi !== null)) {
            throw new ScoreParseError('曲谱里没有可播放的音符');
        }

        if (this.outOfRange > 0) {
            this.warn(`${this.outOfRange} 个音超出 88 键音域（A0 – C8），不会在琴键上高亮`);
        }

        const events = this.events
            .slice()
            .sort((a, b) => a.start - b.start || a.midi - b.midi);

        return new Score({
            title: this.meta.title,
            key: this.meta.key,
            octave: this.meta.octave,
            tempo: this.meta.tempo,
            time: {...this.meta.time},
            velocity: this.meta.velocity,
            events,
            bars: this.bars,
            totalBeats: roundBeats(this.beat),
            warnings: this.warnings,
        });
    }

    get tonicMidi() {
        return (this.meta.octave + 1) * 12 + this.keyPitchClass;
    }

    warn(message) {
        this.warnings.push(message);
    }

    parseMeta(line) {
        const match = /^@(\w+)\s+(.+)$/.exec(line);
        if (!match) {
            this.warn(`无法识别的指令：${line}`);
            return;
        }

        const name = match[1].toLowerCase();
        const value = match[2].trim();

        switch (name) {
            case 'title':
                this.meta.title = value;
                break;

            case 'key':
                this.parseKey(value);
                break;

            case 'octave': {
                const octave = Number(value);
                if (!Number.isFinite(octave)) {
                    this.warn(`八度应为数字：${value}`);
                    break;
                }
                this.meta.octave = Math.min(8, Math.max(0, Math.round(octave)));
                break;
            }

            case 'tempo': {
                const tempo = Number(value);
                if (!Number.isFinite(tempo) || tempo <= 0) {
                    this.warn(`速度应为正数：${value}`);
                    break;
                }
                this.meta.tempo = Math.min(300, Math.max(30, tempo));
                break;
            }

            case 'time': {
                const time = /^(\d+)\s*\/\s*(\d+)$/.exec(value);
                const beats = time ? Number(time[1]) : 0;
                const unit = time ? Number(time[2]) : 0;
                if (!beats || ![2, 4, 8, 16].includes(unit)) {
                    this.warn(`拍号应形如 4/4：${value}`);
                    break;
                }
                this.meta.time = {beats, unit};
                break;
            }

            case 'velocity': {
                const velocity = Number(value);
                if (!Number.isFinite(velocity)) {
                    this.warn(`力度应为数字：${value}`);
                    break;
                }
                this.meta.velocity = Math.min(1, Math.max(0.05, velocity));
                break;
            }

            default:
                this.warn(`未知指令 @${match[1]}，已忽略`);
        }
    }

    parseKey(value) {
        const name = value.replace(/^1\s*=\s*/, '').trim().toUpperCase();
        const pitchClass = PITCH_CLASSES[name];

        if (pitchClass === undefined) {
            this.warn(`不认识的调号：${value}`);
            return;
        }

        this.keyPitchClass = pitchClass;
        this.meta.key = name.length === 2 ? `${name[0]}${name[1].toLowerCase()}` : name;
    }

    parseNotes(line) {
        const tokens = line.replace(/\|/g, ' | ').split(/\s+/).filter(Boolean);

        for (const token of tokens) {
            if (token === '|') {
                this.closeBar();
            }
            else if (token === '-') {
                this.extendLast();
            }
            else {
                this.parseNote(token);
            }
        }
    }

    parseNote(token) {
        const match = NOTE_PATTERN.exec(token);
        if (!match) {
            this.warn(`无法识别的记号：${token}`);
            return;
        }

        const [, degreeText, accidental, octaveMarks, durationMarks, tieMark] = match;
        const degree = Number(degreeText);

        // 减时线与附点可以写成 1_. 也可以写成 1._，两种都接受
        const underscores = (durationMarks.match(/_/g) || []).length;
        let duration = Math.pow(0.5, underscores);
        if (durationMarks.includes('.')) {
            duration *= 1.5;
        }

        const midi = degree === 0 ? null : this.midiOf(degree, accidental, octaveMarks);
        this.addEvent(midi, duration, Boolean(tieMark));
    }

    midiOf(degree, accidental, octaveMarks) {
        const accidentalOffset = accidental === '#' ? 1 : accidental === 'b' ? -1 : 0;
        const octaveOffset = [...octaveMarks]
            .reduce((sum, mark) => sum + (mark === "'" ? 12 : -12), 0);
        const midi = this.tonicMidi + MAJOR_SCALE[degree - 1] + accidentalOffset + octaveOffset;

        if (midi < PIANO_MIN_MIDI || midi > PIANO_MAX_MIDI) {
            this.outOfRange++;
        }

        return midi;
    }

    addEvent(midi, duration, tie) {
        const pending = this.tie;
        this.tie = null;

        if (pending && midi !== null && pending.midi === midi) {
            pending.duration = roundBeats(pending.duration + duration);
            this.beat = roundBeats(this.beat + duration);
            this.lastEvent = pending;
            if (tie) {
                this.tie = pending;
            }
            return;
        }

        if (pending) {
            this.warn('连音线两端的音高不同，已按两个音处理');
        }

        const event = {
            midi,
            start: roundBeats(this.beat),
            duration: roundBeats(duration),
            velocity: this.meta.velocity,
        };

        this.events.push(event);
        this.beat = roundBeats(this.beat + duration);
        this.lastEvent = event;

        if (tie) {
            this.tie = event;
        }
    }

    extendLast() {
        if (!this.lastEvent) {
            this.warn('延长记号「-」前没有音符，已忽略');
            return;
        }

        this.lastEvent.duration = roundBeats(this.lastEvent.duration + 1);
        this.beat = roundBeats(this.beat + 1);
    }

    closeBar() {
        const beats = roundBeats(this.beat - this.barStart);

        if (beats <= 0) {
            return;
        }

        const expected = roundBeats(this.meta.time.beats * 4 / this.meta.time.unit);
        if (Math.abs(beats - expected) > 0.001) {
            this.warn(
                `第 ${this.bars.length + 1} 小节共 ${beats} 拍，` +
                `${this.meta.time.beats}/${this.meta.time.unit} 应为 ${expected} 拍`
            );
        }

        this.bars.push({
            index: this.bars.length + 1,
            start: this.barStart,
            beats,
        });
        this.barStart = this.beat;
    }
}
