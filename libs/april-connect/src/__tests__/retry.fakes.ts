import type { RetryRuntime } from '../april-connect-retry';

/** Виртуальные часы: sleep сразу сдвигает время, реальных задержек нет. */
export function fakeRuntime(random = 0.5) {
    let time = 0;
    const sleeps: number[] = [];
    const runtime: RetryRuntime = {
        now: () => time,
        sleep: ms => {
            sleeps.push(ms);
            time += ms;
            return Promise.resolve();
        },
        random: () => random,
    };
    return {
        runtime,
        sleeps,
        /** Сдвиг времени, как будто попытка шла дольше. */
        advance: (ms: number) => {
            time += ms;
        },
    };
}
