/* eslint-disable @typescript-eslint/require-await */
import {
    WsRelayClients,
    WsRelayPipeline,
    WsRelayPubClient,
    WsRelaySubClient,
} from '../../ws-relay.clients';

type MessageListener = (channel: string, message: string) => void;

/**
 * Redis в памяти для тестов пересылки: одна шина на несколько экземпляров.
 * publish доставляет строку всем подписчикам канала; set/del/exists работают
 * на обычной Map (сроки жизни запоминаются, но сами не истекают).
 */
export class FakeRedisBus {
    readonly store = new Map<string, string>();
    readonly ttl = new Map<string, number>();
    readonly published: Array<{ channel: string; message: string }> = [];
    readonly pipelines: string[][] = [];
    /** Включить — все команды pub-клиента будут падать с ошибкой. */
    failCommands = false;
    clientsCreated = 0;
    quitCalls = 0;

    private readonly subscribers: Array<{
        channels: Set<string>;
        listeners: MessageListener[];
    }> = [];

    private check(): void {
        if (this.failCommands) {
            throw new Error('redis down');
        }
    }

    private createPipeline(): WsRelayPipeline {
        const keys: string[] = [];
        return {
            set: (key, value, _mode, ttlSec) => {
                keys.push(key);
                this.store.set(key, value);
                this.ttl.set(key, ttlSec);
            },
            exec: async () => {
                this.check();
                this.pipelines.push(keys);
            },
        };
    }

    private createPub(): WsRelayPubClient {
        return {
            publish: async (channel, message) => {
                this.check();
                this.published.push({ channel, message });
                let delivered = 0;
                for (const sub of this.subscribers) {
                    if (!sub.channels.has(channel)) continue;
                    delivered++;
                    sub.listeners.forEach(listener =>
                        listener(channel, message),
                    );
                }
                return delivered;
            },
            set: async (key, value, _mode, ttlSec) => {
                this.check();
                this.store.set(key, value);
                this.ttl.set(key, ttlSec);
                return 'OK';
            },
            del: async key => {
                this.check();
                return this.store.delete(key) ? 1 : 0;
            },
            exists: async key => {
                this.check();
                return this.store.has(key) ? 1 : 0;
            },
            pipeline: () => this.createPipeline(),
            quit: async () => {
                this.quitCalls++;
            },
        };
    }

    private createSub(): WsRelaySubClient {
        const entry = {
            channels: new Set<string>(),
            listeners: [] as MessageListener[],
        };
        this.subscribers.push(entry);
        return {
            subscribe: async channel => {
                entry.channels.add(channel);
            },
            on: (_event, listener) => {
                entry.listeners.push(listener);
            },
            quit: async () => {
                this.quitCalls++;
            },
        };
    }

    /** Фабрика клиентов для WsRelayService. */
    readonly factory = (): WsRelayClients => {
        this.clientsCreated += 2;
        return { pub: this.createPub(), sub: this.createSub() };
    };

    /** Подмешать в канал произвольную строку (битое сообщение). */
    injectRaw(channel: string, message: string): void {
        for (const sub of this.subscribers) {
            if (sub.channels.has(channel)) {
                sub.listeners.forEach(listener => listener(channel, message));
            }
        }
    }
}
