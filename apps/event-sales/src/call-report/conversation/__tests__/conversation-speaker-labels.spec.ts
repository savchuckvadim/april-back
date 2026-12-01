import { Logger } from '@nestjs/common';
import {
    hasSpeakerLabels,
    type ConversationBlock,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { applySpeakerLabels } from '../../speaker-labels/speaker-labels-apply.util';
import { unlabelledSegments } from '../../speaker-labels/__tests__/speaker-labels.fixture';
import { ConversationRowReader } from '../conversation-row-reader';
import { restoreConversation } from '../conversation-restore.util';
import { ConversationSourceService } from '../conversation-source.service';
import { alwaysYes, fakeGateway } from './conversation-model.fixture';
import {
    DOMAIN,
    MODE_ON,
    chainRows,
    fakeStore,
} from './conversation-source.fixture';

/**
 * Разметка говорящих у записей разговора: каждая запись размечается до
 * склейки — при первичном разборе и при повторных разборах по сохранённому
 * составу; дописывание карточек без модели (restore без параметров) записи
 * не размечает.
 */

/** Записи одного разговора с репликами без подписей. */
const rowsOf = (count: number): TranscriptionPipelineView[] =>
    chainRows(count).map(row => ({ ...row, segments: unlabelledSegments(2) }));

/** Разметка-двойник: каждой записи подписывает «менеджер, клиент». */
function fakeLabeller() {
    return {
        ensureSpeakerLabels: jest.fn((row: TranscriptionPipelineView) =>
            Promise.resolve({
                ...row,
                segments: applySpeakerLabels(row.segments ?? [], [
                    'manager',
                    'client',
                ]),
            }),
        ),
    };
}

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
    const labeller = fakeLabeller();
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
        undefined,
        labeller as never,
    );

    return { service, labeller, ...store };
}

/** Номера записей, которые разметка получила, по порядку вызовов. */
const labelledIds = (labeller: ReturnType<typeof fakeLabeller>): string[] =>
    labeller.ensureSpeakerLabels.mock.calls.map(([row]) => row.id);

describe('разметка говорящих у записей разговора', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('ConversationSourceService.restore', () => {
        it('labelSpeakers — прочие записи размечаются до склейки, главная (уже размеченная вызывающим) — нет', async () => {
            const rows = rowsOf(2);
            const { service, labeller } = makeService(rows);

            const source = await service.restore(rows[1], blockOf(1, 2), {
                labelSpeakers: true,
            });

            expect(labelledIds(labeller)).toEqual(['1']);
            expect(source.conversation).not.toBeNull();
            expect(source.transcript).toContain('Менеджер: Реплика 0');
            expect(source.segments?.[0].speaker).toBe('manager');
        });

        it('без параметров (дописывание карточек без модели) — записи не размечаются', async () => {
            const rows = rowsOf(2);
            const { service, labeller } = makeService(rows);

            const source = await service.restore(rows[1], blockOf(1, 2));

            expect(labeller.ensureSpeakerLabels).not.toHaveBeenCalled();
            expect(hasSpeakerLabels(source.segments)).toBe(false);
        });
    });

    it('resolveKnown — каждая запись состава размечается до склейки', async () => {
        const rows = rowsOf(2);
        const { service, labeller } = makeService(rows);

        const resolution = await service.resolveKnown(DOMAIN, [1, 2]);

        expect(labelledIds(labeller).sort()).toEqual(['1', '2']);
        expect(resolution?.source.segments?.[0].speaker).toBe('manager');
    });

    it('resolve — соседние записи размечаются, якорь (его размечает конвейер) повторно — нет', async () => {
        const rows = rowsOf(2);
        const { service, labeller } = makeService(rows);

        const resolution = await service.resolve(DOMAIN, 2);

        expect(resolution).not.toBeNull();
        expect(labelledIds(labeller)).toEqual(['1']);
        expect(resolution?.source.transcript).toContain('Менеджер: Реплика 0');
    });

    describe('restoreConversation', () => {
        const userResult = { conversation: blockOf(1, 2) };

        it('без параметров — восстановление зовётся как раньше, двумя аргументами', async () => {
            const rows = rowsOf(2);
            const restorer = {
                restore: jest.fn().mockResolvedValue({ conversation: null }),
            };

            await restoreConversation(restorer, rows[1], userResult);

            expect(restorer.restore.mock.calls[0]).toHaveLength(2);
        });

        it('с параметрами — они доходят до восстановления', async () => {
            const rows = rowsOf(2);
            const restorer = {
                restore: jest.fn().mockResolvedValue({ conversation: null }),
            };

            await restoreConversation(restorer, rows[1], userResult, {
                labelSpeakers: true,
            });

            expect(restorer.restore).toHaveBeenCalledWith(
                rows[1],
                userResult.conversation,
                { labelSpeakers: true },
            );
        });
    });

    describe('ConversationRowReader', () => {
        it('без разметки — читатель тот же, строки как в базе', async () => {
            const rows = rowsOf(1);
            const reader = new ConversationRowReader(fakeStore(rows).store);

            expect(reader.withSpeakerLabels(undefined)).toBe(reader);
            await expect(reader.read(1)).resolves.toBe(rows[0]);
        });

        it('запись не нашлась — null, разметка не зовётся', async () => {
            const labeller = fakeLabeller();
            const reader = new ConversationRowReader(
                fakeStore([]).store,
            ).withSpeakerLabels(labeller);

            await expect(reader.read(7)).resolves.toBeNull();
            expect(labeller.ensureSpeakerLabels).not.toHaveBeenCalled();
        });
    });
});
