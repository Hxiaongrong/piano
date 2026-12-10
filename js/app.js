import {PianoSynth} from './audio.js';
import {NoteRouter} from './router.js';
import {KeyboardView} from './keyboard.js';
import {ComputerKeyboardMap} from './mapping.js';
import {midiToNoteName, clampOctave, MIN_OCTAVE, MAX_OCTAVE} from './notes.js';
import {ScoreParser} from './score.js';
import {ScorePlayer} from './player.js';

const MIDDLE_C = 60;
const DEFAULT_SCORE_URL = new URL('../music/青花瓷.txt', import.meta.url);

class PianoApp {
    constructor() {
        this.synth = new PianoSynth();
        this.parser = new ScoreParser();
        this.mapping = new ComputerKeyboardMap();
        this.heldKeys = new Map();
        this.scoreText = '';
        this.score = null;
        this.playback = {playing: false, midis: []};
        this.activeSignature = null;

        this.dom = {
            octaveLabel: document.getElementById('octave-label'),
            octaveDown: document.getElementById('octave-down'),
            octaveUp: document.getElementById('octave-up'),
            silence: document.getElementById('silence'),
            nowNotes: document.getElementById('now-notes'),
            scoreTitle: document.getElementById('score-title'),
            scoreMeta: document.getElementById('score-meta'),
            scorePlay: document.getElementById('score-play'),
            scorePlayGlyph: document.getElementById('score-play-glyph'),
            scorePlayLabel: document.getElementById('score-play-label'),
            scoreLoop: document.getElementById('score-loop'),
            scoreEdit: document.getElementById('score-edit'),
            scoreFill: document.getElementById('score-fill'),
            scoreEditor: document.getElementById('score-editor'),
            scoreText: document.getElementById('score-text'),
            scoreStatus: document.getElementById('score-status'),
            scoreApply: document.getElementById('score-apply'),
        };

        this.router = new NoteRouter({
            synth: this.synth,
            onChange: () => this.renderActive(),
        });

        this.player = new ScorePlayer({
            synth: this.synth,
            onUpdate: (state) => this.applyPlayback(state),
            onEnd: () => this.focusScore(),
        });

        this.keyboard = new KeyboardView(document.getElementById('piano'), {
            onPress: (midi, velocity, source) => this.router.press(midi, source, velocity),
            onRelease: (midi, source) => this.router.release(midi, source),
        });

        this.applyOctave(this.mapping.octave);
        this.bindEvents();
        this.bindScore();
        this.renderActive();
        this.loadDefaultScore();

        requestAnimationFrame(() => this.keyboard.scrollToMidi(MIDDLE_C));
    }

    bindEvents() {
        document.addEventListener('keydown', (event) => this.handleKeyDown(event));
        document.addEventListener('keyup', (event) => this.handleKeyUp(event));

        this.dom.octaveDown.addEventListener('click', () => this.shiftOctave(-1));
        this.dom.octaveUp.addEventListener('click', () => this.shiftOctave(1));
        this.dom.silence.addEventListener('click', () => {
            this.releaseKeyboardNotes();
            this.router.releaseAll();
            this.player.stop();
        });

        window.addEventListener('blur', () => this.releaseKeyboardNotes());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.releaseKeyboardNotes();
                this.player.stop();
            }
        });
    }

    bindScore() {
        this.dom.scorePlay.addEventListener('click', () => this.togglePlayback());

        this.dom.scoreLoop.addEventListener('change', () => {
            this.player.setLoop(this.dom.scoreLoop.checked);
        });

        this.dom.scoreEdit.addEventListener('click', () => this.toggleEditor());

        this.dom.scoreApply.addEventListener('click', () => {
            if (this.applyScore(this.dom.scoreText.value)) {
                this.dom.scoreEditor.hidden = true;
                this.dom.scoreEdit.setAttribute('aria-expanded', 'false');
                this.dom.scoreEdit.textContent = '编辑曲谱';
            }
        });

        this.dom.scoreText.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                this.dom.scoreApply.click();
            }
        });
    }

    async loadDefaultScore() {
        try {
            const response = await fetch(DEFAULT_SCORE_URL);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            this.applyScore(await response.text());
        }
        catch (error) {
            this.dom.scoreMeta.textContent = '曲谱载入失败';
            this.dom.scorePlay.disabled = true;
            this.showStatus(
                `无法读取曲谱（${error.message}）。请用 npm run serve 通过 HTTP 打开页面。`,
                'error'
            );
        }
    }

    applyScore(text) {
        let score = null;

        try {
            score = this.parser.parse(text);
        }
        catch (error) {
            this.showStatus(error.message, 'error');
            return false;
        }

        this.player.stop();
        this.player.load(score);
        this.score = score;
        this.scoreText = text;

        this.dom.scoreTitle.textContent = score.title;
        this.dom.scoreMeta.textContent = `${score.metaLabel} · ${score.durationLabel}`;
        this.dom.scorePlay.disabled = false;
        this.dom.scoreText.value = text;

        const summary = `${score.bars.length} 小节 · ${score.totalBeats} 拍 · ${score.durationLabel}`;
        if (score.warnings.length) {
            this.showStatus(`${summary}；${score.warnings.length} 条提示：${score.warnings[0]}`, 'warn');
        }
        else {
            this.showStatus(summary);
        }

        return true;
    }

    togglePlayback() {
        if (this.playback.playing) {
            this.player.stop();
            return;
        }
        if (this.score) {
            this.player.play(this.score);
        }
    }

    toggleEditor() {
        const open = this.dom.scoreEditor.hidden;
        this.dom.scoreEditor.hidden = !open;
        this.dom.scoreEdit.setAttribute('aria-expanded', String(open));
        this.dom.scoreEdit.textContent = open ? '收起编辑' : '编辑曲谱';

        if (open) {
            this.dom.scoreText.value = this.scoreText;
            this.dom.scoreText.scrollTop = 0;
            this.dom.scoreText.focus({preventScroll: true});
            this.dom.scoreText.setSelectionRange(0, 0);
        }
    }

    showStatus(message, tone = 'info') {
        this.dom.scoreStatus.textContent = message;
        this.dom.scoreStatus.classList.toggle('is-error', tone === 'error');
        this.dom.scoreStatus.classList.toggle('is-warn', tone === 'warn');
    }

    applyPlayback(state) {
        this.playback = state;

        this.dom.scoreFill.style.width = `${(state.progress * 100).toFixed(2)}%`;
        this.dom.scorePlay.classList.toggle('is-playing', state.playing);
        this.dom.scorePlayGlyph.textContent = state.playing ? '■' : '▶';
        this.dom.scorePlayLabel.textContent = state.playing ? '停止' : '播放';

        if (this.score) {
            const meta = state.playing
                ? `${this.score.metaLabel} · 第 ${state.bar}/${this.score.bars.length} 小节`
                : `${this.score.metaLabel} · ${this.score.durationLabel}`;
            if (meta !== this.dom.scoreMeta.textContent) {
                this.dom.scoreMeta.textContent = meta;
            }
        }

        this.renderActive();
    }

    focusScore() {
        this.dom.scorePlay.focus({preventScroll: true});
    }

    handleKeyDown(event) {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
            return;
        }

        if (event.code === 'Space' && !this.isTyping(event.target)) {
            event.preventDefault();
            if (!event.repeat) {
                this.togglePlayback();
            }
            return;
        }

        const midi = this.mapping.resolve(event.code);
        if (midi !== null) {
            event.preventDefault();
            if (event.repeat || this.heldKeys.has(event.code)) {
                return;
            }

            this.heldKeys.set(event.code, midi);
            this.router.press(midi, `key-${event.code}`, 0.82);
            return;
        }

        if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
            event.preventDefault();
            this.shiftOctave(event.code === 'ArrowLeft' ? -1 : 1);
        }
    }

    isTyping(target) {
        return target instanceof HTMLElement
            && (target.isContentEditable || ['INPUT', 'TEXTAREA'].includes(target.tagName));
    }

    handleKeyUp(event) {
        const midi = this.heldKeys.get(event.code);
        if (midi === undefined) {
            return;
        }

        this.heldKeys.delete(event.code);
        this.router.release(midi, `key-${event.code}`);
    }

    releaseKeyboardNotes() {
        for (const [code, midi] of this.heldKeys) {
            this.router.release(midi, `key-${code}`);
        }
        this.heldKeys.clear();
    }

    shiftOctave(delta) {
        this.applyOctave(this.mapping.shiftOctave(delta));
    }

    applyOctave(octave) {
        const next = clampOctave(octave);
        this.mapping.setOctave(next);
        this.dom.octaveLabel.textContent = `C${this.mapping.octave}`;
        this.dom.octaveDown.disabled = this.mapping.octave <= MIN_OCTAVE;
        this.dom.octaveUp.disabled = this.mapping.octave >= MAX_OCTAVE;
        this.keyboard.setHints(this.mapping.noteLabels);
    }

    renderActive() {
        const live = this.router.activeMidis;
        const fromScore = this.playback.playing ? this.playback.midis : [];
        const midis = [...new Set([...live, ...fromScore])].sort((a, b) => a - b);
        const signature = `${this.playback.playing ? 'play' : 'idle'}|${midis.join(',')}`;

        if (signature === this.activeSignature) {
            return;
        }
        this.activeSignature = signature;

        const container = this.dom.nowNotes;

        if (midis.length === 0) {
            const hint = this.playback.playing
                ? '♫ 休止'
                : '点击琴键、按 1–7，或播放一段曲谱';
            container.innerHTML = `<span class="now-empty">${hint}</span>`;
        }
        else {
            container.replaceChildren(
                ...midis.slice(0, 10).map((midi) => {
                    const chip = document.createElement('span');
                    chip.className = 'note-chip';
                    chip.textContent = midiToNoteName(midi);
                    return chip;
                })
            );
        }

        this.keyboard.setActiveSet(midis);
    }
}

new PianoApp();
