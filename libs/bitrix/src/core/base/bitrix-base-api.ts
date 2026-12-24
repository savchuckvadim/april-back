// bitrix-base-api.ts
import { BitrixCore } from './bitrix-core.service';

import axios from 'axios';
import { TelegramService } from '@lib/telegram/telegram.service';
import { BxAuthType } from './bx-auth-type.enum';
import { BitrixCallOptions, CallApiService } from './call-api.service';
import { BatchApiService } from './batch-api.service';
import { BXApiSchema, TBXRequest, TBXResponse } from '../domain';
import {
    IBitrixBatchResponseResult,
    IBitrixResponse,
} from '../interface/bitrix-api-http.intterface';
import { BitrixRateLimiterService } from '../rate-limit/bitrix-rate-limiter.service';
import type { BitrixRateLimitOverrides } from '../rate-limit/bitrix-rate-limiter.config';
import type { BitrixPortalLaneService } from '../lane/bitrix-portal-lane.service';

export class BitrixBaseApi {
    private readonly core: BitrixCore;
    private readonly callApi: CallApiService;
    private readonly batchApi: BatchApiService;
    public readonly domain: string;

    constructor(
        telegramBot: TelegramService,
        domain: string,
        apiKey: string,
        token: string | null,
        authType: BxAuthType,
        rateLimiter: BitrixRateLimiterService,
        rateLimit?: BitrixRateLimitOverrides,
        // Место фона портала (core/lane); включается настройкой портала.
        lane?: BitrixPortalLaneService,
    ) {
        const http = axios.create({ timeout: 25000 });
        this.core = new BitrixCore(
            telegramBot,
            authType,
            domain,
            token,
            apiKey,
            rateLimiter,
            rateLimit,
            lane,
        );
        this.callApi = new CallApiService(this.core, http);
        this.batchApi = new BatchApiService(this.core, http);
        this.domain = domain;
    }
    init() {
        // this.logger.log('init new BitrixBaseApi');
    }
    // Обертки для удобства:
    async call(
        method: string,
        data: Record<string, unknown>,
    ): Promise<unknown> {
        return await this.callApi.call(method, data);
    }
    async callType<
        NAMESPACE extends keyof BXApiSchema,
        ENTITY extends keyof BXApiSchema[NAMESPACE],
        METHOD extends keyof BXApiSchema[NAMESPACE][ENTITY],
    >(
        namespace: NAMESPACE,
        entity: ENTITY,
        method: METHOD,
        data: TBXRequest<NAMESPACE, ENTITY, METHOD>,
        options?: BitrixCallOptions,
    ): Promise<IBitrixResponse<TBXResponse<NAMESPACE, ENTITY, METHOD>>> {
        return options
            ? await this.callApi.callType(
                  namespace,
                  entity,
                  method,
                  data,
                  options,
              )
            : await this.callApi.callType(namespace, entity, method, data);
    }

    async callBatch() {
        return await this.batchApi.callBatch();
    }

    async callBatchAsync() {
        return await this.batchApi.callBatchAsync();
    }

    async callBatchWithConcurrency(
        limit: number = 1,
        options?: { strict?: boolean },
    ) {
        return await this.batchApi.callBatchWithConcurrency(limit, options);
    }

    addCmdBatch(cmd: string, method: string, query: Record<string, any>) {
        return this.batchApi.addCmdBatch(cmd, method, query);
    }

    addCmdBatchType<
        NAMESPACE extends keyof BXApiSchema,
        ENTITY extends keyof BXApiSchema[NAMESPACE],
        METHOD extends keyof BXApiSchema[NAMESPACE][ENTITY],
    >(
        cmd: string,
        namespace: NAMESPACE,
        entity: ENTITY,
        method: METHOD,
        data: TBXRequest<NAMESPACE, ENTITY, METHOD>,
    ) {
        return this.batchApi.addCmdBatchType(
            cmd,
            namespace,
            entity,
            method,
            data,
        );
    }

    getCmdBatch(): Record<string, string> {
        return this.batchApi.getCmdBatch();
    }

    clearResult(result: IBitrixBatchResponseResult[]) {
        return this.batchApi.clearResult(result);
    }
}
