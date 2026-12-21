import { ForbiddenException } from '@nestjs/common';
import type { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
import {
    breakdownsViewFromSettings,
    withoutStaleBreakdownLabels,
} from '../portal-view-breakdowns.util';
import {
    buildUseCase,
    DEFAULT_VIEW,
    DOMAIN,
    GROUP_ACCESS,
    MANAGER_ACCESS,
    settingValues,
    USER_ID,
} from './portal-view.fixtures';

/**
 * «Настройки отчёта»: подколонки признаков, разрез по типу клиента и
 * «Просрочено (задачи)» (ключи report_view_tag_columns,
 * report_view_client_type_split, report_view_tasks_overdue).
 */
const base = { domain: DOMAIN, requesterUserId: USER_ID };
const saveRequest = (
    fields: Partial<PortalViewSaveRequestDto>,
): PortalViewSaveRequestDto => ({ ...base, ...fields });

describe('portal-view: состав колонок из настроек', () => {
    it('пусто по умолчанию; названия признаков в состоянии не хранятся', () => {
        expect(breakdownsViewFromSettings(settingValues())).toEqual({
            dueEnabled: false,
            decisionCallsEnabled: false,
            tasksOverdueEnabled: false,
            tagColumns: [],
            clientTypeSplit: [],
            takenToWorkEnabled: false,
            takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            sentToDecisionEnabled: false,
        });
        expect(
            breakdownsViewFromSettings(
                settingValues({
                    reportViewTasksOverdue: true,
                    reportViewTagColumns:
                        '[{"tag":"law_forum","indicators":["presentation_done"]}]',
                    reportViewClientTypeSplit: 'call_done',
                }),
            ),
        ).toEqual({
            dueEnabled: false,
            decisionCallsEnabled: false,
            tasksOverdueEnabled: true,
            tagColumns: [
                { tag: 'law_forum', indicators: ['presentation_done'] },
            ],
            clientTypeSplit: ['call_done'],
            takenToWorkEnabled: false,
            takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            sentToDecisionEnabled: false,
        });
    });

    it('«Взято в работу», её коммерция и «На решение» — из своих ключей', () => {
        expect(
            breakdownsViewFromSettings(
                settingValues({
                    reportViewTakenToWork: true,
                    reportViewTakenToWorkCommerceTypes: 'commerc, ip ,xx',
                    reportViewSentToDecision: true,
                }),
            ),
        ).toEqual(
            expect.objectContaining({
                takenToWorkEnabled: true,
                takenToWorkCommerceTypes: ['commerc', 'ip'],
                sentToDecisionEnabled: true,
            }),
        );
    });

    it('свои названия подколонок вне каталога отбрасываются, остальные — нет', () => {
        expect(
            withoutStaleBreakdownLabels(
                {
                    'ev:call_done__tag__law_forum': 'Старая',
                    'ev:call_done__ct__state': 'Бюджет',
                    'ev:call_done': 'Звонок',
                    'ev:unknown': 'Опечатка',
                },
                [{ key: 'ev:call_done__ct__state' }],
            ),
        ).toEqual({
            'ev:call_done__ct__state': 'Бюджет',
            'ev:call_done': 'Звонок',
            'ev:unknown': 'Опечатка',
        });
    });
});

describe('PortalViewUseCase: подколонки и просрочки', () => {
    it('save: наборы очищены и записаны в свои ключи, каталог — с составом из запроса', async () => {
        const { useCase, writer, indicators } = buildUseCase(GROUP_ACCESS);

        await useCase.save(
            saveRequest({
                tasksOverdueEnabled: true,
                tagColumns: [
                    {
                        tag: 'taken_to_work',
                        indicators: ['call_done', 'call_done'],
                    },
                    { tag: 'law_forum', indicators: [] },
                ],
                clientTypeSplit: [
                    'call_done__tag__taken_to_work',
                    'call_done__tag__taken_to_work',
                ],
            }),
        );

        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewTasksOverdue: true,
                reportViewTagColumns:
                    '[{"tag":"taken_to_work","indicators":["call_done"]}]',
                reportViewClientTypeSplit: 'call_done__tag__taken_to_work',
            }),
        );
        expect(indicators.forDomain).toHaveBeenCalledWith(DOMAIN, {
            tasksOverdueEnabled: true,
            tagColumns: [
                {
                    tag: 'taken_to_work',
                    indicators: ['call_done'],
                    title: 'taken_to_work',
                },
            ],
            clientTypeSplit: ['call_done__tag__taken_to_work'],
        });
    });

    it('save: «ИП, физлица и адвокаты — коммерция» пишется в свой ключ, каталог — с флагом из запроса', async () => {
        const { useCase, writer, indicators } = buildUseCase(GROUP_ACCESS);

        await useCase.save(
            saveRequest({
                clientTypeSplit: ['call_done'],
                clientTypeCommerceMerge: true,
            }),
        );

        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewClientTypeSplit: 'call_done',
                reportViewClientTypeCommerceMerge: true,
            }),
        );
        expect(indicators.forDomain).toHaveBeenCalledWith(DOMAIN, {
            clientTypeSplit: ['call_done'],
            clientTypeCommerceMerge: true,
        });

        await useCase.save(saveRequest({ clientTypeCommerceMerge: false }));
        expect(writer.write).toHaveBeenLastCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewClientTypeCommerceMerge: false,
            }),
        );
    });

    it('save: «Взято в работу» и «На решение» пишутся в свои ключи, каталог — с флагами из запроса', async () => {
        const { useCase, writer, indicators } = buildUseCase(GROUP_ACCESS);

        await useCase.save(
            saveRequest({
                takenToWorkEnabled: true,
                takenToWorkCommerceTypes: ['commerc', 'fiz', 'commerc'],
                sentToDecisionEnabled: true,
            }),
        );

        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewTakenToWork: true,
                reportViewTakenToWorkCommerceTypes: 'commerc,fiz',
                reportViewSentToDecision: true,
            }),
        );
        expect(indicators.forDomain).toHaveBeenCalledWith(DOMAIN, {
            takenToWorkEnabled: true,
            takenToWorkCommerceTypes: ['commerc', 'fiz'],
            sentToDecisionEnabled: true,
        });
    });

    it('save: «На решение» выключается — своё название колонки и её плана отбрасывается без ошибки', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);

        await useCase.save(
            saveRequest({
                sentToDecisionEnabled: false,
                labels: {
                    'ev:sent_to_decision': 'Ушли на решение',
                    'plan:sent_to_decision': 'План решений',
                },
            }),
        );

        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewSentToDecision: false,
                reportViewLabels: '',
            }),
        );
    });

    it('save: «коммерция» — то же право, что у разреза: менеджеру нельзя', async () => {
        const { useCase, writer } = buildUseCase(MANAGER_ACCESS);
        await expect(
            useCase.save(saveRequest({ clientTypeCommerceMerge: true })),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(writer.write).not.toHaveBeenCalled();
    });

    it('get: признаки и показатели для подколонок — в вариантах', async () => {
        const { useCase, indicators, reader } = buildUseCase(GROUP_ACCESS);
        reader.read.mockResolvedValue({ ...DEFAULT_VIEW });
        indicators.breakdownOptions.mockResolvedValue({
            tags: [{ code: 'taken_to_work', title: 'Взят в работу' }],
            breakdownBases: ['call_done'],
        });

        const response = await useCase.get(base);

        expect(response.options.tags).toEqual([
            { code: 'taken_to_work', title: 'Взят в работу' },
        ]);
        expect(response.options.breakdownBases).toEqual(['call_done']);
    });

    it('get: варианты подколонок не прочитаны — пусто, страница работает', async () => {
        const { useCase, indicators } = buildUseCase(GROUP_ACCESS);
        indicators.breakdownOptions.mockRejectedValue(new Error('нет портала'));

        const response = await useCase.get(base);

        expect(response.options.tags).toEqual([]);
        expect(response.options.breakdownBases).toEqual([]);
    });
});
