import { Logger } from '@nestjs/common';
import { DayStoreAppOpenListener } from '../listeners/day-store-app-open.listener';

const DOMAIN = 'april-garant.bitrix24.ru';

const setup = (mode: string | Error) => {
    const modes = {
        mode: jest.fn(() =>
            mode instanceof Error
                ? Promise.reject(mode)
                : Promise.resolve(mode),
        ),
    };
    const start = jest.fn(() => new Promise(() => undefined));
    const registry = { of: jest.fn(() => ({ start })) };
    const listener = new DayStoreAppOpenListener(
        modes as never,
        registry as never,
    );
    return { listener, start, registry };
};

describe('DayStoreAppOpenListener (дочитка при открытии приложения)', () => {
    it('режим on — дочитка записей запускается и НЕ ждётся (зависшая дочитка не держит ответ)', async () => {
        const { listener, start, registry } = setup('on');
        await listener.onStructureRequested({ domain: DOMAIN });
        expect(registry.of).toHaveBeenCalledWith('events');
        expect(start).toHaveBeenCalledWith(DOMAIN, 'entry');
    });

    it.each(['off', 'shadow'])(
        'режим %s — ничего не запускается',
        async mode => {
            const { listener, start } = setup(mode);
            await listener.onStructureRequested({ domain: DOMAIN });
            expect(start).not.toHaveBeenCalled();
        },
    );

    it('сбой чтения режима — предупреждение, исключения нет', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { listener, start } = setup(new Error('Redis недоступен'));
        await expect(
            listener.onStructureRequested({ domain: DOMAIN }),
        ).resolves.toBeUndefined();
        expect(start).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('Redis недоступен'),
        );
        warn.mockRestore();
    });
});
