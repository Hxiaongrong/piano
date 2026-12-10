import {KeyboardLayout} from './notes.js';

/**
 * 琴键视图：只负责画 88 个键、把指针事件翻译成 press / release，
 * 以及给指定音高加上按下状态。发声和状态管理交给上层。
 */
export class KeyboardView {
    constructor(root, {onPress = () => {}, onRelease = () => {}} = {}) {
        this.root = root;
        this.layout = new KeyboardLayout();
        this.onPress = onPress;
        this.onRelease = onRelease;
        this.elements = new Map();
        this.pointerNotes = new Map();

        this.render();
        this.bindPointer();
    }

    render() {
        const fragment = document.createDocumentFragment();

        for (const key of this.layout.keys) {
            const element = document.createElement('div');
            element.className = `key key--${key.black ? 'black' : 'white'}`;
            element.style.left = `${key.left}%`;
            element.style.width = `${key.width}%`;
            element.dataset.midi = String(key.midi);
            element.setAttribute('role', 'button');
            element.setAttribute('aria-label', key.name);

            if (!key.black) {
                if (key.name.startsWith('C')) {
                    const name = document.createElement('span');
                    name.className = 'key-name';
                    name.textContent = key.name;
                    element.appendChild(name);
                }

                const hint = document.createElement('span');
                hint.className = 'key-hint';
                element.appendChild(hint);
            }

            fragment.appendChild(element);
            this.elements.set(key.midi, element);
        }

        this.root.appendChild(fragment);
    }

    setActiveSet(midis) {
        const active = new Set(midis);
        for (const [midi, element] of this.elements) {
            const isActive = active.has(midi);
            if (isActive !== element.classList.contains('is-active')) {
                element.classList.toggle('is-active', isActive);
            }
        }
    }

    setHints(labels) {
        for (const [midi, element] of this.elements) {
            const hint = element.querySelector('.key-hint');
            if (!hint) {
                continue;
            }
            const text = labels.get(midi) || '';
            hint.textContent = text;
            element.classList.toggle('is-mapped', Boolean(text));
        }
    }

    scrollToMidi(midi) {
        const element = this.elements.get(midi);
        const scroller = this.root.parentElement;
        if (!element || !scroller) {
            return;
        }

        const left = element.offsetLeft + element.offsetWidth / 2 - scroller.clientWidth / 2;
        scroller.scrollLeft = Math.max(0, left);
    }

    bindPointer() {
        this.root.addEventListener('pointerdown', (event) => {
            const target = event.target.closest('.key');
            if (!target) {
                return;
            }

            event.preventDefault();
            const midi = Number(target.dataset.midi);
            this.pointerNotes.set(event.pointerId, midi);
            this.onPress(midi, this.velocityOf(event, target), this.sourceOf(event));
        });

        // 鼠标按下后横向滑过琴键可以连奏
        this.root.addEventListener('pointerover', (event) => {
            const previous = this.pointerNotes.get(event.pointerId);
            if (previous === undefined || event.pointerType !== 'mouse') {
                return;
            }

            const target = event.target.closest('.key');
            if (!target) {
                return;
            }

            const midi = Number(target.dataset.midi);
            if (midi === previous) {
                return;
            }

            const source = this.sourceOf(event);
            this.pointerNotes.set(event.pointerId, midi);
            this.onRelease(previous, source);
            this.onPress(midi, this.velocityOf(event, target), source);
        });

        window.addEventListener('pointerup', (event) => this.endPointer(event.pointerId));
        window.addEventListener('pointercancel', (event) => this.endPointer(event.pointerId));
        this.root.addEventListener('pointerleave', (event) => {
            if (event.pointerType === 'mouse') {
                this.endPointer(event.pointerId);
            }
        });
    }

    endPointer(pointerId) {
        const midi = this.pointerNotes.get(pointerId);
        if (midi === undefined) {
            return;
        }

        this.pointerNotes.delete(pointerId);
        this.onRelease(midi, `pointer-${pointerId}`);
    }

    /** 越靠近琴键外侧（下方）力度越大，和真实钢琴的杠杆感一致。 */
    velocityOf(event, element) {
        const rect = element.getBoundingClientRect();
        const ratio = rect.height ? (event.clientY - rect.top) / rect.height : 0.7;
        return 0.45 + 0.55 * Math.min(1, Math.max(0, ratio));
    }

    sourceOf(event) {
        return `pointer-${event.pointerId}`;
    }
}
