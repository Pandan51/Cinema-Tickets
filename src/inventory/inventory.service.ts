import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { EventSeat, SeatState } from '../catalog/entities/event-seat.entity';
import Redis from 'ioredis';
import { REDIS_CLIENT, REDIS_TTL } from '../redis/redis.constants';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(EventSeat)
    private readonly eventSeats: Repository<EventSeat>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    @Inject(REDIS_CLIENT)
    private readonly redis: Redis,
  ) {}

  /**
   * Umělá "práce" uvnitř holdu (simulace pomalé operace, např. platby) —
   * jen pro slow-work experiment. Nastavuje se env proměnnou HOLD_WORK_MS.
   * Default 0 = žádné zdržení, produkční chování.
   *
   * Pointa experimentu je, KDE se tohle zdržení odehraje:
   *  - optimistic: MIMO zámek/transakci → nedrží se žádné DB spojení.
   *  - pessimistic: POD zámkem v transakci → drží spojení i řádkový zámek.
   *
   * HOLD_WORK_SEAT_ID (volitelné): když je nastavené, zpomalí se JEN tohle
   * sedadlo. Díky tomu zůstanou "probe" requesty na jiná sedadla levné a
   * čistě měří, jestli jim zátěž ukradla connection pool.
   */
  private workMsFor(eventSeatId: string): number {
    const ms = Number(process.env.HOLD_WORK_MS ?? 0);
    if (ms <= 0) return 0;
    const scoped = process.env.HOLD_WORK_SEAT_ID;
    if (scoped && scoped !== eventSeatId) return 0;
    return ms;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async hold(
    eventSeatId: string,
    holderId: string,
  ): Promise<{ held: boolean; holderId: string }> {
    const seat = await this.getSeatOrFail(eventSeatId);

    if (seat.state !== SeatState.Available) {
      throw new ConflictException(`EventSeat ${eventSeatId} is not available.`);
    }

    const ttl = this.configService.getOrThrow<number>(REDIS_TTL);
    const ok = await this.redis.set(
      `hold:${eventSeatId}`,
      holderId,
      'PX',
      ttl,
      'NX',
    );

    if (!ok) throw new ConflictException('Seat is already held');
    return { held: true, holderId };
  }

  /**
   * Hold sedadla s OPTIMISTIC LOCKING guardovaným na `version`.
   *
   * Pozn.: save() na entitě s @VersionColumn v tomto TypeORM race NEuhlídá —
   * verzi jen inkrementuje (SET version = version + 1), ale WHERE staví jen
   * podle id a `affected` nikde nekontroluje. Guard si proto píšeme sami:
   * jeden podmíněný UPDATE a ruční kontrola `affected`.
   *
   * Dvě cesty k 409, každá jiný důvod:
   *  - check state != available → sedadlo je držené/prodané už z DŘÍVE
   *    potvrzené transakce (rychlá, levná cesta, žádný souběh).
   *  - affected === 0          → SOUBĚŽNÝ request byl o chlup rychlejší:
   *    posunul version, takže naše `WHERE version = N` nesedí na žádný řádek.
   */
  async holdOptimistic(eventSeatId: string): Promise<EventSeat> {
    const seat = await this.getSeatOrFail(eventSeatId);

    // Slow-work MIMO jakýkoli zámek/transakci. findOne své spojení už vrátil,
    // podmíněný UPDATE si vezme nové až potom → během této práce nedržíme
    // žádné DB spojení. Ostatní requesty (i na jiná sedadla) tím netrpí.
    const work = this.workMsFor(eventSeatId);
    if (work > 0) await this.sleep(work);

    // Atomický compare-and-set. Postgres si na řádek vezme zámek → souběžné
    // UPDATE serializuje. Guard `version = seat.version` znamená: "zapiš jen
    // když se od mého čtení nic nezměnilo". `.set({ state })` navíc díky
    // @VersionColumn samo přidá `version = version + 1`.
    const result = await this.eventSeats
      .createQueryBuilder()
      .update(EventSeat)
      .set({ state: SeatState.Held })
      .where('id = :id', { id: eventSeatId })
      .andWhere('version = :version', { version: seat.version })
      .execute();

    // TADY padá rozhodnutí "prohráli jsme závod": 0 změněných řádků = někdo
    // jiný stihl posunout version dřív než my.
    if (result.affected === 0) {
      throw new ConflictException('Seat was just taken by someone else');
    }

    // Dorovnáme načtenou instanci, ať vracíme aktuální stav (bez re-fetche).
    seat.state = SeatState.Held;
    seat.version += 1;
    return seat;
  }

  /**
   * Hold sedadla s PESSIMISTIC LOCKING (SELECT ... FOR UPDATE).
   *
   * Opačný přístup než holdOptimistic(): místo "zapiš a zjisti prohru" si řádek PŘEDEM
   * zamkneme, takže se žádný souboj o zápis nekoná — v jednu chvíli s řádkem
   * pracuje jen jedna transakce, ostatní BLOKUJÍ ve frontě, dokud necommitneme.
   *
   * Nutně běží v transakci: FOR UPDATE drží zámek jen do COMMIT/ROLLBACK.
   * Mimo transakci by TypeORM hodil PessimisticLockTransactionRequiredError.
   *
   * Všimni si: uvnitř zámku stačí prosté save() (které samo o sobě race
   * neuhlídá — viz holdOptimistic()). Tady je bezpečné, protože exkluzivitu garantuje
   * zámek, ne verze. To je jádro rozdílu obou strategií.
   */
  async holdPessimistic(eventSeatId: string): Promise<EventSeat> {
    return this.dataSource.transaction(async (manager) => {
      const seat = await this.getSeatOrFail(eventSeatId);

      // Re-check POD zámkem: než jsme se dostali na řadu, mohl vítěz stav
      // změnit. Teď ho ale držíme my, takže mezi checkem a zápisem nikdo
      // nezasáhne — žádné TOCTOU okno.
      if (seat.state !== SeatState.Available) {
        throw new ConflictException(
          `Seat is not available (state=${seat.state})`,
        );
      }

      // Slow-work POD zámkem: celou tu dobu držíme řádkový zámek I DB spojení
      // z transakce. Blokovaní čekatelé na zámek drží svá spojení taky →
      // pool se rychle vyčerpá a trpí i requesty na úplně jiná sedadla.
      // Přesně proto se dlouhý hold nesmí dělat pod DB zámkem (→ Redis).
      const work = this.workMsFor(eventSeatId);
      if (work > 0) await this.sleep(work);

      seat.state = SeatState.Held;
      return manager.save(seat); // zámek se pustí až s COMMIT po návratu
    });
  }

  async release(eventSeatId: string, holderId: string): Promise<true> {
    const response = await this.releaseHold(eventSeatId, holderId);

    if (response === 0)
      throw new ConflictException(
        'Hold is not yours or has already been released.',
      );

    return true;
  }

  async book(eventSeatId: string, holderId: string): Promise<{ booked: true }> {
    const seat = await this.eventSeats.findOne({
      where: {
        id: eventSeatId,
      },
    });

    const key = `hold:${eventSeatId}`;
    if (!seat) {
      throw new NotFoundException(`EventSeat: ${key} not found`);
    }

    const owner = await this.redis.get(key);

    if (owner !== holderId) {
      throw new ConflictException(`Hold does not belong to user.`);
    }

    const result = await this.eventSeats
      .createQueryBuilder()
      .update(EventSeat)
      .set({ state: SeatState.Booked })
      .where('id = :id', { id: eventSeatId })
      .andWhere('state = :state', { state: SeatState.Available })
      .execute();

    if (result.affected === 0) {
      throw new ConflictException('Seat is already booked by someone else.');
    }

    await this.releaseHold(eventSeatId, holderId);

    return { booked: true };
  }

  private async getSeatOrFail(id: string): Promise<EventSeat> {
    const seat = await this.eventSeats.findOne({ where: { id } });
    if (!seat) throw new NotFoundException(`EventSeat ${id} not found`);
    return seat;
  }

  private async releaseHold(
    eventSeatId: string,
    holderId: string,
  ): Promise<number> {
    const script = `if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
else
  return 0
end`;

    const response: number = (await this.redis.eval(
      script,
      1,
      `hold:${eventSeatId}`,
      holderId,
    )) as number;

    return response;
  }
}
