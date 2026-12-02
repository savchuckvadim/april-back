import { Logger } from '@nestjs/common';
import {
    hasSpeakerLabels,
    type ConversationBlock,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { applySpeakerLabels } from '../../speaker-labels/speaker-labels-apply.util';
import { withoutSpeakerLabels } from '../../speaker-labels/speaker-labels-row.util';
import { ConversationRowReader } from '../conversation-row-reader';
import { restoreConversation } from '../conversation-restore.util';
import { ConversationSourceService } from '../conversation-source.service';
import { alwaysYes, fakeGateway } from './conversation-model.fixture';
import {
    DOMAIN,
    MODE_ON,
    chainRows,
    fakeStore,
    segmentsOf,
} from './conversation-source.fixture';

/**
 * Подписи говорящих у записей разговора. Первичный разбор (склейка,
 * проверка «это продолжение?», классификация) идёт по записям без подписей,
 * даже если они сохранены. Повторные разборы размечают записи состава только
 * после проверки пригодности (prepareRow), дописывание карточек без модели
 * берёт записи как в базе.
 */

/** Записи одного разговора с сохранёнными подписями (менеджер, клиент). */
const labelledRows = (count: number): TranscriptionPipelineView[] =>
    chainRows(count).map(row => ({
        ...row,
        segments: segmentsOf(`Запись №${row.id} говорит.`),
    }));

/** Те же записи без подписей. */
const plainRows = (count: number): TranscriptionPipelineView[] =>
    labelledRows(count).map(withoutSpeakerLabels);

const blockOf = (...recordIds: number[]): ConversationBlock => ({
    records: recordIds.map((transcriptionId, index) => ({
        order: index + 1,
        transcriptionId,
        activityId: `act-${transcriptionId}`,
        offsetSec: 0,
        durationSec: 60,
        gapSec: index === 0 ? null : 60,
    })),
});

function makeService(rows: readonly TranscriptionPipelineView[]) {
    const store = fakeStore(rows);
    const model = fakeGateway(alwaysYes);
    const settings = {
        get: jest.fn(),
        getMany: jest.fn((keys: readonly string[]) =>
            Promise.resolve(
                Object.fromEntries(
                    keys.map(key => [
                        key,
                        (MODE_ON as Record<string, string>)[key] ?? null,
                    ]),
                ),
            ),
        ),
    };
    const service = new ConversationSourceService(
        store.store as never,
        model.gateway as never,
        { get: jest.fn() } as never,
        settings,
    );

    return { service, model, ...store };
}

/** Подготовка-двойник: подписывает «менеджер, клиент» каждой записи. */
const labelPrepare = () =>
    jest.fn((row: TranscriptionPipelineView) =>
        Promise.resolve({
            ...row,
            segments: applySpeakerLabels(row.segments ?? [], [
                'manager',
                'client',
            ]),
        }),
    );

describe('подписи говорящих у записей разговора', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('первичный разбор — без подписей, даже сохранённых', () => {
        it('resolve: проверка «продолжение?» и склейка — без подписей', async () => {
            const { service, model } = makeService(labelledRows(2));

            const resolution = await service.resolve(DOMAIN, 2);

            expect(resolution).not.toBeNull();
            expect(resolution?.source.transcript).not.toMatch(
                /Менеджер|Клиент/,
            );
            expect(
                resolution?.rows.every(row => !hasSpeakerLabels(row.segments)),
            ).toBe(true);
            expect(model.calls[0].user).not.toMatch(/Менеджер|Клиент/);
        });

        it('resolveKnown: склейка без подписей', async () => {
            const { service } = makeService(labelledRows(2));

            const resolution = await service.resolveKnown(DOMAIN, [1, 2]);

            expect(resolution?.source.transcript).not.toMatch(
                /Менеджер|Клиент/,
            );
        });
    });

    describe('restore — повторные разборы', () => {
        it('prepareRow — прочие записи готовятся до склейки, строка вызывающего (уже готовая) — нет', async () => {
            const rows = plainRows(2);
            const { service } = makeService(rows);
            const prepareRow = labelPrepare();
            // Вызывающий готовит главную запись сам (как повторный разбор).
            const main = await labelPrepare()(rows[1]);

            const source = await service.restore(main, blockOf(1, 2), {
                prepareRow,
            });

            expect(prepareRow.mock.calls.map(([row]) => row.id)).toEqual(['1']);
            expect(source.conversation).not.toBeNull();
            expect(source.transcript).toContain('Менеджер: Запись №1 говорит.');
            expect(source.transcript).toContain('Менеджер: Запись №2 говорит.');
        });

        it('запись состава непригодна — разметка не зовётся, разбор по одной записи', async () => {
            const rows = plainRows(2);
            rows[0] = { ...rows[0], text: '', segments: null };
            const { service } = makeService(rows);
            const prepareRow = labelPrepare();

            const source = await service.restore(rows[1], blockOf(1, 2), {
                prepareRow,
            });

            expect(prepareRow).not.toHaveBeenCalled();
            expect(source.conversation).toBeNull();
        });

        it('без параметров (дописывание карточек без модели) — записи как в базе', async () => {
            const rows = labelledRows(2);
            const { service } = makeService(rows);

            const source = await service.restore(rows[1], blockOf(1, 2));

            expect(hasSpeakerLabels(source.segments)).toBe(true);
        });

        it('одна запись не разметилась, главная размечена (R2) — склейка без подписей у всех записей', async () => {
            const rows = plainRows(2);
            const { service } = makeService(rows);
            const main: TranscriptionPipelineView = {
                ...rows[1],
                segments: applySpeakerLabels(rows[1].segments ?? [], [
                    'manager',
                    'client',
                ]),
            };
            const prepareRow = jest.fn((row: TranscriptionPipelineView) =>
                Promise.resolve(row),
            );

            const source = await service.restore(main, blockOf(1, 2), {
                prepareRow,
            });

            expect(prepareRow).toHaveBeenCalledTimes(1);
            expect(source.conversation).not.toBeNull();
            expect(hasSpeakerLabels(source.segments)).toBe(false);
            expect(source.transcript).not.toMatch(/Менеджер|Клиент/);
        });
    });

    describe('restoreConversation', () => {
        const userResult = { conversation: blockOf(1, 2) };

        it('без параметров — восстановление зовётся как раньше, двумя аргументами', async () => {
            const rows = plainRows(2);
            const restorer = {
                restore: jest.fn().mockResolvedValue({ conversation: null }),
            };

            await restoreConversation(restorer, rows[1], userResult);

            expect(restorer.restore.mock.calls[0]).toHaveLength(2);
        });

        it('с параметрами — они доходят до восстановления', async () => {
            const rows = plainRows(2);
            const restorer = {
                restore: jest.fn().mockResolvedValue({ conversation: null }),
            };
            const prepareRow = labelPrepare();

            await restoreConversation(restorer, rows[1], userResult, {
                prepareRow,
            });

            expect(restorer.restore).toHaveBeenCalledWith(
                rows[1],
                userResult.conversation,
                { prepareRow },
            );
        });
    });

    describe('ConversationRowReader', () => {
        it('без вида — строка как в базе; с видом — через него', async () => {
            const rows = labelledRows(1);

            await expect(
                new ConversationRowReader(fakeStore(rows).store).read(1),
            ).resolves.toBe(rows[0]);
            const plain = await new ConversationRowReader(
                fakeStore(rows).store,
                withoutSpeakerLabels,
            ).read(1);
            expect(hasSpeakerLabels(plain?.segments)).toBe(false);
        });

        it('запись не нашлась — null', async () => {
            await expect(
                new ConversationRowReader(
                    fakeStore([]).store,
                    withoutSpeakerLabels,
                ).read(7),
            ).resolves.toBeNull();
        });
    });
});
