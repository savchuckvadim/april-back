import { withoutSecrets } from '../journal-secrets';

/**
 * В журнал не пишутся токены и ключи доступа: в теле отчёта их нет
 * (проверено 04.12.2026), но вложенные объекты фронт присылает как есть.
 */
describe('withoutSecrets', () => {
    it('убирает токены и ключи на любой глубине, остальное — как есть', () => {
        const dto = {
            domain: 'gsr.bitrix24.ru',
            placement: {
                placement: 'CRM_DEAL_DETAIL_TAB',
                AUTH_ID: 'secret-auth',
                REFRESH_ID: 'secret-refresh',
                options: { ID: 5 },
            },
            auth: { access_token: 'x', domain: 'gsr.bitrix24.ru' },
            openTasks: [{ id: 1, application_token: 'y', title: 'Звонок' }],
            plan: { createdBy: { ID: 481 } },
            report: { description: 'Пароль от кабинета клиент не дал' },
        };

        expect(withoutSecrets(dto)).toEqual({
            domain: 'gsr.bitrix24.ru',
            placement: {
                placement: 'CRM_DEAL_DETAIL_TAB',
                options: { ID: 5 },
            },
            openTasks: [{ id: 1, title: 'Звонок' }],
            plan: { createdBy: { ID: 481 } },
            report: { description: 'Пароль от кабинета клиент не дал' },
        });
    });

    it('исходный объект не меняется', () => {
        const dto = { placement: { AUTH_ID: 'a' } };

        withoutSecrets(dto);

        expect(dto.placement.AUTH_ID).toBe('a');
    });
});
