import {
  Entity,
  Column,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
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

  @ManyToOne(() => Hall, (hall) => hall.seats, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  hall!: Hall;

  @Column()
  rowLabel!: string; // "A", "B", ...

  @Column('int')
  number!: number; // číslo sedadla v řadě
}
