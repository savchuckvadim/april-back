import { BadRequestException, Logger } from '@nestjs/common';
import { VENDOR_SECRET_MASK, VENDOR_SETTINGS } from '@lib/vendor-settings';
import type { VendorSettingRow } from '../vendor-settings.repository';
import {
    VENDOR_SETTINGS_CACHE_TTL_MS,
    VENDOR_SETTINGS_RETRY_MS,
} from '../vendor-settings.service';
import { memoryVendorSettings as setup } from './memory-vendor-settings.fixture';

describe('VendorSettingsService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('значение из админки важнее env; нет ни того, ни другого — null; чужие ключи — только env', async () => {
        const { service } = setup({
            GROQ_API_KEY: 'env-groq',
            EGRESS_PROXY_HOSTS: 'api.openai.com',
            DATABASE_URL: 'mysql://x',
        });
        await service.save('GROQ_API_KEY', 'admin-groq', 'vadim');

        expect(await service.get('GROQ_API_KEY')).toBe('admin-groq');
        expect(await service.get('EGRESS_PROXY_HOSTS')).toBe('api.openai.com');
        expect(await service.get('EGRESS_PROXY_URL')).toBeNull();
        expect(await service.getMany(['DATABASE_URL', 'NOPE'])).toEqual({
            DATABASE_URL: 'mysql://x',
            NOPE: null,
        });
    });

    it('секрет хранится зашифрованным, наружу не отдаётся; маска при сохранении оставляет прежнее', async () => {
        const { service, repository } = setup();
        const saved = await service.save('CLOUDRU_API_KEY', ' ck-1 ', 'vadim');

        expect(repository.rows.get('CLOUDRU_API_KEY')?.value).toBe('enc(ck-1)');
        expect(saved).toMatchObject({
            key: 'CLOUDRU_API_KEY',
            secret: true,
            value: null,
            isSet: true,
            envSet: false,
            source: 'admin',
            updatedBy: 'vadim',
        });
        expect(await service.get('CLOUDRU_API_KEY')).toBe('ck-1');

        await service.save('CLOUDRU_API_KEY', VENDOR_SECRET_MASK, 'other');
        expect(repository.rows.get('CLOUDRU_API_KEY')?.updatedBy).toBe('vadim');
        expect(await service.get('CLOUDRU_API_KEY')).toBe('ck-1');
    });

    it('пустое значение снимает настройку — снова действует env; несекрет виден открыто', async () => {
        const { service } = setup({ EGRESS_PROXY_URL: 'https://env/p' });
        await service.save('EGRESS_PROXY_URL', 'https://admin/p', null);
        expect(await service.get('EGRESS_PROXY_URL')).toBe('https://admin/p');

        const view = await service.save('EGRESS_PROXY_URL', '', null);
        expect(view).toMatchObject({
            value: null,
            isSet: false,
            envSet: true,
            source: 'env',
        });
        expect(await service.get('EGRESS_PROXY_URL')).toBe('https://env/p');
    });

    it('проверка реестра: кривой адрес и мусор в хостах — 400 с понятным текстом, в базу не пишется', async () => {
        const { service, repository } = setup();
        await expect(
            service.save('EGRESS_PROXY_URL', 'eu-proxy.april-app.ru', null),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
            service.save('EGRESS_PROXY_HOSTS', 'https://api.groq.com', null),
        ).rejects.toThrow('не похоже на имя хоста');
        expect(repository.rows.size).toBe(0);
    });

    it('saveMany: набор пишется разом; одно плохое значение — не пишется ничего', async () => {
        const { service, repository } = setup();
        const apply = jest.spyOn(repository, 'applyBatch');

        await expect(
            service.saveMany(
                [
                    { key: 'MAIL_HOST', value: 'smtp.example.ru' },
                    { key: 'MAIL_PORT', value: '99999' },
                ],
                'vadim',
            ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(apply).not.toHaveBeenCalled();
        expect(repository.rows.size).toBe(0);

        await service.saveMany(
            [
                { key: 'MAIL_HOST', value: 'smtp.example.ru' },
                { key: 'MAIL_PASSWORD', value: 'pass' },
            ],
            'vadim',
        );
        expect(apply).toHaveBeenCalledTimes(1);
        expect(repository.rows.get('MAIL_PASSWORD')?.value).toBe('enc(pass)');

        await service.saveMany(
            [
                { key: 'MAIL_HOST', value: null },
                { key: 'MAIL_PASSWORD', value: VENDOR_SECRET_MASK },
            ],
            'vadim',
        );
        expect([...repository.rows.keys()]).toEqual(['MAIL_PASSWORD']);
    });

    it('list: все настройки реестра по порядку с источником; битый шифртекст — как не задано', async () => {
        const { service, repository } = setup({ GROQ_API_KEY: 'env-groq' });
        repository.rows.set('ANTHROPIC_API_KEY', {
            key: 'ANTHROPIC_API_KEY',
            value: 'garbage',
            isSecret: true,
            updatedAt: null,
            updatedBy: null,
        });
        const list = await service.list();

        // Список — ровно реестр и в его порядке: сверяемся с самим реестром,
        // иначе тест отстаёт при каждой новой настройке (так он и покраснел,
        // когда добавили Telegram поддержки, кабинета и адреса виджетов).
        expect(list.map(item => item.key)).toEqual(
            VENDOR_SETTINGS.map(definition => definition.key),
        );
        expect(list.length).toBeGreaterThanOrEqual(6);
        expect(list.find(item => item.key === 'GROQ_API_KEY')).toMatchObject({
            source: 'env',
            envSet: true,
            isSet: false,
        });
        expect(
            list.find(item => item.key === 'ANTHROPIC_API_KEY'),
        ).toMatchObject({ source: 'none', isSet: false });
        expect(list[0].howTo).toContain('Dokploy');
    });

    it('кэш минуту: повторные чтения базу не трогают, запись сбрасывает кэш', async () => {
        const { service, repository } = setup();
        await service.get('GROQ_API_KEY');
        await service.getMany(['GROQ_API_KEY', 'CLOUDRU_API_KEY']);
        expect(repository.reads).toBe(1);

        await service.save('GROQ_API_KEY', 'g', null);
        expect(repository.reads).toBe(2);

        jest.spyOn(Date, 'now').mockReturnValue(
            Date.now() + VENDOR_SETTINGS_CACHE_TTL_MS + 1,
        );
        await service.get('GROQ_API_KEY');
        expect(repository.reads).toBe(3);
    });

    it('views: только указанные настройки, в порядке ключей, с источником и автором', async () => {
        const { service } = setup({
            MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR: 'КП',
        });
        await service.save(
            'MARKETPLACE_WIDGET_TITLE_EVENT_SALES',
            'Звонки',
            'vadim',
        );

        const views = await service.views([
            'MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR',
            'MARKETPLACE_WIDGET_TITLE_EVENT_SALES',
        ]);

        expect(views).toEqual([
            expect.objectContaining({
                key: 'MARKETPLACE_WIDGET_TITLE_KONSTRUCTOR',
                source: 'env',
                value: null,
                updatedAt: null,
            }),
            expect.objectContaining({
                key: 'MARKETPLACE_WIDGET_TITLE_EVENT_SALES',
                source: 'admin',
                value: 'Звонки',
                updatedBy: 'vadim',
            }),
        ]);
    });

    /**
     * Админ меняет места виджета и сразу обновляет виджеты портала: пишет
     * один процесс, читает другой, и чтение у него уже могло идти.
     */
    describe('сброс кэша во время чтения', () => {
        const KEY = 'EGRESS_PROXY_URL';

        /** Чтение начато, пока оно идёт — значение сменил другой процесс. */
        const staleRead = async () => {
            const world = setup();
            let finish: (rows: VendorSettingRow[]) => void = () => undefined;
            let fail: (error: Error) => void = () => undefined;
            jest.spyOn(world.repository, 'findAll').mockImplementationOnce(
                () =>
                    new Promise<VendorSettingRow[]>((resolve, reject) => {
                        finish = resolve;
                        fail = reject;
                    }),
            );
            const old = world.service.get(KEY);
            await world.repository.upsert({
                key: KEY,
                value: 'https://new/p',
                isSecret: false,
                updatedBy: null,
            });
            world.service.refresh();
            return {
                ...world,
                old,
                finish: () => finish([]),
                fail: () => fail(new Error('timeout')),
            };
        };

        it('следующее чтение начинается заново, а не ждёт устаревшее', async () => {
            const { service, repository, old, finish } = await staleRead();

            expect(await service.get(KEY)).toBe('https://new/p');
            finish();
            expect(await old).toBeNull();
            expect(repository.reads).toBe(1);
        });

        it('устаревший результат в кэш не ложится — ни до нового чтения, ни после', async () => {
            const before = await staleRead();
            before.finish();
            await before.old;
            expect(await before.service.get(KEY)).toBe('https://new/p');

            const after = await staleRead();
            await after.service.get(KEY);
            after.finish();
            await after.old;
            expect(await after.service.get(KEY)).toBe('https://new/p');
            expect(after.repository.reads).toBe(1);
        });

        it('сбой устаревшего чтения свежий кэш не портит', async () => {
            const { service, repository, old, fail } = await staleRead();
            await service.get(KEY);

            fail();
            await old;

            expect(await service.get(KEY)).toBe('https://new/p');
            expect(repository.reads).toBe(1);
        });
    });

    it('таблицы ещё нет — работаем по env, предупреждение одно, базу не долбим', async () => {
        const { service, repository } = setup({ GROQ_API_KEY: 'env-groq' });
        repository.failing = true;
        const warn = jest.spyOn(Logger.prototype, 'warn');

        expect(await service.get('GROQ_API_KEY')).toBe('env-groq');
        expect(await service.get('CLOUDRU_API_KEY')).toBeNull();
        expect((await service.list())[3]).toMatchObject({
            key: 'GROQ_API_KEY',
            source: 'env',
        });
        expect(repository.reads).toBe(1);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    /**
     * Ревью 11.11.2026: один сбой чтения на минуту сбрасывал все значения
     * из админки — ключи, сроки и пределы шлюза — на env и умолчания.
     */
    it('сбой чтения после удачного — действуют последние прочитанные значения, повтор через 10 с', async () => {
        const { service, repository } = setup();
        let now = 1_700_000_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        await service.save('LLM_VIBECODE_KEY_CONCURRENCY', '4', 'vadim');
        expect(await service.get('LLM_VIBECODE_KEY_CONCURRENCY')).toBe('4');

        repository.failing = true;
        now += VENDOR_SETTINGS_CACHE_TTL_MS + 1;
        expect(await service.get('LLM_VIBECODE_KEY_CONCURRENCY')).toBe('4');
        const readsAfterFailure = repository.reads;

        // Повтор не раньше чем через 10 с, а не через минуту.
        now += VENDOR_SETTINGS_RETRY_MS - 1;
        await service.get('LLM_VIBECODE_KEY_CONCURRENCY');
        expect(repository.reads).toBe(readsAfterFailure);
        repository.failing = false;
        now += 2;
        expect(await service.get('LLM_VIBECODE_KEY_CONCURRENCY')).toBe('4');
        expect(repository.reads).toBe(readsAfterFailure + 1);
    });

    it('у настроек шлюза есть значение по умолчанию — источник «default», а не «не задано»', async () => {
        const { service } = setup();
        const list = await service.list();
        const timeout = list.find(
            item => item.key === 'VIBECODE_ANALYSIS_TIMEOUT_MS',
        );
        expect(timeout).toMatchObject({
            source: 'default',
            defaultValue: '180000',
            isSet: false,
            envSet: false,
        });
        // Без умолчания (ключ Groq) — по-прежнему «не задано нигде».
        expect(list.find(item => item.key === 'GROQ_API_KEY')).toMatchObject({
            source: 'none',
            defaultValue: null,
        });
    });

    it('модель Cloud.ru: из админки — открыто и важнее env; пусто — снова env, без env — умолчание', async () => {
        const { service } = setup({ CLOUDRU_MODEL: 'env/model' });
        const saved = await service.save(
            'CLOUDRU_MODEL',
            ' ai-sage/GigaChat3-10B-A1.8B ',
            'vadim',
        );
        expect(saved).toMatchObject({
            secret: false,
            value: 'ai-sage/GigaChat3-10B-A1.8B',
            source: 'admin',
            defaultValue: 'ai-sage/GigaChat3.5-432B-A28B',
        });
        expect(
            await service.getMany(['CLOUDRU_API_KEY', 'CLOUDRU_MODEL']),
        ).toEqual({
            CLOUDRU_API_KEY: null,
            CLOUDRU_MODEL: 'ai-sage/GigaChat3-10B-A1.8B',
        });

        await service.save('CLOUDRU_MODEL', '  ', 'vadim');
        expect(await service.get('CLOUDRU_MODEL')).toBe('env/model');

        const bare = setup().service;
        expect(
            (await bare.list()).find(item => item.key === 'CLOUDRU_MODEL'),
        ).toMatchObject({ source: 'default', isSet: false, envSet: false });
        expect(await bare.get('CLOUDRU_MODEL')).toBeNull();
    });
});
