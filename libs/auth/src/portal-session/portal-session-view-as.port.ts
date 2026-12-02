/**
 * Порт «Смотреть как…» для {@link PortalSessionGuard}.
 *
 * В режиме «Смотреть как…» фронт шлёт в теле `requesterUserId`
 * просматриваемого сотрудника, а ключ сессии (Bearer) принадлежит реальному
 * пользователю. Кому можно смотреть за других, решает приложение (например,
 * по списку суперпользователей вендора), а не библиотека: `@lib/auth` не
 * зависит от структуры отделов и таблиц портала.
 *
 * Порт необязателен: приложение, которое не дало провайдер токена, получает
 * прежнее строгое сравнение `requesterUserId` с пользователем сессии.
 */
export const PORTAL_SESSION_VIEW_AS_CHECK = Symbol(
    'PORTAL_SESSION_VIEW_AS_CHECK',
);

export interface PortalSessionViewAsCheck {
    /**
     * Вправе ли владелец ключа сессии смотреть витрину от имени других
     * сотрудников своего портала.
     *
     * @param domain домен портала из ключа сессии
     * @param sessionUserId Bitrix-id владельца ключа (строкой, как в JWT)
     */
    canViewAs(domain: string, sessionUserId: string): Promise<boolean>;
}
