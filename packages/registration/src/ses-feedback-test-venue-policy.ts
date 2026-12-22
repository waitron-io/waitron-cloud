import type {SesFeedbackPolicy} from './ses-feedback-config.ts';
import {pinnedSesFeedbackPolicy} from './ses-feedback-pinned-policy.ts';

const reviewedDigest='2c9605a4531509f954f6abf07c566cd6642c764a86977445de19d9e37e6ca11c';

export function testVenueSesFeedbackPolicy(input:unknown,digest=reviewedDigest):SesFeedbackPolicy {
 return pinnedSesFeedbackPolicy(input,digest,'stockholm-venue-email-trial');
}
