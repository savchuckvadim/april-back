import {
    Inject,
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getProcessAppName } from '../call-context/process-app-name';
import {
    WS_PRESENCE_REFRESH_MS,
    WS_PRESENCE_TTL_SEC,
    WS_CLUSTER_ENV,
    isWsClusterEnabled,
    wsPresenceKey,
    wsRelayChannel,
} from './ws-relay.config';
import {
    WS_RELAY_CLIENT_FACTORY,
    WS_RELAY_INSTANCE_ID,
    WsRelayClientFactory,
    WsRelayPubClient,
    WsRelaySubClient,
} from './ws-relay.clients';
import {
    WS_RELAY_VERSION,
    WsRelayHandler,
    WsRelayOutgoing,
    parseWsRelayMessage,
} from './ws-relay.types';

/** Поставщик id сокетов, подключённых к этому экземпляру. */
export type LocalSocketsProvider = () => Iterable<string>;

/**
 * Транспорт между экземплярами приложения и отметки присутствия сокетов в Redis.
 * В сами сокеты не пишет: входящие сообщения отдаёт обработчику (WsService).
 * Без флага WS_CLUSTER ничего не создаёт и ничего не делает.
 */
@Injectable()
export class WsRelayService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(WsRelayService.name);
    private pub: WsRelayPubClient | null = null;
    private sub: WsRelaySubClient | null = null;
    private appName = '';
    private timer: NodeJS.Timeout | null = null;
    private readonly handlers: WsRelayHandler[] = [];
    private localSockets: LocalSocketsProvider = () => [];

    constructor(
        private readonly configService: ConfigService,
        @Inject(WS_RELAY_CLIENT_FACTORY)
        private readonly createClients: WsRelayClientFactory,
        @Inject(WS_RELAY_INSTANCE_ID) private readonly instanceId: string,
    ) {}

    isEnabled(): boolean {
        return isWsClusterEnabled();
    }

    onMessage(handler: WsRelayHandler): void {
        this.handlers.push(handler);
    }

    /** Откуда брать локальные сокеты для продления отметок. */
    setLocalSocketsProvider(provider: LocalSocketsProvider): void {
        this.localSockets = provider;
    }

    async onModuleInit(): Promise<void> {
        if (!this.isEnabled()) {
            return;
        }
        this.appName = getProcessAppName();
        if (!this.appName) {
            throw new Error(
                `${WS_CLUSTER_ENV} включён, но не задано имя приложения: ` +
                    'без него каналы разных приложений смешались бы в общем Redis.',
            );
        }
        const { pub, sub } = this.createClients(this.configService);
        this.pub = pub;
        this.sub = sub;
        sub.on('message', (_channel, raw) => this.receive(raw));
        await sub.subscribe(wsRelayChannel(this.appName));
        this.timer = setInterval(() => {
            void this.refresh();
        }, WS_PRESENCE_REFRESH_MS);
        this.timer.unref();
    }

    async onModuleDestroy(): Promise<void> {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        for (const client of [this.sub, this.pub]) {
            try {
                await client?.quit();
            } catch (error) {
                this.logger.warn(`Закрытие Redis: ${errorText(error)}`);
            }
        }
        this.pub = null;
        this.sub = null;
    }

    /** Отправить всем остальным экземплярам. Сбой Redis наружу не бросается. */
    async publish(message: WsRelayOutgoing): Promise<void> {
        if (!this.pub) {
            return;
        }
        try {
            const full = {
                ...message,
                v: WS_RELAY_VERSION,
                from: this.instanceId,
            };
            await this.pub.publish(
                wsRelayChannel(this.appName),
                JSON.stringify(full),
            );
        } catch (error) {
            this.logger.warn(`Пересылка не удалась: ${errorText(error)}`);
        }
    }

    async markConnected(socketId: string): Promise<void> {
        try {
            await this.pub?.set(
                wsPresenceKey(this.appName, socketId),
                this.instanceId,
                'EX',
                WS_PRESENCE_TTL_SEC,
            );
        } catch (error) {
            this.logger.warn(`Отметка сокета не записана: ${errorText(error)}`);
        }
    }

    async markDisconnected(socketId: string): Promise<void> {
        try {
            await this.pub?.del(wsPresenceKey(this.appName, socketId));
        } catch (error) {
            this.logger.warn(`Отметка сокета не снята: ${errorText(error)}`);
        }
    }

    /**
     * Есть ли сокет на каком-то узле. При сбое Redis — true: ложное «не
     * подключён» удаляет задачу из очереди, а лишняя работа безвредна.
     */
    async isConnectedElsewhere(socketId: string): Promise<boolean> {
        if (!this.pub) {
            return true;
        }
        try {
            const found = await this.pub.exists(
                wsPresenceKey(this.appName, socketId),
            );
            return found > 0;
        } catch (error) {
            this.logger.warn(`Проверка сокета не удалась: ${errorText(error)}`);
            return true;
        }
    }

    /** Продлить срок отметок всех локальных сокетов одним pipeline. */
    private async refresh(): Promise<void> {
        if (!this.pub) {
            return;
        }
        const ids = [...this.localSockets()];
        if (ids.length === 0) {
            return;
        }
        try {
            const pipeline = this.pub.pipeline();
            for (const id of ids) {
                pipeline.set(
                    wsPresenceKey(this.appName, id),
                    this.instanceId,
                    'EX',
                    WS_PRESENCE_TTL_SEC,
                );
            }
            await pipeline.exec();
        } catch (error) {
            this.logger.warn(
                `Продление отметок не удалось: ${errorText(error)}`,
            );
        }
    }

    private receive(raw: string): void {
        const message = parseWsRelayMessage(raw);
        if (!message) {
            this.logger.warn('Пропущено нераспознанное сообщение пересылки');
            return;
        }
        if (message.from === this.instanceId) {
            return;
        }
        for (const handler of this.handlers) {
            try {
                handler(message);
            } catch (error) {
                this.logger.warn(`Обработчик пересылки: ${errorText(error)}`);
            }
        }
    }
}

const errorText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
