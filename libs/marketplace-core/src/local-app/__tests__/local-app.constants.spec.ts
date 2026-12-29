import { LOCAL_APP_SCOPES, localAppScopeLabel } from '../local-app.constants';

/**
 * Коды прав из справочника Битрикс24
 * (apidocs.bitrix24.ru → «Доступные скоупы Битрикс24»), те, что относятся к
 * нашим методам. Нового кода здесь нет — сначала сверьтесь со справочником.
 */
const DOCUMENTED_SCOPES = [
    'bizproc',
    'calendar',
    'call',
    'catalog',
    'crm',
    'department',
    'disk',
    'documentgenerator',
    'entity',
    'humanresources',
    'im',
    'imbot',
    'imopenlines',
    'lists',
    'log',
    'placement',
    'rpa',
    'sonet_group',
    'task',
    'telephony',
    'timeman',
    'user',
    'user.userfield',
    'user_basic',
    'user_brief',
    'userfieldconfig',
];

describe('права локального приложения', () => {
    it('каждое есть в справочнике Битрикс24 — иначе OAuth не включить никому', () => {
        expect(
            LOCAL_APP_SCOPES.filter(
                scope => !DOCUMENTED_SCOPES.includes(scope),
            ),
        ).toEqual([]);
    });

    it('права на события не просим: такого кода в Битрикс24 нет', () => {
        expect(LOCAL_APP_SCOPES).not.toContain('event');
    });

    it('есть всё, чем пользуется установка: группы, поля пользователя, виджеты', () => {
        expect(LOCAL_APP_SCOPES).toEqual(
            expect.arrayContaining([
                'crm',
                'lists',
                'sonet_group',
                'user.userfield',
                'userfieldconfig',
                'placement',
            ]),
        );
    });

    it('подпись — как в списке Битрикс24: код в скобках', () => {
        expect(localAppScopeLabel('task')).toBe('Задачи (task)');
    });
});
