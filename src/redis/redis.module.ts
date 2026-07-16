import {Global, Inject, Module, OnModuleDestroy} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Env } from '../config/env.validation';
import { REDIS_CLIENT } from './redis.constants';

@Global() // stejný důvod jako ConfigModule isGlobal — infra sdílená všude
@Module({
    providers: [
        {
            provide: REDIS_CLIENT,
            inject: [ConfigService],
            useFactory: (config: ConfigService<Env, true>) =>
                new Redis({
                    host: config.get('REDIS_HOST'),
                    port: config.get('REDIS_PORT'),
                    password: config.get('REDIS_PASSWORD'),
                }),
        },
    ],
    exports: [REDIS_CLIENT],

})

export class RedisModule implements OnModuleDestroy {
    constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}
    async onModuleDestroy(): Promise<void> {
        await this.redis.quit();
    }
}
