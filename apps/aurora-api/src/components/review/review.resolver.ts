import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Types } from 'mongoose';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { Review } from '../../libs/dto/review/review';
import { RatingInput } from '../../libs/dto/review/review.input';
import { AuthMember } from '../auth/decorators/authMember.decorator';
import { AuthGuard } from '../auth/guards/auth.guard';
import { ReviewService } from './review.service';
import { ReviewGroup } from '../../libs/enums/review.enum';

@Resolver()
export class ReviewResolver {
	constructor(private readonly reviewService: ReviewService) {}

	@UseGuards(AuthGuard)
	@Mutation(() => Review)
	public async submitRating(
		@Args('input') input: RatingInput,
		@AuthMember('_id') memberId: Types.ObjectId,
	): Promise<Review> {
		input.reviewRefId = shapeIntoMongoObjectId(input.reviewRefId) as unknown as string;
		return this.reviewService.submitRating(memberId, input);
	}

	@UseGuards(AuthGuard)
	@Query(() => Review, { nullable: true })
	public async getMyRating(
		@Args('reviewGroup', { type: () => ReviewGroup }) reviewGroup: ReviewGroup,
		@Args('reviewRefId', { type: () => String }) reviewRefId: string,
		@AuthMember('_id') memberId: Types.ObjectId,
	): Promise<Review | null> {
		return this.reviewService.getMyRating(
			memberId,
			reviewGroup,
			shapeIntoMongoObjectId(reviewRefId),
		);
	}
}
