import { INestApplication, LoggerService } from '@nestjs/common';
import { AppRole } from './app-role';
import { applyRehearsalMode } from './rehearsal-mode';
import { applyStandbyMode } from './standby-mode';

type RoleMode = (
    app: INestApplication,
    logger?: LoggerService,
) => Promise<unknown>;

/**
 * Что роль делает с приложением после инициализации; null — ничего, это
 * рабочий прод. `Record` по всем ролям: новая роль без строки здесь не
 * соберётся — и не запустится молча с работающими кронами.
 */
const ROLE_MODES: Record<AppRole, RoleMode | null> = {
    [AppRole.ACTIVE]: null,
    [AppRole.STANDBY]: applyStandbyMode,
    [AppRole.REHEARSAL]: applyRehearsalMode,
};

/**
 * Привести уже инициализированное приложение к его роли. Вызывать после
 * `app.init()` и до `listen`: кроны и воркеры очередей появляются в хуках
 * жизненного цикла, остановить их можно только после этого.
 */
export const applyAppRole = async (
    app: INestApplication,
    role: AppRole,
    logger?: LoggerService,
): Promise<void> => {
    await ROLE_MODES[role]?.(app, logger);
};
