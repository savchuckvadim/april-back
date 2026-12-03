import { createHash } from 'crypto';
import {
    CALL_SPEAKER_LABELS_CONVERSATION_RULES,
    CALL_SPEAKER_LABELS_HINT_RULES,
    renderSpeakerLabelsHintBlock,
    type SpeakerLabelsHint,
} from '../contracts/call-speaker-labels-hint.contract';
import {
    buildSpeakerLabelsUserContent,
    CALL_SPEAKER_LABELS_PROMPT,
    CALL_SPEAKER_LABELS_PROMPT_VERSION,
    speakerLabelsPromptOf,
    type SpeakerLabelsRequest,
} from '../contracts/call-speaker-labels.contract';

/**
 * Задание разметки v2: задание v1 побайтно + общие правила по самому
 * разговору (всегда); подсказка — только имя менеджера, блоком входа и своими
 * правилами, и только когда имя есть. Сведений о клиенте в подсказке нет.
 */

const sha = (text: string): string =>
    createHash('sha256').update(text, 'utf8').digest('hex');

/** Задание v1 — прод 863c8eba, до правил по именам (снято с кода до правки). */
const TASK_V1_SHA =
    '9aa45daf520813710d1ac4dd8a9d3856e7afb06ec23aeb6a4ede7e8d22eb5a9c';

/**
 * Отпечатки v2. Не сходятся — задание поменялось: поднять
 * CALL_SPEAKER_LABELS_PROMPT_VERSION и снять отпечатки заново.
 */
const PROMPT_V2_SHA =
    '656d4366bf19523773567f6a7f3ae38ac36c2459ecae18dbcf505cc44798c2e1';
const HINT_RULES_V2_SHA =
    '5df85a373b06ce142cf7ec1bc7ce3a344cef98815a7429adf3cdbe5857dcae95';

const HINT: SpeakerLabelsHint = { managerName: 'Яна Петрова' };

/** Окно с контекстом до: видно место блока подсказки во входе. */
const request = (over: Partial<SpeakerLabelsRequest> = {}) => ({
    lines: Array.from({ length: 4 }, (_, index) => ({
        startSec: index * 5,
        text: `Фраза ${index}`,
    })),
    window: { contextFrom: 0, from: 1, to: 3, contextTo: 3 },
    assigned: ['manager' as const],
    ownOrgNames: ['Апрель'],
    ...over,
});

describe('задание разметки v2: правила по именам и подсказка «кто в разговоре»', () => {
    describe('подсказки нет (имя менеджера неизвестно)', () => {
        it('задание = задание v1 побайтно + общие правила по самому разговору', () => {
            const suffix = `\n\n${CALL_SPEAKER_LABELS_CONVERSATION_RULES}`;

            expect(CALL_SPEAKER_LABELS_PROMPT.endsWith(suffix)).toBe(true);
            expect(
                sha(CALL_SPEAKER_LABELS_PROMPT.slice(0, -suffix.length)),
            ).toBe(TASK_V1_SHA);
        });

        it.each([
            ['null', null],
            ['undefined', undefined],
            ['имени нет', { managerName: null }],
            ['имя пустое', { managerName: '  \n ' }],
        ])('%s — ни блока во входе, ни правил подсказки', (_title, hint) => {
            expect(speakerLabelsPromptOf(hint)).toBe(
                CALL_SPEAKER_LABELS_PROMPT,
            );
            expect(renderSpeakerLabelsHintBlock(hint)).toBeNull();
            expect(buildSpeakerLabelsUserContent(request({ hint }))).toBe(
                buildSpeakerLabelsUserContent(request()),
            );
        });

        it('правила про представление и обращение остаются, про подсказку — нет', () => {
            const prompt = speakerLabelsPromptOf(null);

            expect(prompt).toContain(
                'кто представился («меня зовут …», «это … из компании …»), тот и носит',
            );
            expect(prompt).toContain(
                'обращение по имени указывает на собеседника, а не на говорящего',
            );
            expect(prompt).toContain('«я поняла»');
            expect(prompt).toContain(
                'не меняй подпись внутри связного\n  высказывания без признаков смены говорящего',
            );
            expect(prompt).not.toContain('КТО В РАЗГОВОРЕ');
            expect(prompt).not.toContain('ПОДСКАЗКА, А НЕ ИСТИНА');
        });

        it('вход без подсказки — как в v1: наша компания, контекст до, строки', () => {
            expect(buildSpeakerLabelsUserContent(request())).toBe(
                [
                    'Наша компания (компания менеджера): «Апрель».',
                    '',
                    'КОНТЕКСТ ДО (уже размечено):',
                    '0 | [00:00] | manager | Фраза 0',
                    '',
                    'РАЗМЕТЬ СТРОКИ 1–2:',
                    '1 | [00:05] | Фраза 1',
                    '2 | [00:10] | Фраза 2',
                ].join('\n'),
            );
        });
    });

    describe('подсказка — имя менеджера', () => {
        it('задание = задание без подсказки + правила подсказки с оговоркой «не истина»', () => {
            const prompt = speakerLabelsPromptOf(HINT);

            expect(prompt).toBe(
                `${CALL_SPEAKER_LABELS_PROMPT}\n\n${CALL_SPEAKER_LABELS_HINT_RULES}`,
            );
            expect(prompt).toContain('ПОДСКАЗКА, А НЕ ИСТИНА');
            expect(prompt).toContain(
                'с номера одного сотрудника может говорить\n  другой сотрудник',
            );
            expect(prompt).toContain(
                'расходится с тем, как менеджер\n  представился в разговоре, — верь разговору',
            );
            // Имя — только во входе, в задании его нет.
            expect(prompt).not.toContain('Петрова');
        });

        it('блок входа — после нашей компании, до контекста; только строка менеджера', () => {
            expect(buildSpeakerLabelsUserContent(request({ hint: HINT }))).toBe(
                [
                    'Наша компания (компания менеджера): «Апрель».',
                    '',
                    'КТО В РАЗГОВОРЕ (по данным CRM, подсказка):',
                    '- менеджер: Яна Петрова',
                    '',
                    'КОНТЕКСТ ДО (уже размечено):',
                    '0 | [00:00] | manager | Фраза 0',
                    '',
                    'РАЗМЕТЬ СТРОКИ 1–2:',
                    '1 | [00:05] | Фраза 1',
                    '2 | [00:10] | Фраза 2',
                ].join('\n'),
            );
        });

        it('имя — одной строкой, длинное обрезается', () => {
            expect(
                renderSpeakerLabelsHintBlock({
                    managerName: ' Яна\n  Петрова ',
                }),
            ).toBe(
                'КТО В РАЗГОВОРЕ (по данным CRM, подсказка):\n- менеджер: Яна Петрова',
            );
            const long = renderSpeakerLabelsHintBlock({
                managerName: 'я'.repeat(200),
            });
            expect(long).toBe(
                `КТО В РАЗГОВОРЕ (по данным CRM, подсказка):\n- менеджер: ${'я'.repeat(120)}…`,
            );
        });
    });

    describe('версия и отпечатки', () => {
        it('версия задания — v2; отпечатки задания и правил подсказки — v2', () => {
            expect(CALL_SPEAKER_LABELS_PROMPT_VERSION).toBe(
                'speaker-labels-v2',
            );
            expect(sha(CALL_SPEAKER_LABELS_PROMPT)).toBe(PROMPT_V2_SHA);
            expect(sha(CALL_SPEAKER_LABELS_HINT_RULES)).toBe(HINT_RULES_V2_SHA);
        });
    });
});
