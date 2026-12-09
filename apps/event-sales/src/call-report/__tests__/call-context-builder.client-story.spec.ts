import { Logger } from '@nestjs/common';
import { SalesListReaderService } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import { CallContextBuilderService } from '../services/call-context-builder.service';
import {
    renderPassportClassifyHint,
    renderPassportForPrompt,
} from '../services/call-context-render.util';
import {
    CASE_RECORDS,
    CALL_AT,
} from '../services/client-story/__tests__/client-story.fixture';

/**
 * Сборщик паспорта и правило client_story: без правила — ни одного
 * чтения списков, история по своей карточке, паспорт без новых полей; с
 * правилом — раскладка связей спрашивается один раз (ответ шага кодов
 * основной сделки), списки читаются, история — по связке.
 */

const row = {
    id: '200',
    domain: 'garant.bitrix24.ru',
    entityType: 'deal',
    entityId: '300',
    callStartedAt: CALL_AT,
    userId: '17',
    text: 'текст',
};

const makeBuilder = (analysisRules: string[] | undefined) => {
    const listItemGet = jest.fn();
    const bitrix = {
        api: {
            call: jest.fn().mockResolvedValue({
                // Сделка воронки вне настроек ОП (ХО портала не заведена в
                // слепке теста) — шаг кодов спрашивает раскладку связей.
                result: { STAGE_ID: 'C9:NEW', CATEGORY_ID: 9 },
            }),
        },
        listItem: { get: listItemGet },
    };
    const portal = {
        getEntityFieldByCode: jest.fn().mockReturnValue(null),
        getDealCategories: jest.fn().mockReturnValue([]),
        getLeadCategories: jest.fn().mockReturnValue([]),
        getTimezone: jest.fn().mockReturnValue('Europe/Moscow'),
    };
    const transcriptionStore = {
        findRecentByEntity: jest.fn().mockResolvedValue([]),
        findRecentByEntities: jest.fn().mockResolvedValue([]),
    };
    const dealFamily = {
        resolve: jest
            .fn()
            .mockResolvedValue({ mainDealId: 100, xoDealId: 300 }),
    };
    const service = new CallContextBuilderService(
        {
            init: jest.fn().mockResolvedValue({ bitrix, PortalModel: portal }),
        } as never,
        transcriptionStore as never,
        { findByTranscriptionIds: jest.fn().mockResolvedValue([]) } as never,
        {
            getClient: () => ({
                get: jest.fn().mockResolvedValue(null),
                set: jest.fn().mockResolvedValue('OK'),
            }),
        } as never,
        dealFamily as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ ownOrgNames: [], analysisRules }),
        } as never,
    );
    return { service, listItemGet, transcriptionStore, dealFamily };
};

const NEW_FIELDS = ['callReport', 'story', 'shownBefore', 'origin'];

describe('CallContextBuilderService: правило client_story', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([[undefined], [[]], [['agreed_step', 'cold_demo']]])(
        'без правила (%j): списки не читаются, история по своей карточке, новых полей нет',
        async rules => {
            const read = jest.spyOn(
                SalesListReaderService.prototype,
                'tryRead',
            );
            const { service, listItemGet, transcriptionStore, dealFamily } =
                makeBuilder(rules);

            const passport = await service.build(row as never);

            expect(listItemGet).not.toHaveBeenCalled();
            expect(read).not.toHaveBeenCalled();
            expect(dealFamily.resolve).toHaveBeenCalledTimes(1);
            expect(transcriptionStore.findRecentByEntity).toHaveBeenCalledWith(
                'garant.bitrix24.ru',
                'deal',
                '300',
                '200',
                expect.any(Number),
            );
            expect(
                transcriptionStore.findRecentByEntities,
            ).not.toHaveBeenCalled();
            for (const field of NEW_FIELDS) {
                expect(field in passport).toBe(false);
            }
        },
    );

    it('с правилом: раскладка — один раз на сборку, списки по связке, история по связке', async () => {
        const read = jest
            .spyOn(SalesListReaderService.prototype, 'tryRead')
            .mockResolvedValue(CASE_RECORDS);
        const { service, transcriptionStore, dealFamily } = makeBuilder([
            'client_story',
        ]);

        const passport = await service.build(row as never);

        expect(dealFamily.resolve).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(1);
        expect(transcriptionStore.findRecentByEntity).not.toHaveBeenCalled();
        expect(transcriptionStore.findRecentByEntities).toHaveBeenCalledWith(
            'garant.bitrix24.ru',
            [
                { entityType: 'deal', entityId: '300' },
                { entityType: 'deal', entityId: '100' },
            ],
            '200',
            expect.any(Number),
        );
        expect(passport.callReport?.eventType).toBe('Холодный звонок');
        expect(passport.shownBefore).toEqual({ status: 'no' });
        expect(renderPassportForPrompt(passport)).toContain(
            '- Запись менеджера об этом звонке',
        );
    });

    it('паспорт из кэша без новых полей рендерится как паспорт без правила', async () => {
        const { service } = makeBuilder(undefined);
        const fresh = await service.build(row as never);
        const cached = JSON.parse(JSON.stringify(fresh)) as typeof fresh;

        expect(renderPassportForPrompt(cached)).toBe(
            renderPassportForPrompt(fresh),
        );
        expect(renderPassportClassifyHint(cached)).toBe(
            renderPassportClassifyHint(fresh),
        );
        cached.history = [
            { transcriptionId: '150', startedAt: null, resume: 'созвон' },
        ];
        const prompt = renderPassportForPrompt(cached);
        expect(prompt).toContain(
            '- История прошлых звонков этой сущности (новые первыми):',
        );
        for (const marker of [
            'Показ системы раньше',
            'Прошлые звонки связки',
            'Запись менеджера об этом звонке',
            'Хронология работы с клиентом',
        ]) {
            expect(prompt).not.toContain(marker);
        }
    });
});
