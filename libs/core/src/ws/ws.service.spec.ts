import { Test, TestingModule } from '@nestjs/testing';
import { WsService } from './ws.service';
import { WsRelayService } from './ws-relay.service';

describe('WsService', () => {
    let service: WsService;

    beforeEach(async () => {
        const relayStub = {
            isEnabled: jest.fn().mockReturnValue(false),
            onMessage: jest.fn(),
            setLocalSocketsProvider: jest.fn(),
        };
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                WsService,
                { provide: WsRelayService, useValue: relayStub },
            ],
        }).compile();

        service = module.get<WsService>(WsService);
    });

    it('should be defined', () => {
        expect(service).toBeDefined();
    });
});
