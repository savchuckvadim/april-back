import { Logger } from '@nestjs/common';
import { annotateCallContext } from '@lib/core/call-context';

/** Задание расписания: одно задание — один портал. */
export interface ScheduledJobData {
    domain: string;
}

/**
 * Выполняет задание портала. О сбое пишет в Telegram сам воркер: расписание
 * только ставит задания и о том, что было дальше, не узнаёт.
 */
export const runScheduledJob = async (
    {
        logger,
        title,
        domain,
    }: { logger: Logger; title: string; domain: string },
    run: () => Promise<void>,
): Promise<void> => {
    annotateCallContext(() => ({ domain }));
    try {
        await run();
    } catch (error) {
        logger.error(
            `${title} ${domain}: не удалось — ${(error as Error).message}`,
            { telegram: true, domain },
        );
        throw error;
    }
};
