import { Logger } from '@nestjs/common';
import { CallRevisionService } from '../services/call-revision.service';
import { renderPassportForPrompt } from '../services/call-context-render.util';
import { historyItem, makePassport } from './call-context-passport.fixture';

/**
 * Ночной ревизор читает passport.history: номера расшифровок в элементах
 * истории и запас (historyReserve) его не ломают, а в задание модели запас
 * не попадает.
 */

const DOMAIN = 'test.bitrix24.ru';
const VERDICT = {
    entitySummary: 'Сделка движется к КП.',
    unkeptPromises: [],
    dealRecommendations: [],
    coachingPriority: null,
    kpiItemId: null,
    kpiItemStatus: null,
    historyItemId: null,
    historyItemStatus: null,
};

const passportWithReserve = () =>
    makePassport({
        history: [
            historyItem('9', 'Резюме прошлого звонка девять'),
            historyItem('8', 'Резюме прошлого звонка восемь'),
            historyItem('7', 'Резюме прошлого звонка семь'),
        ],
        historyReserve: [
            historyItem('6', 'Резюме запасного звонка шесть'),
            historyItem('5', 'Резюме запасного звонка пять'),
        ],
    });

function makeService(passport: ReturnType<typeof makePassport>) {
    const timeline = { addTimelineComment: jest.fn().mockResolvedValue({}) };
    const llm = { structuredCompletion: jest.fn().mockResolvedValue(VERDICT) };
    const contextBuilder = {
        build: jest.fn().mockResolvedValue(passport),
        renderForPrompt: jest.fn(renderPassportForPrompt),
    };
    const service = new CallRevisionService(
        {
            init: jest.fn().mockResolvedValue({
                bitrix: { timeline },
                PortalModel: {},
            }),
        } as never,
        {
            findDoneInPeriod: jest.fn().mockResolvedValue([
                {
                    id: '10',
                    domain: DOMAIN,
                    activityId: '110',
                    callStartedAt: new Date('2026-08-05T10:00:00Z'),
                    entityType: 'deal',
                    entityId: '555',
                    userId: '222',
                    text: 'текст',
                    status: 'done',
                },
            ]),
        } as never,
        { findByTranscriptionIds: jest.fn().mockResolvedValue([]) } as never,
        contextBuilder as never,
        { resolve: jest.fn().mockResolvedValue(null) } as never,
        llm as never,
        { resolve: jest.fn().mockResolvedValue({}) } as never,
    );

    return { service, llm, contextBuilder, timeline };
}

/** Пользовательская часть задания ревизору (второй аргумент запроса к модели). */
const userContentOf = (llm: { structuredCompletion: jest.Mock }): string =>
    (llm.structuredCompletion.mock.calls[0] as string[])[1];

describe('CallRevisionService: история паспорта с номерами и запасом', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('ревизия проходит; в задание идёт история из трёх звонков, запас не попадает', async () => {
        const { service, llm, timeline } = makeService(passportWithReserve());

        const result = await service.runForDomain(
            DOMAIN,
            new Date('2026-08-01T00:00:00Z'),
            new Date('2026-08-10T00:00:00Z'),
        );

        expect(result).toMatchObject({
            entitiesRevised: 1,
            entitiesFailed: 0,
        });
        expect(llm.structuredCompletion).toHaveBeenCalledTimes(1);
        const userContent = userContentOf(llm);
        for (const resume of [
            'Резюме прошлого звонка девять',
            'Резюме прошлого звонка восемь',
            'Резюме прошлого звонка семь',
        ]) {
            // Один раз в паспорте и один — в разделе «история прошлых звонков».
            expect(userContent.split(resume)).toHaveLength(3);
        }
        expect(userContent).not.toContain('запасного звонка');
        expect(timeline.addTimelineComment).toHaveBeenCalledTimes(1);
    });

    it('паспорт из кэша без номеров и запаса даёт то же задание, что и с ними', async () => {
        const withIds = makeService(passportWithReserve());
        const old = makeService(
            makePassport({
                history: passportWithReserve().history.map(item => ({
                    startedAt: item.startedAt,
                    resume: item.resume,
                    outcome: item.outcome,
                    nextStep: item.nextStep,
                })),
            }),
        );
        const window: [string, Date, Date] = [
            DOMAIN,
            new Date('2026-08-01T00:00:00Z'),
            new Date('2026-08-10T00:00:00Z'),
        ];

        await withIds.service.runForDomain(...window);
        await old.service.runForDomain(...window);

        expect(userContentOf(withIds.llm)).toBe(userContentOf(old.llm));
    });
});
