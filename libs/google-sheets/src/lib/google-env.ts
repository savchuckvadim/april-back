/**
 * Часы, ожидание и случайность транспорта Google — одним объектом, чтобы
 * повторы, ограничитель частоты и кэш токена проверялись тестами без
 * настоящих пауз. В приложении — настоящие (`DEFAULT_GOOGLE_ENV`).
 */

export interface GoogleEnv {
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    random: () => number;
}

/** DI-токен окружения (тесты); нет — настоящее. */
export const GOOGLE_ENV = Symbol('GOOGLE_ENV');

export const DEFAULT_GOOGLE_ENV: GoogleEnv = {
    now: () => Date.now(),
    sleep: ms =>
        new Promise(resolve => {
            setTimeout(resolve, ms);
        }),
    random: () => Math.random(),
};
