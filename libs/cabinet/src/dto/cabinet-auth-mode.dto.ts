import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { BITRIX_AUTH_MODES, type BitrixAuthMode } from '@lib/pbx';
import {
    AUTH_MODE_CHECK_STATUSES,
    AUTH_MODE_CHECK_STEPS,
    type AuthModeCheckStatus,
    type AuthModeCheckStep,
} from '../admin/auth-mode/cabinet-auth-mode.constants';

/** Режимы, на которые админка переключает кнопкой (без `auto`). */
export const SWITCHABLE_AUTH_MODES = ['webhook', 'app'] as const;
export type SwitchableAuthMode = (typeof SWITCHABLE_AUTH_MODES)[number];

export class AuthModeStateDto {
    @ApiProperty({
        description:
            'Чем бэкенд ходит в Битрикс24: webhook — вебхук портала, app — токен приложения April (OAuth), auto — токен, если приложение установлено, иначе вебхук.',
        enum: BITRIX_AUTH_MODES,
        example: 'webhook',
    })
    mode!: BitrixAuthMode;

    @ApiProperty({
        description: 'Режим выбран явно; false — действует умолчание auto.',
        type: Boolean,
        example: true,
    })
    stored!: boolean;
}

export class AuthModeStepDto {
    @ApiProperty({
        description: 'Шаг проверки.',
        enum: AUTH_MODE_CHECK_STEPS,
        example: 'scopes',
    })
    step!: AuthModeCheckStep;

    @ApiProperty({
        description: 'Название шага.',
        type: String,
        example: 'У приложения все нужные права',
    })
    title!: string;

    @ApiProperty({
        description:
            'Итог шага: ok; fail — переключать нельзя; warn — можно, но с оговоркой.',
        enum: AUTH_MODE_CHECK_STATUSES,
        example: 'ok',
    })
    status!: AuthModeCheckStatus;

    @ApiProperty({
        description: 'Пояснение для админа.',
        type: String,
        example: 'Все права на месте.',
    })
    message!: string;
}

export class AuthModeCheckDto {
    @ApiProperty({
        description: 'Портал можно переводить на OAuth (ни одного шага fail).',
        type: Boolean,
        example: true,
    })
    ready!: boolean;

    @ApiProperty({
        description: 'Шаги проверки по порядку.',
        type: [AuthModeStepDto],
    })
    steps!: AuthModeStepDto[];
}

export class SwitchAuthModeDto {
    @ApiProperty({
        description:
            'Новый режим: app — перевести на OAuth (только после успешной проверки), webhook — вернуть вебхук.',
        enum: SWITCHABLE_AUTH_MODES,
        example: 'app',
    })
    @IsIn(SWITCHABLE_AUTH_MODES)
    mode!: SwitchableAuthMode;
}
