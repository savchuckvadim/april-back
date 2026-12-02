import { Logger } from '@nestjs/common';
import {
    renderTranscriptWithTimecodes,
    withoutSpeakerLabels,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../../../agent-gate/dto/agent-analysis-request.dto';
import { prepareAgentAnalysis } from '../../../agent-gate/services/agent-analysis-prepare.util';
import {
    completion,
    conversationRows,
    makeResolution,
} from '../../conversation/__tests__/conversation-analysis.fixture';
import type { ConversationResolution } from '../../conversation/conversation-source.types';
import { applySpeakerLabels } from '../speaker-labels-apply.util';
import {
    deepAnalysisInputOf,
    type DeepAnalysisCall,
} from '../speaker-labels-deep-input';
import {
    DOMAIN,
    LABELS_OFF,
    LABELS_ON,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * Вход глубокого разбора: подписи ставятся по режиму persist, модель видит
 * размеченную расшифровку, а приём получает ровно эти сегменты — по ним
 * метка разметки. Разметка выключена (R4) — как до неё: без модели, без
 * чтений, приём читает строку сам. У разговора подписи «всё или ничего» (R2).
 */

const logger = (): Logger => {
    const instance = new Logger('test');
    jest.spyOn(instance, 'warn').mockImplementation();
    jest.spyOn(instance, 'log').mockImplementation();

    return instance;
};

/** Разметка-двойник: подписывает «менеджер, клиент» строкам, кроме `failIds`. */
function fakeLabeller(failIds: readonly string[] = []) {
    return {
        prepareRow: jest.fn((row: TranscriptionPipelineView) =>
            Promise.resolve({
                row: failIds.includes(row.id)
                    ? row
                    : {
                          ...row,
                          segments: applySpeakerLabels(row.segments ?? [], [
                              'manager',
                              'client',
                          ]),
                      },
                completions: [completion(50)],
            }),
        ),
    };
}

const REQUIRED = {
    callType: 'cold',
    summary: 'Итог',
    needsFound: false,
    presentationDone: false,
} as AgentCallAnalysisDto;

/** Метка разметки у разбора, подготовленного по сегментам `segments`. */
const markOf = (segments: TranscriptionPipelineView['segments']): unknown =>
    prepareAgentAnalysis('42', 'test', REQUIRED, 60, logger(), segments).extra
        ?.speakerLabels;

const call = (over: Partial<DeepAnalysisCall> = {}): DeepAnalysisCall => ({
    row: rowWith(unlabelledSegments(2)),
    conversation: null,
    domain: DOMAIN,
    settings: LABELS_ON,
    ...over,
});

/** Хранилище записей разговора по номеру. */
const storeOf = (rows: readonly TranscriptionPipelineView[]) => ({
    findPipelineById: jest.fn((id: string) =>
        Promise.resolve(rows.find(item => item.id === id)),
    ),
});

describe('deepAnalysisInputOf', () => {
    afterEach(() => jest.restoreAllMocks());

    it('разметка не подключена — всё как раньше: та же расшифровка, приём перечитает строку', async () => {
        const row = rowWith(unlabelledSegments(2));

        const input = await deepAnalysisInputOf(
            undefined,
            { findPipelineById: jest.fn() },
            logger(),
            call({ row }),
        );

        expect(input).toEqual({
            conversation: null,
            transcript: renderTranscriptWithTimecodes(row.segments ?? []),
            evidence: null,
            completions: [],
        });
    });

    it('одиночная запись: persist, модель и приём видят одни и те же сегменты, расход отдаётся', async () => {
        const row = rowWith(unlabelledSegments(2));
        const labeller = fakeLabeller();

        const input = await deepAnalysisInputOf(
            labeller,
            { findPipelineById: jest.fn() },
            logger(),
            call({ row }),
        );

        expect(labeller.prepareRow).toHaveBeenCalledWith(
            row,
            DOMAIN,
            'persist',
            LABELS_ON,
        );
        expect(input.transcript).toContain('Менеджер: Фраза 0');
        expect(input.evidence).toEqual({
            segments: labelledSegments(2),
            durationSec: 60,
        });
        expect(input.completions).toHaveLength(1);
        expect(markOf(input.evidence?.segments ?? null)).toBe(true);
    });

    describe('настройка выключена (R4): без модели, чтений и лишних аргументов приёма', () => {
        it('подписей нет — та же расшифровка, evidence null (приём читает строку сам)', async () => {
            const labeller = fakeLabeller();
            const row = rowWith(unlabelledSegments(2));

            const input = await deepAnalysisInputOf(
                labeller,
                { findPipelineById: jest.fn() },
                logger(),
                call({ row, settings: LABELS_OFF }),
            );

            expect(input).toEqual({
                conversation: null,
                transcript: renderTranscriptWithTimecodes(row.segments ?? []),
                evidence: null,
                completions: [],
            });
            expect(labeller.prepareRow).not.toHaveBeenCalled();
        });

        it('подписи сохранены — снимаются на месте; приёму — снятые сегменты, метки нет', async () => {
            const labeller = fakeLabeller();
            const row = rowWith(labelledSegments(2));

            const input = await deepAnalysisInputOf(
                labeller,
                { findPipelineById: jest.fn() },
                logger(),
                call({ row, settings: LABELS_OFF }),
            );

            expect(input.transcript).not.toMatch(/Менеджер|Клиент/);
            expect(input.evidence?.segments).toEqual(unlabelledSegments(2));
            expect(markOf(input.evidence?.segments ?? null)).toBeUndefined();
            expect(labeller.prepareRow).not.toHaveBeenCalled();
        });

        it('разговор — без перечитывания записей, как собрал первичный разбор', async () => {
            const rows = conversationRows(2).map(withoutSpeakerLabels);
            const resolution = makeResolution(rows);
            const store = storeOf(rows);
            const labeller = fakeLabeller();

            const input = await deepAnalysisInputOf(
                labeller,
                store as never,
                logger(),
                call({
                    row: rows[1],
                    conversation: resolution,
                    settings: LABELS_OFF,
                }),
            );

            expect(input.conversation).toBe(resolution);
            expect(store.findPipelineById).not.toHaveBeenCalled();
            expect(labeller.prepareRow).not.toHaveBeenCalled();
        });
    });

    describe('разговор из нескольких записей', () => {
        const plainRows = () => conversationRows(2).map(withoutSpeakerLabels);

        it('записи перечитываются, размечаются по одной и склеиваются заново; расход — к проверкам разговора', async () => {
            const rows = plainRows();
            const resolution = makeResolution(rows, {
                completions: [completion(100)],
            });
            const store = storeOf(rows);
            const labeller = fakeLabeller();

            const input = await deepAnalysisInputOf(
                labeller,
                store as never,
                logger(),
                call({ row: rows[1], conversation: resolution }),
            );

            expect(store.findPipelineById.mock.calls).toEqual([['1'], ['2']]);
            expect(labeller.prepareRow).toHaveBeenCalledTimes(2);
            expect(input.transcript).toContain('Менеджер: Запись №1 говорит.');
            expect(input.transcript).toContain('Клиент: Слушаю вас');
            expect(input.conversation?.mainId).toBe(resolution.mainId);
            expect(input.conversation?.completions).toHaveLength(3);
            expect(input.evidence).toBeNull();
        });

        it('одна запись не разметилась, другая разметилась (R2) — разговор без подписей у всех, расход учтён, метки нет', async () => {
            const rows = plainRows();
            const resolution = makeResolution(rows);
            const labeller = fakeLabeller(['1']);

            const input = await deepAnalysisInputOf(
                labeller,
                storeOf(rows) as never,
                logger(),
                call({ row: rows[1], conversation: resolution }),
            );

            const prepared = input.conversation as ConversationResolution;
            expect(input.transcript).not.toMatch(/Менеджер|Клиент/);
            expect(prepared.source).toBe(resolution.source);
            expect(prepared.completions).toHaveLength(2);
            expect(markOf(prepared.source.segments)).toBeUndefined();
        });

        it('подписей не появилось — прежний разговор (тот же объект)', async () => {
            const rows = plainRows();
            const resolution = makeResolution(rows);
            const labeller = {
                prepareRow: jest.fn((row: TranscriptionPipelineView) =>
                    Promise.resolve({ row, completions: [] }),
                ),
            };

            const input = await deepAnalysisInputOf(
                labeller,
                storeOf(rows) as never,
                logger(),
                call({ row: rows[1], conversation: resolution }),
            );

            expect(input.conversation).toBe(resolution);
            expect(input.transcript).toBe(resolution.source.transcript);
        });

        it('запись не перечиталась — прежний разговор, разбор не падает', async () => {
            const rows = plainRows();
            const resolution = makeResolution(rows);

            const input = await deepAnalysisInputOf(
                fakeLabeller(),
                {
                    findPipelineById: jest
                        .fn()
                        .mockRejectedValue(new Error('нет записи')),
                },
                logger(),
                call({ row: rows[1], conversation: resolution }),
            );

            expect(input.conversation).toBe(resolution);
        });
    });
});
