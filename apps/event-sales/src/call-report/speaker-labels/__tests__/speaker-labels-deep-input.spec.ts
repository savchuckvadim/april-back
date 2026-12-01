import { Logger } from '@nestjs/common';
import {
    renderTranscriptWithTimecodes,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../../../agent-gate/dto/agent-analysis-request.dto';
import { prepareAgentAnalysis } from '../../../agent-gate/services/agent-analysis-prepare.util';
import {
    completion,
    conversationRows,
    makeResolution,
} from '../../conversation/__tests__/conversation-analysis.fixture';
import { fakeGateway } from '../../conversation/__tests__/conversation-model.fixture';
import { applySpeakerLabels } from '../speaker-labels-apply.util';
import { deepAnalysisInputOf } from '../speaker-labels-deep-input';
import { withoutSpeakerLabels } from '../speaker-labels-row.util';
import { SpeakerLabelsService } from '../speaker-labels.service';
import {
    alternatingLabels,
    DOMAIN,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * Вход глубокого разбора: подписи ставятся по режиму persist, модель видит
 * размеченную (или, при выключенной настройке, очищенную) расшифровку, а
 * приём получает ровно эти сегменты — по ним метка разметки. У разговора
 * записи перечитываются, размечаются и склеиваются заново.
 */

const logger = (): Logger => {
    const instance = new Logger('test');
    jest.spyOn(instance, 'warn').mockImplementation();
    jest.spyOn(instance, 'log').mockImplementation();

    return instance;
};

/** Разметка-двойник: каждой строке подписывает «менеджер, клиент», с расходом. */
function fakeLabeller() {
    return {
        prepareRow: jest.fn((row: TranscriptionPipelineView) =>
            Promise.resolve({
                row: {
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

describe('deepAnalysisInputOf', () => {
    afterEach(() => jest.restoreAllMocks());

    it('разметка не подключена — всё как раньше: та же расшифровка, приём перечитает строку', async () => {
        const row = rowWith(unlabelledSegments(2));

        const input = await deepAnalysisInputOf(
            undefined,
            { findPipelineById: jest.fn() },
            logger(),
            row,
            null,
            DOMAIN,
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
            row,
            null,
            DOMAIN,
        );

        expect(labeller.prepareRow).toHaveBeenCalledWith(
            row,
            DOMAIN,
            'persist',
        );
        expect(input.transcript).toContain('Менеджер: Фраза 0');
        expect(input.evidence).toEqual({
            segments: labelledSegments(2),
            durationSec: 60,
        });
        expect(input.completions).toHaveLength(1);
        // Метка разбора — по тем же сегментам, что видела модель.
        const prepared = prepareAgentAnalysis(
            row.id,
            'test',
            REQUIRED,
            input.evidence?.durationSec ?? null,
            logger(),
            input.evidence?.segments ?? null,
        );
        expect(prepared.extra).toEqual({ speakerLabels: true });
    });

    it('настройка выключена, подписи сохранены (S6): расшифровка без подписей, метки нет', async () => {
        const settings = {
            resolve: jest.fn().mockResolvedValue({
                speakerLabelsEnabled: false,
                ownOrgNames: [],
                deepAnalysisModel: null,
            }),
        };
        const model = fakeGateway(alternatingLabels);
        const service = new SpeakerLabelsService(
            settings as never,
            model.gateway as never,
            { saveSegments: jest.fn() } as never,
        );
        const row = rowWith(labelledSegments(2));

        const input = await deepAnalysisInputOf(
            service,
            { findPipelineById: jest.fn() },
            logger(),
            row,
            null,
            DOMAIN,
        );

        expect(input.transcript).not.toMatch(/Менеджер|Клиент/);
        expect(model.calls).toHaveLength(0);
        const prepared = prepareAgentAnalysis(
            row.id,
            'test',
            REQUIRED,
            60,
            logger(),
            input.evidence?.segments ?? null,
        );
        expect(prepared.extra).toBeUndefined();
    });

    describe('разговор из нескольких записей', () => {
        const plainRows = () => conversationRows(2).map(withoutSpeakerLabels);

        it('записи перечитываются, размечаются по одной и склеиваются заново; расход — к проверкам разговора', async () => {
            const rows = plainRows();
            const resolution = makeResolution(rows, {
                completions: [completion(100)],
            });
            const store = {
                findPipelineById: jest.fn((id: string) =>
                    Promise.resolve(rows.find(item => item.id === id)),
                ),
            };
            const labeller = fakeLabeller();

            const input = await deepAnalysisInputOf(
                labeller,
                store as never,
                logger(),
                rows[1],
                resolution,
                DOMAIN,
            );

            expect(store.findPipelineById.mock.calls).toEqual([['1'], ['2']]);
            expect(labeller.prepareRow).toHaveBeenCalledTimes(2);
            expect(input.transcript).toContain('Менеджер: Запись №1 говорит.');
            expect(input.transcript).toContain('Клиент: Слушаю вас');
            expect(input.conversation?.mainId).toBe(resolution.mainId);
            expect(input.conversation?.completions).toHaveLength(3);
            expect(input.evidence).toBeNull();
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
                {
                    findPipelineById: jest.fn((id: string) =>
                        Promise.resolve(rows.find(item => item.id === id)),
                    ),
                } as never,
                logger(),
                rows[1],
                resolution,
                DOMAIN,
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
                rows[1],
                resolution,
                DOMAIN,
            );

            expect(input.conversation).toBe(resolution);
        });
    });
});
