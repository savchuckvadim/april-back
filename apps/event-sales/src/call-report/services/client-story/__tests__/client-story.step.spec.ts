import { Logger } from '@nestjs/common';
import { CALL_CLASSIFY_TYPE } from '@lib/call-lib';
import { SalesListReaderService } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import type { CallPassport } from '../../call-context-builder.service';
import { CallClientStoryStep } from '../client-story.step';
import type { CallFamilyHolder } from '../client-story.types';
import {
    CALL_AT,
    CASE_RECORDS,
    DONE_ACTION,
    listRecord,
    PORTAL_TZ,
    PRESENTATION_DONE,
} from './client-story.fixture';

const row = {
    id: '200',
    domain: 'garant.bitrix24.ru',
    entityType: 'deal',
    entityId: '300',
    callStartedAt: CALL_AT,
    userId: '17',
};

const passportOf = (): CallPassport => ({
    certainty: 'rich',
    entityType: 'deal',
    entityId: 300,
    stageId: null,
    categoryId: null,
    stageTitle: null,
    categoryTitle: null,
    dealCategoryCode: null,
    dealStageCode: null,
    callTypePrior: null,
    leadStatusId: null,
    leadStatusTitle: null,
    leadWorkKind: null,
    contactPosition: null,
    contactName: null,
    crmNotes: null,
    crmCompanyId: null,
    crmContactId: null,
    companyTitle: null,
    companyNotes: null,
    opHistory: [],
    ownOrgNames: [],
    direction: null,
    identity: [],
    history: [],
});

/** Связка случая: ХО-сделка 300 (владелец), основная 100. */
const FAMILY = { mainDealId: 100, xoDealId: 300 };

const makeStep = (options?: {
    family?: Record<string, number>;
    resolveError?: boolean;
    previous?: { id: string; callStartedAt: Date | null }[];
    records?: Record<string, unknown>[];
}) => {
    const warn = jest.fn();
    const deps = {
        warn,
        dealFamily: {
            resolve: options?.resolveError
                ? jest.fn().mockRejectedValue(new Error('portal down'))
                : jest.fn().mockResolvedValue(options?.family ?? FAMILY),
        },
        transcriptionStore: {
            findRecentByEntity: jest.fn(),
            findRecentByEntities: jest
                .fn()
                .mockResolvedValue(options?.previous ?? []),
        },
        aiService: {
            findByTranscriptionIds: jest
                .fn()
                .mockResolvedValue(options?.records ?? []),
        },
        logger: { warn } as unknown as Logger,
    };
    const step = new CallClientStoryStep(deps as never);
    return { step, deps };
};

/** Полная сборка шага: списки (в «try» сборщика) и история звонков. */
async function runStep(
    step: CallClientStoryStep,
    passport: CallPassport,
    holder: CallFamilyHolder = {},
): Promise<void> {
    await step.readLists(
        {} as never,
        { getTimezone: () => PORTAL_TZ } as never,
        row as never,
        passport,
        null,
        holder,
    );
    await step.fillHistory(row as never, passport);
}

const mockLists = (
    history: SalesListRecord[] | null,
    kpi: SalesListRecord[] | null = [],
) =>
    jest
        .spyOn(SalesListReaderService.prototype, 'tryRead')
        .mockImplementation(listCode =>
            Promise.resolve(listCode === 'sales_history' ? history : kpi),
        );

describe('CallClientStoryStep: контекст работы с клиентом в паспорте', () => {
    afterEach(() => jest.restoreAllMocks());

    it('случай 30.11: запись звонка, хронология, начало и «показа не было»; одно чтение списка', async () => {
        const read = mockLists(CASE_RECORDS);
        const { step, deps } = makeStep();
        const passport = passportOf();
        const holder: CallFamilyHolder = { value: FAMILY };

        await runStep(step, passport, holder);

        // Ответ раскладки этой сборки — повторно не спрашиваем.
        expect(deps.dealFamily.resolve).not.toHaveBeenCalled();
        expect(read).toHaveBeenCalledTimes(1);
        expect(read.mock.calls[0][1]).toEqual(
            expect.objectContaining({ crmRefs: ['D_300', 'D_100'] }),
        );
        expect(passport.callReport?.action).toBe('Состоялся');
        expect(passport.callReport?.nextPlan?.title).toBe('кп');
        expect(passport.story?.map(item => item.date)).toEqual([
            '29.11.2026',
            '27.11.2026',
        ]);
        expect(passport.origin?.eventType).toBe('Заявка с сайта');
        expect(passport.shownBefore).toEqual({ status: 'no' });
    });

    it('прошлые звонки — по всей связке; связки не спрашивали — один вызов раскладки', async () => {
        mockLists([]);
        const { step, deps } = makeStep({
            family: { mainDealId: 100, xoDealId: 300, presentationDealId: 400 },
            previous: [{ id: '150', callStartedAt: new Date(2026, 10, 28) }],
        });
        const passport = passportOf();

        await runStep(step, passport);

        expect(deps.dealFamily.resolve).toHaveBeenCalledTimes(1);
        expect(
            deps.transcriptionStore.findRecentByEntities,
        ).toHaveBeenCalledWith(
            'garant.bitrix24.ru',
            [
                { entityType: 'deal', entityId: '300' },
                { entityType: 'deal', entityId: '100' },
                { entityType: 'deal', entityId: '400' },
            ],
            '200',
            expect.any(Number),
        );
        expect(
            deps.transcriptionStore.findRecentByEntity,
        ).not.toHaveBeenCalled();
        expect(passport.history.map(item => item.transcriptionId)).toEqual([
            '150',
        ]);
    });

    it('показ был: проведённая презентация в хронологии', async () => {
        mockLists([
            listRecord({
                id: 'p',
                at: '28.11.2026 15:00:00',
                type: PRESENTATION_DONE,
                action: DONE_ACTION,
            }),
        ]);
        const { step } = makeStep();
        const passport = passportOf();
        await runStep(step, passport);
        expect(passport.shownBefore).toEqual({
            status: 'yes',
            date: '28.11.2026',
        });
    });

    it('показ был: прошлый звонок связки типа «Презентация» (позже текущего — не в счёт)', async () => {
        mockLists([]);
        const shownAt = new Date(2026, 10, 25, 12, 0);
        const { step } = makeStep({
            previous: [
                { id: '160', callStartedAt: new Date(2026, 11, 1) },
                { id: '150', callStartedAt: shownAt },
            ],
            records: [
                {
                    transcription_id: '160',
                    type: CALL_CLASSIFY_TYPE,
                    result: 'presentation',
                },
                {
                    transcription_id: '150',
                    type: CALL_CLASSIFY_TYPE,
                    result: 'presentation',
                },
            ],
        });
        const passport = passportOf();
        await runStep(step, passport);
        expect(passport.shownBefore).toEqual({
            status: 'yes',
            date: shownAt.toLocaleDateString('ru-RU'),
        });
    });

    it('неизвестно: «ОП История» не прочиталась — отчёт ищется в «ОП KPI» (второе чтение)', async () => {
        const read = mockLists(null, [CASE_RECORDS[2]]);
        const { step } = makeStep();
        const passport = passportOf();
        await runStep(step, passport);
        expect(read).toHaveBeenCalledTimes(2);
        expect(read.mock.calls.map(call => call[0])).toEqual([
            'sales_history',
            'sales_kpi',
        ]);
        expect(passport.callReport?.eventType).toBe('Холодный звонок');
        expect(passport.story).toBeUndefined();
        expect(passport.shownBefore).toEqual({ status: 'unknown' });
    });

    it('неизвестно: связка не найдена — хронология своей карточки есть, «не было» не утверждаем', async () => {
        mockLists(CASE_RECORDS);
        const { step } = makeStep({ family: {} });
        const passport = passportOf();
        await runStep(step, passport);
        expect(passport.story).toHaveLength(2);
        expect(passport.shownBefore).toEqual({ status: 'unknown' });
    });

    it('полная страница списка (50 записей) — строка в журнал: хронология может быть неполной', async () => {
        const page = Array.from({ length: 50 }, (_, index) =>
            listRecord({
                id: `h${index}`,
                at: '20.11.2026 10:00:00',
                type: PRESENTATION_DONE,
                action: DONE_ACTION,
            }),
        );
        mockLists(page);
        const full = makeStep();
        await runStep(full.step, passportOf());
        expect(full.deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('прочитана одной страницей (50 записей)'),
        );

        mockLists(page.slice(0, 49));
        const partial = makeStep();
        await runStep(partial.step, passportOf());
        expect(partial.deps.warn).not.toHaveBeenCalled();
    });

    it('fail-open: раскладка упала — строка в журнал, история по своей карточке, показ неизвестен', async () => {
        const read = mockLists(CASE_RECORDS);
        const { step, deps } = makeStep({ resolveError: true });
        const passport = passportOf();
        await runStep(step, passport);
        expect(deps.warn).toHaveBeenCalledWith(
            expect.stringContaining('история клиента не собрана'),
        );
        expect(read).not.toHaveBeenCalled();
        expect(passport.callReport).toBeUndefined();
        expect(
            deps.transcriptionStore.findRecentByEntities,
        ).toHaveBeenCalledWith(
            'garant.bitrix24.ru',
            [{ entityType: 'deal', entityId: '300' }],
            '200',
            expect.any(Number),
        );
        expect(passport.shownBefore).toEqual({ status: 'unknown' });
    });
});
