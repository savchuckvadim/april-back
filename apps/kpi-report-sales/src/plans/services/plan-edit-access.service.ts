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
 * Что проверяется: только право (ручки без периметра — старые
 * `targets/save`, `config/save`, как на проде, и действия на весь портал:
 * перенос полей, «записать зеркало сейчас») или право и периметр (ручки
 * норм, дней, правок, календаря). Значения — для журнала.
 */
const PLAN_ACCESS_SCOPES = {
    right: 'право',
    perimeter: 'право и периметр',
} as const;
type PlanAccessScope = keyof typeof PLAN_ACCESS_SCOPES;

/**
 * Какие из непрочитанных настроек мешают ответить. Настройки видимости
 * только повышают уровень, поэтому мешают лишь там, где могли бы изменить
 * ответ:
 *  - принудительная видимость могла бы дать право тому, у кого его нет по
 *    структуре, — всегда, когда права нет; руководителю ОП — только там,
 *    где считается периметр (могла бы расширить его до ЦУП);
 *  - уровень рядовых роль не меняет, а периметр расширяет — только там,
 *    где считается периметр, и только тому, у кого право есть.
 * Право руководителя ОП на ручках без периметра от настроек не зависит.
 */
const blockingSettings = (
    unread: ReadonlySet<PlanUnreadSetting>,
    mayEdit: boolean,
    scope: PlanAccessScope,
): PlanUnreadSetting[] =>
    [...unread].filter(setting =>
        setting === 'forced'
            ? !mayEdit || scope === 'perimeter'
            : mayEdit && scope === 'perimeter',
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
 * суперпользователя; не прочиталась настройка, которая могла бы изменить
 * ответ (`blockingSettings`), — принудительная видимость («Отдел продаж»:
 * право того, у кого его нет по структуре, и периметр руководителя ОП)
 * или уровень рядовых kpi-sales `visibility_employee_default` (периметр
 * руководителя ОП; рядовому права не даёт — ему обычное «нет права»).
 * ЦУП при таком сбое проходит: его периметр — весь портал, шире настройки
 * не сделают. Ручки без периметра (`assertCanEditWithoutPerimeter`,
 * старые — `assertCanEditIfKnown`) его не считают: руководитель ОП
 * проходит и при сбое настроек — настройки только повышают уровень, его
 * право от них не зависит. Без bitrix-состояния.
 */
@Injectable()
export class PlanEditAccessService {
    private readonly logger = new Logger(PlanEditAccessService.name);

    constructor(
        private readonly structure: BxDepartmentStructureService,
        private readonly superUsers: BxSuperUserService,
    ) {}

    /**
     * Ручки с периметром (нормы, дни, правки, календарь): нет права — 403;
     * проверить право или периметр не удалось — 403 «повторите позже».
     * Есть — периметр пользователя.
     */
    async assertCanEdit(
        domain: string,
        requesterUserId: string,
    ): Promise<PlanPerimeter> {
        return this.check(domain, requesterUserId, 'perimeter');
    }

    /**
     * Ручки без периметра — действия на весь портал (первый перенос полей,
     * «записать зеркало сейчас»): только право. Сбой настроек видимости
     * руководителю ОП не мешает — настройки лишь повышают уровень.
     */
    async assertCanEditWithoutPerimeter(
        domain: string,
        requesterUserId: string,
    ): Promise<void> {
        await this.check(domain, requesterUserId, 'right');
    }

    /**
     * Старые ручки (`targets/save`, `config/save`): requesterUserId пришёл —
     * проверка только права (периметр не применяется — как на проде,
     * поэтому сбой настроек видимости руководителю ОП не мешает); нет
     * (фронт на проде его не шлёт; null — то же) — без проверки, одна
     * строка в журнал.
     */
    async assertCanEditIfKnown(
        route: string,
        domain: string,
        requesterUserId: string | null | undefined,
    ): Promise<void> {
        if (requesterUserId !== undefined && requesterUserId !== null) {
            await this.assertCanEditWithoutPerimeter(domain, requesterUserId);
            return;
        }
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${domain}: ${route} без requesterUserId — право не проверено (как на проде, старый фронт)`,
        );
    }

    /** Право (и периметр — для scope `perimeter`) пользователя. */
    private async check(
        domain: string,
        requesterUserId: string,
        scope: PlanAccessScope,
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
        const blocking = blockingSettings(unread, mayEdit, scope);
        if (blocking.length) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: планы пользователя ${userId} — не проверено ${PLAN_ACCESS_SCOPES[scope]}: ` +
                    `не прочитались настройки: ${blocking.map(item => PLAN_UNREAD_SETTINGS[item]).join(', ')}`,
            );
            throw new ForbiddenException(PLAN_ACCESS_UNAVAILABLE_MESSAGE);
        }
        if (mayEdit) return planPerimeterOf(structure);
        throw new ForbiddenException(PLAN_EDIT_FORBIDDEN_MESSAGE);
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
