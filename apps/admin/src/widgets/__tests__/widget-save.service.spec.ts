import { NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { findDefaultWidget } from '@lib/marketplace-core';
import { widgetsWorld } from './widgets.fixture';

const PLACES_KEY = 'MARKETPLACE_WIDGET_PLACES_REPORT_SALES';
const TITLE_KEY = 'MARKETPLACE_WIDGET_TITLE_REPORT_SALES';
const URL_KEY = 'MARKETPLACE_WIDGET_URL_REPORT_SALES';

describe('WidgetSaveService', () => {
    it('все поля: пишутся в свои ключи, места — строкой через запятую', async () => {
        const { saver, stored } = widgetsWorld();

        const saved = await saver.save(
            'report-sales',
            {
                title: ' Отчёт ',
                frontUrl: 'https://front.test/report',
                places: ['LEFT_MENU', 'CRM_DYNAMIC_183_DETAIL_TAB'],
            },
            'vadim',
        );

        expect(stored()).toEqual({
            [TITLE_KEY]: 'Отчёт',
            [URL_KEY]: 'https://front.test/report',
            [PLACES_KEY]: 'LEFT_MENU, CRM_DYNAMIC_183_DETAIL_TAB',
        });
        expect(saved).toMatchObject({
            code: 'report-sales',
            title: { value: 'Отчёт', source: 'admin' },
            frontUrl: { value: 'https://front.test/report', source: 'admin' },
            places: {
                value: ['LEFT_MENU', 'CRM_DYNAMIC_183_DETAIL_TAB'],
                source: 'admin',
            },
            updatedBy: 'vadim',
        });
    });

    it('присланы не все поля — остальные не тронуты', async () => {
        const { saver, stored } = widgetsWorld();
        await saver.save('report-sales', { title: 'Отчёт' }, 'anna');

        const saved = await saver.save(
            'report-sales',
            { places: ['TASK_VIEW_TAB'] },
            null,
        );

        expect(stored()).toEqual({
            [TITLE_KEY]: 'Отчёт',
            [PLACES_KEY]: 'TASK_VIEW_TAB',
        });
        expect(saved.title.source).toBe('admin');
        expect(saved.frontUrl.source).toBe('default');
    });

    it('null — вернуть по умолчанию: запись снята, действует окружение или код', async () => {
        const { saver, stored } = widgetsWorld({ [TITLE_KEY]: 'Из env' });
        await saver.save(
            'report-sales',
            { title: 'Отчёт', places: ['TASK_VIEW_TAB'] },
            'vadim',
        );

        const saved = await saver.save(
            'report-sales',
            { title: null, places: null },
            'vadim',
        );

        expect(stored()).toEqual({});
        expect(saved).toMatchObject({
            title: { value: 'Из env', source: 'env' },
            places: { value: ['LEFT_MENU'], source: 'default' },
            updatedAt: null,
            updatedBy: null,
        });
    });

    it('совпало с умолчанием — запись снимается, а не хранится копией', async () => {
        const { saver, stored } = widgetsWorld({
            [URL_KEY]: 'https://env.test/report',
        });
        const konstructor = findDefaultWidget('konstructor');
        await saver.save(
            'report-sales',
            { frontUrl: 'https://admin.test/report' },
            'vadim',
        );
        await saver.save('konstructor', { places: ['LEFT_MENU'] }, 'vadim');

        const report = await saver.save(
            'report-sales',
            { frontUrl: ' https://env.test/report ' },
            'vadim',
        );
        // Порядок мест ничего не значит.
        const kp = await saver.save(
            'konstructor',
            {
                title: konstructor?.title,
                places: [...(konstructor?.places ?? [])].reverse(),
            },
            'vadim',
        );

        expect(stored()).toEqual({});
        expect(report.frontUrl.source).toBe('env');
        expect(kp.title.source).toBe('default');
        expect(kp.places).toEqual({
            value: konstructor?.places,
            defaultValue: konstructor?.places,
            source: 'default',
        });
    });

    it('ошибка в одном поле — не сохранено ни одно, прежнее на месте', async () => {
        const { saver, stored, settings } = widgetsWorld();
        await saver.save('report-sales', { title: 'Отчёт' }, 'anna');
        const save = jest.spyOn(settings, 'save');

        const failure = saver.save(
            'report-sales',
            { title: 'Новый', places: ['LEFT_MENU', 'LEFT_MENU'] },
            'vadim',
        );

        await expect(failure).rejects.toBeInstanceOf(UserInputException);
        await expect(failure).rejects.toThrow(
            'Места встройки: место «LEFT_MENU» указано дважды',
        );
        expect(save).not.toHaveBeenCalled();
        expect(stored()).toEqual({ [TITLE_KEY]: 'Отчёт' });
    });

    it.each([
        [{ title: '  ' }, 'Название не может быть пустым'],
        [{ title: 'я'.repeat(101) }, 'Название — не длиннее 100 знаков'],
        [
            { frontUrl: 'front.test/report' },
            'Адрес фронта: адрес должен начинаться с https://',
        ],
        [{ places: [] }, 'Места встройки: укажите хотя бы одно место'],
        [
            { places: ['left_menu'] },
            'Места встройки: «left_menu» не похоже на код места',
        ],
    ])('%j — отказ, понятно к какому полю: %s', async (patch, message) => {
        const { saver, stored } = widgetsWorld();

        await expect(saver.save('report-sales', patch, null)).rejects.toThrow(
            message,
        );
        expect(stored()).toEqual({});
    });

    it('несколько ошибок — названы все', async () => {
        await expect(
            widgetsWorld().saver.save(
                'report-sales',
                { title: '', frontUrl: 'x' },
                null,
            ),
        ).rejects.toThrow(
            /^Название не может быть пустым; Адрес фронта: адрес /,
        );
    });

    it('пустая правка ничего не пишет', async () => {
        const { saver, settings } = widgetsWorld();
        const save = jest.spyOn(settings, 'save');

        const saved = await saver.save('report-sales', {}, 'vadim');

        expect(saved.code).toBe('report-sales');
        expect(save).not.toHaveBeenCalled();
    });

    it('неизвестный код — 404', async () => {
        const { saver, stored } = widgetsWorld();

        await expect(
            saver.save('no-such-widget', { title: 'Отчёт' }, null),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(stored()).toEqual({});
    });
});
