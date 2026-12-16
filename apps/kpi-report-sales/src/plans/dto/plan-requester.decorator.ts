import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches } from 'class-validator';
import { REQUESTER_USER_ID_PATTERN } from '../by-day/dto/plan-days-common.dto';

/** null — то же, что поля нет (как на проде): дальше видно только undefined. */
const nullAsAbsent = ({ value }: { value: unknown }): unknown =>
    value === null ? undefined : value;

/**
 * Необязательный requesterUserId старых ручек сохранения планов
 * (`targets/save`, `config/save`): фронт на проде его не шлёт — тело без
 * поля (или с null) проходит как раньше. Прислан — право PLANS_CONFIGURE;
 * сверку с сессией делает guard портала, но эти ручки без принудительной
 * проверки: в режиме PORTAL_SESSION_GUARD_MODE=report несовпадение только
 * пишется в журнал, и право проверяется по присланному id.
 */
export function OptionalPlanRequesterUserId(): PropertyDecorator {
    return applyDecorators(
        ApiPropertyOptional({
            description:
                'Bitrix ID пользователя, который сохраняет. Необязателен ' +
                '(старый фронт его не шлёт; null — то же самое): нет — ' +
                'сохранение как раньше, без проверки права. Прислан — ' +
                'сохранять может суперпользователь April или руководитель ' +
                'ОП / ЦУП (иначе 403). Сверка с сессией портала — как у всех ' +
                'ручек без принудительной проверки: в режиме ' +
                'PORTAL_SESSION_GUARD_MODE=report чужой id только пишется в ' +
                'журнал, право тогда проверяется по присланному id; автором ' +
                'записи журнала он становится, только если совпал с ' +
                'пользователем сессии.',
            type: String,
            nullable: true,
            example: '447',
        }),
        Transform(nullAsAbsent),
        IsOptional(),
        IsString(),
        Matches(REQUESTER_USER_ID_PATTERN, {
            message: 'requesterUserId: ожидается Bitrix ID цифрами',
        }),
    );
}
