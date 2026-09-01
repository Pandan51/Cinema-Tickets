import { Field, ID, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class SeatModel {
  @Field(() => ID)
  id: string;

  @Field()
  rowLabel: string;

  @Field()
  number: number;

  // Plain prop, ZÁMĚRNĚ bez @Field — join klíč pro group-by v seatsByHall
  // loaderu, do schématu (a klientovi) neprosakuje. Stejně jako EventModel.hallId.
  hallId: string;
}
