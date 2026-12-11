import { PortalAppSettingsController } from '../portal-app-settings.controller';
import { PortalAppSettingsService } from '../portal-app-settings.service';
import { EnumPortalAppCode } from '../portal-app-settings.schema';

/**
 * Админский ответ: у каждого ключа рядом с дефолтом кода едет признак
 * `stored` — «значение задано на портале». Это та же правда, что фрейм
 * получает списком storedKeys, поэтому считается одной функцией реестра:
 * иначе админка показывала бы «настроено» там, где фрейм настройку не
 * применяет.
 */
describe('PortalAppSettingsController: признак stored', () => {
    const makeController = (settings: Record<string, unknown>) => {
        const listByPortal = jest.fn(() =>
            Promise.resolve([
                {
                    portalId: 7,
                    domain: 'gsr.bitrix24.ru',
                    appCode: EnumPortalAppCode.eventSales,
                    settings,
                    updatedAt: null,
                },
            ]),
        );
        const controller = new PortalAppSettingsController({
            listByPortal,
        } as unknown as PortalAppSettingsService);
        return { controller, listByPortal };
    };

    const findSetting = async (
        settings: Record<string, unknown>,
        code: string,
    ) => {
        const { controller } = makeController(settings);
        const response = await controller.list(7);
        const block = response.apps.find(
            app => app.appCode === EnumPortalAppCode.eventSales,
        );
        return block?.settings.find(setting => setting.code === code);
    };

    it('сохранённый ключ: stored = true и своё значение', async () => {
        const setting = await findSetting({ with_tm: true }, 'with_tm');

        expect(setting?.stored).toBe(true);
        expect(setting?.value).toBe(true);
    });

    it('несохранённый ключ: stored = false, value = null, дефолт кода на месте', async () => {
        const setting = await findSetting({ with_tm: true }, 'with_no_plan');

        expect(setting?.stored).toBe(false);
        expect(setting?.value).toBeNull();
        expect(setting?.default).toBe(false);
    });

    it('значение чужого типа заданным не считается', async () => {
        const setting = await findSetting({ with_tm: 'да' }, 'with_tm');

        expect(setting?.stored).toBe(false);
        expect(setting?.value).toBeNull();
    });

    /**
     * Выключатель анкет по типам события — первый ключ-список. Админке
     * нужны и справочник значений, и признак «это список»: без них она
     * нарисовала бы текстовое поле, и владелец вписал бы туда что угодно.
     */
    it('выключатель анкет едет со справочником типов и признаком списка', async () => {
        const setting = await findSetting(
            { questionnaires_disabled_event_types: 'presentation,hot' },
            'questionnaires_disabled_event_types',
        );

        expect(setting?.isList).toBe(true);
        expect(setting?.value).toBe('presentation,hot');
        expect(setting?.options).toEqual(
            expect.arrayContaining([
                { code: 'presentation', name: 'Презентация' },
                { code: 'hot', name: 'Решение' },
            ]),
        );
    });

    it('обычному ключу справочник и признак списка не приезжают', async () => {
        const setting = await findSetting({ with_tm: true }, 'with_tm');

        expect(setting?.options).toBeUndefined();
        expect(setting?.isList).toBeUndefined();
        expect(setting?.pick).toBeUndefined();
        expect(setting?.editor).toBeUndefined();
    });

    it('каталог признаков едет с видом редактора event-tags', async () => {
        const setting = await findSetting({ event_tags: '[]' }, 'event_tags');

        expect(setting?.editor).toBe('event-tags');
        expect(setting?.value).toBe('[]');
    });

    it('ключ получателей едет с признаком выбора сотрудников', async () => {
        const setting = await findSetting(
            { lead_intake_round_robin_excluded_user_ids: '447, 12' },
            'lead_intake_round_robin_excluded_user_ids',
        );

        expect(setting?.pick).toBe('bitrix-users');
        expect(setting?.value).toBe('447, 12');
    });

    it('строки настроек у портала нет — заданных ключей нет вообще', async () => {
        const listByPortal = jest.fn(() => Promise.resolve([]));
        const controller = new PortalAppSettingsController({
            listByPortal,
        } as unknown as PortalAppSettingsService);

        const response = await controller.list(7);

        const stored = response.apps.flatMap(app =>
            app.settings.filter(setting => setting.stored),
        );
        expect(stored).toEqual([]);
    });
});

/**
 * Связи настроек с каталогом хуков: админка показывает у категории
 * теорию, хуки и PBX-поля, а у настройки — хуки, которые её читают.
 * Связи выводятся из каталога (@lib/portal-lib/hooks), не пишутся руками.
 */
describe('PortalAppSettingsController: теория и связи с хуками', () => {
    const loadEventSales = async () => {
        const controller = new PortalAppSettingsController({
            listByPortal: jest.fn(() => Promise.resolve([])),
        } as unknown as PortalAppSettingsService);
        const response = await controller.list(7);
        const block = response.apps.find(
            app => app.appCode === EnumPortalAppCode.eventSales,
        );
        if (!block) throw new Error('нет блока event-sales');
        return block;
    };

    it('настройка SLA знает хук «Лид → работа» и ссылку на его страницу', async () => {
        const block = await loadEventSales();
        const setting = block.settings.find(
            item => item.code === 'lead_intake_sla_minutes',
        );

        expect(setting?.hooks?.map(hook => hook.code)).toContain(
            'lead-to-work',
        );
        expect(
            setting?.hooks?.find(hook => hook.code === 'lead-to-work')?.href,
        ).toBe('/portal/{portalId}/hooks/lead-to-work');
        expect(
            setting?.pbxFields?.find(field => field.code === 'to_base_sales'),
        ).toEqual(
            expect.objectContaining({
                entity: 'lead',
                href: '/portal/{portalId}/pbx/lead',
            }),
        );
    });

    it('категория получает теорию и объединённые связи своих настроек', async () => {
        const block = await loadEventSales();
        const group = block.groups.find(item => item.code === 'lead_sla');

        // Внутренняя документация: механизм в терминах кода (имя крона).
        expect(group?.theory).toEqual(
            expect.stringContaining('lead-request-sla'),
        );
        expect(group?.hooks?.map(hook => hook.code)).toContain('lead-to-work');
        expect(
            group?.stages?.some(stage => stage.code === 'lead_assigned'),
        ).toBe(true);
        const keys = (group?.pbxFields ?? []).map(
            field => `${field.entity}:${field.code}`,
        );
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('настройке без хуков связи не приезжают вовсе', async () => {
        const block = await loadEventSales();
        const setting = block.settings.find(
            item => item.code === 'with_presentation_animate',
        );

        expect(setting).toBeDefined();
        expect(setting?.hooks).toBeUndefined();
        expect(setting?.pbxFields).toBeUndefined();
    });
});
