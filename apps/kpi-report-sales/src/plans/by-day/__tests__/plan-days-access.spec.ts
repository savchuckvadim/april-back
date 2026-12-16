import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PORTAL_SESSION_VIEW_AS_KEY, PortalSessionGuard } from '@lib/auth';
import { PORTAL_SESSION_ENFORCE_KEY } from '@lib/auth/portal-session/portal-session.const';
import { EBxDepartmentHeadType } from '@lib/bx-department/dto/bx-department-structure.dto';
import {
    mayConfigurePlans,
    PlanEditAccessService,
} from '../../services/plan-edit-access.service';
import { PlansController } from '../../plans.controller';
import { PlanDaysController } from '../controllers/plan-days.controller';
import { PlanMirrorController } from '../controllers/plan-mirror.controller';
import { PlanNormsController } from '../controllers/plan-norms.controller';
import { PlanDaySaveRequestDto } from '../dto/plan-day-marks.dto';

const DOMAIN = { domain: 'alfacentr.bitrix24.ru' };

async function errorsOf<T extends object>(
    type: new () => T,
    plain: Record<string, unknown>,
): Promise<string[]> {
    const errors = await validate(plainToInstance(type, plain), {
        whitelist: true,
    });
    return errors.map(error => error.property);
}

describe('ручки планов по дням — права', () => {
    const guardsOf = (target: object): unknown[] =>
        (Reflect.getMetadata(GUARDS_METADATA, target) as unknown[]) ?? [];
    const metaOf = (key: string, target: object): unknown =>
        Reflect.getMetadata(key, target);
    const methodOf = (proto: object, name: string): object =>
        (Object.getOwnPropertyDescriptor(proto, name)?.value as object) ?? {};

    /** Чтения под обычной сессией (как отчёт). */
    const reads: [object, string][] = [
        [PlanDaysController.prototype, 'period'],
        [PlansController.prototype, 'getConfig'],
        [PlansController.prototype, 'getTargets'],
    ];
    /** Чтения с причинами отсутствий — сессия проверяется всегда. */
    const sensitiveReads: [object, string][] = [
        [PlanNormsController.prototype, 'list'],
        [PlanDaysController.prototype, 'calendar'],
    ];
    /** Правки новых ручек — всегда сессия, «Смотреть как…» закрыт. */
    const writes: [object, string][] = [
        [PlanNormsController.prototype, 'add'],
        [PlanNormsController.prototype, 'delete'],
        [PlanNormsController.prototype, 'importLegacy'],
        [PlanDaysController.prototype, 'saveDay'],
        [PlanDaysController.prototype, 'saveOverride'],
        [PlanDaysController.prototype, 'deleteOverride'],
        [PlanMirrorController.prototype, 'run'],
    ];
    /** Старые ручки сохранения — как на проде, без принудительной сессии. */
    const legacyWrites: [object, string][] = [
        [PlansController.prototype, 'saveTargets'],
        [PlansController.prototype, 'saveConfig'],
    ];

    it('все ручки планов — под сессией портала', () => {
        for (const [proto, name] of [
            ...reads,
            ...sensitiveReads,
            ...writes,
            ...legacyWrites,
        ]) {
            expect(guardsOf(methodOf(proto, name))).toContain(
                PortalSessionGuard,
            );
        }
    });

    it('новые правки и чтения с причинами — enforce (сессия проверяется всегда); старые targets/save и config/save — без enforce', () => {
        for (const [proto, name] of [...writes, ...sensitiveReads]) {
            expect(
                metaOf(PORTAL_SESSION_ENFORCE_KEY, methodOf(proto, name)),
            ).toBe(true);
        }
        for (const [proto, name] of [...reads, ...legacyWrites]) {
            expect(
                metaOf(PORTAL_SESSION_ENFORCE_KEY, methodOf(proto, name)),
            ).toBeUndefined();
        }
    });

    it('«Смотреть как…» закрыт на всех правках, открыт на чтениях', () => {
        for (const [proto, name] of [...writes, ...legacyWrites]) {
            expect(
                metaOf(PORTAL_SESSION_VIEW_AS_KEY, methodOf(proto, name)),
            ).toBe(false);
        }
        for (const [proto, name] of [...reads, ...sensitiveReads]) {
            expect(
                metaOf(PORTAL_SESSION_VIEW_AS_KEY, methodOf(proto, name)),
            ).toBeUndefined();
        }
    });

    it('менять планы — как фронтовое PLANS_CONFIGURE: суперпользователь или headOf op/cup; группа и рядовой — нет', () => {
        expect(mayConfigurePlans(EBxDepartmentHeadType.cup, false)).toBe(true);
        expect(mayConfigurePlans(EBxDepartmentHeadType.op, false)).toBe(true);
        expect(mayConfigurePlans(EBxDepartmentHeadType.group, false)).toBe(
            false,
        );
        expect(mayConfigurePlans(null, false)).toBe(false);
        expect(mayConfigurePlans(null, true)).toBe(true);
    });

    function makeAccess(
        currentUser: Record<string, unknown> | Error,
        superUser = false,
        options: {
            settingsDown?: boolean;
            defaultDown?: boolean;
            salesIds?: number[];
        } = {},
    ) {
        const structure = {
            getStructure: jest.fn(
                (
                    _domain: string,
                    _group: string,
                    _userId: number,
                    _reset: boolean,
                    opts: {
                        onForcedVisibilityUnavailable?: (e: unknown) => void;
                        onEmployeeDefaultUnavailable?: (e: unknown) => void;
                    },
                ) => {
                    if (currentUser instanceof Error) {
                        return Promise.reject(currentUser);
                    }
                    if (options.settingsDown) {
                        opts.onForcedVisibilityUnavailable?.(
                            new Error('db down'),
                        );
                    }
                    if (options.defaultDown) {
                        opts.onEmployeeDefaultUnavailable?.(
                            new Error('db down'),
                        );
                    }
                    return Promise.resolve({
                        salesDepartments: (options.salesIds ?? [41]).map(
                            id => ({ department: { ID: id } }),
                        ),
                        currentUser,
                    });
                },
            ),
        };
        const superUsers = {
            isSuperUser: jest.fn().mockResolvedValue(superUser),
        };
        const service = new PlanEditAccessService(
            structure as never,
            superUsers as never,
        );
        return { service, structure, superUsers };
    }

    it('PlanEditAccessService: headOf из структуры отделов продаж с флагом applyEmployeeDefault — тот же источник, что у фронта', async () => {
        const op = makeAccess({
            userId: 1,
            headOf: 'op',
            visibility: 'department',
            headOfDepartmentIds: [41],
            subordinateIds: [25, 31],
        });
        const perimeter = await op.service.assertCanEdit('a.bitrix24.ru', '1');
        expect(op.structure.getStructure).toHaveBeenCalledWith(
            'a.bitrix24.ru',
            'sales',
            1,
            false,
            expect.objectContaining({ applyEmployeeDefault: true }),
        );
        expect([...(perimeter.userIds ?? [])].sort((a, b) => a - b)).toEqual([
            1, 25, 31,
        ]);

        const group = makeAccess({ headOf: 'group', visibility: 'group' });
        await expect(
            group.service.assertCanEdit('a.bitrix24.ru', '2'),
        ).rejects.toThrow('Менять планы может');
    });

    it('уровень видимости роль не поднимает: рядовой с портальным уровнем «весь отдел» — 403', async () => {
        const widened = makeAccess({
            headOf: null,
            visibility: 'all',
            headOfSource: 'portal_default',
        });

        await expect(
            widened.service.assertCanEdit('a.bitrix24.ru', '5'),
        ).rejects.toThrow('Менять планы может');
    });

    it('суперпользователь — без чтения структуры, периметр — весь портал', async () => {
        const superUser = makeAccess(new Error('структура сломана'), true);

        const perimeter = await superUser.service.assertCanEdit(
            'a.bitrix24.ru',
            '447',
        );
        expect(perimeter).toEqual({ userIds: null, allSales: true });
        expect(superUser.structure.getStructure).not.toHaveBeenCalled();
    });

    it('сбой структуры отделов или проверки суперпользователя — 403 «Не удалось проверить права, повторите позже»', async () => {
        const broken = makeAccess(new Error('department.get timeout'));
        await expect(
            broken.service.assertCanEdit('a.bitrix24.ru', '1'),
        ).rejects.toThrow('Не удалось проверить права, повторите позже');

        const superDown = makeAccess({ headOf: 'op' });
        superDown.superUsers.isSuperUser.mockRejectedValue(new Error('db'));
        await expect(
            superDown.service.assertCanEdit('a.bitrix24.ru', '1'),
        ).rejects.toThrow('Не удалось проверить права, повторите позже');
    });

    const OP_USER = {
        userId: 1,
        headOf: 'op',
        visibility: 'department',
        headOfDepartmentIds: [41],
        subordinateIds: [25],
    };
    const UNAVAILABLE = 'Не удалось проверить права, повторите позже';

    it('настройки «Отдел продаж» не прочитались — на новых ручках 403 «повторите позже» и рядовому, и руководителю ОП (периметр молча не сужается)', async () => {
        const member = makeAccess({ headOf: null, visibility: 'own' }, false, {
            settingsDown: true,
        });
        await expect(
            member.service.assertCanEdit('a.bitrix24.ru', '5'),
        ).rejects.toThrow(UNAVAILABLE);

        const op = makeAccess(OP_USER, false, { settingsDown: true });
        await expect(
            op.service.assertCanEdit('a.bitrix24.ru', '1'),
        ).rejects.toThrow(UNAVAILABLE);
    });

    it('старые targets/save и config/save (и перенос, «зеркало сейчас»): у руководителя ОП не прочиталась видимость «Отдел продаж», уровень рядовых или обе — проходит (периметра нет, право от настроек не зависит); ручка с периметром — 403 «повторите позже»', async () => {
        const failures = [
            { settingsDown: true },
            { defaultDown: true },
            { settingsDown: true, defaultDown: true },
        ];

        for (const down of failures) {
            const op = makeAccess(OP_USER, false, down);

            for (const route of ['targets/save', 'config/save']) {
                await expect(
                    op.service.assertCanEditIfKnown(
                        route,
                        'a.bitrix24.ru',
                        '1',
                    ),
                ).resolves.toBeUndefined();
            }
            await expect(
                op.service.assertCanEditWithoutPerimeter('a.bitrix24.ru', '1'),
            ).resolves.toBeUndefined();
            await expect(
                op.service.assertCanEdit('a.bitrix24.ru', '1'),
            ).rejects.toThrow(UNAVAILABLE);
        }
    });

    it('ручки без периметра: рядовой при сбое принудительной видимости — 403 «повторите позже» (настройка могла дать ему право); при сбое только уровня рядовых — обычное «нет права»', async () => {
        const forcedDown = makeAccess(
            { headOf: null, visibility: 'own' },
            false,
            { settingsDown: true },
        );
        await expect(
            forcedDown.service.assertCanEditIfKnown(
                'targets/save',
                'a.bitrix24.ru',
                '5',
            ),
        ).rejects.toThrow(UNAVAILABLE);
        await expect(
            forcedDown.service.assertCanEditWithoutPerimeter(
                'a.bitrix24.ru',
                '5',
            ),
        ).rejects.toThrow(UNAVAILABLE);

        const defaultDown = makeAccess(
            { headOf: null, visibility: 'own' },
            false,
            { defaultDown: true },
        );
        await expect(
            defaultDown.service.assertCanEditIfKnown(
                'config/save',
                'a.bitrix24.ru',
                '5',
            ),
        ).rejects.toThrow('Менять планы может');
    });

    it('уровень рядовых kpi-sales не прочитался — руководителю ОП 403 «повторите позже»; рядовому — обычное «нет права» (роль он не поднимает)', async () => {
        const op = makeAccess(OP_USER, false, { defaultDown: true });
        await expect(
            op.service.assertCanEdit('a.bitrix24.ru', '1'),
        ).rejects.toThrow(UNAVAILABLE);

        const member = makeAccess({ headOf: null, visibility: 'own' }, false, {
            defaultDown: true,
        });
        await expect(
            member.service.assertCanEdit('a.bitrix24.ru', '5'),
        ).rejects.toThrow('Менять планы может');
    });

    it('ЦУП при сбое настроек — как обычно: его периметр весь портал, настройки его не расширят', async () => {
        const cup = makeAccess(
            { userId: 3, headOf: 'cup', visibility: 'all' },
            false,
            { settingsDown: true, defaultDown: true },
        );

        await expect(
            cup.service.assertCanEdit('a.bitrix24.ru', '3'),
        ).resolves.toEqual({ userIds: null, allSales: true });
    });

    it('настройки прочитались — руководитель ОП получает свой периметр', async () => {
        const op = makeAccess(OP_USER);

        const perimeter = await op.service.assertCanEdit('a.bitrix24.ru', '1');

        expect([...(perimeter.userIds ?? [])].sort((a, b) => a - b)).toEqual([
            1, 25,
        ]);
    });

    it('старые ручки: нет requesterUserId (или null) — без проверки (как на проде); есть — проверка', async () => {
        const group = makeAccess({ headOf: 'group' });

        for (const absent of [undefined, null]) {
            await expect(
                group.service.assertCanEditIfKnown(
                    'targets/save',
                    'a.bitrix24.ru',
                    absent,
                ),
            ).resolves.toBeUndefined();
        }
        expect(group.structure.getStructure).not.toHaveBeenCalled();
        await expect(
            group.service.assertCanEditIfKnown(
                'targets/save',
                'a.bitrix24.ru',
                '2',
            ),
        ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('правка без requesterUserId — 400 (автор — пользователь сессии)', async () => {
        expect(
            await errorsOf(PlanDaySaveRequestDto, {
                ...DOMAIN,
                userId: 25,
                day: '2026-12-11',
                share: 1,
            }),
        ).toContain('requesterUserId');
    });
});
