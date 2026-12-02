import { Global, Module } from '@nestjs/common';
import { PORTAL_SESSION_VIEW_AS_CHECK } from '@lib/auth';
import { BxDepartmentModule } from '@lib/bx-department';
import { SuperUserViewAsCheck } from './super-user-view-as.check';

/**
 * Порт «Смотреть как…» для PortalSessionGuard (`@lib/auth`): чужой
 * requesterUserId в теле допустим, если владелец ключа сессии —
 * суперпользователь вендора на портале ({@link SuperUserViewAsCheck}).
 *
 * `@Global()`: guard ручки Nest создаёт в модуле её контроллера (about,
 * brief, style, rop-mark, portal-view и другие — каждый импортирует
 * PortalSessionModule), и порт должен быть виден всем им без правки их
 * импортов. Подключается один раз — в корневом модуле приложения.
 * BxDepartmentModule корень импортирует и сам: новых роутов здесь нет.
 */
@Global()
@Module({
    imports: [BxDepartmentModule],
    providers: [
        {
            provide: PORTAL_SESSION_VIEW_AS_CHECK,
            useClass: SuperUserViewAsCheck,
        },
    ],
    exports: [PORTAL_SESSION_VIEW_AS_CHECK],
})
export class PortalSessionViewAsModule {}
