import { registerEnumType } from '@nestjs/graphql';

export enum LikeGroup {
	PROPERTY = 'PROPERTY',
	TOUR = 'TOUR',
	DESTINATION = 'DESTINATION',
	ARTICLE = 'ARTICLE',
}
registerEnumType(LikeGroup, {
	name: 'LikeGroup',
});
