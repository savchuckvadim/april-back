import { BadRequestException } from '@nestjs/common';
import type { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
import {
    changeFields,
    toSettingsPatch,
    viewFromSettings,
} from '../portal-view.util';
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
 * «Настройки отчёта»: показатели «К исполнению» (ключ портала
 * report_view_due_enabled). По умолчанию выключены; включение — отдельным
 * флагом запроса, каталог показателей для ответа и проверки своих названий
 * считается с тем же флагом.
 */
const base = { domain: DOMAIN, requesterUserId: USER_ID };
const NOW = '2026-12-09T09:30:00.000Z';
const stamp = { updatedBy: 'Иванов Пётр', updatedAt: NOW };

const saveRequest = (
    fields: Partial<PortalViewSaveRequestDto>,
): PortalViewSaveRequestDto => ({ ...base, ...fields });

describe('portal-view.util: «К исполнению»', () => {
    it('ничего не сохранено — выключено; сохранённое «да» — включено; чужой тип — выключено', () => {
        expect(viewFromSettings(settingValues()).dueEnabled).toBe(false);
        expect(
            viewFromSettings(settingValues({ reportViewDueEnabled: true }))
                .dueEnabled,
        ).toBe(true);
        expect(
            viewFromSettings(
                settingValues({
                    reportViewDueEnabled: 'да' as unknown as boolean,
                }),
            ).dueEnabled,
        ).toBe(false);
    });

    it('патч: флаг уходит в свой ключ только когда передан; подпись журнала', () => {
        expect(toSettingsPatch({ dueEnabled: true }, stamp)).toEqual({
            reportViewDueEnabled: true,
            reportViewUpdatedBy: stamp.updatedBy,
            reportViewUpdatedAt: NOW,
        });
        expect(
            toSettingsPatch({ chartsEnabled: false }, stamp),
        ).not.toHaveProperty('reportViewDueEnabled');
        expect(changeFields({ dueEnabled: false })).toEqual([
            'показатели «К исполнению»',
        ]);
    });
});

describe('PortalViewUseCase: «К исполнению»', () => {
    beforeEach(() => {
        jest.useFakeTimers({
            now: new Date(NOW),
            doNotFake: ['nextTick', 'setImmediate'],
        });
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('get: по умолчанию выключено, каталог считается с флагом прочитанного вида', async () => {
        const { useCase, indicators, reader } = buildUseCase(MANAGER_ACCESS);

        const response = await useCase.get(base);
        expect(response.view.dueEnabled).toBe(false);
        expect(indicators.forDomain).toHaveBeenLastCalledWith(DOMAIN, {
            dueEnabled: false,
            decisionCallsEnabled: false,
            tasksOverdueEnabled: false,
            takenToWorkEnabled: false,
            takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            sentToDecisionEnabled: false,
            tagColumns: [],
            clientTypeSplit: [],
            clientTypeCommerceMerge: false,
        });

        reader.read.mockResolvedValue({ ...DEFAULT_VIEW, dueEnabled: true });
        const enabled = await useCase.get(base);
        expect(enabled.view.dueEnabled).toBe(true);
        expect(indicators.forDomain).toHaveBeenLastCalledWith(DOMAIN, {
            dueEnabled: true,
            decisionCallsEnabled: false,
            tasksOverdueEnabled: false,
            takenToWorkEnabled: false,
            takenToWorkCommerceTypes: ['commerc', 'ip', 'fiz', 'layer'],
            sentToDecisionEnabled: false,
            tagColumns: [],
            clientTypeSplit: [],
            clientTypeCommerceMerge: false,
        });
    });

    it('save: включение пишется в свой ключ с подписью, каталог для ответа — уже с «К исполнению»', async () => {
        const { useCase, writer, indicators } = buildUseCase(GROUP_ACCESS);
        writer.write.mockResolvedValue({ ...DEFAULT_VIEW, dueEnabled: true });

        const response = await useCase.save(saveRequest({ dueEnabled: true }));

        expect(writer.write).toHaveBeenCalledWith(DOMAIN, {
            reportViewDueEnabled: true,
            reportViewUpdatedBy: 'Иванов Пётр',
            reportViewUpdatedAt: NOW,
        });
        expect(indicators.forDomain).toHaveBeenCalledTimes(1);
        expect(indicators.forDomain).toHaveBeenCalledWith(DOMAIN, {
            dueEnabled: true,
        });
        expect(response.view.dueEnabled).toBe(true);
    });

    it('save: включение вместе со своим названием нового показателя — каталог проверяется с флагом из запроса', async () => {
        const { useCase, writer, indicators } = buildUseCase(GROUP_ACCESS);
        indicators.forDomain.mockResolvedValue([
            {
                key: 'ev:call_due',
                group: 'events',
                name: 'К исполнению: звонок',
                factKey: null,
            },
        ]);

        await useCase.save(
            saveRequest({
                dueEnabled: true,
                labels: { 'ev:call_due': 'Звонки на сегодня' },
            }),
        );

        expect(indicators.forDomain).toHaveBeenCalledWith(DOMAIN, {
            dueEnabled: true,
        });
        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewDueEnabled: true,
                reportViewLabels: '{"ev:call_due":"Звонки на сегодня"}',
            }),
        );
    });

    it('save: без флага в запросе каталог читается по настройке портала; null — «не менять»', async () => {
        const { useCase, writer, indicators, author } =
            buildUseCase(GROUP_ACCESS);

        await useCase.save(saveRequest({ chartsEnabled: false }));
        expect(indicators.forDomain).toHaveBeenLastCalledWith(DOMAIN, {});
        const calls = writer.write.mock.calls as unknown[][];
        const patch = calls[0][1] as Record<string, unknown>;
        expect(patch).not.toHaveProperty('reportViewDueEnabled');

        writer.write.mockClear();
        author.nameOf.mockClear();
        await useCase.save(
            saveRequest({ dueEnabled: null as unknown as boolean }),
        );
        expect(writer.write).not.toHaveBeenCalled();
        expect(author.nameOf).not.toHaveBeenCalled();
    });

    it('save: выключение вместе с названиями колонок «К исполнению» из прежнего каталога — названия отброшены, не 400', async () => {
        const { useCase, writer, indicators } = buildUseCase(GROUP_ACCESS);
        writer.write.mockResolvedValue({ ...DEFAULT_VIEW, dueEnabled: false });

        await useCase.save(
            saveRequest({
                dueEnabled: false,
                labels: {
                    'ev:call_due': 'Звонки на сегодня',
                    'ev:result_communication_due': 'На сегодня',
                    'ev:result_communication_plan': 'План дня',
                },
            }),
        );

        expect(indicators.forDomain).toHaveBeenCalledWith(DOMAIN, {
            dueEnabled: false,
        });
        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewDueEnabled: false,
                reportViewLabels: '{"ev:result_communication_plan":"План дня"}',
            }),
        );
    });

    it('save: без выключения флага название колонки «К исполнению» не из каталога — 400 как раньше', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);

        await expect(
            useCase.save(saveRequest({ labels: { 'ev:call_due': 'Звонки' } })),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
            useCase.save(
                saveRequest({
                    dueEnabled: true,
                    labels: { 'ev:call_due': 'Звонки' },
                }),
            ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(writer.write).not.toHaveBeenCalled();
    });
});
