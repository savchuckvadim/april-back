import { eventDoneText, eventFailedText } from '../lib/call-summary.util';
import { CallEventStep } from '../types/call-event.type';
import { callingEventDto } from './helpers/call-event.fixture';

const { report, clientFields } = CallEventStep;

describe('сообщения о событии в Telegram', () => {
    it('сводка: ссылки на сотрудника, компанию и сделку, строки записи', () => {
        expect(
            eventDoneText(callingEventDto(), ['✅ Обучение Состоялся']),
        ).toBe(
            [
                '📋 Событие обработано',
                'домен: example.bitrix24.ru',
                'менеджер: https://example.bitrix24.ru/company/personal/user/5/',
                'компания: https://example.bitrix24.ru/crm/company/details/10/',
                'сделка: https://example.bitrix24.ru/crm/deal/details/20/',
                'статус: результативный',
                '',
                '✅ Обучение Состоялся',
            ].join('\n'),
        );
    });

    it('события без сделки и статуса — без пустых строк', () => {
        const text = eventDoneText(
            callingEventDto({
                bx: { dealId: undefined },
                report: { resultStatus: undefined },
            }),
            [],
        );
        expect(text).not.toContain('сделка:');
        expect(text).not.toContain('статус:');
    });

    it('отчёт не записан — отчитаться ещё раз', () => {
        const text = eventFailedText(
            callingEventDto(),
            { started: [], done: {} },
            'портал не отвечает',
        );
        expect(text).toContain('Отчёт не записан. Менеджеру нужно отчитаться');
        expect(text).toContain('Причина: портал не отвечает');
        expect(text).not.toContain('Уже записано');
    });

    it('ответ на запись потерян — сначала проверить', () => {
        expect(
            eventFailedText(
                callingEventDto(),
                { started: [report], done: {} },
                'нет ответа',
            ),
        ).toContain('Дошёл ли отчёт до Битрикса — неизвестно');
    });

    it('отчёт записан, карточки нет: видно, что записано и чего не хватает', () => {
        const progress = {
            started: [report, clientFields],
            done: { report: ['✅ Обучение Состоялся'] },
        };
        const text = eventFailedText(callingEventDto(), progress, 'отказ');
        expect(text).toContain('в полях компании и сделки этого события нет');
        expect(text).toContain('Уже записано:\n✅ Обучение Состоялся');

        const onlyMonth = eventFailedText(
            callingEventDto(),
            {
                ...progress,
                done: { ...progress.done, clientFields: ['🏢 обновлена'] },
            },
            'отказ',
        );
        expect(onlyMonth).toContain(
            'Отчёт записан. «Отчёт за месяц» пересчитается со следующим',
        );
        expect(onlyMonth).toContain('🏢 обновлена');
    });
});
