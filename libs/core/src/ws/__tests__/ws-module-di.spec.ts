import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { WsModule } from '../ws.module';
import { WsService } from '../ws.service';
import { WsRelayService } from '../ws-relay.service';
import { WS_RELAY_CLIENT_FACTORY } from '../ws-relay.clients';
import { WS_CLUSTER_ENV } from '../ws-relay.config';

/**
 * Настоящая сборка WsModule контейнером Nest. Остальные тесты папки создают
 * сервисы вручную и ошибку в графе зависимостей не увидели бы: приложение
 * с такой ошибкой не стартует (боевой случай 27.08.2026 — 502 из-за
 * забытого импорта). ConfigService берётся из глобального ConfigModule —
 * так же, как в приложениях, которые подключают WsModule.
 */
describe('WsModule: граф зависимостей', () => {
    const savedFlag = process.env[WS_CLUSTER_ENV];
    let moduleRef: TestingModule | undefined;

    beforeEach(() => {
        delete process.env[WS_CLUSTER_ENV];
    });

    afterEach(async () => {
        await moduleRef?.close();
        moduleRef = undefined;
        if (savedFlag === undefined) {
            delete process.env[WS_CLUSTER_ENV];
        } else {
            process.env[WS_CLUSTER_ENV] = savedFlag;
        }
    });

    const globalConfig = () =>
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true });

    it('собирается своими провайдерами рядом с глобальным ConfigModule', async () => {
        moduleRef = await Test.createTestingModule({
            imports: [globalConfig(), WsModule],
        }).compile();
        await moduleRef.init();

        expect(moduleRef.get(WsService)).toBeInstanceOf(WsService);
        expect(moduleRef.get(WsRelayService)).toBeInstanceOf(WsRelayService);
    });

    it('без флага WS_CLUSTER подключения к Redis не создаются', async () => {
        const createClients = jest.fn();
        moduleRef = await Test.createTestingModule({
            imports: [globalConfig(), WsModule],
        })
            .overrideProvider(WS_RELAY_CLIENT_FACTORY)
            .useValue(createClients)
            .compile();
        await moduleRef.init();

        expect(moduleRef.get(WsRelayService).isEnabled()).toBe(false);
        expect(createClients).not.toHaveBeenCalled();
    });
});
