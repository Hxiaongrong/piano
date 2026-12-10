/**
 * 曲谱播放器：把 Score 里的事件按时间表交给 PianoSynth。
 *
 * 使用「提前排期 + 定时补充」的经典做法：每 40ms 检查一次，
 * 把未来 250ms 内要响的音提前建好振荡器，由 Web Audio 精确到采样点发声，
 * 避免用 setTimeout 直接触发带来的抖动。
 */
export class ScorePlayer {
    constructor({synth, onUpdate = () => {}, onEnd = () => {}, lookahead = 0.25, tickMs = 40} = {}) {
        this.synth = synth;
        this.onUpdate = onUpdate;
        this.onEnd = onEnd;
        this.lookahead = lookahead;
        this.tickMs = tickMs;

        this.score = null;
        this.playing = false;
        this.loop = false;

        this.timer = null;
        this.frame = null;
        this.startTime = 0;
        this.endTime = 0;
        this.plannedPass = 0;
        this.plannedIndex = 0;
        this.voices = [];
    }

    get context() {
        return this.synth.context;
    }

    load(score) {
        this.stop();
        this.score = score;
        this.onUpdate(this.snapshot());
    }

    play(score = this.score, {loop = this.loop} = {}) {
        if (!score) {
            return;
        }

        this.stop();

        const context = this.synth.start();
        if (!context) {
            return;
        }

        this.score = score;
        this.loop = loop;
        this.playing = true;
        this.startTime = context.currentTime + 0.12;
        this.endTime = this.startTime + score.totalBeats * score.secondsPerBeat;
        this.plannedPass = 0;
        this.plannedIndex = 0;
        this.voices = [];

        this.timer = setInterval(() => this.tick(), this.tickMs);
        this.tick();
        this.updateFrame();
        this.onUpdate(this.snapshot());
    }

    stop() {
        const wasPlaying = this.playing;

        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (this.frame) {
            cancelAnimationFrame(this.frame);
            this.frame = null;
        }

        for (const entry of this.voices) {
            entry.voice.cancel();
        }
        this.voices = [];

        this.playing = false;
        this.plannedPass = 0;
        this.plannedIndex = 0;

        if (wasPlaying) {
            this.onUpdate(this.snapshot());
        }
    }

    toggle(score = this.score) {
        if (this.playing) {
            this.stop();
            return;
        }
        this.play(score);
    }

    setLoop(loop) {
        const next = Boolean(loop);

        // 播放中途关掉循环时，唱完当前这一遍就收尾
        if (!next && this.loop && this.playing && this.score) {
            this.endTime = this.startTime
                + (this.plannedPass + 1) * this.score.totalBeats * this.score.secondsPerBeat;
        }

        this.loop = next;
    }

    /** 定时器：把排期窗口内的音符交给合成器。 */
    tick() {
        if (!this.playing) {
            return;
        }

        const context = this.context;
        if (!context) {
            return;
        }

        const now = context.currentTime;
        const horizon = now + this.lookahead;
        const {events, totalBeats, secondsPerBeat} = this.score;

        for (let guard = 0; guard < 4096; guard++) {
            if (this.plannedIndex >= events.length) {
                if (!this.loop) {
                    break;
                }
                this.plannedPass++;
                this.plannedIndex = 0;
            }

            const event = events[this.plannedIndex];
            const when = this.startTime
                + (this.plannedPass * totalBeats + event.start) * secondsPerBeat;

            if (when > horizon) {
                break;
            }

            this.trigger(event, when);
            this.plannedIndex++;
        }

        if (!this.loop && now > this.endTime + 1.6) {
            this.stop();
            this.onEnd();
        }
    }

    trigger(event, when) {
        if (event.midi === null) {
            return;
        }

        const voice = this.synth.createScheduledVoice(event.midi, event.velocity, when);
        if (!voice) {
            return;
        }

        const sounding = Math.max(0.08, event.duration * this.score.secondsPerBeat - 0.03);
        const releaseAt = when + sounding;
        voice.release(false, releaseAt);

        this.voices.push({voice, endAt: releaseAt + 1.6});
    }

    /** 每帧更新一次进度与高亮音，顺便清掉已经结束的音符引用。 */
    updateFrame() {
        if (!this.playing) {
            return;
        }

        const now = this.context ? this.context.currentTime : 0;
        this.voices = this.voices.filter((entry) => entry.endAt > now);
        this.onUpdate(this.snapshot());
        this.frame = requestAnimationFrame(() => this.updateFrame());
    }

    snapshot() {
        const score = this.score;

        if (!score) {
            return {playing: false, beat: 0, progress: 0, bar: 1, midis: []};
        }

        if (!this.playing || !this.context) {
            return {playing: false, beat: 0, progress: 0, bar: 1, midis: []};
        }

        const elapsed = Math.max(0, this.context.currentTime - this.startTime);
        let beat = elapsed / score.secondsPerBeat;

        if (this.loop) {
            beat %= score.totalBeats;
        }
        else {
            beat = Math.min(beat, score.totalBeats);
        }

        return {
            playing: true,
            beat,
            progress: score.totalBeats ? Math.min(1, beat / score.totalBeats) : 0,
            bar: score.barIndexAt(beat),
            midis: score.activeMidisAt(beat),
        };
    }
}
