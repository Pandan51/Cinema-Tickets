import {
  Entity,
  Column,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  JoinColumn,
} from 'typeorm';
import { Hall } from './hall.entity';

/**
 * Fyzické sedadlo v sále. Nezná nic o obsazenosti — ta je vždy vázaná
 * na konkrétní event (viz EventSeat). Sedadlo je čistě "místo v prostoru".
 */
@Entity()
@Unique(['hall', 'rowLabel', 'number']) // v jednom sále je "A12" jen jedno
export class Seat {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  // Explicitní scalar FK (vedle @ManyToOne) — stejný vzor jako Event.hallId
  // z Kroku 2a. Slouží k batch dotazu a group-by v DataLoaderu (seatsByHall),
  // aniž bys musel loadovat celý Hall objekt.
  @Column()
  hallId!: string;

  @ManyToOne(() => Hall, (hall) => hall.seats, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'hallId' })
  hall!: Hall;

  @Column()
  rowLabel!: string; // "A", "B", ...

  @Column('int')
  number!: number; // číslo sedadla v řadě
}
