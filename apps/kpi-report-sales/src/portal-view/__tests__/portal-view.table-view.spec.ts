import 'reflect-metadata';
import {
    BadRequestException,
    ForbiddenException,
    ValidationPipe,
} from '@nestjs/common';
import { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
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
 * «Настройки отчёта»: вид таблиц портала по умолчанию (ключи
 * report_view_table_groups и report_view_table_header, решение владельца
 * 15.12.2026). По умолчанию — как до 15.12; менять может только
 * суперпользователь, руководитель группы — нет.
 */
const base = { domain: DOMAIN, requesterUserId: USER_ID };
const saveRequest = (
    fields: Partial<PortalViewSaveRequestDto>,
): PortalViewSaveRequestDto => ({ ...base, ...fields });

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const validateSave = (
    body: Record<string, unknown>,
): Promise<PortalViewSaveRequestDto> =>
    pipe.transform(
        { ...base, ...body },
        { type: 'body', metatype: PortalViewSaveRequestDto },
    ) as Promise<PortalViewSaveRequestDto>;

describe('вид таблиц портала: из настроек и в настройки', () => {
    it('ничего не сохранено — групп нет, полные названия', () => {
        expect(tableViewFromSettings(settingValues())).toEqual({
            tableGroups: false,
            tableHeaderMode: 'full',
            quickPeriods: false,
        });
        expect(viewFromSettings(settingValues())).toEqual(DEFAULT_VIEW);
    });

    it('сохранённое читается; чужой тип и неизвестный вид — по умолчанию', () => {
        expect(
            viewFromSettings(
                settingValues({
                    reportViewTableGroups: true,
                    reportViewTableHeader: 'icons',
                }),
            ),
        ).toEqual({
            ...DEFAULT_VIEW,
            tableGroups: true,
            tableHeaderMode: 'icons',
        });
        expect(
            tableViewFromSettings({
                reportViewTableGroups: 'да' as unknown as boolean,
                reportViewTableHeader: 'tiny',
                reportViewQuickPeriods: 0 as unknown as boolean,
            }),
        ).toEqual({
            tableGroups: false,
            tableHeaderMode: 'full',
            quickPeriods: false,
        });
    });

    it('изменения — только переданные поля; null — «не менять»', () => {
        expect(tableViewChanges({})).toEqual({});
        expect(
            tableViewChanges({ tableGroups: null, tableHeaderMode: null }),
        ).toEqual({});
        const changes = tableViewChanges({
            tableGroups: false,
            tableHeaderMode: 'short',
        });
        expect(changes).toEqual({
            tableGroups: false,
            tableHeaderMode: 'short',
        });
        expect(touchesTableView(changes)).toBe(true);
        expect(touchesTableView({})).toBe(false);
        expect(tableViewSettingsPatch(changes)).toEqual({
            reportViewTableGroups: false,
            reportViewTableHeader: 'short',
        });
    });
});

describe('PortalViewSaveRequestDto: вид таблиц', () => {
    it('группы — только «да»/«нет», шапка — только из трёх видов', async () => {
        const dto = await validateSave({
            tableGroups: true,
            tableHeaderMode: 'icons',
        });
        expect(dto.tableGroups).toBe(true);
        expect(dto.tableHeaderMode).toBe('icons');
        await expect(
            validateSave({ tableGroups: 'да' }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
            validateSave({ tableHeaderMode: 'tiny' }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });
});

describe('PortalViewUseCase: вид таблиц портала', () => {
    it('get: право на вид таблиц — только у суперпользователя', async () => {
        const leader = buildUseCase(GROUP_ACCESS);
        const leaderResponse = await leader.useCase.get(base);
        expect(leaderResponse.canEdit).toBe(true);
        expect(leaderResponse.canEditTableView).toBe(false);
        expect(leaderResponse.view.tableGroups).toBe(false);
        expect(leaderResponse.view.tableHeaderMode).toBe('full');

        const superUser = buildUseCase(SUPER_USER_ACCESS);
        expect((await superUser.useCase.get(base)).canEditTableView).toBe(true);
    });

    it('save: суперпользователь пишет оба ключа, в журнал — поля', async () => {
        const { useCase, writer } = buildUseCase(SUPER_USER_ACCESS);

        const response = await useCase.save(
            saveRequest({ tableGroups: true, tableHeaderMode: 'short' }),
        );

        expect(writer.write).toHaveBeenCalledWith(
            DOMAIN,
            expect.objectContaining({
                reportViewTableGroups: true,
                reportViewTableHeader: 'short',
            }),
        );
        expect(response.canEditTableView).toBe(true);
    });

    it('save: руководителю группы вид таблиц нельзя — 403, ничего не пишется', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);
        await expect(
            useCase.save(saveRequest({ tableGroups: true })),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(
            useCase.save(saveRequest({ tableHeaderMode: 'icons' })),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(writer.write).not.toHaveBeenCalled();
    });

    it('save: остальные настройки руководитель меняет, как раньше', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);
        const response = await useCase.save(
            saveRequest({ chartsEnabled: false }),
        );
        const [, patch] = writer.write.mock.calls[0] as [
            string,
            Record<string, unknown>,
        ];
        expect(patch).toMatchObject({ reportViewChartsEnabled: false });
        expect(patch).not.toHaveProperty('reportViewTableGroups');
        expect(patch).not.toHaveProperty('reportViewTableHeader');
        expect(response.canEdit).toBe(true);
        expect(response.canEditTableView).toBe(false);
    });
});
