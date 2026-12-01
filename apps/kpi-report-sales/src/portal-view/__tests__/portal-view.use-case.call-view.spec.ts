import { ForbiddenException } from '@nestjs/common';
import type { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
import type { PortalViewState } from '../portal-view.types';
import {
    buildUseCase,
    DEFAULT_VIEW,
    DOMAIN,
    GROUP_ACCESS,
    MANAGER_ACCESS,
    SUPER_USER_ACCESS,
    USER_ID,
} from './portal-view.fixtures';

/**
 * Вид разбора звонка на странице «Настройки отчёта»: читают все, меняет
 * руководитель группы и выше; «кто и когда» — общие с остальным видом
 * отчёта.
 */
const base = { domain: DOMAIN, requesterUserId: USER_ID };

const saveRequest = (
    fields: Partial<PortalViewSaveRequestDto>,
): PortalViewSaveRequestDto => ({ ...base, ...fields });

const STAMP = {
    reportViewUpdatedBy: 'Иванов Пётр',
    reportViewUpdatedAt: '2026-11-25T09:30:00.000Z',
};

describe('PortalViewUseCase: вид разбора звонка', () => {
    beforeEach(() => {
        jest.useFakeTimers({
            now: new Date('2026-11-25T09:30:00.000Z'),
            doNotFake: ['nextTick', 'setImmediate'],
        });
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it('менеджер читает вид разбора, но менять не вправе', async () => {
        const { useCase, reader } = buildUseCase(MANAGER_ACCESS);
        const view: PortalViewState = {
            ...DEFAULT_VIEW,
            callView: {
                ...DEFAULT_VIEW.callView,
                hideScores: true,
                recommendations: 'leaders',
            },
        };
        reader.read.mockResolvedValue(view);

        const response = await useCase.get(base);

        expect(response.view.callView).toEqual(view.callView);
        expect(response.canEdit).toBe(false);
    });

    it('менеджеру сохранить нельзя: 403, ничего не записано', async () => {
        const { useCase, writer } = buildUseCase(MANAGER_ACCESS);

        const call = useCase.save(
            saveRequest({ callView: { hideScores: true } }),
        );

        await expect(call).rejects.toBeInstanceOf(ForbiddenException);
        expect(writer.write).not.toHaveBeenCalled();
    });

    it('руководитель группы: пишутся только переданные поля плюс «кто» и «когда»', async () => {
        const { useCase, writer } = buildUseCase(GROUP_ACCESS);
        const saved: PortalViewState = {
            ...DEFAULT_VIEW,
            callView: {
                ...DEFAULT_VIEW.callView,
                mode: 'goal',
                hideBase: true,
            },
            updatedBy: 'Иванов Пётр',
            updatedAt: '2026-11-25T09:30:00.000Z',
        };
        writer.write.mockResolvedValue(saved);

        const response = await useCase.save(
            saveRequest({ callView: { mode: 'goal', hideBase: true } }),
        );

        expect(writer.write).toHaveBeenCalledWith(DOMAIN, {
            callViewMode: 'goal',
            callViewHideBase: true,
            ...STAMP,
        });
        expect(response.view.callView).toEqual(saved.callView);
        expect(response.canEdit).toBe(true);
    });

    it('суперпользователь: весь вид разбора разом и вместе с другими полями', async () => {
        const { useCase, writer } = buildUseCase(SUPER_USER_ACCESS);

        await useCase.save(
            saveRequest({
                chartsEnabled: false,
                callView: {
                    mode: 'goal',
                    hideScores: true,
                    hideBase: true,
                    hideChecklists: true,
                    recommendations: 'leaders',
                    summaryNumber: false,
                },
            }),
        );

        expect(writer.write).toHaveBeenCalledWith(DOMAIN, {
            reportViewChartsEnabled: false,
            callViewMode: 'goal',
            callViewHideScores: true,
            callViewHideBase: true,
            callViewHideChecklists: true,
            callViewRecommendations: 'leaders',
            callViewSummaryNumber: false,
            ...STAMP,
        });
    });

    it('пустой объект вида разбора — изменений нет: запись не идёт, подписи «менял» нет', async () => {
        const { useCase, writer, author, reader } = buildUseCase(GROUP_ACCESS);

        const response = await useCase.save(saveRequest({ callView: {} }));

        expect(writer.write).not.toHaveBeenCalled();
        expect(author.nameOf).not.toHaveBeenCalled();
        expect(reader.read).toHaveBeenCalledWith(DOMAIN);
        expect(response.view).toEqual(DEFAULT_VIEW);
    });
});
