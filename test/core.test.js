import test from 'node:test';
import assert from 'node:assert/strict';

import {
    KeyboardLayout,
    PIANO_MIN_MIDI,
    PIANO_MAX_MIDI,
    midiToNoteName,
    midiToFrequency,
    isBlackKey,
    octaveBaseMidi,
    MAJOR_SCALE,
} from '../js/notes.js';
import {ComputerKeyboardMap} from '../js/mapping.js';

test('88 键布局覆盖 A0 到 C8', () => {
    const keys = new KeyboardLayout().keys;

    assert.equal(keys.length, 88);
    assert.equal(keys[0].midi, PIANO_MIN_MIDI);
    assert.equal(keys[0].name, 'A0');
    assert.equal(keys.at(-1).midi, PIANO_MAX_MIDI);
    assert.equal(keys.at(-1).name, 'C8');
    assert.equal(keys.filter((key) => key.black).length, 36);
    assert.equal(keys.filter((key) => !key.black).length, 52);
});

test('白键等宽无缝平铺，黑键骑在白键交界上', () => {
    const keys = new KeyboardLayout().keys;
    const whites = keys.filter((key) => !key.black);
    const whiteWidth = 100 / 52;

    whites.forEach((key, index) => {
        assert.ok(Math.abs(key.left - index * whiteWidth) < 1e-9, `${key.name} 白键位置错误`);
        assert.ok(Math.abs(key.width - whiteWidth) < 1e-9, `${key.name} 白键宽度错误`);
    });

    for (const key of keys.filter((item) => item.black)) {
        const center = key.left + key.width / 2;
        const boundary = center / whiteWidth;
        assert.ok(Math.abs(boundary - Math.round(boundary)) < 1e-9, `${key.name} 没有对齐白键交界`);
        assert.ok(key.left >= 0 && key.left + key.width <= 100);
    }
});

test('音名与频率换算', () => {
    assert.equal(midiToNoteName(21), 'A0');
    assert.equal(midiToNoteName(60), 'C4');
    assert.equal(midiToNoteName(61), 'C#4');
    assert.equal(midiToNoteName(108), 'C8');

    assert.equal(midiToFrequency(69), 440);
    assert.ok(Math.abs(midiToFrequency(60) - 261.6255653) < 1e-6);
});

test('黑键判定', () => {
    assert.equal(isBlackKey(60), false);
    assert.equal(isBlackKey(61), true);
    assert.equal(isBlackKey(64), false);
    assert.equal(isBlackKey(66), true);
});

test('八度基准：C4 = 60', () => {
    assert.equal(octaveBaseMidi(4), 60);
    assert.equal(octaveBaseMidi(1), 24);
});

test('数字键 1-7 映射到当前八度的 C 大调音阶', () => {
    const mapping = new ComputerKeyboardMap();

    assert.equal(mapping.octave, 4);
    assert.deepEqual(
        ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'].map((code) =>
            mapping.resolve(code)
        ),
        MAJOR_SCALE.map((semitone) => 60 + semitone)
    );

    assert.equal(mapping.resolve('Numpad5'), 67);
    assert.equal(mapping.resolve('KeyA'), null);
    assert.equal(mapping.resolve('Digit8'), null);
});

test('八度切换有边界，且最高不超过 C8', () => {
    const mapping = new ComputerKeyboardMap();

    assert.equal(mapping.setOctave(0), 1);
    assert.equal(mapping.setOctave(99), 7);
    assert.equal(mapping.shiftOctave(-2), 5);

    mapping.setOctave(7);
    const highest = Math.max(...mapping.noteLabels.keys());
    assert.ok(highest <= PIANO_MAX_MIDI);

    mapping.setOctave(4);
    assert.deepEqual([...mapping.noteLabels.entries()][0], [60, '1']);
    assert.equal(mapping.noteLabels.size, 7);
});
