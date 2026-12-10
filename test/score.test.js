import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
    ScoreParser,
    ScoreParseError,
} from '../js/score.js';
import {PIANO_MIN_MIDI, PIANO_MAX_MIDI} from '../js/notes.js';

const parser = new ScoreParser();

function parse(text) {
    return parser.parse(text);
}

function notes(score) {
    return score.events.map((event) => ({
        midi: event.midi,
        start: event.start,
        duration: event.duration,
    }));
}

test('默认 × 显式指令：调号、八度、速度、拍号、力度', () => {
    const score = parse(`
        @title 测试曲
        @key A
        @octave 4
        @tempo 66
        @time 3/4
        @velocity 0.6
        1 2 3 |
    `);

    assert.equal(score.title, '测试曲');
    assert.equal(score.key, 'A');
    assert.equal(score.octave, 4);
    assert.equal(score.tempo, 66);
    assert.deepEqual(score.time, {beats: 3, unit: 4});
    assert.equal(score.velocity, 0.6);
    assert.equal(score.metaLabel, '1=A · 3/4 · ♩=66');
    assert.equal(score.totalBeats, 3);
    assert.equal(score.secondsPerBeat, 60 / 66);
});

test('音级、八度点、升降号换算成 MIDI', () => {
    const score = parse(`
        @key C
        @octave 4
        1 2 3 4 5 6 7 1' 1, 4# 7b
    `);

    assert.deepEqual(
        score.events.map((event) => event.midi),
        [60, 62, 64, 65, 67, 69, 71, 72, 48, 66, 70]
    );
});

test('1=A 时主音是 A4，低音 6 落在 F#4', () => {
    const score = parse(`
        @key A
        @octave 4
        1 6, 6 1'
    `);

    assert.deepEqual(
        score.events.map((event) => event.midi),
        [69, 66, 78, 81]
    );
});

test('减时线、附点、延长记号与休止符的时值', () => {
    const score = parse(`
        @key C
        @octave 4
        1 2_ 3__ 4. 0 - |
    `);

    assert.deepEqual(notes(score), [
        {midi: 60, start: 0, duration: 1},
        {midi: 62, start: 1, duration: 0.5},
        {midi: 64, start: 1.5, duration: 0.25},
        {midi: 65, start: 1.75, duration: 1.5},
        {midi: null, start: 3.25, duration: 2},
    ]);
    assert.equal(score.totalBeats, 5.25);
});

test('附点与减时线顺序可以互换：1._ 等价于 1_.', () => {
    const a = parse('@key C\n@octave 4\n1._ 2_.');
    const b = parse('@key C\n@octave 4\n1_. 2._');

    assert.deepEqual(notes(a), notes(b));
    assert.equal(a.events[0].duration, 0.75);
});

test('连音线把同音高的两个音合并成一个长音', () => {
    const score = parse(`
        @key C
        @octave 4
        1~ 1_ 2
    `);

    assert.deepEqual(notes(score), [
        {midi: 60, start: 0, duration: 1.5},
        {midi: 62, start: 1.5, duration: 1},
    ]);
});

test('连音线两端音高不同时只记录提示，不吞音', () => {
    const score = parse('@key C\n@octave 4\n1~ 2');

    assert.deepEqual(notes(score), [
        {midi: 60, start: 0, duration: 1},
        {midi: 62, start: 1, duration: 1},
    ]);
    assert.ok(score.warnings.some((warning) => warning.includes('连音线')));
});

test('小节拍数不符会给出提示，但不影响解析', () => {
    const score = parse('@key C\n@octave 4\n1 2 3 | 1 2 3 4 |');

    assert.equal(score.bars.length, 2);
    assert.equal(score.bars[1].beats, 4);
    assert.equal(score.warnings.length, 1);
    assert.match(score.warnings[0], /第 1 小节共 3 拍/);
});

test('注释、空行与未知记号会被忽略或提示', () => {
    const score = parse(`
        // 这是注释
        @key C
        @octave 4

        1 2 // 行尾注释
        3 x 4
    `);

    assert.deepEqual(
        score.events.map((event) => event.midi),
        [60, 62, 64, 65]
    );
    assert.equal(score.warnings.length, 1);
    assert.match(score.warnings[0], /无法识别的记号：x/);
});

test('缺少音符的曲谱会抛错', () => {
    assert.throws(() => parse('@title 空曲谱\n@key C\n0'), ScoreParseError);
});

test('小节定位与当前发声的音', () => {
    const score = parse('@key C\n@octave 4\n1 2 3 4 | 5 6 7 1\' |');

    assert.equal(score.barIndexAt(0), 1);
    assert.equal(score.barIndexAt(3.9), 1);
    assert.equal(score.barIndexAt(4), 2);

    assert.deepEqual(score.activeMidisAt(0), [60]);
    assert.deepEqual(score.activeMidisAt(1), [62]);
    assert.deepEqual(score.activeMidisAt(4), [67]);
    assert.deepEqual(score.activeMidisAt(8), []);
});

test('青花瓷曲谱：28 小节全部满拍，音域在 88 键以内', () => {
    const text = readFileSync(new URL('../music/青花瓷.txt', import.meta.url), 'utf8');
    const score = parse(text);

    assert.equal(score.title, '青花瓷');
    assert.equal(score.key, 'A');
    assert.equal(score.tempo, 56);
    assert.equal(score.bars.length, 28);
    assert.equal(score.totalBeats, 112);
    assert.equal(score.durationLabel, '2:00');
    assert.deepEqual(score.warnings, []);

    for (const bar of score.bars) {
        assert.equal(bar.beats, 4, `第 ${bar.index} 小节不是 4 拍`);
    }

    for (const event of score.events) {
        if (event.midi === null) {
            continue;
        }
        assert.ok(
            event.midi >= PIANO_MIN_MIDI && event.midi <= PIANO_MAX_MIDI,
            `音高 ${event.midi} 超出 88 键范围`
        );
    }

    assert.deepEqual(score.activeMidisAt(0), []);
    assert.ok(score.activeMidisAt(2.5).length > 0);
});
