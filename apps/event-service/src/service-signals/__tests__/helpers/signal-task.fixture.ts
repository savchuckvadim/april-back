import { FakeTask } from './fake-signals-portal';

/** Строка описания так, как её верстает робот: цветная жирная подпись. */
export const signalLine = (label: string, value: string): string =>
    `[COLOR=#0070c0][B]${label}[/B][/COLOR]: ${value}`;

/** Описание сигнала в нынешней вёрстке. */
export const signalDescription = (...lines: string[]): string =>
    [
        signalLine('Организация клиента', 'ООО "Ромашка"'),
        signalLine('Карточка клиента', '00-00000-000001'),
        signalLine(
            'ID комплекта',
            '[U][I][url=https://example.com/?id=1]00-00000[/url][/I][/U]',
        ),
        ...lines,
        '',
        '[COLOR=#00b050][B]Скрипт разговора:[/B][/COLOR]',
        '[I]Напишите нам: help@example.com[/I]',
    ].join('\r\n');

/** Задача «Сервисный сигнал» компании 100. */
export const signalTask = (overrides: Partial<FakeTask> = {}): FakeTask => ({
    id: 501,
    groupId: 9,
    title: '(7000001) Понижение активности пользователя в системе (комплект 00-00000)',
    description: signalDescription(
        signalLine('Логин пользователя', 'user@example.com'),
    ),
    createdDate: '2026-12-28T09:30:00+03:00',
    deadline: '2026-12-30T19:00:00+03:00',
    priority: '1',
    responsibleId: '42',
    ufCrmTask: ['CO_100'],
    ...overrides,
});
