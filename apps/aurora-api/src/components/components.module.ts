import { Module } from '@nestjs/common';
import { MemberModule } from './member/member.module';
import { AgentModule } from './agent/agent.module';
import { AuthModule } from './auth/auth.module';
import { PropertyModule } from './property/property.module';
import { TourModule } from './tour/tour.module';
import { LikeModule } from './like/like.module';
import { ViewModule } from './view/view.module';
import { CommentModule } from './comment/comment.module';
import { BoardArticleModule } from './article/board-article.module';
import { DestinationModule } from './destination/destination.module';
import { BookingModule } from './booking/booking.module';
import { PaymentModule } from './payment/payment.module';
import { ReviewModule } from './review/review.module';
import { ChatModule } from './chat/chat.module';
import { MessageModule } from './message/message.module';
import { NotificationModule } from './notification/notification.module';
import { NoticeModule } from './notice/notice.module';
import { FollowModule } from './follow/follow.module';
import { TravelHistoryModule } from './travel-history/travel-history.module';
import { ImageUploaderModule } from './image-uploader/image-uploader.module';
import { RankingModule } from './ranking/ranking.module';
import { SupportModule } from './support/support.module';

@Module({
	imports: [
		MemberModule, //tugadi
		AgentModule, //tugadi
		AuthModule, //tugadi
		DestinationModule, //tugadi
		PropertyModule, //tugadi
		TourModule, //tugadi
		BookingModule, //tugadi
		PaymentModule, //-
		ReviewModule, //tugadi
		LikeModule,
		ViewModule,
		CommentModule,
		FollowModule,
		BoardArticleModule,
		NotificationModule,
		NoticeModule,
		ChatModule,
		MessageModule,
		TravelHistoryModule,
		ImageUploaderModule,
		RankingModule,
		SupportModule,
	],
})
export class ComponentsModule {}
