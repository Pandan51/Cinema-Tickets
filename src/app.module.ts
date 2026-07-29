import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CatalogModule } from './catalog/catalog.module';
import { InventoryModule } from './inventory/inventory.module';
import { Env, validateEnv } from './config/env.validation';
import { RedisModule } from './redis/redis.module';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: 'src/graphql/schema.graphql',
      graphiql: true,
    }),
    ConfigModule.forRoot({
      // Global znamená, že je dostupný všude
      isGlobal: true,
      validate: validateEnv,
    }),
    // forRootAsync → potřebujeme ConfigService (načtený až po ConfigModule),
    // proto async factory s DI, ne statická konfigurace
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      // <Env, true> → get() vrací non-nullable hodnoty (máme je zvalidované)
      useFactory: (config: ConfigService<Env, true>) => ({
        type: 'postgres',
        host: config.get('POSTGRES_HOST'),
        port: config.get('POSTGRES_PORT'),
        username: config.get('POSTGRES_USER'),
        password: config.get('POSTGRES_PASSWORD'),
        database: config.get('POSTGRES_DB'),
        autoLoadEntities: true,
        // synchronize: v dev nechá TypeORM dogenerovat schema z entit.
        // Pohodlné pro učení, ale v produkci NEBEZPEČNÉ (může dropnout sloupce)
        // → později přejdeme na migrace.
        synchronize: config.get('NODE_ENV') !== 'production',
        logging: true,
      }),
    }),
    CatalogModule,
    InventoryModule,
    RedisModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
