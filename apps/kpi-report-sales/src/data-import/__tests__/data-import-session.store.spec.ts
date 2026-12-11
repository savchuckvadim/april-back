import {
    DATA_IMPORT_SESSION_TTL_SECONDS,
    DATA_IMPORT_STATUS,
} from '../constants/data-import.const';
import { DOMAIN, makeSession, makeStore } from './fixtures/data-import.fakes';

describe('DataImportSessionStore', () => {
    it('сессия хранится по домену и importId с TTL 7 дней, правка меняет updatedAt', async () => {
        const { store, redis } = makeStore();
        await store.saveSession(makeSession());
        const key = store.key(DOMAIN, 'session', 'imp1');
        expect(redis.ttl.get(key)).toBe(DATA_IMPORT_SESSION_TTL_SECONDS);

        const patched = await store.patchSession(DOMAIN, 'imp1', {
            status: DATA_IMPORT_STATUS.duplicates_queued,
        });
        expect(patched?.status).toBe('duplicates_queued');
        expect(patched?.updatedAt).not.toBe(makeSession().updatedAt);
        expect(await store.getSession('other.bitrix24.ru', 'imp1')).toBeNull();
        expect(await store.patchSession(DOMAIN, 'nope', {})).toBeNull();
    });

    it('разбор файла и итог проверки хранятся сжатыми и читаются обратно', async () => {
        const { store, redis } = makeStore();
        const analysis = { companies: [], issues: [] };
        await store.saveAnalysis(DOMAIN, 'imp1', analysis);
        const raw = redis.data.get(store.key(DOMAIN, 'analysis', 'imp1'));
        expect(Buffer.isBuffer(raw)).toBe(true);
        expect(await store.getAnalysis(DOMAIN, 'imp1')).toEqual(analysis);
        expect(await store.getDuplicates(DOMAIN, 'imp1')).toBeNull();
    });

    it('флаг отмены ставится и снимается; отпечаток файла помнит importId', async () => {
        const { store } = makeStore();
        await store.setCancelRequested(DOMAIN, 'imp1', true);
        expect(await store.isCancelRequested(DOMAIN, 'imp1')).toBe(true);
        await store.setCancelRequested(DOMAIN, 'imp1', false);
        expect(await store.isCancelRequested(DOMAIN, 'imp1')).toBe(false);

        await store.rememberFingerprint(DOMAIN, 'abc', 'imp1');
        expect(await store.findByFingerprint(DOMAIN, 'abc')).toBe('imp1');
        expect(await store.findByFingerprint(DOMAIN, 'zzz')).toBeNull();
    });
});
