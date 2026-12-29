import { HttpModule } from '@nestjs/axios';
import { APIOnlineClient } from './client/api-online.client';
import { Module } from '@nestjs/common';

@Module({
    imports: [HttpModule],
    providers: [APIOnlineClient],
    exports: [APIOnlineClient],
})
export class OnlineClientModule {}
