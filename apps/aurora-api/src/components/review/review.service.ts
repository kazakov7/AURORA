import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Review } from '../../libs/dto/review/review';
import { RatingInput } from '../../libs/dto/review/review.input';
import { Messages } from '../../libs/enums/common.enum';
import { ReviewGroup, ReviewStatus } from '../../libs/enums/review.enum';
import { DestinationService } from '../destination/destination.service';
import { Property } from '../../libs/dto/property/property';
import { Tour } from '../../libs/dto/tour/tour';
import { BoardArticle } from '../../libs/dto/board-article/board-article';
import { PropertyStatus } from '../../libs/enums/property.enum';
import { TourStatus } from '../../libs/enums/tour.enum';
import { BoardArticleStatus } from '../../libs/enums/board-article.enum';
import { BookingCategory, BookingStatus } from '../../libs/enums/booking.enum';
import { NotificationService } from '../notification/notification.service';
import { NotificationGroup, NotificationType } from '../../libs/enums/notification.enum';

@Injectable()
export class ReviewService {
	constructor(
		@InjectModel('Review') private readonly reviewModel: Model<Review>,
		@InjectModel('Property') private readonly propertyModel: Model<Property>,
		@InjectModel('Tour') private readonly tourModel: Model<Tour>,
		@InjectModel('BoardArticle') private readonly articleModel: Model<BoardArticle>,
		@InjectModel('Booking') private readonly bookingModel: Model<any>,
		private readonly destinationService: DestinationService,
		private readonly notificationService: NotificationService,
	) {}

	public async submitRating(memberId: Types.ObjectId, input: RatingInput): Promise<Review> {
		const reviewRefId = input.reviewRefId as unknown as Types.ObjectId;
		await this.assertRatingTarget(memberId, input.reviewGroup, reviewRefId);
		await this.assertCompletedStay(memberId, input.reviewGroup, reviewRefId);
		const existingRating = await this.reviewModel
			.exists({
				memberId,
				reviewGroup: input.reviewGroup,
				reviewRefId,
				reviewStatus: ReviewStatus.ACTIVE,
			})
			.exec();
		if (existingRating) throw new BadRequestException(Messages.RATING_ALREADY_EXISTS);

		let result: Review;
		try {
			result = (await this.reviewModel.create({
				memberId,
				reviewGroup: input.reviewGroup,
				reviewRefId,
				reviewRating: input.reviewRating,
			})) as unknown as Review;
		} catch (error) {
			if ((error as { code?: number }).code === 11000) {
				throw new BadRequestException(Messages.RATING_ALREADY_EXISTS);
			}
			throw new BadRequestException(Messages.CREATE_FAILED);
		}

		await this.refreshRatingStats(input.reviewGroup, reviewRefId);
		await this.notifyReviewOwner(memberId, input.reviewGroup, reviewRefId, result);
		return result;
	}

	private async notifyReviewOwner(
		memberId: Types.ObjectId,
		group: ReviewGroup,
		refId: Types.ObjectId,
		review: Review,
	): Promise<void> {
		const target =
			group === ReviewGroup.PROPERTY
				? await this.propertyModel.findById(refId).select('memberId').lean().exec()
				: group === ReviewGroup.TOUR
					? await this.tourModel.findById(refId).select('memberId').lean().exec()
					: null;
		if (!target?.memberId) return;
		await this.notificationService.createNotification({
			receiverId: target.memberId as Types.ObjectId,
			authorId: memberId,
			notificationType: NotificationType.REVIEW,
			notificationGroup:
				group === ReviewGroup.PROPERTY ? NotificationGroup.PROPERTY : NotificationGroup.TOUR,
			notificationRefId: refId,
			notificationTitle: 'New review received',
			notificationDesc: 'A traveler left a review for your listing.',
			notificationEventKey: `review:${review._id}`,
		});
	}

	public async getMyRating(
		memberId: Types.ObjectId,
		reviewGroup: ReviewGroup,
		reviewRefId: Types.ObjectId,
	): Promise<Review | null> {
		return await this.reviewModel
			.findOne({ memberId, reviewGroup, reviewRefId, reviewStatus: ReviewStatus.ACTIVE })
			.lean<Review>()
			.exec();
	}

	/** A hotel or a tour is rated only by travelers who completed a stay or the tour there **/
	private async assertCompletedStay(
		memberId: Types.ObjectId,
		reviewGroup: ReviewGroup,
		reviewRefId: Types.ObjectId,
	): Promise<void> {
		const bookingCategory =
			reviewGroup === ReviewGroup.PROPERTY
				? BookingCategory.PROPERTY
				: reviewGroup === ReviewGroup.TOUR
					? BookingCategory.TOUR
					: null;
		if (!bookingCategory) return;

		const hasStayed = await this.bookingModel
			.exists({
				memberId,
				bookingCategory,
				bookingRefId: reviewRefId,
				bookingStatus: BookingStatus.COMPLETED,
			})
			.exec();
		if (!hasStayed) throw new BadRequestException(Messages.RATING_REQUIRES_STAY);
	}

	private async assertRatingTarget(
		memberId: Types.ObjectId,
		reviewGroup: ReviewGroup,
		reviewRefId: Types.ObjectId,
	): Promise<void> {
		let exists = false;
		let ownerId: Types.ObjectId | undefined;
		switch (reviewGroup) {
			case ReviewGroup.PROPERTY: {
				const property = await this.propertyModel
					.findOne({ _id: reviewRefId, propertyStatus: PropertyStatus.ACTIVE, deletedAt: null })
					.select('memberId')
					.lean<Property>()
					.exec();
				exists = Boolean(property);
				ownerId = property?.memberId;
				break;
			}
			case ReviewGroup.TOUR: {
				const tour = await this.tourModel
					.findOne({ _id: reviewRefId, tourStatus: TourStatus.ACTIVE, deletedAt: null })
					.select('memberId')
					.lean<Tour>()
					.exec();
				exists = Boolean(tour);
				ownerId = tour?.memberId;
				break;
			}
			case ReviewGroup.ARTICLE:
				exists = Boolean(
					await this.articleModel.exists({
						_id: reviewRefId,
						articleStatus: BoardArticleStatus.PUBLISHED,
						deletedAt: null,
					}),
				);
				break;
			case ReviewGroup.DESTINATION:
				await this.destinationService.getActiveDestination(reviewRefId);
				exists = true;
				break;
		}

		if (!exists) throw new BadRequestException(Messages.RATING_TARGET_NOT_FOUND);
		// A host never rates their own hotel or tour, even with a stay booked before this rule
		if (ownerId?.equals(memberId)) throw new BadRequestException(Messages.REVIEW_NOT_ALLOWED);
	}

	private async refreshRatingStats(
		reviewGroup: ReviewGroup,
		reviewRefId: Types.ObjectId,
	): Promise<void> {
		const [stats] = await this.reviewModel
			.aggregate<{ count: number; rating: number }>([
				{
					$match: {
						reviewGroup,
						reviewRefId,
						reviewStatus: ReviewStatus.ACTIVE,
					},
				},
				{ $group: { _id: null, count: { $sum: 1 }, rating: { $avg: '$reviewRating' } } },
			])
			.exec();
		const count = stats?.count ?? 0;
		const rating = stats?.rating ?? 0;

		switch (reviewGroup) {
			case ReviewGroup.PROPERTY:
				await this.propertyModel.updateOne(
					{ _id: reviewRefId },
					{ propertyReviews: count, propertyRating: rating },
				);
				break;
			case ReviewGroup.TOUR:
				await this.tourModel.updateOne(
					{ _id: reviewRefId },
					{ tourReviews: count, tourRating: rating },
				);
				break;
			case ReviewGroup.ARTICLE:
				await this.articleModel.updateOne(
					{ _id: reviewRefId },
					{ articleReviews: count, articleRating: rating },
				);
				break;
			case ReviewGroup.DESTINATION:
				await this.destinationService.setDestinationReviewStats(reviewRefId, count, rating);
				break;
		}
	}
}
