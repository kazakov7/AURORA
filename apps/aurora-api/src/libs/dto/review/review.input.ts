import { Field, InputType, Int } from '@nestjs/graphql';
import { IsEnum, IsInt, IsMongoId, IsNotEmpty, Max, Min } from 'class-validator';
import { ReviewGroup } from '../../enums/review.enum';

@InputType()
export class RatingInput {
	@Field(() => ReviewGroup)
	@IsEnum(ReviewGroup)
	reviewGroup!: ReviewGroup;

	@Field(() => String)
	@IsMongoId()
	@IsNotEmpty()
	reviewRefId!: string;

	@Field(() => Int)
	@IsInt()
	@Min(1)
	@Max(5)
	reviewRating!: number;
}
