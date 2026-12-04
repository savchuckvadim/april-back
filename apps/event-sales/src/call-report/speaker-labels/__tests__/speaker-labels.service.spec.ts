import { Logger } from '@nestjs/common';
import {
    fakeGateway,
    permanentError,
    type ModelHandler,
} from '../../conversation/__tests__/conversation-model.fixture';
import type { TranscriptionPipelineView } from '@lib/call-lib';
import type {
    SpeakerLabelsMode,
    SpeakerLabelsSettings,
} from '../speaker-labels-row.util';
import { SpeakerLabelsService } from '../speaker-labels.service';
import {
    alternatingLabels,
    DOMAIN,
    expectedLabel,
    labelledSegments,
    READ_AT,
    rowWith,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * SpeakerLabelsService.prepareRow: какую строку видит модель в прогоне по
 * режиму и настройкам портала (их передаёт вызывающий), когда зовётся модель и когда подписи пишутся
 * в базу — и что любой сбой не роняет разбор.
 */

interface SettingsOptions {
    enabled?: boolean;
    ownOrgNames?: string[];
    deepAnalysisModel?: string | null;
}

function makeService(
    handler: ModelHandler = alternatingLabels,
    settingsOptions: SettingsOptions = {},
) {
    const settings: SpeakerLabelsSettings = {
        speakerLabelsEnabled: settingsOptions.enabled ?? true,
        ownOrgNames: settingsOptions.ownOrgNames ?? [],
        deepAnalysisModel:
            settingsOptions.deepAnalysisModel === undefined
                ? 'bitrix/deep'
                : settingsOptions.deepAnalysisModel,
    };
    const model = fakeGateway(handler);
    const store = { saveSegments: jest.fn().mockResolvedValue(true) };
    const real = new SpeakerLabelsService(
        model.gateway as never,
        store as never,
    );
    // Как его зовут пути разбора: с настройками, уже прочитанными на прогон.
    const service = {
        prepareRow: (
            row: TranscriptionPipelineView,
            domain: string,
            mode: SpeakerLabelsMode,
        ) => real.prepareRow(row, domain, mode, settings),
    };

    return { service, real, store, ...model };
}

const speakersOf = (row: { segments: { speaker: string }[] | null }) =>
    row.segments?.map(segment => segment.speaker);

describe('SpeakerLabelsService.prepareRow', () => {
    let warn: jest.SpyInstance;
    let log: jest.SpyInstance;

    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('журнал разметки: сколько фраз и сегментов осталось без подписи (R3d)', async () => {
        const { service } = makeService(() => ({
            labels: [
                { i: 0, s: 'manager' },
                { i: 1, s: 'unknown' },
                { i: 2, s: 'client' },
            ],
        }));

        await service.prepareRow(
            rowWith(unlabelledSegments(3)),
            DOMAIN,
            'persist',
        );

        expect(log).toHaveBeenCalledWith(
            expect.stringContaining(
                'фраз 3 (без подписи 1), сегментов: менеджер 1, клиент 1, не определено 1 из 3, запросов 1 из 2, окон 1, срок 120 с',
            ),
        );
    });

    describe('настройка выключена (S6): без подписей, даже если они сохранены', () => {
        it('сохранённые подписи снимаются для прогона; ни модели, ни записи', async () => {
            const { service, calls, store } = makeService(alternatingLabels, {
                enabled: false,
            });
            const row = rowWith(labelledSegments(3));

            const prepared = await service.prepareRow(row, DOMAIN, 'persist');

            expect(speakersOf(prepared.row)).toEqual([
                'unknown',
                'unknown',
                'unknown',
            ]);
            expect(prepared.completions).toEqual([]);
            expect(calls).toHaveLength(0);
            expect(store.saveSegments).not.toHaveBeenCalled();
            // В базе подписи остаются: строка не изменена.
            expect(row.segments?.[0].speaker).toBe('manager');
        });

        it('подписей нет — та же строка, всё как раньше', async () => {
            const { service, calls } = makeService(alternatingLabels, {
                enabled: false,
            });
            const row = rowWith(unlabelledSegments(3));

            const prepared = await service.prepareRow(row, DOMAIN, 'persist');

            expect(prepared.row).toBe(row);
            expect(calls).toHaveLength(0);
        });

        it('настройки не переданы — как выключенная (сам сервис их не читает)', async () => {
            const { real, calls } = makeService();
            const row = rowWith(labelledSegments(2));

            const prepared = await real.prepareRow(row, DOMAIN, 'persist');

            expect(speakersOf(prepared.row)).toEqual(['unknown', 'unknown']);
            expect(calls).toHaveLength(0);
        });
    });

    describe('режимы без модели', () => {
        it('none — без подписей и при включённой настройке', async () => {
            const { service, calls } = makeService();
            const row = rowWith(labelledSegments(2));

            const prepared = await service.prepareRow(row, DOMAIN, 'none');

            expect(speakersOf(prepared.row)).toEqual(['unknown', 'unknown']);
            expect(calls).toHaveLength(0);
        });

        it('stored — сохранённые подписи как есть, без них — без подписей; модель не зовётся', async () => {
            const { service, calls } = makeService();
            const labelled = rowWith(labelledSegments(2));
            const unlabelled = rowWith(unlabelledSegments(2));

            expect(
                (await service.prepareRow(labelled, DOMAIN, 'stored')).row,
            ).toBe(labelled);
            expect(
                (await service.prepareRow(unlabelled, DOMAIN, 'stored')).row,
            ).toBe(unlabelled);
            expect(calls).toHaveLength(0);
        });

        it('подписи уже есть или сегментов нет — повторно не размечает', async () => {
            const { service, calls, store } = makeService();
            const labelled = rowWith(labelledSegments(2));
            const empty = rowWith(null);

            expect(
                (await service.prepareRow(labelled, DOMAIN, 'persist')).row,
            ).toBe(labelled);
            expect(
                (await service.prepareRow(empty, DOMAIN, 'memory')).row,
            ).toBe(empty);
            expect(calls).toHaveLength(0);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });
    });

    describe('разметка', () => {
        it('persist — подписи в строку (с моментом чтения) и в возвращённую строку, расход отдаётся', async () => {
            const { service, store, calls } = makeService(alternatingLabels, {
                ownOrgNames: ['Альфа-центр'],
            });
            const row = rowWith(unlabelledSegments(4));

            const prepared = await service.prepareRow(row, DOMAIN, 'persist');

            const expected = labelledSegments(4);
            expect(prepared.row).toEqual({ ...row, segments: expected });
            expect(prepared.completions).toHaveLength(1);
            expect(store.saveSegments).toHaveBeenCalledWith(
                '42',
                expected,
                READ_AT,
            );
            expect(calls[0]).toMatchObject({
                schemaName: 'call_speaker_labels',
                domain: DOMAIN,
                options: { model: 'bitrix/deep', deferExhaustedAlert: true },
            });
            expect(calls[0].user).toContain('«Альфа-центр»');
            expect(row.segments?.[0].speaker).toBe('unknown');
        });

        it('memory (проверки из админки, S7) — подписи только в прогоне, в базу ничего', async () => {
            const { service, store } = makeService();

            const prepared = await service.prepareRow(
                rowWith(unlabelledSegments(2)),
                DOMAIN,
                'memory',
            );

            expect(speakersOf(prepared.row)).toEqual([
                expectedLabel(0),
                expectedLabel(1),
            ]);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });

        it('строку переписали, пока шла разметка (S5) — подписи не сохранены и не используются', async () => {
            const { service, store } = makeService();
            store.saveSegments.mockResolvedValue(false);
            const row = rowWith(unlabelledSegments(2));

            const prepared = await service.prepareRow(row, DOMAIN, 'persist');

            expect(prepared.row).toBe(row);
            expect(prepared.completions).toHaveLength(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('строку переписали'),
            );
        });

        it('запись в базу упала — строка как была', async () => {
            const { service, store } = makeService();
            store.saveSegments.mockRejectedValue(new Error('база недоступна'));
            const row = rowWith(unlabelledSegments(2));

            const prepared = await service.prepareRow(row, DOMAIN, 'persist');

            expect(prepared.row).toBe(row);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('база недоступна'),
            );
        });

        it('проход не удался — строка как была, ничего не записано, причина в журнале', async () => {
            const { service, store } = makeService(() => {
                throw permanentError();
            });
            const row = rowWith(unlabelledSegments(2));

            const prepared = await service.prepareRow(row, DOMAIN, 'persist');

            expect(prepared.row).toBe(row);
            expect(store.saveSegments).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('Разметка говорящих'),
            );
        });

        it('модель не определила ни одной стороны — подписи не сохраняются', async () => {
            const { service, store } = makeService(() => ({
                labels: [
                    { i: 0, s: 'unknown' },
                    { i: 1, s: 'unknown' },
                ],
            }));
            const row = rowWith(unlabelledSegments(2));

            const prepared = await service.prepareRow(row, DOMAIN, 'persist');

            expect(prepared.row).toBe(row);
            expect(store.saveSegments).not.toHaveBeenCalled();
        });
    });
});
