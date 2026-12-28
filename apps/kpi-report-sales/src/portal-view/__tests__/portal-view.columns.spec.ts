import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
import {
    columnsViewChanges,
    columnsViewSettingsPatch,
    touchesColumnsView,
} from '../portal-view-columns.util';
import { PORTAL_VIEW_LIMITS } from '../portal-view.const';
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
 * «Настройки отчёта»: колонки таблицы событий по умолчанию и «Применить
 * всем» (ключи report_view_columns, report_view_columns_for_all_at).
 */
const base = { domain: DOMAIN, requesterUserId: USER_ID };
const SAVED_AT = '2026-12-28T10:15:00.000Z';

const pipe = createGlobalValidationPipe();
const validateSave = (
    body: Record<string, unknown>,
): Promise<PortalViewSaveRequestDto> =>
    pipe.transform(
        { ...base, ...body },
        { type: 'body', metatype: PortalViewSaveRequestDto },
    ) as Promise<PortalViewSaveRequestDto>;

describe('колонки портала: из настроек и в настройки', () => {
    it('ничего не сохранено — пусто (видны все), всем не применяли', () => {
        const view = viewFromSettings(settingValues());
        expect(view).toEqual(DEFAULT_VIEW);
        expect(view.defaultColumns).toEqual([]);
        expect(view.columnsForAllAt).toBeNull();
    });

    it('список читается по порядку, мусор и повторы отбрасываются', () => {
        const view = viewFromSettings(
            settingValues({
                reportViewColumns:
                    'call_done, presentation_done,call_done,Не код,,sent_to_decision',
                reportViewColumnsForAllAt: SAVED_AT,
            }),
        );
        expect(view.defaultColumns).toEqual([
            'call_done',
            'presentation_done',
            'sent_to_decision',
        ]);
        expect(view.columnsForAllAt).toBe(SAVED_AT);
    });

    it('нечитаемая дата «всем» — как будто не применяли', () => {
        expect(
            viewFromSettings(
                settingValues({ reportViewColumnsForAllAt: 'вчера' }),
            ).columnsForAllAt,
        ).toBeNull();
    });

    it('null и false — «не менять»; пустой список — «видны все»', () => {
        expect(
            columnsViewChanges({
                defaultColumns: null,
                applyColumnsToAll: false,
            }),
        ).toEqual({});
        const changes = columnsViewChanges({ defaultColumns: [] });
        expect(touchesColumnsView(changes)).toBe(true);
        expect(columnsViewSettingsPatch(changes, SAVED_AT)).toEqual({
            reportViewColumns: '',
        });
    });

    it('«Применить всем» запоминает момент сохранения', () => {
        const changes = columnsViewChanges({
            defaultColumns: ['call_done'],
            applyColumnsToAll: true,
        });
        expect(columnsViewSettingsPatch(changes, SAVED_AT)).toEqual({
            reportViewColumns: 'call_done',
            reportViewColumnsForAllAt: SAVED_AT,
        });
    });
});

describe('PortalViewSaveRequestDto: колонки портала', () => {
    it('коды принимаются, «применить всем» — только «да»/«нет»', async () => {
        const dto = await validateSave({
            defaultColumns: ['call_done', 'call_done__ct__state'],
            applyColumnsToAll: true,
        });
        expect(dto.defaultColumns).toEqual([
            'call_done',
            'call_done__ct__state',
        ]);
        expect(dto.applyColumnsToAll).toBe(true);
        await expect(
            validateSave({ applyColumnsToAll: 'ага' }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('чужой формат кода и слишком длинный список — 400', async () => {
        await expect(
            validateSave({ defaultColumns: ['Звонок'] }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
            validateSave({
                defaultColumns: Array.from(
                    { length: PORTAL_VIEW_LIMITS.columns + 1 },
                    (_, index) => `code_${index}`,
                ),
            }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });
});

describe('PortalViewUseCase.save: колонки портала', () => {
    it.each([
        ['набор', { defaultColumns: ['call_done'] }],
        ['«применить всем»', { applyColumnsToAll: true }],
    ])('руководителю %s менять нельзя', async (_, fields) => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);
        await expect(
            useCase.save({ ...base, ...fields }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(writer.write).not.toHaveBeenCalled();
    });

    it('суперпользователь сохраняет набор и применяет всем одним запросом', async () => {
        const { useCase, writer } = buildUseCase(SUPER_USER_ACCESS);
        await useCase.save({
            ...base,
            defaultColumns: ['call_done', 'call_done'],
            applyColumnsToAll: true,
        });
        const [, patch] = writer.write.mock.calls[0] as [
            string,
            Record<string, unknown>,
        ];
        expect(patch.reportViewColumns).toBe('call_done');
        expect(patch.reportViewColumnsForAllAt).toBe(patch.reportViewUpdatedAt);
    });

    it('руководитель меняет остальное, не задевая колонки', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);
        await useCase.save({
            ...base,
            chartsEnabled: false,
            applyColumnsToAll: false,
        });
        const [, patch] = writer.write.mock.calls[0] as [string, object];
        expect(patch).not.toHaveProperty('reportViewColumns');
        expect(patch).not.toHaveProperty('reportViewColumnsForAllAt');
    });
});
