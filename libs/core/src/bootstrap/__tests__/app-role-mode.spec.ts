import { APP_ROLE_VALUES, AppRole, isActiveRole } from '../app-role';
import { applyAppRole } from '../app-role-mode';
import { makeAppWithCronAndQueue, makeLogger } from './fake-app';

describe('applyAppRole', () => {
    it('active — рабочий прод: кроны и очереди не тронуты, предупреждений нет', async () => {
        const { app, job, queue } = makeAppWithCronAndQueue();
        const logger = makeLogger();

        await applyAppRole(app, AppRole.ACTIVE, logger);

        expect(job.stop).not.toHaveBeenCalled();
        expect(queue.pause).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('standby — кроны остановлены, очереди на локальной паузе', async () => {
        const { app, job, queue } = makeAppWithCronAndQueue();

        await applyAppRole(app, AppRole.STANDBY, makeLogger());

        expect(job.stop).toHaveBeenCalledTimes(1);
        expect(queue.pause).toHaveBeenCalledWith(true, true);
    });

    it('rehearsal — кроны остановлены, очереди работают', async () => {
        const { app, job, queue } = makeAppWithCronAndQueue();

        await applyAppRole(app, AppRole.REHEARSAL, makeLogger());

        expect(job.stop).toHaveBeenCalledTimes(1);
        expect(queue.pause).not.toHaveBeenCalled();
    });

    it('любая роль, кроме рабочего прода, останавливает кроны', async () => {
        const passive = APP_ROLE_VALUES.filter(role => !isActiveRole(role));
        expect(passive.length).toBeGreaterThan(0);

        for (const role of passive) {
            const { app, job } = makeAppWithCronAndQueue();
            await applyAppRole(app, role, makeLogger());
            expect(job.stop).toHaveBeenCalledTimes(1);
        }
    });
});
