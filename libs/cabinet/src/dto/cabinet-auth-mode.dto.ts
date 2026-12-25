import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString } from 'class-validator';
import { BITRIX_AUTH_MODES, type BitrixAuthMode } from '@lib/pbx';
import {
    AUTH_MODE_CHECK_STATUSES,
    AUTH_MODE_CHECK_STEPS,
    type AuthModeCheckStatus,
    type AuthModeCheckStep,
} from '../admin/auth-mode/cabinet-auth-mode.constants';
import type { AuthModeState } from '../admin/auth-mode/auth-mode-state';
import type {
    AuthModeCheck,
    AuthModeStepResult,
} from '../admin/auth-mode/cabinet-auth-mode.service';

/** Режимы, на которые админка переключает кнопкой (без `auto`). */
export const SWITCHABLE_AUTH_MODES = [
    'webhook',
    'app',
] as const satisfies readonly BitrixAuthMode[];
export type SwitchableAuthMode = (typeof SWITCHABLE_AUTH_MODES)[number];

export class AuthModeStateDto implements AuthModeState {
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

export class AuthModeStepDto implements AuthModeStepResult {
    @ApiProperty({
        description:
            'Код шага проверки готовности к OAuth; шаги идут по порядку: install → token → scopes → portal_model → webhook.',
        enum: AUTH_MODE_CHECK_STEPS,
        example: 'scopes',
    })
    step!: AuthModeCheckStep;

    @ApiProperty({
        description: 'Название шага по-русски для показа в админке.',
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

export class AuthModeCheckDto implements AuthModeCheck {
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
        type: String,
        enum: SWITCHABLE_AUTH_MODES,
        example: 'app',
    })
    @IsString()
    @IsIn(SWITCHABLE_AUTH_MODES)
    mode!: SwitchableAuthMode;
}

export class AuthModeNotReadyDto {
    @ApiProperty({
        description: 'Почему портал не переведён на OAuth.',
        type: String,
        example: 'Портал не готов к переводу на OAuth — см. шаги проверки',
    })
    message!: string;

    @ApiProperty({
        description: 'Шаги проверки, на которых видно, что не готово.',
        type: [AuthModeStepDto],
    })
    steps!: AuthModeStepDto[];
}
