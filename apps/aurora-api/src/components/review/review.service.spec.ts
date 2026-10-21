import { Types } from 'mongoose';
import { ReviewGroup, ReviewStatus } from '../../libs/enums/review.enum';
import { ReviewService } from './review.service';

describe('ReviewService', () => {
	it('submits a destination rating without review content or a completed booking', async () => {
		const memberId = new Types.ObjectId();
		const destinationId = new Types.ObjectId();
		const ratingId = new Types.ObjectId();
		const rating = {
			_id: ratingId,
			memberId,
			reviewGroup: ReviewGroup.DESTINATION,
			reviewRefId: destinationId,
			reviewRating: 5,
			reviewStatus: ReviewStatus.ACTIVE,
		};
		const reviewModel = {
			exists: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
			create: jest.fn().mockResolvedValue(rating),
			aggregate: jest.fn().mockReturnValue({
				exec: jest.fn().mockResolvedValue([{ count: 1, rating: 5 }]),
			}),
		};
		const bookingModel = { exists: jest.fn() };
		const destinationService = {
			getActiveDestination: jest.fn().mockResolvedValue({ _id: destinationId }),
			setDestinationReviewStats: jest.fn().mockResolvedValue(undefined),
		};
		const service = new ReviewService(
			reviewModel as never,
			{} as never,
			{} as never,
			{} as never,
			bookingModel as never,
			destinationService as never,
			{} as never,
		);

		const result = await service.submitRating(memberId, {
			reviewGroup: ReviewGroup.DESTINATION,
			reviewRefId: destinationId as unknown as string,
			reviewRating: 5,
		});

		expect(result).toBe(rating);
		expect(destinationService.getActiveDestination).toHaveBeenCalledWith(destinationId);
		expect(bookingModel.exists).not.toHaveBeenCalled();
		expect(reviewModel.create).toHaveBeenCalledWith({
			memberId,
			reviewGroup: ReviewGroup.DESTINATION,
			reviewRefId: destinationId,
			reviewRating: 5,
		});
		expect(destinationService.setDestinationReviewStats).toHaveBeenCalledWith(destinationId, 1, 5);
	});
});
