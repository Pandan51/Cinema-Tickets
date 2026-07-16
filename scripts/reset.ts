import {NestFactory} from "@nestjs/core";
import {AppModule} from "../src/app.module";
import {DataSource} from "typeorm";

import {REDIS_CLIENT} from "../src/redis/redis.constants";
import Redis from "ioredis";



async function wipeData(): Promise<void> {
    const app = await NestFactory.createApplicationContext(AppModule, {
        logger: ['error', 'warn'],
    });
    const dataSource = app.get(DataSource);
    const redis = app.get<Redis>(REDIS_CLIENT);

    await dataSource.query(
        'TRUNCATE TABLE event_seat, event, seat, hall RESTART IDENTITY CASCADE',
    );
    await redis.flushdb();

    console.log("✅ Reset je úspěšný.");
    await app.close();

}

wipeData().catch((err) => {
    console.error('❌ Reset selhal:', err);
    process.exit(1);
});