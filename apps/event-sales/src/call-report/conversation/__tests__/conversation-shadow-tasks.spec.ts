import { ConversationShadowTasks } from '../conversation-shadow-tasks';

/**
 * Теневые проверки в полёте: запуск без ожидания, явная точка ожидания и
 * ни одного необработанного отказа — даже если проверка бросила мимо своей
 * обработки или бросил сам журнал.
 */

const logger = () => ({ warn: jest.fn() });

describe('ConversationShadowTasks', () => {
    it('проверка отработала — settled дожидается её', async () => {
        const tasks = new ConversationShadowTasks(logger());
        const done: string[] = [];

        tasks.start(async () => {
            await Promise.resolve();
            done.push('тень');
        });
        await tasks.settled();

        expect(done).toEqual(['тень']);
    });

    it('проверка отклонила обещание — строка warn, settled не отклоняется', async () => {
        const journal = logger();
        const tasks = new ConversationShadowTasks(journal);

        tasks.start(() => Promise.reject(new Error('модель недоступна')));

        await expect(tasks.settled()).resolves.toBeUndefined();
        expect(journal.warn).toHaveBeenCalledTimes(1);
        expect(journal.warn).toHaveBeenCalledWith(
            'Разговор из нескольких записей: теневая проверка прервалась, на разбор это не влияет: модель недоступна',
        );
    });

    it('проверка бросила сразу, без обещания, — тоже строка warn, наружу не выходит', async () => {
        const journal = logger();
        const tasks = new ConversationShadowTasks(journal);

        expect(() =>
            tasks.start(() => {
                throw new Error('сразу');
            }),
        ).not.toThrow();

        await expect(tasks.settled()).resolves.toBeUndefined();
        expect(journal.warn).toHaveBeenCalledTimes(1);
    });

    it('бросил сам журнал — settled всё равно не отклоняется', async () => {
        const tasks = new ConversationShadowTasks({
            warn: () => {
                throw new Error('журнал недоступен');
            },
        });

        tasks.start(() => Promise.reject(new Error('модель недоступна')));

        await expect(tasks.settled()).resolves.toBeUndefined();
    });

    it('проверок нет — ждать нечего', async () => {
        await expect(
            new ConversationShadowTasks(logger()).settled(),
        ).resolves.toBeUndefined();
    });
});
