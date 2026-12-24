import { Global, Module } from '@nestjs/common';
import { WsService } from './ws.service';
import { WsGateway } from './ws.gateway';
import { WsRelayService } from './ws-relay.service';
import {
    WS_RELAY_CLIENT_FACTORY,
    WS_RELAY_INSTANCE_ID,
    createWsRelayClients,
} from './ws-relay.clients';
import { computeWsInstanceId } from './ws-relay.config';

// ConfigService для пересылки берётся из глобального ConfigModule приложения —
// так же, как у RedisService.
@Global() // чтобы можно было импортировать один раз на весь проект
@Module({
    providers: [
        WsGateway,
        WsService,
        WsRelayService,
        { provide: WS_RELAY_CLIENT_FACTORY, useValue: createWsRelayClients },
        { provide: WS_RELAY_INSTANCE_ID, useFactory: computeWsInstanceId },
    ],
    exports: [WsService], // только сервис экспортируем
})
export class WsModule {}
