import 'reflect-metadata';
import { CallReportModule } from '../../call-report.module';
import { ConversationSourceService } from '../conversation-source.service';

/**
 * Сервис источника разбора зарегистрирован в модуле разбора звонков и больше
 * нигде. Доступность его зависимостей проверяет общий тест DI-графа модуля
 * (call-report-module-di.spec.ts).
 */
describe('ConversationSourceService в модулях', () => {
    it('зарегистрирован в провайдерах CallReportModule', () => {
        const providers = Reflect.getMetadata(
            'providers',
            CallReportModule,
        ) as unknown[];

        expect(providers).toContain(ConversationSourceService);
    });

    it('в экспорт модуля не выставлен: пока им пользуются только внутри модуля', () => {
        const exported =
            (Reflect.getMetadata('exports', CallReportModule) as
                | unknown[]
                | undefined) ?? [];

        expect(exported).not.toContain(ConversationSourceService);
    });
});
