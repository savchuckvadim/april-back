import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
import { PORTAL_VIEW_MESSAGES } from '../portal-view.const';
import {
    tableViewChanges,
    tableViewFromSettings,
    tableViewSettingsPatch,
    touchesTableView,
} from '../portal-view-table.util';
import { viewFromSettings } from '../portal-view.util';
import {
    buildUseCase,
    DEFAULT_VIEW,
    DOMAIN,
    GROUP_ACCESS,
    settingValues,
    SUPER_USER_ACCESS,
    USER_ID,
} from './portal-view.fixtures';

/**
 * «Настройки отчёта»: быстрые периоды в шапке (ключ
 * report_view_quick_periods, 15.12.2026). По умолчанию выключено; менять
 * может только суперпользователь, как и вид таблиц.
 */
const base = { domain: DOMAIN, requesterUserId: USER_ID };
const saveRequest = (
    fields: Partial<PortalViewSaveRequestDto>,
): PortalViewSaveRequestDto => ({ ...base, ...fields });

/** Пайп как на проде: whitelist и неявное приведение типов. */
const pipe = createGlobalValidationPipe();
const validateSave = (
    body: Record<string, unknown>,
): Promise<PortalViewSaveRequestDto> =>
    pipe.transform(
        { ...base, ...body },
        { type: 'body', metatype: PortalViewSaveRequestDto },
    ) as Promise<PortalViewSaveRequestDto>;

describe('быстрые периоды портала: из настроек и в настройки', () => {
    it('ничего не сохранено — выключено', () => {
        expect(viewFromSettings(settingValues())).toEqual(DEFAULT_VIEW);
        expect(DEFAULT_VIEW.quickPeriods).toBe(false);
    });

    it('включено читается; чужой тип — выключено', () => {
        expect(
            viewFromSettings(settingValues({ reportViewQuickPeriods: true }))
                .quickPeriods,
        ).toBe(true);
        expect(
            tableViewFromSettings({
                reportViewTableGroups: false,
                reportViewTableHeader: 'full',
                reportViewQuickPeriods: 'да' as unknown as boolean,
            }).quickPeriods,
        ).toBe(false);
    });

    it('изменения: только переданное, null — «не менять», патч ключа', () => {
        expect(tableViewChanges({ quickPeriods: null })).toEqual({});
        const changes = tableViewChanges({ quickPeriods: false });
        expect(changes).toEqual({ quickPeriods: false });
        expect(touchesTableView(changes)).toBe(true);
        expect(tableViewSettingsPatch(changes)).toEqual({
            reportViewQuickPeriods: false,
        });
        expect(
            tableViewSettingsPatch({ tableGroups: true }),
        ).not.toHaveProperty('reportViewQuickPeriods');
    });
});

describe('PortalViewSaveRequestDto: быстрые периоды', () => {
    it('только «да»/«нет»', async () => {
        expect((await validateSave({ quickPeriods: true })).quickPeriods).toBe(
            true,
        );
        await expect(
            validateSave({ quickPeriods: 'да' }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
        ['false', false],
        ['0', false],
        ['true', true],
        ['1', true],
        [false, false],
    ])(
        'флаг строкой или числом (%p) под глобальным пайпом — %p, а не «непустая строка = да»',
        async (value, expected) => {
            const dto = await validateSave({ quickPeriods: value });
            expect(dto.quickPeriods).toBe(expected);
        },
    );

    it('нераспознанный флаг («да») — 400 с понятным текстом, а не true', async () => {
        const error = await validateSave({ quickPeriods: 'да' }).then(
            () => null,
            (reason: BadRequestException) => reason,
        );
        expect(error).toBeInstanceOf(BadRequestException);
        expect(JSON.stringify(error?.getResponse())).toContain(
            PORTAL_VIEW_MESSAGES.tableViewFlag,
        );
    });
});

describe('PortalViewUseCase: быстрые периоды портала', () => {
    it('get: по умолчанию false, true из настройки', async () => {
        const off = buildUseCase(GROUP_ACCESS);
        expect((await off.useCase.get(base)).view.quickPeriods).toBe(false);

        const on = buildUseCase(GROUP_ACCESS);
        on.reader.read.mockResolvedValue({
            ...DEFAULT_VIEW,
            quickPeriods: true,
        });
        expect((await on.useCase.get(base)).view.quickPeriods).toBe(true);
    });

    it('save: суперпользователь пишет ключ', async () => {
        const { useCase, writer } = buildUseCase(SUPER_USER_ACCESS);
        await useCase.save(saveRequest({ quickPeriods: true }));
        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({ reportViewQuickPeriods: true }),
        );
    });

    it('save: руководителю группы — 403, ничего не пишется', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);
        await expect(
            useCase.save(saveRequest({ quickPeriods: true })),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(writer.write).not.toHaveBeenCalled();
    });

    it('save: не затирает другие поля — в патче только переданное', async () => {
        const { useCase, writer } = buildUseCase(SUPER_USER_ACCESS);
        await useCase.save(saveRequest({ quickPeriods: false }));
        const [, patch] = writer.write.mock.calls[0] as [
            string,
            Record<string, unknown>,
        ];
        expect(patch).toHaveProperty('reportViewQuickPeriods', false);
        for (const key of [
            'reportViewTableGroups',
            'reportViewTableHeader',
            'reportViewChartsEnabled',
            'reportViewClientTypeCommerceMerge',
        ]) {
            expect(patch).not.toHaveProperty(key);
        }
    });
});
