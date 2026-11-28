import { Readable } from 'node:stream';
import { Logger, NotFoundException } from '@nestjs/common';
import axios from 'axios';
import type { PBXService } from '@/modules/pbx';
import { CallPageAudioService } from '../call-page-audio.service';
import type {
    CallPageCall,
    CallPageCallResolver,
} from '../call-page-call.resolver';
import { CallPageConversationService } from '../call-page-conversation.service';
import { CALL_PAGE_MESSAGES } from '../call-page.const';
import {
    aiRecord,
    conversationHarness,
    DOMAIN,
    earlyCall,
    mainAnalysis,
    mainCallOf,
    PLACEMENTS,
} from './call-page-conversation.fixture';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;

/** Файл записи по делу: дело 701 → файл 1701, ссылка на него своя. */
const fileUrlOf = (fileId: number): string =>
    `https://${DOMAIN}/disk/downloadFile/${fileId}/?auth=secret`;

function answer(body: string): void {
    mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        headers: { 'content-length': String(body.length) },
        data: Readable.from([Buffer.from(body)]),
    });
}

async function textOf(stream: Readable | null): Promise<string> {
    if (stream === null) return '';
    const parts: Buffer[] = [];
    for await (const part of stream) parts.push(part as Buffer);
    return Buffer.concat(parts).toString();
}

function build(
    call: CallPageCall,
    conversations?: CallPageConversationService,
) {
    const calls: Pick<CallPageCallResolver, 'resolve'> = {
        resolve: jest.fn(() => Promise.resolve(call)),
    };
    const getAllFresh = jest.fn((filter: { ID: number }) =>
        Promise.resolve({
            activities: [{ FILES: [{ id: filter.ID + 1000 }] }],
        }),
    );
    const fileGet = jest.fn((fileId: number) =>
        Promise.resolve({ result: { DOWNLOAD_URL: fileUrlOf(fileId) } }),
    );
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                bitrix: { activity: { getAllFresh }, file: { get: fileGet } },
            }),
        ),
    } as unknown as PBXService;

    return {
        service: new CallPageAudioService(
            calls as CallPageCallResolver,
            pbx,
            conversations ?? conversationHarness().service,
        ),
        getAllFresh,
    };
}

const requestedUrls = (): string[] =>
    mockedAxios.get.mock.calls.map(([url]) => url);

describe('CallPageAudioService: запись разговора из нескольких записей', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        mockedAxios.get.mockReset();
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    it('record=1 и record=2 отдают файлы своих записей', async () => {
        const { service, getAllFresh } = build(mainCallOf());

        answer('первая');
        const first = await service.open('token', undefined, '1');
        answer('вторая');
        const second = await service.open('token', undefined, '2');

        expect(await textOf(first.body)).toBe('первая');
        expect(await textOf(second.body)).toBe('вторая');
        expect(requestedUrls()).toEqual([fileUrlOf(1701), fileUrlOf(1702)]);
        expect(getAllFresh).toHaveBeenNthCalledWith(
            1,
            { ID: 701 },
            undefined,
            1,
        );
        expect(getAllFresh).toHaveBeenNthCalledWith(
            2,
            { ID: 702 },
            undefined,
            1,
        );
    });

    it('без параметра — звук записи, чья ссылка', async () => {
        const { service } = build(mainCallOf());

        answer('главная');
        await service.open('token', undefined);

        expect(requestedUrls()).toEqual([fileUrlOf(1702)]);
    });

    it('ссылка на раннюю запись: без параметра — её звук, record=2 — звук главной', async () => {
        const { service } = build(earlyCall());

        answer('ранняя');
        await service.open('token', undefined);
        answer('главная');
        await service.open('token', undefined, '2');

        expect(requestedUrls()).toEqual([fileUrlOf(1701), fileUrlOf(1702)]);
    });

    it.each([
        ['чужой номер', '3'],
        ['ноль', '0'],
        ['строка', 'abc'],
        ['дробь', '1.5'],
        ['пусто', ''],
        ['номер расшифровки вместо порядкового', '41'],
        ['номер расшифровки главной', '42'],
    ])('%s — 404 «звука нет», портал не опрашивается', async (_title, raw) => {
        const { service, getAllFresh } = build(mainCallOf());

        await expect(service.open('token', undefined, raw)).rejects.toThrow(
            new NotFoundException(CALL_PAGE_MESSAGES.noAudio),
        );
        expect(getAllFresh).not.toHaveBeenCalled();
        expect(mockedAxios.get.mock.calls).toHaveLength(0);
    });

    it('параметр повторён — 404 «звука нет»', async () => {
        const { service } = build(mainCallOf());

        await expect(
            service.open('token', undefined, ['1', '2']),
        ).rejects.toThrow(CALL_PAGE_MESSAGES.noAudio);
    });

    it('обычный звонок: номер записи не из разговора — 404', async () => {
        const call = mainCallOf([
            aiRecord({ id: '10', type: 'agent-analysis', status: 'done' }),
        ]);
        const { service } = build(call);

        await expect(service.open('token', undefined, '1')).rejects.toThrow(
            CALL_PAGE_MESSAGES.noAudio,
        );
    });

    it('запись без файла (нет дела) — 404 «звука нет», у соседней записи звук есть', async () => {
        const records = [
            mainAnalysis({}, [
                { ...PLACEMENTS[0], activityId: null },
                PLACEMENTS[1],
            ]),
        ];
        const { service } = build(mainCallOf(records));

        await expect(service.open('token', undefined, '1')).rejects.toThrow(
            CALL_PAGE_MESSAGES.noAudio,
        );
        answer('вторая');
        const second = await service.open('token', undefined, '2');
        expect(await textOf(second.body)).toBe('вторая');
    });

    it('главная ранней записи негодна — номер не из разговора, 404', async () => {
        const conversations = new CallPageConversationService(
            {
                findPipelineById: jest.fn(() =>
                    Promise.reject(new NotFoundException()),
                ),
            } as never,
            { findByTranscriptionIds: jest.fn() } as never,
        );
        const { service } = build(earlyCall(), conversations);

        await expect(service.open('token', undefined, '2')).rejects.toThrow(
            CALL_PAGE_MESSAGES.noAudio,
        );
    });
});
