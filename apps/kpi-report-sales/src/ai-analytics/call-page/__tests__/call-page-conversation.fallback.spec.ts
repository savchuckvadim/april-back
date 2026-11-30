import { Logger, NotFoundException } from '@nestjs/common';
import { CALL_PAGE_MESSAGES } from '../call-page.const';
import {
    EARLY_ID,
    earlyRow,
    MAIN_ID,
    rowOf,
} from './call-page-conversation.fixture';
import {
    build,
    earlyLink,
    mainLink,
} from './call-page-conversation.page.fixture';

describe('CallPageUseCase: разговор не собрался', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    it('ранняя запись: главная без разбора — 404 «разбора нет», как раньше', async () => {
        const { useCase } = build({ ...earlyLink(), ais: { [MAIN_ID]: [] } });

        await expect(useCase.load('token')).rejects.toThrow(
            new NotFoundException(CALL_PAGE_MESSAGES.noAnalysis),
        );
    });

    it('ранняя запись: главная другого портала или не найдена — 404 «разбора нет»', async () => {
        const foreign = build({
            ...earlyLink(),
            rows: {
                [EARLY_ID]: earlyRow(),
                [MAIN_ID]: rowOf({ domain: 'other.bitrix24.ru' }),
            },
        });
        const missing = build({
            ...earlyLink(),
            rows: { [EARLY_ID]: earlyRow() },
        });

        await expect(foreign.useCase.load('token')).rejects.toThrow(
            CALL_PAGE_MESSAGES.noAnalysis,
        );
        await expect(missing.useCase.load('token')).rejects.toThrow(
            CALL_PAGE_MESSAGES.noAnalysis,
        );
    });

    it.each([
        ['пропала', { [MAIN_ID]: rowOf() }],
        [
            'не готова',
            {
                [MAIN_ID]: rowOf(),
                [EARLY_ID]: earlyRow({ status: 'processing' }),
            },
        ],
    ])(
        'запись разговора %s: страница по одной главной записи, без падения',
        async (_title, rows) => {
            const { useCase } = build({ ...mainLink(), rows });

            const page = await useCase.load('token');
            const json = JSON.stringify(page);

            expect(page.summary).toBe('Разговор из двух записей.');
            expect(page.call.durationSec).toBe(60);
            expect(page.call.startedAt).toBe('2026-11-12T09:44:00.000Z');
            expect(page.transcript).toHaveLength(2);
            expect(json).not.toContain('conversation');
            expect(json).not.toContain('recordStartSec');
            expect(warn).toHaveBeenCalledTimes(1);
        },
    );

    it('у записи нет сегментов: расшифровка без времени и без номеров записей', async () => {
        const { useCase } = build({
            ...mainLink({}),
            rows: {
                [EARLY_ID]: earlyRow({ segments: null }),
                [MAIN_ID]: rowOf(),
            },
        });

        const page = await useCase.load('token');

        expect(page.transcriptTimed).toBe(false);
        expect(page.transcript.length).toBeGreaterThan(0);
        expect(page.transcript.some(s => s.record !== undefined)).toBe(false);
        expect(page.call.conversation?.records).toHaveLength(2);
        expect(page.call.durationSec).toBe(160);
    });
});
