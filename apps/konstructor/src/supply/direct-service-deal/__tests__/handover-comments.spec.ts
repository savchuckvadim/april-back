import {
    buildHandoverComment,
    toDealTimelinePage,
} from '../lib/handover-comments';

describe('записи о передаче в лентах сделок', () => {
    const input = {
        domain: 'gsr.bitrix24.ru',
        title: 'Передано из отдела продаж',
        dealLabel: 'Сделка продажи',
        dealId: 100,
        dealTitle: 'ООО «Ромашка» <b>',
        registrationList: '61-000-002',
        armIds: ['7001', '7002'],
        folderUrl: 'https://gsr.bitrix24.ru/docs/Поставка в сделку 200',
    };

    it('ссылка на вторую сделку, рег. лист, id комплектов и папка', () => {
        expect(buildHandoverComment(input).split('\n')).toEqual([
            '<b>Передано из отдела продаж</b>',
            'Сделка продажи: <a href="https://gsr.bitrix24.ru/crm/deal/details/100/" target="_blank">ООО «Ромашка» b</a>',
            'Рег. лист: 61-000-002',
            'АРМ id комплектов: 7001, 7002',
            expect.stringContaining('Папка на Диске</a>'),
        ]);
    });

    it('пустые данные строк не дают', () => {
        expect(
            buildHandoverComment({
                ...input,
                dealTitle: '',
                registrationList: '',
                armIds: [],
                folderUrl: null,
            }),
        ).toBe(
            '<b>Передано из отдела продаж</b>\n' +
                'Сделка продажи: <a href="https://gsr.bitrix24.ru/crm/deal/details/100/" target="_blank">Сделка 100</a>',
        );
    });

    it('страница состава: разметка заявки становится разметкой ленты сделки', () => {
        const page = toDealTimelinePage(
            'Поставка: Гарант-Юрист',
            '[b][color=#005fa8]Клиент:[/color][/b]\n' +
                '• [b]Название:[/b] ООО <Ромашка>\n' +
                '• [url=https://ya.ru/a%20b][b]Договор[/b][/url]',
        );

        expect(page).toBe(
            '<b>Поставка: Гарант-Юрист</b>\n' +
                '<b>Клиент:</b>\n' +
                '• <b>Название:</b> ООО Ромашка\n' +
                '• <a href="https://ya.ru/a%20b" target="_blank"><b>Договор</b></a>',
        );
    });
});
