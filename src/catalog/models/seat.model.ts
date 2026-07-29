import { Field, ID, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class SeatModel {
  @Field(() => ID)
  id: string;

  @Field()
  rowLabel: string;

  @Field()
  number: number;
}
