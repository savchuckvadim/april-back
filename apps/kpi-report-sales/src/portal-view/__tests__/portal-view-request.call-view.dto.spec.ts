import 'reflect-metadata';
import type { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { PortalViewCallViewChangesDto } from '../dto/portal-view-call-view.dto';
import { PortalViewSaveRequestDto } from '../dto/portal-view-request.dto';
import { PORTAL_VIEW_MESSAGES } from '../portal-view.const';

/** Проверка тела теми же правилами, что и на проде (глобальный пайп). */
const pipe = createGlobalValidationPipe();
const base = { domain: 'gsr.bitrix24.ru', requesterUserId: '447' };

const validateSave = (
    body: Record<string, unknown>,
): Promise<PortalViewSaveRequestDto> =>
    pipe.transform(
        { ...base, ...body },
        { type: 'body', metatype: PortalViewSaveRequestDto },
    ) as Promise<PortalViewSaveRequestDto>;

const messageOf = async (body: Record<string, unknown>): Promise<string> => {
    try {
        await validateSave(body);
    } catch (error) {
        return JSON.stringify((error as BadRequestException).getResponse());
    }
    return '';
};

describe('PortalViewSaveRequestDto: вид разбора звонка', () => {
    it('без callView — поле не появляется', async () => {
        const dto = await validateSave({});
        expect(dto.callView).toBeUndefined();
    });

    it('допустимые значения проходят, неизвестные поля срезаются', async () => {
        const dto = await validateSave({
            callView: {
                mode: 'goal',
                hideScores: true,
                hideBase: false,
                hideChecklists: true,
                recommendations: 'leaders',
                summaryNumber: false,
                extra: 'лишнее',
            },
        });
        expect(dto.callView).toBeInstanceOf(PortalViewCallViewChangesDto);
        expect({ ...dto.callView }).toEqual({
            mode: 'goal',
            hideScores: true,
            hideBase: false,
            hideChecklists: true,
            recommendations: 'leaders',
            summaryNumber: false,
        });
    });

    it('частичный объект проходит', async () => {
        const dto = await validateSave({
            callView: { recommendations: 'none' },
        });
        expect({ ...dto.callView }).toEqual({ recommendations: 'none' });
    });

    it('неизвестная раскладка — 400 с понятным текстом', async () => {
        const message = await messageOf({ callView: { mode: 'compact' } });
        expect(message).toContain(PORTAL_VIEW_MESSAGES.callViewMode);
    });

    it('неизвестный вариант рекомендаций — 400 с понятным текстом', async () => {
        const message = await messageOf({
            callView: { recommendations: 'managers' },
        });
        expect(message).toContain(PORTAL_VIEW_MESSAGES.callViewRecommendations);
    });

    it.each([
        ['false', false],
        ['0', false],
        [0, false],
        ['true', true],
        ['1', true],
        [false, false],
        [true, true],
    ])(
        'флаг %p читается как %p, а не как «непустое — значит да»',
        async (raw, expected) => {
            const dto = await validateSave({
                callView: {
                    hideScores: raw,
                    hideBase: raw,
                    hideChecklists: raw,
                    summaryNumber: raw,
                },
            });
            expect({ ...dto.callView }).toEqual({
                hideScores: expected,
                hideBase: expected,
                hideChecklists: expected,
                summaryNumber: expected,
            });
        },
    );

    it.each([['ага'], [5], [-1], [{}], [['true']]])(
        'флаг не того вида (%p) — 400 с понятным текстом',
        async raw => {
            for (const field of [
                'hideScores',
                'hideBase',
                'hideChecklists',
                'summaryNumber',
            ]) {
                const message = await messageOf({
                    callView: { [field]: raw },
                });
                expect(message).toContain(PORTAL_VIEW_MESSAGES.callViewFlag);
            }
        },
    );

    it('вид разбора не объектом — 400 с понятным текстом', async () => {
        const message = await messageOf({ callView: 'hide' });
        expect(message).toContain(PORTAL_VIEW_MESSAGES.callViewShape);
    });

    it('тексты ошибок — по-русски', () => {
        for (const key of [
            'callViewShape',
            'callViewMode',
            'callViewRecommendations',
            'callViewFlag',
        ] as const) {
            expect(PORTAL_VIEW_MESSAGES[key]).toMatch(/[а-яё]/i);
        }
    });
});
