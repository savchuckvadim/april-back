import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import {
    BxDepartmentStructureService,
    BxSuperUserService,
} from '@lib/bx-department';
import {
    EBxDepartmentHeadType,
    type BxDepartmentStructureResponseDto,
} from '@lib/bx-department/dto/bx-department-structure.dto';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    PLAN_ACCESS_UNAVAILABLE_MESSAGE,
    PLAN_DAYS_LOG_TAG,
} from '../by-day/constants/plan-days.const';
import {
    PLAN_PORTAL_PERIMETER,
    planPerimeterOf,
    type PlanPerimeter,
} from '../domain/plan-perimeter.util';

/** Текст отказа: кто вправе менять планы. */
export const PLAN_EDIT_FORBIDDEN_MESSAGE =
    'Менять планы может руководитель отдела продаж или руководитель над ' +
    'отделами продаж (ЦУП) и суперпользователь April.';

/** Чем руководит тот, кто настраивает планы: ОП или ЦУП. */
export const PLAN_EDITOR_HEAD_TYPES: readonly EBxDepartmentHeadType[] = [
    EBxDepartmentHeadType.op,
    EBxDepartmentHeadType.cup,
];

/** Настройки видимости, сбой чтения которых не даёт проверить право. */
const PLAN_UNREAD_SETTINGS = {
    forced: 'видимость «Отдел продаж»',
    employeeDefault: 'уровень рядовых kpi-sales (visibility_employee_default)',
} as const;
type PlanUnreadSetting = keyof typeof PLAN_UNREAD_SETTINGS;

/**
 * Какие из непрочитанных настроек мешают ответить: принудительная
 * видимость могла бы поднять роль и расширить периметр — всегда;
 * уровень рядовых роль не меняет, а периметр расширяет — только тому, у
 * кого право есть (руководителю ОП).
 */
const blockingSettings = (
    unread: ReadonlySet<PlanUnreadSetting>,
    mayEdit: boolean,
): PlanUnreadSetting[] =>
    [...unread].filter(
        setting =>
            setting === 'forced' || (setting === 'employeeDefault' && mayEdit),
    );

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Вправе ли пользователь настраивать планы — фронтовое `PLANS_CONFIGURE`
 * один в один (`front/apps/kpi-sales/modules/shared/access/
 * access.rules.ts`): суперпользователь вендора или headOf op/cup. Чистая
 * функция.
 */
export function mayConfigurePlans(
    headOf: EBxDepartmentHeadType | null,
    isSuperUser: boolean,
): boolean {
    return (
        isSuperUser ||
        (headOf !== null && PLAN_EDITOR_HEAD_TYPES.includes(headOf))
    );
}

/**
 * Право на планы (нормы, дни, правки числа, перенос, «записать зеркало
 * сейчас», чтения с причинами отсутствий, старое сохранение полей и
 * конфига) и периметр: тот же источник, что у фронта. Фронт берёт headOf
 * и список видимых сотрудников из ручки структуры отделов продаж с флагом
 * `applyEmployeeDefault` (`BxDepartmentStructureService.getStructure`),
 * суперпользователя — из той же структуры (vendor_super_users). Здесь:
 * суперпользователь (`BxSuperUserService`) — сразу да, весь портал; иначе
 * `currentUser` структуры с тем же флагом: право — headOf op/cup (уровень
 * видимости роль не поднимает), периметр — `planPerimeterOf`.
 *
 * 403 «Не удалось проверить права, повторите позже» (а не молчаливое «нет
 * права» и не молча суженный периметр): сбой структуры или проверки
 * суперпользователя; не прочиталась настройка, которая могла бы поднять
 * роль или расширить периметр, — принудительная видимость («Отдел
 * продаж»: роль и периметр) или уровень рядовых kpi-sales
 * `visibility_employee_default` (периметр руководителя ОП; рядовому
 * права не даёт — ему обычное «нет права»). Только ЦУП при таком сбое
 * проходит: его периметр — весь портал, шире настройки не сделают. Без
 * bitrix-состояния.
 */
@Injectable()
export class PlanEditAccessService {
    private readonly logger = new Logger(PlanEditAccessService.name);

    constructor(
        private readonly structure: BxDepartmentStructureService,
        private readonly superUsers: BxSuperUserService,
    ) {}

    /**
     * Нет права — 403; проверить не удалось — 403 «повторите позже». Есть —
     * периметр пользователя.
     */
    async assertCanEdit(
        domain: string,
        requesterUserId: string,
    ): Promise<PlanPerimeter> {
        const userId = Number(requesterUserId);
        if (await this.isSuperUser(domain, userId)) {
            return PLAN_PORTAL_PERIMETER;
        }
        const { structure, unread } = await this.structureOf(domain, userId);
        const { headOf } = structure.currentUser;
        if (headOf === EBxDepartmentHeadType.cup) {
            return planPerimeterOf(structure);
        }
        const mayEdit = mayConfigurePlans(headOf, false);
        const blocking = blockingSettings(unread, mayEdit);
        if (blocking.length) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: право и периметр планов пользователя ${userId} не проверены — ` +
                    `не прочитались настройки: ${blocking.map(item => PLAN_UNREAD_SETTINGS[item]).join(', ')}`,
            );
            throw new ForbiddenException(PLAN_ACCESS_UNAVAILABLE_MESSAGE);
        }
        if (mayEdit) return planPerimeterOf(structure);
        throw new ForbiddenException(PLAN_EDIT_FORBIDDEN_MESSAGE);
    }

    /**
     * Старые ручки (`targets/save`, `config/save`): requesterUserId пришёл —
     * проверка права (периметр не применяется — как на проде); нет (фронт
     * на проде его не шлёт; null — то же) — без проверки, одна строка в
     * журнал.
     */
    async assertCanEditIfKnown(
        route: string,
        domain: string,
        requesterUserId: string | null | undefined,
    ): Promise<void> {
        if (requesterUserId !== undefined && requesterUserId !== null) {
            await this.assertCanEdit(domain, requesterUserId);
            return;
        }
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${domain}: ${route} без requesterUserId — право не проверено (как на проде, старый фронт)`,
        );
    }

    private async isSuperUser(
        domain: string,
        userId: number,
    ): Promise<boolean> {
        try {
            return await this.superUsers.isSuperUser(domain, userId);
        } catch (error) {
            throw this.unavailable(domain, userId, error);
        }
    }

    /** Структура продаж как у фронта и какие настройки видимости не прочитались. */
    private async structureOf(
        domain: string,
        userId: number,
    ): Promise<{
        structure: BxDepartmentStructureResponseDto;
        unread: ReadonlySet<PlanUnreadSetting>;
    }> {
        const unread = new Set<PlanUnreadSetting>();
        try {
            const structure = await this.structure.getStructure(
                domain,
                EDepartamentGroup.sales,
                userId,
                false,
                {
                    applyEmployeeDefault: true,
                    onForcedVisibilityUnavailable: () => {
                        unread.add('forced');
                    },
                    onEmployeeDefaultUnavailable: () => {
                        unread.add('employeeDefault');
                    },
                },
            );
            return { structure, unread };
        } catch (error) {
            throw this.unavailable(domain, userId, error);
        }
    }

    private unavailable(
        domain: string,
        userId: number,
        error: unknown,
    ): ForbiddenException {
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${domain}: право на планы пользователя ${userId} не проверено — ${messageOf(error)}`,
        );
        return new ForbiddenException(PLAN_ACCESS_UNAVAILABLE_MESSAGE);
    }
}
