import { PortalSessionProtected } from '@lib/auth';

/**
 * Запись шаблонов, которые правят и сотрудники портала (в конструкторе), и
 * админка: проходит сессия портала или вход админки.
 *
 * Режим общий с остальными ручками фрейма — `PORTAL_SESSION_GUARD_MODE`:
 * `report` пишет запросы без токена в журнал и пропускает их, `enforce`
 * отклоняет. Пока работает старая версия конструктора (токен она не шлёт),
 * на проде стоит `report`. Кто что правит — README рядом.
 */
export const TemplateEditorProtected = (): MethodDecorator =>
    PortalSessionProtected({ vendor: true, viewAs: false });
