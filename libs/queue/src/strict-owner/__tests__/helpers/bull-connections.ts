import type { Queue } from 'bull';

/** Все соединения очереди — закрытое поле Bull. */
interface BullConnections {
    readonly clients: readonly { disconnect(): void }[];
}

/** Оборвать все соединения сразу, не дожидаясь задач: так исчезает сервер. */
export const dropConnections = (queue: Queue): void =>
    (queue as unknown as BullConnections).clients.forEach(client =>
        client.disconnect(),
    );

/**
 * Закрыть очередь в тесте. Воркер, не дождавшийся Redis, открывает
 * соединение уже после `close` — его закрываем следом.
 */
export const closeQueue = async (queue: Queue): Promise<void> => {
    await queue.close(true);
    await new Promise(resolve => setTimeout(resolve, 20));
    dropConnections(queue);
};
